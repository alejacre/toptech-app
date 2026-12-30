import 'server-only';

import path from 'node:path';

const PDF_PUBLIC_ROOT = path.join(process.cwd(), 'public');

export function getPdfPublicAssetPath(...segments: string[]): string {
  return path.join(PDF_PUBLIC_ROOT, ...segments);
}

export const PDF_LOGO_PATH = getPdfPublicAssetPath('images', 'toptechlogo.png');
