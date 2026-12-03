import { describe, expect, it, vi } from 'vitest';
import type { Review } from '../../src/lib/contracts.ts';
import { claudeBatches, type BatchClient, type BatchResult } from '../../src/server/taste/claude-batch.ts';
import { requestBound, TasteError } from '../../src/server/taste/claude.ts';
import { chunkRequest } from '../../src/server/taste/extraction.ts';
import { extractionCost, tendReviewRetries, type Rpc, type WorkerDependencies } from '../../supabase/functions/_shared/worker.ts';

const now = '2026-12-01T12:00:00.000Z';
const reviews: Review[] = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, text: `Hand-pulled noodles are wonderful number ${i}.`, stars: 4, publishedAt: now, sourceUrl: `https://maps.google.com/review/r${i}` }));
const extraction = (ids: string[]) => ({ observations: ids.map(reviewId => ({ reviewId, quote: 'Hand-pulled noodles are wonderful', aspect: 'food', sentiment: 1 })), cuisines: [], dishes: [], flavors: [], spice: [], fusion: [] });
const succeeded = (ids: string[], usage: unknown = { input_tokens: 2000, output_tokens: 300 }): BatchResult['result'] => ({ type: 'succeeded', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(extraction(ids)) }], usage } });

function harness(responses: Record<string, unknown>, batches: Partial<BatchClient> = {}) {
  const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => { calls.push({ name, args }); return { data: name in responses ? responses[name] : name === 'reserve_usage' ? 'reservation-b' : null, error: null }; };
  const client: BatchClient = { create: vi.fn(async () => ({ id: 'msgbatch_1', processing_status: 'in_progress' })), get: vi.fn(async () => ({ id: 'msgbatch_1', processing_status: 'ended', results_url: null })), results: vi.fn(async () => []), ...batches };
  const deps = { rpc, apify: {} as never, extract: vi.fn(), anthropicKey: 'test-key', extractModel: 'claude-haiku-5-5', extractionVersion: 'v1', batches: client } as WorkerDependencies;
  return { deps, calls, client };
}
const running = (places = [{ placeId: 'place-1', sourceHash: 'hash-1', reviews }]) => ({ id: 'msgbatch_1', reservation_id: 'reservation-b', model: 'claude-haiku-5-5', places, created_at: now });

