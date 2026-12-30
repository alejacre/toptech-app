import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Pinch-zoom intentionally left enabled (WCAG 1.4.4 / 1.4.10).
  viewportFit: 'cover',
  // The page background of each theme (`--background` in globals.css).
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbfaf8' },
    { media: '(prefers-color-scheme: dark)', color: '#1f2023' },
  ],
};

export const metadata: Metadata = {
  // Salaries and figures are not phone numbers; explicit tel:/mailto: links still work.
  formatDetection: { telephone: false, email: false, address: false, date: false },
  // Next emits `mobile-web-app-capable`; older iOS versions only read the Apple-prefixed name.
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
