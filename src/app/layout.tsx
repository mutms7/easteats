import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
const jakarta = localFont({ src: '../../public/fonts/plus-jakarta-sans-latin.woff2', variable: '--font-ui', weight: '400 800', display: 'swap' });
// Link previews (LinkedIn, iMessage, Slack, X) need absolute URLs, so they're built from the production address.
// The share card is 1200x630 (1.91:1), the size LinkedIn and X both crop to. Its source is docs/share-card.html.
const SITE_URL = 'https://easteats.vercel.app';
const SHARE_TITLE = 'East Eats | Find East Asian food you’ll actually love';
const SHARE_DESCRIPTION = 'Tell East Eats a restaurant you already love, and it ranks nearby East Asian and fusion spots by what reviews say about the food, not the star rating.';
const SHARE_IMAGE = { url: '/og/east-eats-share.jpg', width: 1200, height: 630, type: 'image/jpeg', alt: 'A plate of glazed fried chicken next to the East Eats logo and the line: Find East Asian food you’ll actually love.' };
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'East Eats | Find your kind of good',
  description: 'Find East Asian food and fusion spots that fit your tastes.',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'East Eats' },
  icons: { icon: '/icon.svg', apple: '/apple-touch-icon.png' },
  openGraph: { type: 'website', siteName: 'East Eats', locale: 'en_CA', title: SHARE_TITLE, description: SHARE_DESCRIPTION, images: [SHARE_IMAGE] },
  twitter: { card: 'summary_large_image', title: SHARE_TITLE, description: SHARE_DESCRIPTION, images: [SHARE_IMAGE] },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#E12D12' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en" className={jakarta.variable}><body>{children}</body></html>; }
