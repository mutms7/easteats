import type { MetadataRoute } from 'next';
// Public pages can be crawled and previewed; the API, sign-in routes and password reset stay out of search results.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/auth/', '/reset-password'] }, sitemap: 'https://easteats.vercel.app/sitemap.xml' };
}
