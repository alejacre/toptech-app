/** Short display name of a user: the first name, else the email's local part. */
export function getDisplayName(name?: string | null, email?: string | null): string {
  return name?.split(' ')[0] ?? email?.split('@')[0] ?? '';
}
