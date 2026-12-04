import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { fixtureAnswers, fixtureHome, fixtureProfile, searchFixtures } from './search-fixtures';

// The first search needs no account. Guests are Supabase anonymous users; these tests drive the real
// /auth routes against tests/e2e/fake-supabase.mjs with anonymous sign-ins switched on.
const FAKE = 'http://127.0.0.1:3198';
let counter = 0;
const freshEmail = () => `guest-${Date.now()}-${counter++}@example.invalid`;
const PASSWORD = 'guest test password';
const currentUser = (page: Page) => page.evaluate(async () => (await (await fetch('/api/session')).json()).user as { id: string; email: string; guest: boolean } | null);
const calls = async (request: APIRequestContext) => await (await request.get(`${FAKE}/__calls`)).json() as { type: string; name?: string; id?: string; body?: Record<string, string> }[];
async function lastLink(request: APIRequestContext, email: string) {
  let link = '';
  await expect.poll(async () => (link = ((await (await request.get(`${FAKE}/__mail?email=${encodeURIComponent(email)}`)).json()) as { type: string; link: string }[]).filter(m => m.type === 'signup').at(-1)?.link ?? '')).not.toBe('');
  return link;
}
async function startAsGuest(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try it now', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Where should we look near home?' })).toBeVisible();
  const user = await currentUser(page);
  expect(user?.guest).toBe(true);
  return user!;
}

