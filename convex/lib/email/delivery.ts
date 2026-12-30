/**
 * How the app hands an email to Resend and what a send attempt can end with,
 * shared by every sender and the delivery state machine. `sendEmail` is a
 * plain `fetch` to Resend's HTTP API and this file has no imports, so it runs
 * in the default Convex runtime (mutations, the auth code emails), in Node
 * actions and in Next.js alike.
 */
export type DeliveryCode =
  'not_configured' | 'rate_limited' | 'refused' | 'provider_error' | 'network_error' | 'no_message_id';

export type DeliveryResult =
  | { status: 'sent'; providerId: string }
  | { status: 'failed'; code: DeliveryCode; retryable: boolean; reason: string }
  | { status: 'unconfirmed'; code: DeliveryCode; reason: string };

/** Provider messages may quote the recipient: keep addresses out of the logs. */
export function redactAddresses(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[email]');
}

/** One log line for a delivery that did not go out: `<label> <status> (<code>): <reason>`. */
export function describeDelivery(label: string, result: Exclude<DeliveryResult, { status: 'sent' }>): string {
  return `${label} ${result.status} (${result.code}): ${result.reason}`;
}

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

export interface EmailMessage {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /** Resend tags, echoed in its webhook events (`resendWebhook.ts` joins deliveries by them). */
  tags?: Array<{ name: string; value: string }>;
}

/** A missing key is a `failed` worth retrying: the setting can be fixed. */
export const NOT_CONFIGURED: DeliveryResult = {
  status: 'failed',
  code: 'not_configured',
  retryable: true,
  reason: 'RESEND_API_KEY is not configured',
};

/**
 * What Resend's refusal of one request means. 429 was refused before
 * acceptance and is worth retrying; other 4xx (validation, auth, quota) never
 * succeed. No status code (an answer nobody could read), 5xx and 409 (another
 * request with the idempotency key in flight) may have sent it.
 */
export function resultOfResendError(statusCode: number | null, message: unknown): DeliveryResult {
  const reason = redactAddresses(message);
  if (statusCode === 429) return { status: 'failed', code: 'rate_limited', retryable: true, reason };
  if (statusCode !== null && statusCode >= 400 && statusCode < 500 && statusCode !== 409) {
    return { status: 'failed', code: 'refused', retryable: false, reason };
  }
  return { status: 'unconfirmed', code: 'provider_error', reason };
}

async function readJson(response: Response): Promise<{ id?: unknown; message?: unknown } | string> {
  const body = await response.text();
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed && typeof parsed === 'object' ? (parsed as { id?: unknown; message?: unknown }) : body;
  } catch {
    return body;
  }
}

/**
 * Send one email. The idempotency key makes a retry of the same email safe
 * within Resend's 24 h key window.
 */
export async function sendEmail(input: {
  apiKey: string | undefined;
  message: EmailMessage;
  idempotencyKey?: string;
}): Promise<DeliveryResult> {
  const { apiKey, message, idempotencyKey } = input;
  if (!apiKey) return NOT_CONFIGURED;
  let response: Response;
  let body: Awaited<ReturnType<typeof readJson>>;
  try {
    response = await fetch(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: message.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        reply_to: message.replyTo,
        headers: message.headers,
        tags: message.tags,
      }),
    });
    body = await readJson(response);
  } catch (error) {
    // The request may have reached Resend before the connection failed.
    return { status: 'unconfirmed', code: 'network_error', reason: redactAddresses(error) };
  }
  if (!response.ok) {
    const detail = typeof body === 'string' ? body.slice(0, 200) : (body.message ?? `HTTP ${response.status}`);
    return resultOfResendError(response.status, detail);
  }
  const id = typeof body === 'string' ? undefined : body.id;
  if (typeof id !== 'string' || id === '') {
    return { status: 'unconfirmed', code: 'no_message_id', reason: 'Resend returned no message id' };
  }
  return { status: 'sent', providerId: id };
}
