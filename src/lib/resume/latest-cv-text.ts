import type { ConvexHttpClient } from 'convex/browser';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { loadCvText } from './cv-source';

type QueryClient = Pick<ConvexHttpClient, 'query'>;

/**
 * The user's own CV as text, read as the user, for tools that score a CV
 * against a posting (Job Fit, Self Mapping). Preference: the Mi CV variant
 * tailored to this application, then the newest top-level Mi CV document, then
 * the CV text of the newest CV Roast. Null when the user has never given
 * TOPTECH a CV.
 */
export async function loadLatestCvText(
  client: QueryClient,
  options: { jobApplicationId?: string } = {},
): Promise<string | null> {
  const docs = (await client.query(api.resumeDocuments.getMyRecent, {})) ?? [];
  const pick =
    (options.jobApplicationId && docs.find((doc) => doc.jobApplicationId === options.jobApplicationId)) ||
    docs.find((doc) => !doc.parentDocumentId) ||
    docs[0];
  if (pick) {
    const text = await loadCvText(client, { kind: 'resume', id: pick.id as Id<'resumeDocuments'> });
    if (text) return text;
  }

  const [roast] = (await client.query(api.cvRoasts.getMyRecent, {})) ?? [];
  return roast ? loadCvText(client, { kind: 'roast', id: roast.id }) : null;
}
