import { expect, test, type Page } from '@playwright/test';
import { fixtureAnswers, fixtureHome, fixturePlace, fixtureProfile, searchFixtures } from './search-fixtures';
import { goToQuizStep } from './quiz-helpers';

async function guidedFixtures(page: Page, completed = true) {
  const state = await searchFixtures(page, [], completed);
  state.home = null;
  let dismissed = false;
  await page.route('**/api/session', route => route.fulfill({ json: {
    user: { id: 'guided-user' }, profile: state.ready ? fixtureProfile : null,
    answers: fixtureAnswers, homeAddress: state.home, tutorialCompleted: dismissed,
    dataMode: 'live', configured: true,
  } }));
  await page.route('**/api/tutorial', route => { dismissed = true; return route.fulfill({ json: { completed: true } }); });
  return { state, dismissed: () => dismissed };
}

test('tutorial waits until the questionnaire and profile confirmation are finished', async ({ page }) => {
  await guidedFixtures(page, false);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Where should we look near home?' })).toBeVisible();
  await expect(page.locator('.tutorial-coach')).toHaveCount(0);
  await goToQuizStep(page, 3);
  await page.getByRole('button', { name: 'Find my next meal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Here’s what we’re hearing.' })).toBeVisible();
  await expect(page.locator('.tutorial-coach')).toHaveCount(0);
  await page.getByRole('button', { name: 'Let’s find somewhere', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Choose where to eat' })).toBeVisible();
});

for (const width of [375, 1440]) {
  test(`guide waits for actual inputs and search actions at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    const fixture = await guidedFixtures(page);
    let finishSearch: (() => void) | undefined;
    await page.route('**/api/discover', async route => {
      fixture.state.discover.push(route.request().postDataJSON());
      await new Promise<void>(resolve => { finishSearch = resolve; });
      await route.fulfill({ json: { items: [fixturePlace()], job: null, refreshing: false, searchPhase: 'complete', profileVersion: 1, dataMode: 'live' } });
    });
    const saves: string[] = [];
    await page.route('**/api/saved/*', route => { saves.push(`${route.request().method()} ${decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!)}`); return route.fulfill({ json: {} }); });
    await page.goto('/');
    const guide = page.locator('.tutorial-coach');
    await expect(guide).toHaveAttribute('data-step', '0');
    // The whole tutorial is framed as a demo, so its first search isn't mistaken for a normal one.
    await expect(page.locator('.demo-frame')).toBeVisible();
    await expect(page.locator('.demo-badge')).toContainText('Demo');
    await expect(guide).toContainText('Demo · 1 of 8');
    await expect(guide.getByRole('button', { name: 'Skip tutorial' })).toHaveCount(0);
    const skip = page.getByRole('button', { name: 'Skip tutorial', exact: true });
    await expect(skip).toHaveCSS('position', 'fixed');
    const skipBox = await skip.boundingBox();
    expect(skipBox!.x).toBe(16);
    await expect(page.locator('.tutorial-click-cue')).toHaveCSS('pointer-events', 'none');
    await expect(page.getByRole('button', { name: 'Use this area' })).toBeDisabled();
    await expect(page.locator('.search-composer .location-search')).toHaveClass(/tutorial-target/);
    await page.getByRole('combobox', { name: 'Address or area' }).fill('Waterloo');
    await page.getByRole('option', { name: fixtureHome.label }).click();
    await page.getByRole('button', { name: 'Use this area' }).click();
    await expect(page.getByRole('button', { name: 'Use this craving' })).toBeDisabled();
    await page.getByRole('textbox', { name: /What are you craving/ }).fill('noodles');
    await expect(guide).toHaveAttribute('data-step', '1');
    await page.getByRole('button', { name: 'Use this craving' }).click();
    await expect(page.locator('.search-composer .filters')).toHaveClass(/tutorial-target/);
    await expect(guide).toBeInViewport();
    const targetBox = await page.locator('.search-composer .filters').boundingBox();
    const guideBox = await guide.boundingBox();
    expect(targetBox && guideBox && (guideBox.x >= targetBox.x + targetBox.width || guideBox.y >= targetBox.y + targetBox.height || guideBox.y + guideBox.height <= targetBox.y)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`guided-filters-${width}.png`) });
    await page.getByRole('button', { name: 'Keep these filters' }).click();
    await expect(guide).toContainText('Your first search may take up to a minute, flavor awaits!');
    const cueBox = await page.locator('.tutorial-click-cue').boundingBox();
    const startBox = await page.getByRole('button', { name: 'Start search', exact: true }).boundingBox();
    expect(cueBox!.x + 4).toBeCloseTo(startBox!.x + startBox!.width / 2, 0);
    await page.screenshot({ path: testInfo.outputPath(`click-cue-${width}.png`) });
    expect(fixture.state.discover).toHaveLength(0);
    await page.getByRole('button', { name: 'Start search', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'What’s in store for you today?' })).toBeVisible();
    await expect(guide).toHaveCount(0);
    await expect.poll(() => Boolean(finishSearch)).toBe(true);
    finishSearch!();
    await expect(guide).toHaveAttribute('data-step', '5');
    expect(fixture.dismissed()).toBe(false);
    await page.getByRole('button', { name: 'Fixture Noodle House', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(guide).toHaveAttribute('data-step', '6');
    await expect(page.locator('.detail-dialog .restaurant-actions')).toHaveClass(/tutorial-target/);
    await expect(guide).toContainText('Eat here records your meal choice');
    await expect(guide).toContainText('Anything you save during the demo is removed when it ends.');
    await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).first().click();
    await expect.poll(() => saves).toEqual([`PUT ${fixturePlace().restaurant.id}`]);
    await expect(page.getByRole('dialog').getByRole('region', { name: 'Keep a place or choose your meal' })).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Skip tutorial', exact: true })).toBeVisible();
    const back = page.getByRole('button', { name: 'Back to results', exact: true });
    for (let count = 0; count < 25 && !await back.evaluate(element => document.activeElement === element); count++) await page.keyboard.press('Tab');
    await expect(back).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(guide).toHaveAttribute('data-step', '7');
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveClass(/tutorial-target/);
    await page.getByRole('button', { name: 'Finish tutorial' }).click();
    await expect(guide).toHaveCount(0);
    expect(fixture.dismissed()).toBe(true);
    // The practice save is undone and the demo framing ends with a clear message.
    await expect.poll(() => saves).toEqual([`PUT ${fixturePlace().restaurant.id}`, `DELETE ${fixturePlace().restaurant.id}`]);
    await expect(page.locator('.demo-frame')).toHaveCount(0);
    await expect(page.locator('.demo-badge')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'That’s the end of the demo.' })).toContainText('The place you saved during it was removed.');
    await expect(page.locator('.tutorial-target')).toHaveCount(0);
    expect(fixture.state.discover).toHaveLength(1);
    expect(fixture.state.discover[0].query).toBe('noodles');
  });
}

test('skipping the craving keeps it optional and skipping the tour persists', async ({ page }) => {
  const fixture = await guidedFixtures(page);
  fixture.state.home = fixtureHome;
  await page.goto('/');
  await page.getByRole('button', { name: 'Use this area' }).click();
  await page.getByRole('textbox', { name: /What are you craving/ }).fill('noodles');
  await page.getByRole('button', { name: 'Show me everything' }).click();
  await expect(page.getByRole('textbox', { name: /What are you craving/ })).toHaveValue('');
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Where are we eating?' })).toBeVisible();
  await expect(page.locator('.tutorial-coach')).toHaveCount(0);
  expect(fixture.state.discover).toHaveLength(0);
});

for (const width of [375, 1440]) {
  test(`Use my location keeps the first step pointing at the location section at ${width}px`, async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 43.4723, longitude: -80.5449 });
    await page.setViewportSize({ width, height: 812 });
    await guidedFixtures(page);
    await page.goto('/');
    const guide = page.locator('.tutorial-coach');
    await expect(guide).toHaveAttribute('data-step', '0');
    const before = (await guide.boundingBox())!;
    await page.getByRole('button', { name: 'Use my location', exact: true }).click();
    // The section is re-rendered with the location; the guide follows it instead of jumping to the corner.
    await expect(page.locator('.search-composer .location-search')).toHaveClass(/tutorial-target/);
    await expect.poll(async () => Math.round((await guide.boundingBox())!.y)).toBe(Math.round(before.y));
    await expect(guide).toHaveAttribute('data-step', '0');
  });
}


test('the guide and click cue are part of the page, so they scroll with it instead of trailing behind', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await guidedFixtures(page);
  await page.goto('/');
  const guide = page.locator('.tutorial-coach');
  await expect(guide).toHaveAttribute('data-step', '0');
  await expect(guide).toHaveCSS('position', 'absolute');
  await expect(page.locator('.tutorial-click-cue')).toHaveCSS('position', 'absolute');
  // Stop the page from re-running any layout code on scroll: if positions were driven by a scroll handler, they'd
  // freeze here and drift away from the target.
  const gap = () => page.evaluate(() => {
    const target = document.querySelector('.tutorial-target')!.getBoundingClientRect();
    const coach = document.querySelector('.tutorial-coach')!.getBoundingClientRect();
    const cue = document.querySelector('.tutorial-click-cue')!.getBoundingClientRect();
    return [Math.round(coach.top - target.top), Math.round(coach.left - target.left), Math.round(cue.top - target.top)];
  });
  const before = await gap();
  await page.evaluate(() => { window.addEventListener('scroll', event => event.stopImmediatePropagation(), { capture: true }); window.scrollBy(0, 220); });
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(0);
  expect(await gap()).toEqual(before);
  // Typing in the highlighted field (a phone keyboard opening only changes the height) leaves the guide where it is.
  // Something loading above the target (or a web font swapping in) pushes it down the page; the guide follows.
  await page.evaluate(() => { const spacer = document.createElement('div'); spacer.style.height = '40px'; spacer.id = 'layout-shift'; document.querySelector('.tutorial-target')!.before(spacer); });
  await expect.poll(gap).toEqual(before);
  await page.evaluate(() => document.getElementById('layout-shift')!.remove());
  await expect.poll(gap).toEqual(before);
  // The section can grow as suggestions load, so measure from its bottom edge: the guide stays just under it.
  const under = () => page.evaluate(() => Math.round(document.querySelector('.tutorial-coach')!.getBoundingClientRect().top - document.querySelector('.tutorial-target')!.getBoundingClientRect().bottom));
  const underBefore = await under();
  await page.setViewportSize({ width: 375, height: 480 });
  await page.getByRole('combobox', { name: 'Address or area' }).fill('Waterloo');
  await expect(page.getByRole('option', { name: fixtureHome.label })).toBeVisible();
  await expect.poll(under).toBe(underBefore);
  await expect(page.locator('.tutorial-coach')).toHaveAttribute('data-side', 'below');
});

test.describe('on a touch phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('the click cue is a tap, not a mouse pointer', async ({ page }) => {
    await guidedFixtures(page);
    await page.goto('/');
    await expect(page.locator('.tutorial-coach')).toHaveAttribute('data-step', '0');
    await expect(page.locator('.tutorial-tap-dot')).toBeVisible();
    await expect(page.locator('.tutorial-click-cue img')).toBeHidden();
    const dot = (await page.locator('.tutorial-tap-dot').boundingBox())!;
    const field = (await page.getByRole('combobox', { name: 'Address or area' }).boundingBox())!;
    // The fingertip sits on the middle of the control it's asking for.
    expect(Math.abs(dot.x + dot.width / 2 - (field.x + field.width / 2))).toBeLessThan(6);
    expect(Math.abs(dot.y + dot.height / 2 - (field.y + field.height / 2))).toBeLessThan(6);
    await page.screenshot({ path: test.info().outputPath('tap-cue.png') });
  });
});
