import type { AuthContext } from '@/lib/api/with-auth';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';

/** Decoded byte size of a base64 payload, with or without a data-URL prefix. */
export function getBase64Size(base64String: string): number {
  const base64Data = base64String.includes(',') ? base64String.split(',')[1] : base64String;
  return Math.round(base64Data.length * 0.75);
}

/**
 * Upload a base64 image to Convex Storage and return its id.
 *
 * Images never ride inline on an `aiJobs` row: a Convex document is capped at
 * 1 MiB and a single rendered CV page can exceed it (`aiJobs.create`
 * then throws "Value is too large"). `processJob` rehydrates `imageStorageIds` back
 * into the model request.
 */
export async function uploadImageToStorage(
  convex: AuthContext['convex'],
  base64Data: string,
  mediaType: string,
): Promise<Id<'_storage'>> {
  const rawBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
  const buffer = Buffer.from(rawBase64, 'base64');
  const blob = new Blob([buffer], { type: mediaType });

  const uploadUrl = await convex.mutation(api.cvRoasts.generateUploadUrl, {});
  const uploadRes = await fetch(uploadUrl as string, {
    method: 'POST',
    headers: { 'Content-Type': mediaType },
    body: blob,
  });

  if (!uploadRes.ok) throw new Error('Failed to upload image to storage');
  const { storageId } = await uploadRes.json();
  return storageId as Id<'_storage'>;
}
