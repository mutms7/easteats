import { ApifyClient, type ApifyRun, type ScrapeInput } from '../../../src/server/data/apify.ts';
import { normalizePlace } from '../../../src/server/data/normalize.ts';
import type { RestaurantFeatures, Review } from '../../../src/lib/contracts.ts';
import { messageUsage, parseMessage, readMessage, requestBound, TasteError, type ModelUsage } from '../../../src/server/taste/claude.ts';
import { BATCH_DISCOUNT, type BatchClient, type BatchResult } from '../../../src/server/taste/claude-batch.ts';
import { checkChunk, chunkCall, chunkRequest, combineExtraction, EXTRACTION_TIMEOUT_MS, planExtraction } from '../../../src/server/taste/extraction.ts';

export type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
export interface QueueJob { id: string; status: string; kind: string; input: ScrapeInput; run_id: string | null; dataset_id: string | null; reservation_id: string | null; cursor_offset: number; }
export interface WorkerDependencies {
  rpc: Rpc; apify: Pick<ApifyClient, 'start' | 'getRun' | 'dataset'>;
  extract: (reviews: Review[], options: { apiKey: string; model: string; timeoutMs?: number; onUsage: (u: { model: string; inputTokens: number; outputTokens: number }) => Promise<void> }) => Promise<RestaurantFeatures>;
  anthropicKey?: string; extractModel: string; extractionVersion: string; webhookUrl?: string; webhookSecret?: string;
  // Anthropic's batch API, for retrying failed review analysis in the background at half price.
  batches?: BatchClient;
}
export async function rpcValue<T>(rpc: Rpc, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await rpc(name,args); if (result.error) throw new Error(`Database operation failed: ${name}`); return result.data as T;
}
async function update(rpc: Rpc, id: string, status: string, rest: Record<string, unknown> = {}) { await rpcValue(rpc,'update_refresh_job',{p_id:id,p_status:status,...rest}); }
export async function safeSecretEqual(actual: string | null, expected: string | undefined): Promise<boolean> {
  if (!actual || !expected) return false;
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
  const [a,b] = await Promise.all([digest(actual),digest(expected)]); let different=0; for (let i=0;i<a.length;i++) different|=a[i]^b[i]; return different===0;
}
export async function sourceHash(reviews: Review[], version: string, model: string): Promise<string> {
  const source=JSON.stringify({ reviews: [...reviews].sort((a,b)=>a.id.localeCompare(b.id)), version, model });
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source)))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export function extractionCost(u: { model: string; inputTokens: number; outputTokens: number }): number {
  const rates: Record<string,[number,number]> = {'claude-haiku-5-5':[.1,.5],'claude-haiku-4-5-20251001':[1,5]};
  const rate=u.model==='claude-haiku-5-5'&&u.inputTokens>100_000?[.5,2.5]:rates[u.model]; if (!rate) throw new Error('Extraction model pricing is not configured');
  return (u.inputTokens*rate[0]+u.outputTokens*rate[1])/1_000_000;
}
const redactSecrets=(value: string)=>value.replace(/(?:sk-ant-|apify_api_|sb_secret_)[A-Za-z0-9_-]+/g,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]');
// What went wrong, for private records: the provider's own error or the check that failed.
export function failureReason(error: unknown): string {
  const text=error instanceof TasteError?`${error.code}: ${error.detail??error.message}`:error instanceof Error?error.message:'Unknown failure';
  return redactSecrets(text).replace(/\s+/g,' ').trim().slice(0,300);
}