describe('background review retries through the batch API', () => {
  it('does nothing without a key or batch client', async () => {
    const { deps, calls } = harness({});
    expect(await tendReviewRetries({ ...deps, batches: undefined })).toBe('idle');
    expect(await tendReviewRetries({ ...deps, anthropicKey: undefined })).toBe('idle');
    expect(calls).toHaveLength(0);
  });

  it('batches waiting restaurants at effort low and reserves the half-price ceiling', async () => {
    const { deps, calls, client } = harness({ analysis_retry_candidates: [{ placeId: 'place-1', sourceHash: 'hash-1', attempts: 1, reviews }] });
    expect(await tendReviewRetries(deps)).toBe('started');
    const requests = vi.mocked(client.create).mock.calls[0][0];
    expect(requests.map(r => r.custom_id)).toEqual(['p0-c0', 'p0-c1']);
    expect(requests.every(r => r.params.model === 'claude-haiku-5-5' && r.params.output_config.effort === 'low' && r.params.max_tokens === 6144)).toBe(true);
    const ceiling = requests.reduce((sum, r) => sum + extractionCost(requestBound(r.params)) * .5, 0);
    const reserve = calls.find(c => c.name === 'reserve_usage')?.args;
    expect(reserve?.p_operation).toMatch(/^batch:/);
    expect(reserve?.p_reserved_usd).toBe(Math.max(.01, Math.ceil(ceiling * 100) / 100));
    expect(calls.find(c => c.name === 'start_analysis_batch')?.args).toMatchObject({ p_id: 'msgbatch_1', p_reservation_id: 'reservation-b', p_model: 'claude-haiku-5-5', p_places: [{ placeId: 'place-1', sourceHash: 'hash-1' }] });
  });

  it('clears a retry whose reviews were analyzed some other way, without paying', async () => {
    const { deps, calls, client } = harness({ analysis_retry_candidates: [{ placeId: 'place-1', sourceHash: 'hash-1', attempts: 1, reviews }], get_cached_features: { sourceHash: 'hash-1', features: null } });
    expect(await tendReviewRetries(deps)).toBe('idle');
    expect(client.create).not.toHaveBeenCalled();
    expect(calls.some(c => c.name === 'clear_analysis_retry' && c.args?.p_place_id === 'place-1')).toBe(true);
    expect(calls.some(c => c.name === 'reserve_usage')).toBe(false);
  });

  it('records the provider reason and charges nothing when the batch is refused', async () => {
    const { deps, calls } = harness({ analysis_retry_candidates: [{ placeId: 'place-1', sourceHash: 'hash-1', attempts: 1, reviews }] }, {
      create: vi.fn(async () => { throw new TasteError('PROVIDER', 'Batch service returned HTTP 400.', 'HTTP 400 invalid_request_error: Your credit balance is too low'); }),
    });
    expect(await tendReviewRetries(deps)).toBe('failed');
    expect(calls.find(c => c.name === 'settle_usage')?.args).toEqual({ p_id: 'reservation-b', p_actual_usd: 0 });
    expect(calls.find(c => c.name === 'record_analysis_failure')?.args?.p_reason).toBe('PROVIDER: HTTP 400 invalid_request_error: Your credit balance is too low');
  });

  it('charges the full ceiling when batch creation has an unknown outcome', async () => {
    const { deps, calls } = harness({ analysis_retry_candidates: [{ placeId: 'place-1', sourceHash: 'hash-1', attempts: 1, reviews }] }, {
      create: vi.fn(async () => { throw new TasteError('PROVIDER', 'The batch service could not be reached.', 'batch connection failed'); }),
    });
    expect(await tendReviewRetries(deps)).toBe('failed');
    expect(Number(calls.find(c => c.name === 'settle_usage')?.args?.p_actual_usd)).toBeGreaterThan(0);
  });

  it('waits while the batch is still processing', async () => {
    const { deps, calls, client } = harness({ running_analysis_batch: running() }, { get: vi.fn(async () => ({ id: 'msgbatch_1', processing_status: 'in_progress' })) });
    expect(await tendReviewRetries(deps)).toBe('waiting');
    expect(client.results).not.toHaveBeenCalled();
    expect(calls.some(c => c.name === 'settle_usage')).toBe(false);
  });

  it('saves finished analyses and settles at the batch rate', async () => {
    const { deps, calls } = harness({ running_analysis_batch: running() }, {
      results: vi.fn(async () => [{ custom_id: 'p0-c1', result: succeeded(['r5']) }, { custom_id: 'p0-c0', result: succeeded(['r0', 'r1']) }]),
    });
    expect(await tendReviewRetries(deps)).toBe('finished');
    const saved = calls.find(c => c.name === 'put_features')?.args;
    expect(saved).toMatchObject({ p_place_id: 'place-1', p_source_hash: 'hash-1', p_features: { reviewCount: 6 } });
    expect((saved?.p_features as { evidence: unknown[] }).evidence).toHaveLength(3);
    expect(Number(calls.find(c => c.name === 'settle_usage')?.args?.p_actual_usd)).toBeCloseTo(2 * (2000 * .1 + 300 * .5) / 1_000_000 * .5, 12);
    expect(calls.find(c => c.name === 'finish_analysis_batch')?.args).toEqual({ p_id: 'msgbatch_1', p_outcomes: [{ placeId: 'place-1', ok: true }] });
  });

  it('never overwrites an analysis made after the batch started', async () => {
    const { deps, calls } = harness({ running_analysis_batch: running(), get_cached_features: { sourceHash: 'other', features: { updatedAt: '2026-12-01T13:00:00.000Z' } } }, {
      results: vi.fn(async () => [{ custom_id: 'p0-c0', result: succeeded(['r0']) }, { custom_id: 'p0-c1', result: succeeded(['r5']) }]),
    });
    expect(await tendReviewRetries(deps)).toBe('finished');
    expect(calls.some(c => c.name === 'put_features')).toBe(false);
    expect(calls.find(c => c.name === 'finish_analysis_batch')?.args?.p_outcomes).toEqual([{ placeId: 'place-1', ok: true }]);
  });

  it('records why a restaurant failed, charges unusable billed answers at the ceiling and errored ones at nothing', async () => {
    const { deps, calls } = harness({ running_analysis_batch: running([{ placeId: 'place-1', sourceHash: 'hash-1', reviews }, { placeId: 'place-2', sourceHash: 'hash-2', reviews }]) }, {
      results: vi.fn(async () => [
        { custom_id: 'p0-c0', result: { type: 'succeeded', message: { stop_reason: 'max_tokens', content: [], usage: { input_tokens: 2000, output_tokens: 6144 } } } },
        { custom_id: 'p0-c1', result: { type: 'succeeded', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(extraction(['r5'])) }] } } },
        { custom_id: 'p1-c0', result: { type: 'errored', error: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } } },
        { custom_id: 'p1-c1', result: { type: 'expired' } },
      ]),
    });
    expect(await tendReviewRetries(deps)).toBe('finished');
    const outcomes = calls.find(c => c.name === 'finish_analysis_batch')?.args?.p_outcomes as Array<{ placeId: string; ok: boolean; reason: string }>;
    expect(outcomes[0]).toEqual({ placeId: 'place-1', ok: false, reason: 'INVALID_RESPONSE: stop_reason max_tokens' });
    expect(outcomes[1].ok).toBe(false);
    expect(outcomes[1].reason).toContain('overloaded_error');
    expect(calls.some(c => c.name === 'put_features')).toBe(false);
    // First answer at its reported usage; the second reported none, so it's charged at its request ceiling.
    const ceiling = extractionCost(requestBound(chunkRequest(reviews.slice(5), 'claude-haiku-5-5'))) * .5;
    expect(Number(calls.find(c => c.name === 'settle_usage')?.args?.p_actual_usd)).toBeCloseTo((2000 * .1 + 6144 * .5) / 1_000_000 * .5 + ceiling, 12);
  });
});

