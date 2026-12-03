import { describe, expect, it } from 'vitest';
import { buildDeviceCache, parseDeviceCache, savePromptKey } from '../../src/components/device-cache';
import type { RankedRestaurant, SavedSearch } from '../../src/lib/contracts';

const place = (id: string) => ({ restaurant: { id, name: `Place ${id}` }, score: 1, distanceKm: 1, confidence: 1, explanation: '' }) as unknown as RankedRestaurant;
const search = (count = 2): SavedSearch => ({ id: 's1', title: 'Noodles near campus', areaLabel: 'Waterloo, ON', input: { lat: 43.47, lng: -80.54, radiusKm: 2, mode: 'for-you', query: 'noodles', cuisine: '', maxPrice: 4 }, items: Array.from({ length: count }, (_, i) => place(`p${i}`)), resultCount: count, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', lastOpenedAt: '2026-12-01T00:00:00Z' });
const answers = { favorites: [{ restaurantId: 'f', name: 'Fav', city: 'Waterloo', reasons: ['Great value'], notes: '' }], goal: 'balanced' as const };

describe('the list kept on this device', () => {
  it('round-trips a guest’s last list and answers', () => {
    const cache = buildDeviceCache(search(), answers, true, new Date('2026-12-02T00:00:00Z'));
    expect(parseDeviceCache(JSON.stringify(cache))).toEqual(cache);
  });
  it('keeps at most 60 places so it stays small', () => {
    expect(buildDeviceCache(search(80), null, false).search.items).toHaveLength(60);
  });
  it('rejects anything malformed, from another version, or oversized', () => {
    const good = buildDeviceCache(search(), answers, true);
    expect(parseDeviceCache(null)).toBeNull();
    expect(parseDeviceCache('not json')).toBeNull();
    expect(parseDeviceCache(JSON.stringify({ ...good, v: 2 }))).toBeNull();
    expect(parseDeviceCache(JSON.stringify({ ...good, search: { ...good.search, input: { lat: 'x' } } }))).toBeNull();
    expect(parseDeviceCache(JSON.stringify({ ...good, search: { ...good.search, items: [{ restaurant: {} }] } }))).toBeNull();
    expect(parseDeviceCache('x'.repeat(2_000_001))).toBeNull();
  });
  it('drops answers that aren’t a favorites list but keeps the list', () => {
    const parsed = parseDeviceCache(JSON.stringify({ ...buildDeviceCache(search(), answers, true), answers: { favorites: 'nope' } }));
    expect(parsed?.answers).toBeNull(); expect(parsed?.search.title).toBe('Noodles near campus');
  });
  it('remembers the save prompt per guest', () => {
    expect(savePromptKey('a/b')).toBe('east-eats:save-prompt:a%2Fb');
  });
});
