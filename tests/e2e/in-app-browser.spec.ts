import { test, expect } from '@playwright/test';

// Links shared on LinkedIn open in its built-in browser, where Google refuses to sign anyone in.
const LINKEDIN_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.31.1';

test.describe('inside LinkedIn’s built-in browser', () => {
  test.use({ userAgent: LINKEDIN_IPHONE, viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  test('points people to their real browser and opens email sign-up instead of a dead-end Google button @smoke', async ({ page }) => {
    await page.goto('/');
    const notice = page.getByRole('note');
    await expect(notice).toContainText('You’re in LinkedIn’s built-in browser.');
    await expect(notice).toContainText('open East Eats in Safari or Chrome, or sign up with email below');
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    await notice.getByRole('button', { name: 'Copy link' }).click();
    await expect(notice.getByRole('status')).toHaveText('Link copied. Paste it into your browser.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL('/', page.url()).href);
  });
});

test('ordinary browsers keep Google sign-in and show no notice @smoke', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toBeVisible();
  await expect(page.getByRole('note')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign up with email' })).toBeVisible();
});

test('the page carries a full link preview for LinkedIn and other sites', async ({ page, request }) => {
  await page.goto('/');
  const meta = (selector: string) => page.locator(selector).getAttribute('content');
  expect(await meta('meta[property="og:title"]')).toContain('East Eats');
  expect(await meta('meta[property="og:image"]')).toBe('https://easteats.vercel.app/og/east-eats-share.jpg');
  expect(await meta('meta[property="og:image:width"]')).toBe('1200');
  expect(await meta('meta[property="og:image:height"]')).toBe('630');
  expect(await meta('meta[name="twitter:card"]')).toBe('summary_large_image');
  const image = await request.get('/og/east-eats-share.jpg');
  expect(image.status()).toBe(200); expect(image.headers()['content-type']).toBe('image/jpeg');
  expect((await request.get('/robots.txt')).status()).toBe(200);
});
