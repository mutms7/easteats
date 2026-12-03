import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ listUsers: vi.fn(), from: vi.fn() }));
vi.mock('@/server/supabase', () => ({ adminClient: () => ({ auth: { admin: { listUsers: mocks.listUsers } }, from: mocks.from }) }));
import { GET } from '@/app/api/stats/route';
import { summarizeSignups } from '@/server/stats';

const KEY = 'a-long-private-stats-key';
const count = (value: number) => { const query = { select: () => query, not: () => Promise.resolve({ count: value, error: null }), then: (resolve: (v: unknown) => void) => resolve({ count: value, error: null }) }; return query; };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('STATS_KEY', KEY);
  mocks.listUsers.mockResolvedValue({ data: { users: [{ id: 'u1', email: 'private@example.com', created_at: new Date().toISOString() }, { id: 'u2', email: 'other@example.com', created_at: '2026-01-02T00:00:00Z' }] }, error: null });
  mocks.from.mockImplementation((table: string) => count(table === 'taste_profiles' ? 1 : 4));
});
afterEach(() => vi.unstubAllEnvs());
const get = (query = '') => GET(new Request(`https://easteats.example/api/stats${query}`));

it('keeps the count private without the right key', async () => {
  expect((await get()).status).toBe(403);
  expect((await get('?key=wrong-key-of-some-length')).status).toBe(403);
  vi.stubEnv('STATS_KEY', 'short');
  expect((await get('?key=short')).status).toBe(403);
  vi.stubEnv('STATS_KEY', '');
  expect((await get('?key=')).status).toBe(403);
  expect(mocks.listUsers).not.toHaveBeenCalled();
});
it('returns only counts, never account details, and is never cached', async () => {
  const response = await get(`?key=${KEY}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const text = await response.text();
  expect(text).not.toContain('example.com'); expect(text).not.toContain('u1');
  const body = JSON.parse(text);
  expect(body.accounts).toBe(2); expect(body.finishedTasteQuiz).toBe(1); expect(body.savedSearches).toBe(4);
  expect(Object.values(body.newByDay as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(1);
});
it('buckets new accounts by UTC day over the last two weeks', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const result = summarizeSignups(['2026-12-03T01:00:00Z', '2026-12-03T23:00:00Z', '2026-11-20T10:00:00Z', '2026-11-19T10:00:00Z', '2025-12-03T00:00:00Z'].map(created_at => ({ created_at })), now);
  expect(result.accounts).toBe(5); expect(result.guests).toBe(0);
  expect(result.newByDay['2026-12-03']).toBe(2); expect(result.newByDay['2026-11-20']).toBe(1);
  expect(Object.keys(result.newByDay)).toHaveLength(14); expect('2026-11-19' in result.newByDay).toBe(false);
});
it('counts guests apart from real accounts', () => {
  const result = summarizeSignups([{ created_at: '2026-12-03T01:00:00Z', is_anonymous: true }, { created_at: '2026-12-03T02:00:00Z', is_anonymous: false }, { created_at: '2026-12-02T02:00:00Z', is_anonymous: true }], new Date('2026-12-03T12:00:00Z'));
  expect(result).toMatchObject({ accounts: 1, guests: 2 });
  expect(result.newByDay['2026-12-03']).toBe(1); expect(result.newGuestsByDay['2026-12-03']).toBe(1); expect(result.newGuestsByDay['2026-12-02']).toBe(1);
});
it('pages through every account', async () => {
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, created_at: '2026-01-01T00:00:00Z' }));
  mocks.listUsers.mockResolvedValueOnce({ data: { users: many }, error: null }).mockResolvedValueOnce({ data: { users: many.slice(0, 3) }, error: null });
  const body = await (await get(`?key=${KEY}`)).json();
  expect(body.accounts).toBe(1003); expect(mocks.listUsers).toHaveBeenCalledTimes(2);
});
