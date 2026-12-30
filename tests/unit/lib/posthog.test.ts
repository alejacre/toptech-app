import type { BeforeSendFn, CaptureResult } from 'posthog-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

const posthog = vi.hoisted(() => ({
  init: vi.fn(),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  reset: vi.fn(),
  has_opted_out_capturing: vi.fn(() => false),
  capture: vi.fn(),
}));
vi.mock('posthog-js', () => ({ default: posthog }));

/** A fresh module (its `initialized` flag is module state), initialized with a placeholder key. */
async function loadPostHog() {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_placeholder');
  const lib = await import('@/lib/posthog');
  lib.initPostHog();
  return lib;
}

/** What PostHog would send: the event run through the configured hooks, or untouched without any. */
function sendThroughConfig(event: CaptureResult): CaptureResult | null {
  const hooks = posthog.init.mock.calls[0][1].before_send as BeforeSendFn | BeforeSendFn[] | undefined;
  return [hooks ?? []].flat().reduce<CaptureResult | null>((current, hook) => hook(current), event);
}

describe('initPostHog', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // A backstop for URLs we do not build (an inbound ?email= link) and for clicked links
  // and text in autocapture's flat properties. Nested
  // payloads such as $snapshot_data, $heatmap_data and legacy $elements are not masked.
  it('masks email addresses in top-level properties, $set and $set_once strings', async () => {
    await loadPostHog();

    const sent = sendThroughConfig({
      uuid: 'event-1',
      event: '$autocapture',
      properties: {
        token: 'phc_placeholder',
        $current_url: 'https://www.toptech.es/es/auth/signup?utm_source=newsletter&email=ana.placeholder%40example.com',
        $referrer: 'https://www.toptech.es/es/auth/login?redirect=%2Fsignup%3Femail%3Dana%2540example.com',
        $pathname: '/es/auth/signup',
        $external_click_url: 'https://buy.stripe.com/test_link?prefilled_email=ana%2Bjobs%40example.com',
        $elements_chain: 'a:attr__href="https://buy.stripe.com/test_link?prefilled_email=ana%2Bjobs%40example.com"',
        $el_text: 'Select Ana@Example.com',
        $screen_width: 390,
      },
      $set_once: { $initial_current_url: 'https://www.toptech.es/?email=ana@example.com' },
    });

    expect(JSON.stringify(sent)).not.toMatch(/example\.com/i);
    expect(sent?.properties).toEqual({
      token: 'phc_placeholder',
      // URLs lose their email parameters, a nested redirect target keeps its path.
      $current_url: 'https://www.toptech.es/es/auth/signup?utm_source=newsletter',
      $referrer: 'https://www.toptech.es/es/auth/login?redirect=%2Fsignup',
      $pathname: '/es/auth/signup',
      // A link out of the site loses its href (see the href test below).
      $elements_chain: 'a:',
      $el_text: 'Select <masked>',
      $screen_width: 390,
    });
    expect(sent?.$set_once).toEqual({ $initial_current_url: 'https://www.toptech.es/' });
  });

  it('announces once that PostHog started', async () => {
    const ready = vi.fn();
    window.addEventListener('posthog-ready', ready);
    const { initPostHog } = await loadPostHog();
    initPostHog();
    window.removeEventListener('posthog-ready', ready);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('records clicks without element text or attributes', async () => {
    await loadPostHog();
    expect(posthog.init.mock.calls[0][1]).toMatchObject({
      autocapture: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
    });
  });

  it('drops ?role= and ?token= from URLs and hrefs, and links out of the site', async () => {
    await loadPostHog();
    const external = 'https://careers.example.org/jobs/42?ref=toptech';

    const sent = sendThroughConfig({
      uuid: 'event-2',
      event: '$autocapture',
      properties: {
        $current_url: 'https://www.toptech.es/es/salary?role=Head%20of%20Data&days=7',
        $referrer: 'https://www.toptech.es/es/unsubscribe?token=tok_placeholder',
        $elements_chain: 'a:attr__href="/es/salary?role=Head%20of%20Data"nth-child="1";div:nth-child="2"',
        $elements: [{ tag_name: 'a', attr__href: external }, { tag_name: 'div' }],
        $external_click_url: external,
      },
      $set_once: { $initial_referrer: 'https://www.toptech.es/es/newsletter/confirm?token=tok_placeholder' },
    });

    expect(JSON.stringify(sent)).not.toMatch(/Head%20of%20Data|tok_placeholder|careers\.example\.org/);
    expect(sent?.properties).toEqual({
      $current_url: 'https://www.toptech.es/es/salary?days=7',
      $referrer: 'https://www.toptech.es/es/unsubscribe',
      $elements_chain: 'a:attr__href="/es/salary"nth-child="1";div:nth-child="2"',
      $elements: [{ tag_name: 'a' }, { tag_name: 'div' }],
    });
    expect(sent?.$set_once).toEqual({ $initial_referrer: 'https://www.toptech.es/es/newsletter/confirm' });
  });

  it("cleans both hrefs in posthog-js's own $elements_chain for a real click", async () => {
    await loadPostHog();
    const { autocapturePropertiesForElement } = await vi.importActual<typeof import('posthog-js/lib/src/autocapture')>(
      'posthog-js/lib/src/autocapture',
    );
    const { mask_all_text, mask_all_element_attributes } = posthog.init.mock.calls[0][1];
    document.body.innerHTML = `
      <nav>
        <a id="out" href="https://careers.example.org/jobs/42?token=tok_placeholder&role=CTO">Apply</a>
        <a id="in" href="/es/salary?role=Head%20of%20Data&days=7">Salary</a>
      </nav>`;
    const click = (id: string) =>
      autocapturePropertiesForElement(document.getElementById(id)!, {
        e: new MouseEvent('click'),
        maskAllElementAttributes: mask_all_element_attributes,
        maskAllText: mask_all_text,
        elementsChainAsString: true,
        disableCaptureUrlHashes: false,
      }).props;

    const outProps = click('out');
    const inProps = click('in');
    // The real chain repeats the href as `href=` and `attr__href=`.
    expect(outProps.$elements_chain).toMatch(/(^|[:"])href="https:\/\/careers/);
    expect(outProps.$elements_chain).toContain('attr__href="https://careers');

    const sentOut = sendThroughConfig({ uuid: 'e-out', event: '$autocapture', properties: outProps });
    const sentIn = sendThroughConfig({ uuid: 'e-in', event: '$autocapture', properties: inProps });
    expect(JSON.stringify(sentOut)).not.toMatch(/careers|tok_placeholder|CTO/);
    expect(JSON.stringify(sentIn)).not.toMatch(/Head%20of%20Data|Salary/);
    expect(sentIn?.properties.$elements_chain).toContain('attr__href="/es/salary?days=7"');
    expect(sentIn?.properties.$elements_chain).toMatch(/(^|[:"])href="\/es\/salary\?days=7"/);
    document.body.innerHTML = '';
  });

  it('deletes PostHog persistence and identity when consent is withdrawn', async () => {
    const { setOptIn } = await loadPostHog();
    expect(posthog.init.mock.calls[0][1]).toMatchObject({ opt_out_persistence_by_default: true });

    posthog.reset.mockClear();
    posthog.opt_out_capturing.mockClear();
    setOptIn(false);

    expect(posthog.reset).toHaveBeenCalledTimes(1);
    expect(posthog.opt_out_capturing).toHaveBeenCalledTimes(1);
    // reset() clears the stored consent too, so the opt-out must come last.
    expect(posthog.reset.mock.invocationCallOrder[0]).toBeLessThan(
      posthog.opt_out_capturing.mock.invocationCallOrder[0],
    );
  });

  it('reports and sends nothing once the visitor opted out', async () => {
    const { capture, isCapturing } = await loadPostHog();
    posthog.has_opted_out_capturing.mockReturnValueOnce(true).mockReturnValueOnce(true);

    expect(isCapturing()).toBe(false);
    capture('feature_used');
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(isCapturing()).toBe(true);
  });
});
