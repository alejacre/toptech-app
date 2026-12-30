// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PUBLIC = path.resolve(__dirname, '../../../public');
const manifest = JSON.parse(readFileSync(path.join(PUBLIC, 'manifest.json'), 'utf8')) as {
  scope?: string;
  start_url: string;
  display: string;
  orientation?: string;
  icons: { src: string; sizes: string; purpose: string }[];
  shortcuts?: { name: string; url: string; icons?: { src: string }[] }[];
};

/** Width and height from the PNG IHDR chunk. */
function pngSize(file: string): string {
  const bytes = readFileSync(path.join(PUBLIC, file));
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe('web app manifest', () => {
  it('installs as a standalone app scoped to the whole site', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.scope).toBe('/');
    expect(manifest.start_url).toBe('/');
  });

  it('does not lock tablets and foldables to portrait', () => {
    expect(manifest.orientation ?? 'any').toBe('any');
  });

  it('declares every icon at the size the file really has', () => {
    for (const icon of manifest.icons) {
      expect(existsSync(path.join(PUBLIC, icon.src)), icon.src).toBe(true);
      expect(pngSize(icon.src), icon.src).toBe(icon.sizes);
    }
  });

  it('ships a dedicated maskable icon instead of cropping the regular one', () => {
    const maskable = manifest.icons.filter((icon) => icon.purpose.includes('maskable'));
    const regular = new Set(manifest.icons.filter((icon) => icon.purpose.includes('any')).map((icon) => icon.src));
    expect(maskable.length).toBeGreaterThan(0);
    for (const icon of maskable) expect(regular.has(icon.src), icon.src).toBe(false);
  });

  it('keeps home-screen icons opaque, since iOS paints transparent pixels black behind a black logo', () => {
    // PNG colour types 4 and 6 carry an alpha channel (IHDR byte 25).
    const colourType = (file: string) => readFileSync(path.join(PUBLIC, file))[25];
    const maskable = manifest.icons.filter((icon) => icon.purpose.includes('maskable')).map((icon) => icon.src);
    for (const file of ['/icons/apple-touch-icon.png', ...maskable]) {
      expect(pngSize(file), file).toBe(file.includes('apple') ? '180x180' : '512x512');
      expect([4, 6], file).not.toContain(colourType(file));
    }
  });

  it('offers shortcuts to CV Roast and Mock Interview from the home-screen icon', () => {
    const urls = (manifest.shortcuts ?? []).map((shortcut) => shortcut.url);
    expect(urls).toEqual(expect.arrayContaining(['/cv-roast', '/mock-interview']));
    for (const shortcut of manifest.shortcuts ?? []) {
      for (const icon of shortcut.icons ?? []) expect(existsSync(path.join(PUBLIC, icon.src)), icon.src).toBe(true);
    }
  });
});
