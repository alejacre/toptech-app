// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isCrawlerUserAgent } from '@/lib/utils/crawler-user-agent';

describe('isCrawlerUserAgent', () => {
  it('matches the crawlers that have produced production error reports', () => {
    expect(
      isCrawlerUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
      ),
    ).toBe(true);
    expect(isCrawlerUserAgent('facebookexternalhit/1.1')).toBe(true);
    expect(isCrawlerUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
    expect(isCrawlerUserAgent('Mozilla/5.0 HeadlessChrome/120.0')).toBe(true);
    expect(isCrawlerUserAgent('curl/8.4.0')).toBe(true);
  });

  it('keeps real browsers', () => {
    expect(
      isCrawlerUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36',
      ),
    ).toBe(false);
    expect(
      isCrawlerUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7.5 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
    expect(
      isCrawlerUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:152.0) Gecko/20100101 Firefox/152.0'),
    ).toBe(false);
    expect(isCrawlerUserAgent(null)).toBe(false);
  });
});

describe('isCrawlerUserAgent edge cases', () => {
  it('does not treat a phone brand containing "bot" as a crawler', () => {
    expect(
      isCrawlerUserAgent(
        'Mozilla/5.0 (Linux; Android 13; CUBOT NOTE 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
      ),
    ).toBe(false);
  });
  it('matches bots by their UA terminator', () => {
    expect(isCrawlerUserAgent('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)')).toBe(true);
    expect(isCrawlerUserAgent('Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)')).toBe(true);
    expect(isCrawlerUserAgent('Twitterbot/1.0')).toBe(true);
  });
});
