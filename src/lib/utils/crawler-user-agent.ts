/**
 * Crawlers and link-preview fetchers render the app without a real browser
 * (no WebSocket, no viewport, stale bundles) and their failures are not user
 * failures. Matched against the UA the client reported, falling back to the
 * request header when the client sent no browser info.
 */
// `bot` is matched by its terminator (`Googlebot/2.1`, `AhrefsBot)`, `bingbot;`)
// rather than as a word, since real UAs never write it that way but a phone brand
// like "CUBOT NOTE" does contain the bare word.
const CRAWLER_PATTERN =
  /bot(?:\/|\)|;|,|$)|crawler|spider|slurp|webindexer|facebookexternalhit|facebookcatalog|meta-externalagent|whatsapp|pinterest|embedly|quora link preview|headlesschrome|phantomjs|lighthouse|pagespeed|gtmetrix|ahrefs|semrush|petalbot|bytespider|bingpreview|yandex|baiduspider|\bcurl\/|\bwget\/|python-requests|go-http-client|okhttp|axios\/|node-fetch/i;

export function isCrawlerUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return CRAWLER_PATTERN.test(userAgent);
}
