import { endpoint, HttpError, json } from '@/server/http';
import { readStats, statsKeyMatches } from '@/server/stats';

export const GET = endpoint(async request => {
  if (!statsKeyMatches(new URL(request.url).searchParams.get('key'))) throw new HttpError(403, 'Not for you.', 'FORBIDDEN');
  return json(await readStats());
});
