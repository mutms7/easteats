import { createHash, timingSafeEqual } from 'node:crypto';
import { adminClient } from './supabase';
import { HttpError } from './http';

// A private sign-up counter, like the one in Firefliers. EastEats already has real accounts, so this
// counts Supabase Auth users directly instead of keeping a separate tally. Only counts leave the
// server: no emails, names or ids.
//
// To see it, open /api/stats?key=<STATS_KEY> on the live site, where STATS_KEY is an environment
// variable (at least 16 characters) you set in Vercel. Without it, the page answers 403 to everyone.
const DAYS = 14;
const PAGE = 1000;
const day = (value: Date) => value.toISOString().slice(0, 10);

export function statsKeyMatches(given: string | null): boolean {
  const expected = process.env.STATS_KEY ?? '';
  if (expected.length < 16 || !given) return false;
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

export function summarizeSignups(createdAt: string[], now = new Date()) {
  const days = [...Array(DAYS)].map((_, index) => day(new Date(now.getTime() - index * 86_400_000)));
  const newByDay: Record<string, number> = Object.fromEntries(days.map(value => [value, 0]));
  for (const created of createdAt) { const key = created.slice(0, 10); if (key in newByDay) newByDay[key] += 1; }
  return { accounts: createdAt.length, newByDay };
}

export async function readStats(now = new Date()) {
  const client = adminClient();
  const createdAt: string[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new HttpError(503, 'The account count is unavailable right now.', 'UNAVAILABLE');
    createdAt.push(...data.users.map(user => user.created_at));
    if (data.users.length < PAGE) break;
  }
  const [profiles, searches] = await Promise.all([
    client.from('taste_profiles').select('user_id', { count: 'exact', head: true }).not('profile', 'is', null),
    client.from('search_conversations').select('id', { count: 'exact', head: true }),
  ]);
  return { ...summarizeSignups(createdAt, now), finishedTasteQuiz: profiles.error ? null : profiles.count, savedSearches: searches.error ? null : searches.count, checkedAt: now.toISOString() };
}
