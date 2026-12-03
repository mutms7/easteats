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

type Signup = { created_at: string; is_anonymous?: boolean };
// Guests (Supabase anonymous users) are counted apart from real accounts. A guest who makes an account
// is deleted when their data moves over, so they show up once, as an account.
export function summarizeSignups(users: Signup[], now = new Date()) {
  const days = [...Array(DAYS)].map((_, index) => day(new Date(now.getTime() - index * 86_400_000)));
  const newByDay: Record<string, number> = Object.fromEntries(days.map(value => [value, 0]));
  const newGuestsByDay: Record<string, number> = Object.fromEntries(days.map(value => [value, 0]));
  let accounts = 0, guests = 0;
  for (const user of users) {
    const key = user.created_at.slice(0, 10);
    if (user.is_anonymous) { guests += 1; if (key in newGuestsByDay) newGuestsByDay[key] += 1; }
    else { accounts += 1; if (key in newByDay) newByDay[key] += 1; }
  }
  return { accounts, guests, newByDay, newGuestsByDay };
}

export async function readStats(now = new Date()) {
  const client = adminClient();
  const signups: Signup[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new HttpError(503, 'The account count is unavailable right now.', 'UNAVAILABLE');
    signups.push(...data.users.map(user => ({ created_at: user.created_at, is_anonymous: user.is_anonymous })));
    if (data.users.length < PAGE) break;
  }
  const [profiles, searches] = await Promise.all([
    client.from('taste_profiles').select('user_id', { count: 'exact', head: true }).not('profile', 'is', null),
    client.from('search_conversations').select('id', { count: 'exact', head: true }),
  ]);
  return { ...summarizeSignups(signups, now), finishedTasteQuiz: profiles.error ? null : profiles.count, savedSearches: searches.error ? null : searches.count, checkedAt: now.toISOString() };
}
