/**
 * The Resend SDK adapter, kept for the Node actions whose (frozen) tests
 * still mock the SDK. Same interface and results as `sendEmail` in
 * `./delivery`, which needs no SDK and runs in every runtime: new callers
 * use that one, and this file goes once those senders move.
 */
import { Resend } from 'resend';
import {
  NOT_CONFIGURED,
  redactAddresses,
  resultOfResendError,
  type DeliveryResult,
  type EmailMessage,
} from './delivery';

export type { DeliveryCode, DeliveryResult, EmailMessage } from './delivery';

export async function sendEmail(input: {
  apiKey: string | undefined;
  message: EmailMessage;
  idempotencyKey?: string;
}): Promise<DeliveryResult> {
  const { apiKey, message, idempotencyKey } = input;
  if (!apiKey) return NOT_CONFIGURED;
  let result: Awaited<ReturnType<Resend['emails']['send']>>;
  try {
    const client = new Resend(apiKey);
    result = idempotencyKey ? await client.emails.send(message, { idempotencyKey }) : await client.emails.send(message);
  } catch (error) {
    // The request may have reached Resend before the client threw.
    return { status: 'unconfirmed', code: 'network_error', reason: redactAddresses(error) };
  }
  if (result?.error) return resultOfResendError(result.error.statusCode, result.error.message);
  if (!result?.data?.id)
    return { status: 'unconfirmed', code: 'no_message_id', reason: 'Resend returned no message id' };
  return { status: 'sent', providerId: result.data.id };
}
