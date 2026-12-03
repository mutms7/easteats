import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const g = vi.hoisted(() => ({ cookies: new Map<string, string>(), set: vi.fn(), del: vi.fn(), getUserById: vi.fn(), rpc: vi.fn(), deleteUser: vi.fn(), updateUserById: vi.fn(), getUser: vi.fn(), signInAnonymously: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: (name: string) => g.cookies.has(name) ? { value: g.cookies.get(name) } : undefined, set: g.set, delete: g.del }) }));
vi.mock('@/server/supabase', () => ({
  adminClient: () => ({ auth: { admin: { getUserById: g.getUserById, deleteUser: g.deleteUser, updateUserById: g.updateUserById } }, rpc: g.rpc }),
  userClient: async () => ({ auth: { getUser: g.getUser, signInAnonymously: g.signInAnonymously } }),
}));
import { adoptGuest, GUEST_TICKET, readTicket, rememberGuest, signTicket } from '@/server/guest';
import { POST as startGuest } from '@/app/auth/guest/route';

const GUEST = '0b5e4c8a-1111-4000-a000-000000000001';
const ACCOUNT = '0b5e4c8a-2222-4000-a000-000000000002';
const users: Record<string, { id: string; is_anonymous: boolean; user_metadata: Record<string, unknown> }> = {};
beforeEach(() => {
  vi.clearAllMocks(); g.cookies.clear();
  vi.stubEnv('SUPABASE_SECRET_KEY', 'server-only-test-secret'); vi.stubEnv('APP_URL', 'https://east-eats.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co'); vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-public-key');
  users[GUEST] = { id: GUEST, is_anonymous: true, user_metadata: { east_eats_tutorial_completed: true } };
  users[ACCOUNT] = { id: ACCOUNT, is_anonymous: false, user_metadata: { full_name: 'Fixture Diner' } };
  g.set.mockImplementation((name: string, value: string) => { g.cookies.set(name, value); });
  g.del.mockImplementation((name: string) => { g.cookies.delete(name); });
  g.getUserById.mockImplementation(async (id: string) => users[id] ? { data: { user: users[id] }, error: null } : { data: { user: null }, error: { status: 404 } });
  g.rpc.mockResolvedValue({ data: true, error: null });
  g.deleteUser.mockResolvedValue({ data: {}, error: null }); g.updateUserById.mockResolvedValue({ data: {}, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe('transfer tickets', () => {
  it('accept only an unexpired ticket signed with this server’s key', () => {
    const ticket = signTicket(GUEST, 1_000)!;
    expect(readTicket(ticket, 2_000)).toBe(GUEST);
    expect(readTicket(ticket, 1_000 + 3 * 86_400_000)).toBeNull();
    expect(readTicket(ticket.replace(GUEST, ACCOUNT), 2_000)).toBeNull();
    expect(readTicket(`${ticket}x`, 2_000)).toBeNull();
    expect(readTicket(`${GUEST}.9999999999999.forged`, 2_000)).toBeNull();
    vi.stubEnv('SUPABASE_SECRET_KEY', 'a-different-secret');
    expect(readTicket(ticket, 2_000)).toBeNull();
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    expect(signTicket(GUEST)).toBeNull();
  });
  it('are only issued to a guest session, never to a full account', async () => {
    await rememberGuest({ id: ACCOUNT, is_anonymous: false });
    await rememberGuest(null);
    expect(g.set).not.toHaveBeenCalled();
    await rememberGuest({ id: GUEST, is_anonymous: true });
    expect(g.set).toHaveBeenCalledWith(GUEST_TICKET, expect.any(String), expect.objectContaining({ httpOnly: true, sameSite: 'lax', secure: true }));
    expect(readTicket(g.cookies.get(GUEST_TICKET))).toBe(GUEST);
  });
});

describe('adopting a guest', () => {
  it('moves the guest’s data into the signed-in account, carries the finished tutorial, then deletes the guest', async () => {
    g.cookies.set(GUEST_TICKET, signTicket(GUEST)!);
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'adopted' });
    expect(g.rpc).toHaveBeenCalledExactlyOnceWith('adopt_guest', { p_guest: GUEST, p_user: ACCOUNT });
    expect(g.updateUserById).toHaveBeenCalledWith(ACCOUNT, { user_metadata: { full_name: 'Fixture Diner', east_eats_tutorial_completed: true } });
    expect(g.deleteUser).toHaveBeenCalledExactlyOnceWith(GUEST);
    expect(g.cookies.has(GUEST_TICKET)).toBe(false);
  });
  it('does nothing without a valid ticket', async () => {
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'none' });
    g.cookies.set(GUEST_TICKET, 'tampered'); expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'none' });
    expect(g.rpc).not.toHaveBeenCalled(); expect(g.deleteUser).not.toHaveBeenCalled();
  });
  it('never deletes or moves a full account, even with a valid-looking ticket', async () => {
    users[GUEST].is_anonymous = false;
    g.cookies.set(GUEST_TICKET, signTicket(GUEST)!);
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'none' });
    expect(g.rpc).not.toHaveBeenCalled(); expect(g.deleteUser).not.toHaveBeenCalled();
    expect(g.cookies.has(GUEST_TICKET)).toBe(false);
  });
  it('never adopts into another guest', async () => {
    users[ACCOUNT].is_anonymous = true;
    g.cookies.set(GUEST_TICKET, signTicket(GUEST)!);
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'none' });
    expect(g.rpc).not.toHaveBeenCalled(); expect(g.deleteUser).not.toHaveBeenCalled();
  });
  it('keeps the guest and the ticket when the move fails, so it can be retried', async () => {
    g.rpc.mockResolvedValue({ data: null, error: { message: 'temporary' } });
    g.cookies.set(GUEST_TICKET, signTicket(GUEST)!);
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'failed' });
    expect(g.deleteUser).not.toHaveBeenCalled(); expect(g.cookies.has(GUEST_TICKET)).toBe(true);
  });
  it('treats a move another request already finished as done, without deleting anything again', async () => {
    g.rpc.mockResolvedValue({ data: false, error: null });
    g.cookies.set(GUEST_TICKET, signTicket(GUEST)!);
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'none' });
    expect(g.deleteUser).not.toHaveBeenCalled(); expect(g.cookies.has(GUEST_TICKET)).toBe(false);
  });
  it('clears a ticket for a guest that no longer exists', async () => {
    delete users[GUEST];
    g.cookies.set(GUEST_TICKET, signTicket(GUEST)!);
    expect(await adoptGuest(ACCOUNT)).toEqual({ status: 'none' });
    expect(g.cookies.has(GUEST_TICKET)).toBe(false);
  });
});

