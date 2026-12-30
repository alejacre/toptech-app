// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { argsUseId, handlerCalls, publicFunctions } from './_public-functions';

/**
 * Convex storage has no owner field: freshness is the ownership proof, since an
 * upload id is only ever returned to the uploader. So a public function that
 * takes a `v.id('_storage')` must check the blob is a fresh upload of the
 * expected kind (`convex/lib/uploadGuards.ts`), go through the recorded-audio
 * reserve (`convex/lib/recordedAudio.ts`), or be admin or server-bridge only.
 */

const GUARDS = [
  'requireFreshUpload',
  // transcription: the reserve checks a fresh audio blob owned by the caller.
  'internal.transcriptionUsage.reserve',
  'requireAdmin',
  // Next.js uploads the images itself and passes them over the bridge.
  'requireBridgeSecret',
];
/** Public functions that take a storage id under another guard. Add one only with the reason. */
const ALLOWED: Record<string, string> = {};

describe('public Convex functions with a storage id argument', () => {
  const withStorageId = publicFunctions().filter((fn) => argsUseId(fn, '_storage'));

  it('finds them (the parser still sees the module shape)', () => {
    expect(withStorageId.length).toBeGreaterThan(0);
  });

  it('check freshness, the recorded-audio reserve, an admin or the bridge secret', () => {
    const unguarded = withStorageId
      .filter((fn) => !(fn.name in ALLOWED))
      .filter((fn) => {
        const calls = handlerCalls(fn);
        return !GUARDS.some((guard) => calls.has(guard));
      })
      .map((fn) => fn.name);
    expect(unguarded, 'guard these handlers or make them internal').toEqual([]);
  });
});
