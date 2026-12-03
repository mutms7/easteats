import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { appOrigin } from './config';
import { adminClient } from './supabase';

// Guests are Supabase anonymous users: the first search needs no account, and everything they do
// (tastes, lists, likes, saves, home address) is stored under that anonymous user like any account.
// Supabase keeps the guest's session in long-lived cookies, so closing the tab doesn't lose it.
//
// When a guest starts signing up or signing in, this browser gets a transfer ticket naming the guest.
// It's signed with a server-only key and only issued to the guest's own verified session. Once a full
// account is signed in on this browser, adoptGuest moves the guest's data into that account in one
// database transaction and deletes the guest, so nothing is left behind or duplicated.
export const GUEST_TICKET = 'east-eats-guest';
const TICKET_DAYS = 2;

function ticketKey() {
  const secret = process.env.SUPABASE_SECRET_KEY;
  return secret ? createHmac('sha256', secret).update('east-eats guest transfer ticket v1').digest() : null;
}
const signature = (key: Buffer, body: string) => createHmac('sha256', key).update(body).digest('base64url');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function signTicket(guestId: string, now = Date.now()): string | null {
  const key = ticketKey();
  if (!key || !UUID.test(guestId)) return null;
  const body = `${guestId}.${now + TICKET_DAYS * 86_400_000}`;
  return `${body}.${signature(key, body)}`;
}

export function readTicket(value: string | undefined, now = Date.now()): string | null {
  const key = ticketKey();
  if (!key || !value) return null;
  const [guestId, expires, given, ...rest] = value.split('.');
  if (rest.length || !guestId || !expires || !given || !UUID.test(guestId) || !/^\d+$/.test(expires)) return null;
  const expected = Buffer.from(signature(key, `${guestId}.${expires}`));
  const supplied = Buffer.from(given);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  return Number(expires) > now ? guestId : null;
}

// Called by every sign-up and sign-in route before the session can change. Only a verified anonymous
// session gets a ticket; a signed-in account never does, so an account is never adopted into another.
export async function rememberGuest(user: { id: string; is_anonymous?: boolean } | null) {
  if (!user?.is_anonymous) return;
  const ticket = signTicket(user.id);
  if (ticket) (await cookies()).set(GUEST_TICKET, ticket, { httpOnly: true, secure: appOrigin().startsWith('https:'), sameSite: 'lax', path: '/', maxAge: TICKET_DAYS * 86_400 });
}
export async function forgetGuest() { (await cookies()).delete(GUEST_TICKET); }

export type Adoption = { status: 'none' | 'adopted' | 'failed' };

// Moves a guest's data into the signed-in account named by `userId`. Safe to call on every request:
// it does nothing without a valid ticket, and the database function refuses unless the source really
// is an anonymous user and the target really isn't.
export async function adoptGuest(userId: string): Promise<Adoption> {
  const store = await cookies();
  const raw = store.get(GUEST_TICKET)?.value;
  if (!raw) return { status: 'none' };
  const guestId = readTicket(raw);
  if (!guestId || guestId === userId) { store.delete(GUEST_TICKET); return { status: 'none' }; }
  const admin = adminClient();
  const [guest, target] = await Promise.all([admin.auth.admin.getUserById(guestId), admin.auth.admin.getUserById(userId)]);
  // The guest is already gone (adopted earlier, or erased): nothing to move.
  if (guest.error || !guest.data.user || !guest.data.user.is_anonymous) { store.delete(GUEST_TICKET); return { status: 'none' }; }
  if (target.error || !target.data.user || target.data.user.is_anonymous) return { status: 'none' };
  const moved = await admin.rpc('adopt_guest', { p_guest: guestId, p_user: userId });
  // Keep the ticket so the move is retried the next time the app loads.
  if (moved.error) return { status: 'failed' };
  // Another request (a second tab, say) finished the move first.
  if (moved.data === false) { store.delete(GUEST_TICKET); return { status: 'none' }; }
  if (guest.data.user.user_metadata?.east_eats_tutorial_completed === true && target.data.user.user_metadata?.east_eats_tutorial_completed !== true) {
    await admin.auth.admin.updateUserById(userId, { user_metadata: { ...target.data.user.user_metadata, east_eats_tutorial_completed: true } });
  }
  // Everything the guest owned has moved; deleting the guest clears any leftovers through cascades.
  await admin.auth.admin.deleteUser(guestId);
  store.delete(GUEST_TICKET);
  return { status: 'adopted' };
}