describe('POST /auth/guest', () => {
  const start = (headers: Record<string, string> = {}) => startGuest(new Request('https://east-eats.example/auth/guest', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://east-eats.example', ...headers }, body: '{}' }));
  it('starts an anonymous session for a new visitor', async () => {
    g.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    g.signInAnonymously.mockResolvedValue({ data: { session: { access_token: 't' }, user: { id: GUEST } }, error: null });
    const response = await start();
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ status: 'guest' });
  });
  it('does not replace an existing session', async () => {
    g.getUser.mockResolvedValue({ data: { user: { id: ACCOUNT, is_anonymous: false } }, error: null });
    expect(await (await start()).json()).toEqual({ status: 'signed-in' });
    expect(g.signInAnonymously).not.toHaveBeenCalled();
  });
  it('rejects cross-site requests and explains when guests are rate limited or turned off', async () => {
    expect((await start({ Origin: 'https://other.example' })).status).toBe(403);
    g.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    g.signInAnonymously.mockResolvedValue({ data: { session: null, user: null }, error: { status: 429 } });
    expect((await start()).status).toBe(429);
    g.signInAnonymously.mockResolvedValue({ data: { session: null, user: null }, error: { status: 422, code: 'anonymous_provider_disabled' } });
    const off = await start(); expect(off.status).toBe(503); expect((await off.json()).code).toBe('GUEST_UNAVAILABLE');
  });
});
