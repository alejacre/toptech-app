// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { maskEmailAddresses, withoutEmailParams } from '@/lib/email/address-mask';

const LONG_LOCAL_PART = 'a'.repeat(70);

describe('maskEmailAddresses', () => {
  it.each([
    { name: 'an apostrophe', text: "o'brien@example.com", masked: '<masked>' },
    { name: 'an exclamation mark', text: 'ana!jobs@example.com', masked: '<masked>' },
    { name: 'every RFC 5322 atext symbol', text: "a!#$%&'*+/=?^_`{|}~-z@example.com", masked: '<masked>' },
    { name: 'a 70-character local part', text: `${LONG_LOCAL_PART}@example.com`, masked: '<masked>' },
    { name: 'non-ASCII letters (RFC 6531)', text: 'josé.pérez@example.es', masked: '<masked>' },
    { name: 'a local part ending in a dot', text: 'ana.@example.com', masked: '<masked>' },
    { name: 'a URL-encoded at-sign', text: 'ana%40example.com', masked: '<masked>' },
    { name: 'clicked text', text: "Write to o'brien@example.com today", masked: 'Write to <masked> today' },
    {
      name: 'a page URL with a raw exclamation mark',
      text: 'https://www.toptech.es/es?email=ana!jobs@example.com#form',
      masked: 'https://www.toptech.es/es?email=<masked>#form',
    },
    {
      name: 'two addresses in one URL',
      text: "https://www.toptech.es/es?to=ana%40example.com&cc=o'brien@example.com",
      masked: 'https://www.toptech.es/es?to=<masked>&cc=<masked>',
    },
    {
      name: 'a relative href in the autocapture chain',
      text: 'a:attr__href="/es/auth/signup?email=ana%2Bjobs%40example.com"nth-child="1"',
      masked: 'a:attr__href="/es/auth/signup?email=<masked>"nth-child="1"',
    },
  ])('masks an address with $name', ({ text, masked }) => {
    expect(maskEmailAddresses(text)).toBe(masked);
  });

  it.each([
    { name: 'a handle in text', text: 'Follow @toptech.es on Bluesky' },
    { name: 'a handle in a URL path', text: 'https://medium.com/@ana.writer' },
    { name: 'a CSS class chain', text: 'div.@container.flex:attr__class="@container flex"nth-child="1"' },
    { name: 'a CSS at-rule', text: '@media (min-width: 640px) { .grid { gap: 1rem } }' },
    { name: 'a package version', text: 'next@16.4.2 and @vercel/analytics@2.0.1' },
  ])('leaves $name untouched', ({ text }) => {
    expect(maskEmailAddresses(text)).toBe(text);
  });

  // Autocapture runs this on every click; an unbounded local part must not make it quadratic.
  it('stays fast on a long data URL next to an unrelated at-sign', () => {
    const chain = `img.@container:attr__src="data:image/png;base64,${'A'.repeat(200_000)}"`;
    expect(maskEmailAddresses(chain)).toBe(chain);
  });
});

describe('withoutEmailParams', () => {
  it.each([
    {
      name: 'an encoded address, keeping the campaign and fragment',
      url: 'https://www.toptech.es/es/auth/signup?utm_source=newsletter&email=ana%40example.com#form',
      cleaned: 'https://www.toptech.es/es/auth/signup?utm_source=newsletter#form',
    },
    {
      name: 'the only parameter',
      url: "https://www.toptech.es/es?email=o'brien@example.com",
      cleaned: 'https://www.toptech.es/es',
    },
    {
      name: 'a parameter named email in any case, even without a full address',
      url: 'https://www.toptech.es/es?EMAIL=ana&utm_source=newsletter',
      cleaned: 'https://www.toptech.es/es?utm_source=newsletter',
    },
    {
      name: 'a redirect whose address is in the nested path, not a nested parameter',
      url: 'https://www.toptech.es/es/auth/login?redirect=%2Fu%2Fana%2540example.com&from=admin',
      cleaned: 'https://www.toptech.es/es/auth/login?from=admin',
    },
  ])('drops $name', ({ url, cleaned }) => {
    expect(withoutEmailParams(url)).toBe(cleaned);
  });

  // The auth pages read `redirect` on the server and the client; the destination must survive.
  it.each([
    {
      name: 'the nested email parameter',
      url: 'https://www.toptech.es/auth/login?redirect=%2Fmock-interview%3Femail%3Dana%2540example.com',
      cleaned: 'https://www.toptech.es/auth/login?redirect=%2Fmock-interview',
    },
    {
      name: 'the nested email parameter, keeping its siblings and the outer parameters',
      url: 'https://www.toptech.es/fr/auth/signup?redirect=%2Ffr%2Fpricing%3Fplan%3Dpro%26email%3Dana%2540example.com&from=admin',
      cleaned: 'https://www.toptech.es/fr/auth/signup?redirect=%2Ffr%2Fpricing%3Fplan%3Dpro&from=admin',
    },
    {
      name: 'an email parameter nested two redirects deep',
      url: '/auth/signup?redirect=%2Fauth%2Flogin%3Fredirect%3D%252Fsalary%253Femail%253Dana%252540example.com',
      cleaned: '/auth/signup?redirect=%2Fauth%2Flogin%3Fredirect%3D%252Fsalary',
    },
  ])('strips only $name from a redirect target', ({ url, cleaned }) => {
    expect(withoutEmailParams(url)).toBe(cleaned);
  });

  it('returns a URL without addresses byte for byte', () => {
    const url = 'https://www.toptech.es/es/precios?plan=pro&utm_campaign=oto%C3%B1o+2026#faq';
    expect(withoutEmailParams(url)).toBe(url);
  });
});