/** One small durable page per call, safe to invoke from cron or an authenticated kick. */
export async function processRefreshJobs(deps: WorkerDependencies): Promise<{ processed: number; failed: number }> {
  const { rpc, apify }=deps;
  const jobs=await rpcValue<QueueJob[]>(rpc,'claim_refresh_jobs',{p_limit:1});
  let processed=0,failed=0;
  jobLoop: for (const job of jobs) {
    const favoriteSearch=job.kind==='favorite-search';
    const discovery=job.kind==='discovery';
    const businessSearch=favoriteSearch||discovery;
    try {
      // A details job cannot complete analysis without an extraction provider.
      // Fail before launching a paid scrape rather than silently discarding it.
      if (!businessSearch && !deps.anthropicKey) throw new Error('Review extraction is not configured');
      if (!job.run_id) {
        const reservation=await rpcValue<string|null>(rpc,'reserve_usage',{p_provider:'apify',p_operation:`refresh:${job.id}`,p_reserved_usd:1});
        if (!reservation) { await update(rpc,job.id,'budget_limited',{p_error:'Refresh budget reached'}); continue; }
        await update(rpc,job.id,'starting',{p_reservation_id:reservation});
        // Never retry an ambiguous start. Reservation remains held until reconciled.
        try {
          const run=await apify.start({...job.input,maxPlaces:favoriteSearch?5:20,maxReviews:businessSearch?0:40},1,deps.webhookUrl,deps.webhookSecret);
          await update(rpc,job.id,'running',{p_run_id:run.id,p_dataset_id:run.defaultDatasetId});
        } catch { await update(rpc,job.id,'uncertain',{p_error:'Launch outcome unknown; manual reconciliation required'}); failed++; }
        processed++; continue;
      }
      const run=await apify.getRun(job.run_id);
      if (run.id!==job.run_id) throw new Error('Run ownership mismatch');
      if (['FAILED','TIMED-OUT','ABORTED'].includes(run.status)) {
        if (job.reservation_id && Number.isFinite(run.usageTotalUsd)) await rpcValue(rpc,'settle_usage',{p_id:job.reservation_id,p_actual_usd:run.usageTotalUsd});
        await update(rpc,job.id,'failed',{p_error:'Restaurant source refresh failed'}); failed++; continue;
      }
      const completed=run.status==='SUCCEEDED';
      // Discovery and favorite lookup publish business matches immediately.
      // Separate details jobs retain review analysis without blocking search.
      const datasetId=run.defaultDatasetId||job.dataset_id;
      if (!completed && (!businessSearch||!datasetId||!['READY','RUNNING'].includes(run.status))) { await update(rpc,job.id,'running'); continue; }
      if (!datasetId) throw new Error('Restaurant source dataset is unavailable');
      if (completed && job.reservation_id && Number.isFinite(run.usageTotalUsd)) await rpcValue(rpc,'settle_usage',{p_id:job.reservation_id,p_actual_usd:run.usageTotalUsd});
      const pageSize=favoriteSearch?5:discovery?20:1;
      const rows=await apify.dataset(datasetId,job.cursor_offset,pageSize);
      let offset=job.cursor_offset;
      for (const row of rows) {
        const place=normalizePlace(row);
        if (place) {
          await rpcValue(rpc,'ingest_place',{p_record:place.restaurant,p_reviews:businessSearch?[]:place.reviews});
          // Preserve the provider's match set so dish/name searches need not
          // rediscover their results through a local full-string name filter.
          if (businessSearch) await rpcValue(rpc,'record_search_place',{p_job_id:job.id,p_place_id:place.restaurant.id});
          if (!businessSearch && place.reviews.length && deps.anthropicKey) {
            const hash=await sourceHash(place.reviews,deps.extractionVersion,deps.extractModel);
            const cached=await rpcValue<{sourceHash:string;features:RestaurantFeatures}|null>(rpc,'get_cached_features',{p_place_id:place.restaurant.id});
            if (cached?.sourceHash!==hash) {
              // Refuse unknown model prices before making a paid call.
              extractionCost({model:deps.extractModel,inputTokens:0,outputTokens:0});
              const reservation=await rpcValue<string|null>(rpc,'reserve_usage',{p_provider:'anthropic',p_operation:`extract:${job.id}:${offset}:${crypto.randomUUID()}`,p_reserved_usd:deps.extractModel==='claude-haiku-4-5-20251001'?.50:.10});
              if (!reservation) {
                // Keep the cursor on this restaurant so it is never reported
                // as analyzed when the model budget prevented extraction.
                await update(rpc,job.id,'budget_limited',{p_error:'Review analysis budget reached'});
                failed++;
                continue jobLoop;
              }
              // Every request the extraction starts reports its cost exactly once: the provider's usage, zero
              // for a rejected request, or the request's ceiling when the outcome is unknown. So the total is
              // complete (never an undercount) whether the extraction succeeds or fails.
              let totalCost=0,reports=0;
              try {
                const features=await deps.extract(place.reviews,{apiKey:deps.anthropicKey,model:deps.extractModel,timeoutMs:EXTRACTION_TIMEOUT_MS,onUsage:async u=>{reports++;totalCost+=extractionCost(u);}});
                // A finished analysis of real reviews that reported no spending at all is suspicious, so the
                // reservation stays held (the stale sweep settles it at the ceiling) instead of settling at $0.
                if (reports>0||!place.reviews.length) await rpcValue(rpc,'settle_usage',{p_id:reservation,p_actual_usd:totalCost});
                await rpcValue(rpc,'put_features',{p_place_id:place.restaurant.id,p_features:features,p_source_hash:hash});
                await rpcValue(rpc,'clear_analysis_retry',{p_place_id:place.restaurant.id});
              } catch (error) {
                if (error instanceof Error&&error.message.startsWith('Database operation failed:')) throw error;
                // Don't fail (and re-pay for) the whole restaurant: record why, queue a half-price batch
                // retry from the stored reviews, and move on to the next restaurant.
                await rpcValue(rpc,'settle_usage',{p_id:reservation,p_actual_usd:totalCost});
                await rpcValue(rpc,'record_analysis_failure',{p_place_id:place.restaurant.id,p_review_ids:place.reviews.map(review=>review.id),p_source_hash:hash,p_reason:failureReason(error)});
                console.error('Review analysis failed; queued for a batch retry:',failureReason(error));
              }
            } else if (cached?.features) {
              await rpcValue(rpc,'put_features',{p_place_id:place.restaurant.id,p_features:{...cached.features,updatedAt:new Date().toISOString()},p_source_hash:hash});
            }
          }
        }
        offset++;
        await update(rpc,job.id,completed?'ingesting':'running',{p_offset:offset});
      }
      let finished=completed&&rows.length<pageSize;
      // A full business page should not wait another minute merely to find EOF.
      if (businessSearch&&completed&&rows.length===pageSize) finished=(await apify.dataset(datasetId,offset,1)).length===0;
      await update(rpc,job.id,finished?'succeeded':completed?'ingesting':'running',{p_offset:offset});
      processed++;
    } catch (error) {
      const message=(error instanceof Error?error.message:'Unknown processing failure').slice(0,300).replace(/(?:sk-ant-|apify_api_|sb_secret_)[A-Za-z0-9_-]+/g,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]');
      console.error('Refresh processing error:',message);
      const code=error!==null&&typeof error==='object'&&'code' in error?String(error.code):'';
      const safeCode=code==='INVALID_RESPONSE'?'MODEL_INVALID_RESPONSE':code==='PROVIDER'?'PROVIDER':message.startsWith('Database operation failed:')?'DATABASE':'UNKNOWN';
      await rpcValue(rpc,'retry_refresh_job',{p_id:job.id});
      await rpcValue(rpc,'record_refresh_error',{p_id:job.id,p_code:safeCode,p_detail:failureReason(error)});
      failed++;
    }
    finally { await rpcValue(rpc,'release_refresh_job',{p_id:job.id}); }
  }
  try { await tendReviewRetries(deps); }
  catch (error) { console.error('Review analysis retry step failed:',failureReason(error)); }
  await rpcValue(rpc,'settle_stale_model_reservations');
  await rpcValue(rpc,'prune_review_evidence');
  return {processed,failed};
}

