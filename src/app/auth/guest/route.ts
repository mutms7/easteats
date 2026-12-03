import { requireJsonRequest } from '@/server/email-auth';
import { endpoint, HttpError, json } from '@/server/http';
import { userClient } from '@/server/supabase';

// Starts a guest session: a Supabase anonymous user, so someone can take the quiz and run a first
// search without making an account. Supabase rate limits these per IP address.
export const POST = endpoint(async request => {
  requireJsonRequest(request);
  const client = await userClient();
  const current = await client.auth.getUser();
  if (!current.error && current.data.user) return json({ status: current.data.user.is_anonymous ? 'guest' : 'signed-in' });
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.session) {
    if (error?.status === 429) throw new HttpError(429, 'Lots of people are trying East Eats right now. Please try again in a few minutes.', 'RATE_LIMITED');
    throw new HttpError(503, 'We couldn’t start without an account just now. You can sign in instead, or try again.', 'GUEST_UNAVAILABLE');
  }
  return json({ status: 'guest' });
}, true);
