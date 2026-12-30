// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { stripHtml } from '@/lib/utils/extract-job';
import { isSafeUrl } from '@/lib/server/public-address';

describe('stripHtml', () => {
  it('removes HTML tags', () => {
    expect(stripHtml('<p>Hello <b>world</b></p>')).toBe('Hello world');
  });

  it('removes script blocks', () => {
    expect(stripHtml('<script>alert("xss")</script>Hello')).toBe('Hello');
  });

  it('removes style blocks', () => {
    expect(stripHtml('<style>.red { color: red }</style>Content')).toBe('Content');
  });

  it('decodes common HTML entities', () => {
    expect(stripHtml('&amp; &lt; &gt; &quot; &#39; &nbsp;')).toBe('& < > " \'');
  });

  it('decodes numeric HTML entities', () => {
    expect(stripHtml('&#65;&#66;&#67;')).toBe('ABC');
  });

  it('collapses whitespace', () => {
    expect(stripHtml('Hello    \n\n   world')).toBe('Hello world');
  });

  it('returns empty string for empty input', () => {
    expect(stripHtml('')).toBe('');
  });

  it('handles nested script tags', () => {
    expect(stripHtml('<script>var x = "<script>";</script>Clean')).toBe('Clean');
  });

  it('handles real-world HTML snippet', () => {
    const html = `
      <div class="job-description">
        <h2>Senior Engineer</h2>
        <p>We&apos;re looking for a <strong>senior</strong> engineer.</p>
        <script>trackPageView();</script>
      </div>
    `;
    const result = stripHtml(html);
    expect(result).toContain('Senior Engineer');
    expect(result).toContain('senior');
    expect(result).not.toContain('trackPageView');
    expect(result).not.toContain('<');
  });
});

describe('isSafeUrl', () => {
  it('accepts valid HTTPS URLs', () => {
    expect(isSafeUrl('https://www.linkedin.com/jobs/123')).toBe(true);
    expect(isSafeUrl('https://example.com/path?q=1')).toBe(true);
  });

  it('rejects HTTP URLs', () => {
    expect(isSafeUrl('http://example.com')).toBe(false);
  });

  it('rejects invalid URLs', () => {
    expect(isSafeUrl('not-a-url')).toBe(false);
    expect(isSafeUrl('')).toBe(false);
  });

  it('rejects localhost', () => {
    expect(isSafeUrl('https://localhost/api')).toBe(false);
    expect(isSafeUrl('https://localhost:3000')).toBe(false);
  });

  it('rejects private IP 127.x.x.x', () => {
    expect(isSafeUrl('https://127.0.0.1')).toBe(false);
    expect(isSafeUrl('https://127.0.0.1:8080/path')).toBe(false);
  });

  it('rejects private IP 10.x.x.x', () => {
    expect(isSafeUrl('https://10.0.0.1')).toBe(false);
  });

  it('rejects private IP 192.168.x.x', () => {
    expect(isSafeUrl('https://192.168.1.1')).toBe(false);
  });

  it('rejects private IP 172.16-31.x.x', () => {
    expect(isSafeUrl('https://172.16.0.1')).toBe(false);
    expect(isSafeUrl('https://172.31.255.255')).toBe(false);
  });

  it('rejects IPv6 loopback', () => {
    expect(isSafeUrl('https://[::1]')).toBe(false);
  });

  it('rejects IPv6 private/link-local ranges (brackets stripped before matching)', () => {
    expect(isSafeUrl('https://[fd00::1]')).toBe(false); // unique-local
    expect(isSafeUrl('https://[fc00::1234]')).toBe(false); // unique-local
    expect(isSafeUrl('https://[fe80::1]')).toBe(false); // link-local
    expect(isSafeUrl('https://[::ffff:127.0.0.1]')).toBe(false); // IPv4-mapped loopback (has dots)
  });

  it('rejects any other IPv6 literal (only dotted DNS hosts allowed)', () => {
    expect(isSafeUrl('https://[2001:db8::1]')).toBe(false);
  });

  it('rejects 0.0.0.0', () => {
    expect(isSafeUrl('https://0.0.0.0')).toBe(false);
  });

  it('rejects 169.254.x.x (link-local)', () => {
    expect(isSafeUrl('https://169.254.1.1')).toBe(false);
  });

  it('rejects FTP protocol', () => {
    expect(isSafeUrl('ftp://example.com/file')).toBe(false);
  });

  it('rejects javascript protocol', () => {
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
  });
});
