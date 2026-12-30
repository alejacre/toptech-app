/**
 * An error for the logs: its name, status code and a short message with any
 * email address masked. Raw Resend errors can quote recipients, so they are
 * never logged as they come.
 */
export function describeError(error: unknown): string {
  const record = (error ?? {}) as { name?: unknown; statusCode?: unknown; message?: unknown };
  const name = typeof record.name === 'string' ? record.name : 'Error';
  const status = typeof record.statusCode === 'number' ? ` ${record.statusCode}` : '';
  const message = typeof record.message === 'string' ? record.message : String(error);
  return `${name}${status}: ${message.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '<email>').slice(0, 120)}`;
}
