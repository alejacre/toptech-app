/**
 * Rasterize the synthetic HTML sources into committed JPEG fixtures.
 *
 *   bun scripts/model-ab/images/render.ts
 *
 * The A/B harness needs images for the three vision paths, and no real CV or
 * LinkedIn screenshot may enter the repo. So the fixtures are GENERATED from
 * HTML that lives next to them: reviewable, regenerable, and obviously synthetic
 * (the avatar is an abstract shape, never a face).
 *
 * Encoding matches production: JPEG at quality 0.8, the same as
 * `canvas.toDataURL('image/jpeg', 0.8)` in src/lib/parsers/pdf-parser.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const SOURCE_DIR = path.join(process.cwd(), 'scripts', 'model-ab', 'images');
const OUT_DIR = path.join(process.cwd(), 'tests', 'fixtures', 'images');
const QUALITY = 80;

interface Shot {
  file: string;
  html: string;
  /** CSS selector to clip to, or the full page when omitted. */
  selector?: string;
  viewport: { width: number; height: number };
  /** Downscale + rotate slightly, to stand in for a phone photo of a printed CV. */
  scanned?: boolean;
}

const SHOTS: Shot[] = [
  { file: 'cv-page-1.jpg', html: 'synthetic-cv.html', viewport: { width: 794, height: 1123 } },
  { file: 'cv-scanned.jpg', html: 'synthetic-cv.html', viewport: { width: 794, height: 1123 }, scanned: true },
  {
    file: 'linkedin-header.jpg',
    html: 'synthetic-linkedin.html',
    selector: '#shot-header',
    viewport: { width: 1000, height: 900 },
  },
  {
    file: 'linkedin-experience.jpg',
    html: 'synthetic-linkedin.html',
    selector: '#shot-experience',
    viewport: { width: 1000, height: 900 },
  },
  {
    file: 'linkedin-skills.jpg',
    html: 'synthetic-linkedin.html',
    selector: '#shot-skills',
    viewport: { width: 1000, height: 900 },
  },
];

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const shot of SHOTS) {
      const page = await browser.newPage({
        viewport: shot.viewport,
        deviceScaleFactor: shot.scanned ? 0.7 : 1,
      });
      await page.goto(`file://${path.join(SOURCE_DIR, shot.html)}`);
      if (shot.scanned) {
        // A scan is never square to the page and never crisp.
        await page.addStyleTag({
          content: 'body { transform: rotate(-1.2deg); filter: grayscale(1) contrast(0.88) blur(0.35px); }',
        });
      }
      const target = shot.selector ? page.locator(shot.selector) : page;
      const buffer = await target.screenshot({ type: 'jpeg', quality: QUALITY });
      writeFileSync(path.join(OUT_DIR, shot.file), buffer);
      console.log(`${shot.file}: ${(buffer.length / 1024).toFixed(0)} KB`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