const RETRY_PLACES_PER_BATCH=4;
interface RetryCandidate { placeId: string; sourceHash: string|null; attempts: number; reviews: Review[] }
interface BatchPlace { placeId: string; sourceHash: string; reviews: Review[] }
interface RunningBatch { id: string; reservation_id: string; model: string; places: BatchPlace[]; created_at: string }
const batchCost=(usage: ModelUsage)=>extractionCost(usage)*BATCH_DISCOUNT;
function batchError(result: BatchResult['result']): string {
  const error=result.error as { error?: { type?: unknown; message?: unknown }; type?: unknown }|undefined;
  const inner=error?.error??error;
  const kind=typeof inner?.type==='string'?inner.type:'';
  const message=typeof (inner as { message?: unknown })?.message==='string'?(inner as { message: string }).message:'';
  return `batch ${result.type}${kind?` ${kind}`:''}${message?`: ${message}`:''}`;
}

/**
 * Retries review analysis that failed during a search, from the reviews already stored, through
 * Anthropic's batch API: half price, no new scrape, and nobody is waiting on it. One batch at a time,
 * a few restaurants per batch; each restaurant gets three attempts in total.
 */
export async function tendReviewRetries(deps: WorkerDependencies): Promise<'idle'|'waiting'|'started'|'finished'|'failed'> {
  const { rpc, batches }=deps;
  if (!deps.anthropicKey||!batches) return 'idle';
  const running=await rpcValue<RunningBatch|null>(rpc,'running_analysis_batch');
  if (running) {
    const status=await batches.get(running.id);
    if (status.processing_status!=='ended') return 'waiting';
    const results=new Map((await batches.results(status)).map(result=>[result.custom_id,result]));
    let cost=0;
    const outcomes: { placeId: string; ok: boolean; reason?: string }[]=[];
    for (const [i,place] of running.places.entries()) {
      try {
        const plan=planExtraction(place.reviews);
        const completed: ReturnType<typeof checkChunk>[]=[];
        let reason='';
        for (const [j,chunk] of plan.chunks.entries()) {
          const entry=results.get(`p${i}-c${j}`);
          if (!entry) { reason||='batch result missing'; continue; }
          // Only succeeded requests are billed; errored, canceled and expired ones aren't.
          if (entry.result.type!=='succeeded') { reason||=batchError(entry.result); continue; }
          const request=chunkRequest(chunk,running.model);
          let charged=false;
          try {
            const body=parseMessage(entry.result.message);
            cost+=batchCost(messageUsage(running.model,body)??requestBound(request)); charged=true;
            completed[j]=checkChunk(readMessage(chunkCall(chunk).schema,body),chunk,plan.sources);
          } catch (error) {
            // A succeeded request is billed even when its answer can't be used.
            if (!charged) cost+=batchCost(requestBound(request));
            reason||=failureReason(error);
          }
        }
        if (reason) { outcomes.push({placeId:place.placeId,ok:false,reason}); continue; }
        // Don't overwrite an analysis that already matches these reviews, or a newer one made after this batch started.
        const cached=await rpcValue<{sourceHash:string;features:RestaurantFeatures|null}|null>(rpc,'get_cached_features',{p_place_id:place.placeId});
        const newer=cached?.features?.updatedAt&&Date.parse(cached.features.updatedAt)>Date.parse(running.created_at);
        if (cached?.sourceHash!==place.sourceHash&&!newer) await rpcValue(rpc,'put_features',{p_place_id:place.placeId,p_features:combineExtraction(plan.sources,completed),p_source_hash:place.sourceHash});
        outcomes.push({placeId:place.placeId,ok:true});
      } catch (error) { outcomes.push({placeId:place.placeId,ok:false,reason:failureReason(error)}); }
    }
    await rpcValue(rpc,'settle_usage',{p_id:running.reservation_id,p_actual_usd:cost});
    await rpcValue(rpc,'finish_analysis_batch',{p_id:running.id,p_outcomes:outcomes});
    return 'finished';
  }

  const candidates=await rpcValue<RetryCandidate[]>(rpc,'analysis_retry_candidates',{p_limit:RETRY_PLACES_PER_BATCH});
  if (!candidates?.length) return 'idle';
  extractionCost({model:deps.extractModel,inputTokens:0,outputTokens:0});
  const places: BatchPlace[]=[], requests: { custom_id: string; params: ReturnType<typeof chunkRequest> }[]=[];
  let ceiling=0;
  for (const candidate of candidates) {
    try {
      const plan=planExtraction(candidate.reviews);
      const reviews=[...plan.sources.values()];
      const hash=candidate.sourceHash??await sourceHash(reviews,deps.extractionVersion,deps.extractModel);
      const cached=await rpcValue<{sourceHash:string}|null>(rpc,'get_cached_features',{p_place_id:candidate.placeId});
      if (cached?.sourceHash===hash||!plan.chunks.length) { await rpcValue(rpc,'clear_analysis_retry',{p_place_id:candidate.placeId}); continue; }
      const i=places.length;
      for (const [j,chunk] of plan.chunks.entries()) {
        const params=chunkRequest(chunk,deps.extractModel);
        requests.push({custom_id:`p${i}-c${j}`,params});
        ceiling+=batchCost(requestBound(params));
      }
      places.push({placeId:candidate.placeId,sourceHash:hash,reviews});
    } catch (error) {
      await rpcValue(rpc,'record_analysis_failure',{p_place_id:candidate.placeId,p_review_ids:[],p_source_hash:candidate.sourceHash,p_reason:failureReason(error)});
    }
  }
  if (!requests.length) return 'idle';
  const reservation=await rpcValue<string|null>(rpc,'reserve_usage',{p_provider:'anthropic',p_operation:`batch:${crypto.randomUUID()}`,p_reserved_usd:Math.min(5,Math.max(.01,Math.ceil(ceiling*100)/100))});
  if (!reservation) return 'idle';
  let batch;
  try { batch=await batches.create(requests); }
  catch (error) {
    // A batch the provider refused costs nothing. One whose creation timed out or dropped may exist and be
    // billed without us tracking it, so that reservation settles at its full ceiling instead.
    const refused=error instanceof TasteError&&error.detail?.startsWith('HTTP ');
    await rpcValue(rpc,'settle_usage',{p_id:reservation,p_actual_usd:refused?0:Math.max(ceiling,.01)});
    for (const place of places) await rpcValue(rpc,'record_analysis_failure',{p_place_id:place.placeId,p_review_ids:place.reviews.map(review=>review.id),p_source_hash:place.sourceHash,p_reason:failureReason(error)});
    return 'failed';
  }
  await rpcValue(rpc,'start_analysis_batch',{p_id:batch.id,p_reservation_id:reservation,p_model:deps.extractModel,p_places:places});
  return 'started';
}

/** Authenticate first in the HTTP handler. Callback payloads cannot choose a dataset. */
export async function reconcileWebhook(runId: string, deps: Pick<WorkerDependencies,'rpc'|'apify'>): Promise<boolean> {
  const job=await rpcValue<QueueJob|null>(deps.rpc,'get_job_by_run',{p_run_id:runId});
  if (!job) return false;
  if (['succeeded','failed','budget_limited'].includes(job.status)) return true;
  const run: ApifyRun=await deps.apify.getRun(runId);
  if (run.id!==job.run_id) throw new Error('Run ownership mismatch');
  if (job.reservation_id && Number.isFinite(run.usageTotalUsd) && ['SUCCEEDED','FAILED','TIMED-OUT','ABORTED'].includes(run.status)) await rpcValue(deps.rpc,'settle_usage',{p_id:job.reservation_id,p_actual_usd:run.usageTotalUsd});
  if (run.status==='SUCCEEDED') await update(deps.rpc,job.id,'ingesting',{p_dataset_id:run.defaultDatasetId});
  else if (['FAILED','TIMED-OUT','ABORTED'].includes(run.status)) await update(deps.rpc,job.id,'failed',{p_error:'Restaurant source refresh failed'});
  return true;
}
