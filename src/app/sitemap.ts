import type { MetadataRoute } from 'next';
const SITE_URL = 'https://easteats.vercel.app';
export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/about', '/questions', '/privacy'].map(path => ({ url: `${SITE_URL}${path}`, changeFrequency: 'weekly', priority: path === '/' ? 1 : 0.5 }));
}
