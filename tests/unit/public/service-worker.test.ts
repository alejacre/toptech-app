// @vitest-environment node
// public/sw.js runs as a classic worker script, so it is loaded into a VM
// context with a minimal ServiceWorkerGlobalScope and driven through its
// install/activate/fetch events, the same interface the browser uses.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const SOURCE = readFileSync(path.resolve(__dirname, '../../../public/sw.js'), 'utf8');
const ORIGIN = 'https://www.toptech.es';

type Listener = (event: unknown) => void;

class FakeCache {
  entries = new Map<string, Response>();
  async match(request: Request | string) {
    const url = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
    return this.entries.get(url)?.clone();
  }
  async put(request: Request | string, response: Response) {
    const url = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
    this.entries.set(url, response);
  }
  async addAll(urls: string[]) {
    for (const url of urls) await this.put(url, new Response(`cached ${url}`));
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(request: Request | string) {
    const url = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
    return this.entries.delete(url);
  }
}

function loadWorker() {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, FakeCache>();
  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new FakeCache());
      return stores.get(name)!;
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async match(request: Request | string) {
      for (const store of stores.values()) {
        const hit = await store.match(request);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const network = vi.fn<(request: Request) => Promise<Response>>();
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    registration: { navigationPreload: { enable: vi.fn(async () => undefined) } },
    clients: { claim: vi.fn(async () => undefined) },
    skipWaiting: vi.fn(),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  };
  vm.runInNewContext(SOURCE, {
    self,
    caches,
    fetch: (input: Request | string) => network(typeof input === 'string' ? new Request(input) : input),
    URL,
    Request,
    Response,
    Promise,
    console,
  });

  async function lifecycle(type: 'install' | 'activate') {
    const pending: Promise<unknown>[] = [];
    listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => pending.push(p) });
    await Promise.all(pending);
  }

  /** Dispatches a fetch event; resolves to the worker's response, or null when it lets the browser handle it. */
  async function request(url: string, init: RequestInit & { mode?: RequestMode } = {}) {
    const { mode, ...rest } = init;
    const req = new Request(new URL(url, ORIGIN), rest);
    if (mode) Object.defineProperty(req, 'mode', { value: mode });
    const responded: { response?: Promise<Response> } = {};
    const pending: Promise<unknown>[] = [];
    listeners.get('fetch')!({
      request: req,
      preloadResponse: Promise.resolve(undefined),
      respondWith: (p: Promise<Response>) => {
        responded.response = Promise.resolve(p);
      },
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    });
    const response = responded.response ? await responded.response : null;
    await Promise.all(pending);
    return response;
  }

  return { lifecycle, request, network, stores, self };
}

describe('service worker', () => {
  let sw: ReturnType<typeof loadWorker>;

  beforeEach(async () => {
    sw = loadWorker();
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
  });

  it('serves pages from the network and falls back to the offline page without a connection', async () => {
    sw.network.mockResolvedValueOnce(new Response('live page'));
    const online = await sw.request('/cv-roast', { mode: 'navigate' });
    expect(await online!.text()).toBe('live page');

    sw.network.mockRejectedValueOnce(new TypeError('offline'));
    const offline = await sw.request('/cv-roast', { mode: 'navigate' });
    expect(await offline!.text()).toContain('/offline.html');
  });

  it('never stores pages, which can carry signed-in career data', async () => {
    sw.network.mockResolvedValue(new Response('signed-in page'));
    await sw.request('/profile', { mode: 'navigate' });

    sw.network.mockRejectedValueOnce(new TypeError('offline'));
    const offline = await sw.request('/profile', { mode: 'navigate' });
    expect(await offline!.text()).not.toContain('signed-in page');
  });

  it('answers repeat requests for hashed build assets from the cache, so relaunches skip the network', async () => {
    sw.network.mockResolvedValueOnce(new Response('chunk body'));
    const first = await sw.request('/_next/static/chunks/app-abc123.js');
    expect(await first!.text()).toBe('chunk body');

    const second = await sw.request('/_next/static/chunks/app-abc123.js');
    expect(await second!.text()).toBe('chunk body');
    expect(sw.network).toHaveBeenCalledTimes(1);
  });

  it('serves fonts and icons instantly from the cache but picks up a replaced file on the next visit', async () => {
    sw.network.mockResolvedValueOnce(new Response('old icon'));
    expect(await (await sw.request('/icons/icon-192.png'))!.text()).toBe('old icon');

    // The icon is replaced in place (same URL) by a deploy.
    sw.network.mockImplementation(async () => new Response('new icon'));
    expect(await (await sw.request('/icons/icon-192.png'))!.text()).toBe('old icon');
    expect(await (await sw.request('/icons/icon-192.png'))!.text()).toBe('new icon');
  });

  it('keeps serving a cached font when the network is gone', async () => {
    sw.network.mockResolvedValueOnce(new Response('font'));
    await sw.request('/fonts/Aspekta-400.ttf');
    sw.network.mockRejectedValue(new TypeError('offline'));
    expect(await (await sw.request('/fonts/Aspekta-400.ttf'))!.text()).toBe('font');
  });

  it('does not store partial (range) responses', async () => {
    sw.network.mockResolvedValueOnce(new Response('part', { status: 206 }));
    await sw.request('/_next/static/media/clip.mp4');
    sw.network.mockResolvedValueOnce(new Response('full'));
    expect(await (await sw.request('/_next/static/media/clip.mp4'))!.text()).toBe('full');
  });

  it('does not keep failed asset responses', async () => {
    sw.network.mockResolvedValueOnce(new Response('nope', { status: 404 }));
    await sw.request('/_next/static/chunks/missing.js');
    sw.network.mockResolvedValueOnce(new Response('recovered'));
    const retry = await sw.request('/_next/static/chunks/missing.js');
    expect(await retry!.text()).toBe('recovered');
  });

  it.each([
    ['an API route', '/api/cv-roast/export', {}],
    ['a cross-origin Convex call', 'https://cool-otter-456.convex.cloud/api/query', {}],
    ['a non-GET request', '/_next/static/chunks/app.js', { method: 'POST', body: 'x' }],
    ['the image optimizer', '/_next/image?url=%2Fimages%2Fhero.webp&w=640&q=75', {}],
  ])('leaves %s to the browser', async (_label, url, init) => {
    expect(await sw.request(url, init)).toBeNull();
    expect(sw.network).not.toHaveBeenCalled();
  });

  it('drops caches from older versions on activate', async () => {
    const stale = loadWorker();
    stale.stores.set('toptech-shell-v2', new FakeCache());
    await stale.lifecycle('install');
    await stale.lifecycle('activate');
    expect([...stale.stores.keys()]).not.toContain('toptech-shell-v2');
    expect(stale.stores.size).toBeGreaterThan(0);
  });

  it('turns on navigation preload so the page request starts while the worker boots', () => {
    expect(sw.self.registration.navigationPreload.enable).toHaveBeenCalled();
  });
});
