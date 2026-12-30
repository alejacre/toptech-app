/**
 * How long the object URL outlives the click: some browsers start reading it
 * after `click()` returns and cancel a download whose URL is already revoked.
 */
export const SAVE_BLOB_REVOKE_DELAY_MS = 1000;

/** Hand a blob to the browser as a file download named `filename`. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  try {
    link.href = url;
    link.download = filename;
    window.document.body.appendChild(link);
    link.click();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    link.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), SAVE_BLOB_REVOKE_DELAY_MS);
}