test.describe('with guest mode on', () => {
  test.beforeEach(async ({ request }) => { await request.post(`${FAKE}/__settings`, { data: { anonymous: true } }); });
  test.afterEach(async ({ request }) => { await request.post(`${FAKE}/__settings`, { data: { anonymous: false } }); });

  test('anyone can start without an account, and closing the tab keeps their visit @smoke', async ({ page, context }) => {
    await page.goto('/');
    // The first screen is one way in, with no sign-in buttons or forms.
    await expect(page.getByRole('button', { name: 'Try it now', exact: true })).toBeVisible();
    await expect(page.getByText('No account needed.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue with Google', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in with email', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0);
    const guest = await startAsGuest(page);
    await expect(page.getByRole('button', { name: 'Save my list', exact: true })).toBeVisible();
    await page.close();
    const again = await context.newPage();
    await again.goto('/');
    await expect(again.getByRole('heading', { name: 'Where should we look near home?' })).toBeVisible();
    expect((await currentUser(again))?.id).toBe(guest.id);
  });

  test('a guest who makes an account by email keeps everything, and the guest is removed @smoke', async ({ page, request }) => {
    const guest = await startAsGuest(page);
    await page.getByRole('button', { name: 'Save my list', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Make a free account' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign up with email', exact: true }).click();
    const email = freshEmail();
    await page.getByLabel('Name').fill('Guest Diner');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.getByText('we sent a confirmation link there')).toBeVisible();
    // Until they confirm, they're still the same guest.
    expect((await currentUser(page))?.id).toBe(guest.id);
    await page.goto(await lastLink(request, email));
    await expect(page.getByRole('status').filter({ hasText: 'came with you' })).toBeVisible();
    const account = await currentUser(page);
    expect(account).toMatchObject({ email, guest: false });
    const log = await calls(request);
    expect(log).toContainEqual({ type: 'rpc', name: 'adopt_guest', body: { p_guest: guest.id, p_user: account!.id } });
    expect(log).toContainEqual({ type: 'delete-user', id: guest.id });
    // Once the guest has moved, loading the app again doesn't try to move anything.
    const moves = (await calls(request)).filter(call => call.name === 'adopt_guest').length;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Where should we look near home?' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'came with you' })).toHaveCount(0);
    expect((await calls(request)).filter(call => call.name === 'adopt_guest')).toHaveLength(moves);
  });

  test('a guest who signs in to an existing account brings their visit into it', async ({ page, browser, request }) => {
    // An existing, confirmed account made in another browser.
    const other = await browser.newPage();
    const email = freshEmail();
    await other.goto('/');
    await other.evaluate(async ([email, password]) => { await fetch('/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Existing Diner', email, password, next: '/' }) }); }, [email, PASSWORD]);
    await other.goto(await lastLink(request, email));
    const existing = await currentUser(other); await other.close();

    const guest = await startAsGuest(page);
    await page.getByRole('button', { name: 'Save my list', exact: true }).click();
    await page.getByRole('button', { name: 'Sign up with email', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.locator('.email-submit').click();
    await expect(page.getByRole('status').filter({ hasText: 'came with you' })).toBeVisible();
    expect((await currentUser(page))?.id).toBe(existing!.id);
    expect(await calls(request)).toContainEqual({ type: 'rpc', name: 'adopt_guest', body: { p_guest: guest.id, p_user: existing!.id } });
  });

  test('returning people can still sign in from the header link', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Try it now', exact: true })).toBeVisible();
    await page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Sign in to your account')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(page.getByLabel('Email', { exact: true })).toBeFocused();
    await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
  });

  test('Home shows the home screen without signing out, and Back to my list returns to the same step', async ({ page }) => {
    const guest = await startAsGuest(page);
    await page.getByRole('banner').getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('region', { name: 'East Eats promo video' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try it now', exact: true })).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('button', { name: 'Home', exact: true })).toHaveCount(0);
    expect((await currentUser(page))?.id).toBe(guest.id);
    await page.reload();
    await page.getByRole('banner').getByRole('button', { name: 'Home', exact: true }).click();
    // Every way back from the home screen agrees: the main button, the demo's button and the logo.
    await expect(page.locator('.hd-account-cta')).toHaveText('Back to my list');
    await page.getByRole('button', { name: 'Back to my list', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Where should we look near home?' })).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: 'Home', exact: true }).click();
    await page.getByRole('link', { name: 'East Eats, back to my list', exact: true }).click();
    // Mid-questions, the logo returns to the same question instead of an empty Explore.
    await expect(page.getByRole('heading', { name: 'Where should we look near home?' })).toBeVisible();
    expect((await currentUser(page))?.id).toBe(guest.id);
  });

  test('a guest can erase everything, and starts fresh afterwards', async ({ page, request }) => {
    const guest = await startAsGuest(page);
    await page.getByRole('button', { name: 'Save my list', exact: true }).click();
    await page.getByRole('button', { name: 'Erase my guest data', exact: true }).click();
    await page.getByRole('button', { name: 'Erase everything', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Try it now', exact: true })).toBeVisible();
    expect(await currentUser(page)).toBeNull();
    expect(await calls(request)).toContainEqual({ type: 'delete-user', id: guest.id });
  });
});

// The save prompt and the device copy, with search results from fixtures.
async function guestFixtures(page: Page) {
  const state = await searchFixtures(page, []);
  const session = { mode: 'guest' as 'guest' | 'signed-out' | 'restored' };
  await page.route('**/api/session', route => {
    const providers = { google: true, email: true, guest: true };
    if (session.mode === 'signed-out') return route.fulfill({ json: { user: null, configured: true, providers, demo: false, dataMode: 'live', profile: null, answers: null } });
    const ready = session.mode === 'guest' || state.tastes.length > 0;
    return route.fulfill({ json: { user: { id: session.mode === 'guest' ? 'fixture-guest' : 'fixture-guest-2', guest: true }, configured: true, providers, demo: false, dataMode: 'live', profile: ready ? fixtureProfile : null, answers: ready ? fixtureAnswers : null, homeAddress: fixtureHome, tutorialCompleted: true } });
  });
  await page.route('**/auth/guest', route => { session.mode = 'restored'; return route.fulfill({ json: { status: 'guest' } }); });
  return { state, session };
}

test('once a guest’s first search finishes, they’re asked once whether to keep it @smoke', async ({ page }) => {
  await guestFixtures(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start search', exact: true }).click();
  const prompt = page.getByRole('dialog', { name: 'Save this search for next time?' });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('your list, tastes and likes come with you');
  await expect(prompt.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', '/auth/login');
  await expect(prompt.getByRole('button', { name: 'Sign up with email' })).toBeVisible();
  await prompt.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await expect(page.locator('.restaurant-card')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.restaurant-card')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a guest whose session was lost can reopen their last list from this device', async ({ page }) => {
  const { state, session } = await guestFixtures(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start search', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click();
  await expect(page.locator('.restaurant-card')).toHaveCount(1);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('east-eats:device:v1') ?? 'null'));
  expect(saved).toMatchObject({ v: 1, guest: true, search: { title: 'Fixture nearby search' }, answers: { favorites: [{ name: 'Fixture favorite' }] } });

  session.mode = 'signed-out';
  await page.reload();
  const welcome = page.getByRole('region', { name: 'Welcome back.' });
  await expect(welcome).toContainText('Fixture nearby search');
  await welcome.getByRole('button', { name: 'Open my last list' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'last list from this device' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fixture Noodle House', exact: true })).toBeVisible();
  expect(state.tastes).toEqual([fixtureAnswers]);
  expect(state.discover).toHaveLength(1);
});

test('signing out of an account removes the copy kept on this device', async ({ page }) => {
  await searchFixtures(page);
  // Like the real server, the session reads as signed out once the sign-out has gone through; otherwise the app
  // would load the account straight back and save its list again.
  await page.route('**/auth/logout', async route => {
    await page.route('**/api/session', session => session.fulfill({ json: { user: null, configured: true, providers: { google: true, email: true }, demo: false, dataMode: 'live', profile: null, answers: null } }));
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  await expect(page.locator('.restaurant-card')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('east-eats:device:v1'))).not.toBeNull();
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Try it now', exact: true }).or(page.getByRole('link', { name: 'Continue with Google', exact: true }))).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('east-eats:device:v1'))).toBeNull();
});
