import { describe, expect, it } from 'vitest';
import { authNotice, inAppBrowser, goalDraftKey, parseDraft, parseGoalDraft, safeExternalUrl, priceLabel, toggleReason, validFavorites } from '../../src/components/ui-helpers';
const favorite = { restaurantId: 'a', name: 'Noodle Field', city: 'Berkeley', reasons: [], notes: '' };
describe('questionnaire behavior', () => {
  it('requires a reason before a favorite can complete onboarding', () => {
    expect(validFavorites([favorite])).toBe(false);
    expect(validFavorites([toggleReason(favorite, 'Great value')])).toBe(true);
    expect(validFavorites([{ ...favorite, notes: 'Springy noodles' }])).toBe(true);
  });
  it('toggles a reason without duplicates or changing other favorites', () => {
    const next = toggleReason(favorite, 'Great value');
    expect(next.reasons).toEqual(['Great value']);
    expect(toggleReason(next, 'Great value').reasons).toEqual([]);
    expect(favorite.reasons).toEqual([]);
  });
  it('restores unfinished draft answers but rejects corrupt or oversized data', () => {
    expect(parseDraft(JSON.stringify([favorite]))).toEqual([favorite]);
    expect(parseDraft('broken')).toBeNull();
    expect(parseDraft(JSON.stringify(Array(6).fill(favorite)))).toBeNull();
    expect(parseDraft(JSON.stringify([{ ...favorite, notes: 7 }]))).toBeNull();
  });
  it('restores only known dining goals without changing legacy favorite drafts', () => {
    for (const goal of ['hidden-gems', 'date-night', 'service', 'balanced']) expect(parseGoalDraft(JSON.stringify(goal))).toBe(goal);
    for (const raw of [null, 'broken', '"unknown"', '{}', '[]', 'null', '12']) expect(parseGoalDraft(raw)).toBeUndefined();
    expect(parseDraft(JSON.stringify([favorite]))).toEqual([favorite]);
  });
  it('keeps each user goal separate from favorites and other users', () => {
    expect(goalDraftKey('user-a')).not.toBe(goalDraftKey('user-b'));
    expect(goalDraftKey('a:b')).not.toBe(goalDraftKey('a%3Ab'));
    expect(goalDraftKey('user-a')).not.toBe('east-eats:taste:user-a');
  });
});
describe('price display',()=>{
 it('shows a provided price range or tier, and gives a truthful fallback',()=>{
  expect(priceLabel(null,'$10–20')).toBe('$10–20');
  expect(priceLabel(2)).toBe('$$');
  expect(priceLabel(null)).toBe('See menu for prices');
 });
});
describe('external source links', () => {
  it('rejects executable or malformed URLs', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('data:text/html,no')).toBeUndefined();
    expect(safeExternalUrl('https://maps.google.com/')).toBe('https://maps.google.com/');
  });
});
describe('sign-in feedback', () => {
  it('explains callback failures and setup without reflecting untrusted query text', () => {
    expect(authNotice('?auth=failed')).toContain('Sign-in did not finish');
    expect(authNotice('?auth=setup')).toContain('waiting for setup');
    expect(authNotice('?error=untrusted-content')).not.toContain('untrusted-content');
    expect(authNotice('?auth=unknown')).toBe('');
  });
});
describe('in-app browser detection', () => {
  it('names the social apps whose built-in browsers block Google sign-in', () => {
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.31.1')).toBe('LinkedIn');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 [LinkedInApp]/4.1.1')).toBe('LinkedIn');
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0')).toBe('Instagram');
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0]')).toBe('Facebook');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36')).toBe('this app');
  });
  it('leaves ordinary browsers alone', () => {
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBeNull();
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36')).toBeNull();
    expect(inAppBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0')).toBeNull();
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1')).toBeNull();
  });
});
