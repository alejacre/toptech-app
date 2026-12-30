/**
 * posthog-js (~90 KB gzip with its helpers) loads with the first event a
 * visitor who accepted analytics sends, not with every page that has a tracked
 * button or tool. One shared load: every caller awaits the same module, in the
 * order it asked.
 */
let posthogModule: Promise<typeof import('./posthog')> | undefined;

export function loadPostHog(): Promise<typeof import('./posthog')> {
  posthogModule ??= import('./posthog').catch((error: unknown) => {
    // A failed chunk load (offline, a deploy in between) is retried by the next event.
    posthogModule = undefined;
    throw error;
  });
  return posthogModule;
}
