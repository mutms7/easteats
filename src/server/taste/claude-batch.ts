import { z } from 'zod';
import { ANTHROPIC_API, anthropicHeaders, providerFailure, TasteError, type MessageRequest } from './claude.ts';

// Message Batches run requests in the background at half the normal token price. East Eats uses them
// only for work nobody is waiting on: retrying review analysis that failed during a search.
export const BATCH_DISCOUNT = .5;

const batchSchema = z.object({ id: z.string().min(1).max(200), processing_status: z.string(), results_url: z.string().nullable().optional() });
export type BatchStatus = z.infer<typeof batchSchema>;
const resultSchema = z.object({
  custom_id: z.string(),
  result: z.object({ type: z.string(), message: z.unknown().optional(), error: z.unknown().optional() }),
});
export type BatchResult = z.infer<typeof resultSchema>;

export interface BatchClient {
  create(requests: { custom_id: string; params: MessageRequest }[]): Promise<BatchStatus>;
  get(id: string): Promise<BatchStatus>;
  results(status: BatchStatus): Promise<BatchResult[]>;
}

export function claudeBatches(apiKey: string, fetcher: typeof fetch = fetch): BatchClient {
  async function call(url: string, init: RequestInit = {}) {
    let response: Response;
    try { response = await fetcher(url, { ...init, headers: anthropicHeaders(apiKey), signal: AbortSignal.timeout(20_000) }); }
    catch { throw new TasteError('PROVIDER', 'The batch service could not be reached.', 'batch connection failed'); }
    if (!response.ok) throw new TasteError('PROVIDER', `Batch service returned HTTP ${response.status}.`, await providerFailure(response));
    return response;
  }
  const status = async (response: Response) => {
    const parsed = batchSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new TasteError('INVALID_RESPONSE', 'The batch service returned an unreadable answer.', 'unreadable batch status');
    return parsed.data;
  };
  return {
    create: async requests => status(await call(`${ANTHROPIC_API}/messages/batches`, { method: 'POST', body: JSON.stringify({ requests }) })),
    get: async id => status(await call(`${ANTHROPIC_API}/messages/batches/${encodeURIComponent(id)}`)),
    results: async batch => {
      // Only follow a results address on Anthropic's own API host.
      const url = batch.results_url ?? `${ANTHROPIC_API}/messages/batches/${encodeURIComponent(batch.id)}/results`;
      if (new URL(url).origin !== new URL(ANTHROPIC_API).origin) throw new TasteError('INVALID_RESPONSE', 'Unexpected batch results address.', 'results_url on another host');
      const text = await (await call(url)).text();
      return text.split('\n').filter(line => line.trim()).map(line => {
        const parsed = resultSchema.safeParse((() => { try { return JSON.parse(line); } catch { return null; } })());
        if (!parsed.success) throw new TasteError('INVALID_RESPONSE', 'The batch service returned an unreadable result.', 'unreadable batch result line');
        return parsed.data;
      });
    },
  };
}