describe('batch client', () => {
  it('parses JSONL results and only follows result addresses on the API host', async () => {
    const lines = [{ custom_id: 'p0-c0', result: succeeded(['r0']) }, { custom_id: 'p0-c1', result: { type: 'expired' } }].map(line => JSON.stringify(line)).join('\n');
    const fetcher = vi.fn<typeof fetch>(async () => new Response(`${lines}\n`));
    const client = claudeBatches('test-key', fetcher);
    const results = await client.results({ id: 'msgbatch_1', processing_status: 'ended', results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_1/results' });
    expect(results.map(r => [r.custom_id, r.result.type])).toEqual([['p0-c0', 'succeeded'], ['p0-c1', 'expired']]);
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>)['x-api-key']).toBe('test-key');
    await expect(client.results({ id: 'msgbatch_1', processing_status: 'ended', results_url: 'https://evil.example/results' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('creates batches with the request bodies and keeps the provider reason on refusal', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'msgbatch_1', processing_status: 'in_progress' }))
      .mockResolvedValueOnce(Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, { status: 400 }));
    const client = claudeBatches('test-key', fetcher);
    const params = chunkRequest(reviews.slice(0, 1));
    expect(await client.create([{ custom_id: 'p0-c0', params }])).toMatchObject({ id: 'msgbatch_1' });
    expect(fetcher.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/messages/batches');
    expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toEqual({ requests: [{ custom_id: 'p0-c0', params }] });
    await expect(client.create([{ custom_id: 'p0-c0', params }])).rejects.toMatchObject({ code: 'PROVIDER', detail: 'HTTP 400 invalid_request_error: Your credit balance is too low' });
  });
});
