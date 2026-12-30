export interface BrowserContext {
  userAgent: string;
  platform: string;
  language: string;
  viewportWidth: number;
  viewportHeight: number;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  connectionType?: string;
}

export function collectBrowserContext(): BrowserContext {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string };
  };

  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    language: nav.language,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    deviceMemory: nav.deviceMemory,
    hardwareConcurrency: nav.hardwareConcurrency,
    connectionType: nav.connection?.effectiveType,
  };
}
