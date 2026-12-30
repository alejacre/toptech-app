import { internalMutation, mutation, query } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { requireAdmin } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { normalizeEmail } from './lib/utils';
import { validateEmail } from './lib/emailValidation';
import { deleteDownloads, exactDownloads, writeDownloads } from './lib/resourceDownloadCounts';
import { countRow } from './lib/tableCounts';

/** The catalogue is curated by hand (a few dozen guides); this bounds every full read of it. */
const MAX_RESOURCES = 500;

/**
 * Public view of a resource: everything the pages render, never the storage id. The file is only released by `recordDownload` after the email
 * gate, through /api/send-resource.
 */
function toPublicResource({ fileId: _fileId, ...resource }: Doc<'resourceFiles'>) {
  return resource;
}

/**
 * List visible resources (public, no storage id or URL). `downloads` is the
 * hourly public copy (`syncPublicDownloads`): a download writes only its
 * counter row, so it does not re-run this query for every visitor.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- public catalogue; toPublicResource drops the storage id
export const list = query({
  args: {},
  handler: async (ctx) => {
    const resources = await ctx.db.query('resourceFiles').take(MAX_RESOURCES);
    return resources.filter((resource) => !resource.hidden).map(toPublicResource);
  },
});

/**
 * List ALL resources including hidden (admin).
 */
export const listAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const resources = await ctx.db.query('resourceFiles').take(MAX_RESOURCES);
    const downloads = await exactDownloads(ctx.db, resources);

    return await Promise.all(
      resources.map(async (resource, index) => ({
        ...resource,
        // The exact count, not the hourly public copy.
        downloads: downloads[index],
        fileUrl: await ctx.storage.getUrl(resource.fileId),
      })),
    );
  },
});

/**
 * Get a single resource by slug (public, no storage id or URL). Hidden
 * resources stay reachable by direct link (not indexed, not downloadable).
 */
// eslint-disable-next-line @convex-dev/require-access-control -- public resource page; toPublicResource drops the storage id
export const getBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const resource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();
    return resource ? toPublicResource(resource) : null;
  },
});

/**
 * Record a download and return the file URL.
 * Called when user submits email to download.
 *
 * Server-bridge only (via /api/send-resource, which applies the IP rate
 * limit): a direct browser call could inflate counters, insert arbitrary
 * resourceDownloads rows, and harvest storage URLs by slug.
 */
export const recordDownload = mutation({
  args: { bridgeSecret: v.optional(v.string()), slug: v.string(), email: v.string() },
  handler: async (ctx, { bridgeSecret, slug, email }) => {
    requireBridgeSecret(bridgeSecret);
    const normalizedEmail = normalizeEmail(email);
    const result = validateEmail(normalizedEmail);
    if (!result.ok) {
      throw new ConvexError({ code: 'EMAIL_REJECTED', reason: result.code });
    }

    // An unknown slug is not a download, and a hidden resource is not downloadable.
    const resource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();
    if (!resource || resource.hidden) return null;

    await ctx.db.insert('resourceDownloads', {
      resourceSlug: slug,
      email: normalizedEmail,
      createdAt: Date.now(),
    });
    await countRow(ctx, 'resourceDownloads', 1);
    await writeDownloads(ctx.db, resource, { delta: 1 });

    // Return the file URL for immediate download
    return await ctx.storage.getUrl(resource.fileId);
  },
});

/**
 * Generate an upload URL for adding new resources.
 * Admin-only function.
 */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Create a new resource after file upload.
 * Admin-only function.
 */
export const createResource = mutation({
  args: {
    slug: v.string(),
    title: v.string(),
    description: v.string(),
    longDescription: v.optional(v.string()),
    category: v.string(),
    fileId: v.id('_storage'),
    fileName: v.string(),
    features: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const existingResource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', args.slug))
      .first();

    if (existingResource) {
      throw new Error(`Resource with slug "${args.slug}" already exists`);
    }

    const id = await ctx.db.insert('resourceFiles', {
      ...args,
      downloads: 0,
      createdAt: Date.now(),
    });
    await ctx.db.insert('resourceDownloadCounts', { resourceId: id, downloads: 0 });
    return id;
  },
});

/**
 * Delete a resource and its file.
 * Admin-only function.
 */
export const deleteResource = mutation({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    await requireAdmin(ctx);
    const resource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();

    if (!resource) {
      throw new Error(`Resource "${slug}" not found`);
    }

    // Delete the file from storage
    await ctx.storage.delete(resource.fileId);

    // Delete the resource record and its counter
    await deleteDownloads(ctx.db, resource._id);
    await ctx.db.delete(resource._id);
  },
});

/**
 * Set the download count of a resource (admin). Rare, so the public copy is
 * updated at once too.
 */
export const updateDownloads = mutation({
  args: { slug: v.string(), downloads: v.number() },
  handler: async (ctx, { slug, downloads }) => {
    await requireAdmin(ctx);

    const resource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();

    if (!resource) {
      throw new Error(`Resource "${slug}" not found`);
    }

    const set = await writeDownloads(ctx.db, resource, { set: downloads });
    await ctx.db.patch(resource._id, { downloads: set });
  },
});

/**
 * Hourly: copy each exact counter to `resourceFiles.downloads`, the number
 * the public pages show. Writes only the resources whose count moved, so the
 * public catalogue re-runs at most once an hour instead of on every download.
 */
export const syncPublicDownloads = internalMutation({
  args: {},
  handler: async (ctx) => {
    const resources = await ctx.db.query('resourceFiles').take(MAX_RESOURCES);
    const downloads = await exactDownloads(ctx.db, resources);
    let updated = 0;
    for (const [index, resource] of resources.entries()) {
      if (resource.downloads === downloads[index]) continue;
      await ctx.db.patch(resource._id, { downloads: downloads[index] });
      updated += 1;
    }
    return { updated };
  },
});

/**
 * Update file for a resource (replace existing file).
 * Admin-only function.
 */
export const updateFile = mutation({
  args: { slug: v.string(), fileId: v.id('_storage'), fileName: v.string() },
  handler: async (ctx, { slug, fileId, fileName }) => {
    await requireAdmin(ctx);
    const resource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();

    if (!resource) {
      throw new Error(`Resource "${slug}" not found`);
    }

    // Delete old file
    await ctx.storage.delete(resource.fileId);

    // Update with new file
    await ctx.db.patch(resource._id, { fileId, fileName });
  },
});

/**
 * Toggle resource visibility (hidden/visible).
 * Admin-only function.
 */
export const toggleVisibility = mutation({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    await requireAdmin(ctx);
    const resource = await ctx.db
      .query('resourceFiles')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();

    if (!resource) throw new Error(`Resource "${slug}" not found`);

    await ctx.db.patch(resource._id, { hidden: !resource.hidden });
  },
});
