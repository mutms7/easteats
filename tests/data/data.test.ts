import { describe, it, expect, vi } from 'vitest';
import { normalizePlace, needsRefresh, refreshKey, FRESHNESS, ApifyClient, buildActorInput } from '../../src/server/data/index.ts';
import { failureReason, processRefreshJobs, reconcileWebhook, safeSecretEqual, sourceHash, type Rpc, type WorkerDependencies } from '../../supabase/functions/_shared/worker.ts';
import { TasteError } from '../../src/server/taste/claude.ts';

const place = { placeId:'place-1',title:'Test Noodle Shop',location:{lat:37.87,lng:-122.27},city:'Berkeley',address:'123 Fictional Street',url:'https://www.google.com/maps?cid=1',categories:['Chinese restaurant'],totalScore:3.2,reviewsCount:51,price:'$$',reviews:[{reviewId:'r1',text:'The handmade noodles are springy.',stars:5,name:'DO NOT SAVE',reviewerId:'private-person-id',publishedAtDate:'2026-10-01',reviewUrl:'https://www.google.com/maps/reviews/r1'},{reviewId:'r1',text:'Duplicate review',stars:5}] };

describe('normalization and freshness',()=>{
  it('preserves business and review evidence while dropping reviewer personal fields',()=>{
    const result=normalizePlace(place)!;
    expect(result.restaurant).toMatchObject({id:'place-1',name:'Test Noodle Shop',googleRating:3.2,priceLevel:2,features:null});
    expect(result.reviews).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('DO NOT SAVE');
    expect(JSON.stringify(result)).not.toContain('private-person-id');
  });
  it('rejects places without a stable ID, name, or valid location',()=>{
    expect(normalizePlace({...place,placeId:''})).toBeNull();
    expect(normalizePlace({...place,location:{lat:91,lng:0}})).toBeNull();
    expect(normalizePlace(null)).toBeNull();
  });
  it('preserves Google price ranges and structured tiers without guessing',()=>{
    expect(normalizePlace({...place,price:'$10–20'})?.restaurant.priceText).toBe('$10–20');
    expect(normalizePlace({...place,price:'Price per person: $20-30'})?.restaurant.priceText).toBe('$20-30');
    expect(normalizePlace({...place,price:null,priceLevel:3})?.restaurant.priceLevel).toBe(3);
    expect(normalizePlace({...place,price:'unavailable'})?.restaurant.priceText).toBeNull();
  });
  it('does not treat missing ratings as zero, and rejects unsafe URLs',()=>{
    const result=normalizePlace({...place,totalScore:null,price:'Unknown',imageUrl:'javascript:alert(1)',website:'data:text/html,x'})!;
    expect(result.restaurant.googleRating).toBeNull();
    expect(result.restaurant.priceLevel).toBeNull();
    expect(result.restaurant.imageUrl).toBeNull();
    expect(result.restaurant.websiteUrl).toBeNull();
  });
  it('creates stable IDs for text-only reviews and caps source reviews',()=>{
    const raw={...place,reviews:Array.from({length:50},(_,i)=>({text:`Review ${i}`}))};
    expect(normalizePlace(raw)?.reviews).toHaveLength(40);
    expect(normalizePlace(raw)?.reviews[0].id).toBe(normalizePlace(raw)?.reviews[0].id);
  });
  it('refreshes invalid, future, missing, and expired timestamps only',()=>{
    const now=Date.parse('2026-10-25T00:00:00Z');
    expect(needsRefresh(null,FRESHNESS.details,now)).toBe(true);
    expect(needsRefresh('bad',FRESHNESS.details,now)).toBe(true);
    expect(needsRefresh('2026-10-26T00:00:00Z',FRESHNESS.details,now)).toBe(true);
    expect(needsRefresh('2026-10-24T18:00:00Z',FRESHNESS.details,now)).toBe(true);
    expect(needsRefresh('2026-10-24T19:00:00Z',FRESHNESS.details,now)).toBe(false);
  });
  it('coalesces equivalent nearby search keys without retaining exact location',()=>{
    expect(refreshKey({kind:'discovery',lat:37.87001,lng:-122.27001,query:'  Noodle   Shop '})).toBe(refreshKey({kind:'discovery',lat:37.87002,lng:-122.27002,query:'noodle shop'}));
  });
});

describe('Apify adapter',()=>{
  it('supports favorite search anywhere without requiring a city',()=>{
    expect(buildActorInput({query:'My favorite noodle shop'})).toMatchObject({searchStringsArray:['My favorite noodle shop'],scrapeReviewsPersonalData:false,reviewsSort:'newest'});
    expect(buildActorInput({query:'Noodles',city:'Tokyo'})).toHaveProperty('locationQuery','Tokyo');
  });
  it('fans out broad searches while keeping a typed query focused',()=>{
    const broad=buildActorInput({lat:43.47,lng:-80.54,radiusKm:10,maxPlaces:20});
    expect(broad.searchStringsArray).toEqual(expect.arrayContaining(['Chinese restaurant','Japanese restaurant','Korean restaurant','Vietnamese restaurant']));
    expect((broad.searchStringsArray as string[]).length).toBeGreaterThan(4);
    expect(buildActorInput({lat:43.47,lng:-80.54,query:'sushi'}).searchStringsArray).toEqual(['sushi']);
  });
  it('uses the fusion discovery query only when the user has not supplied one',()=>{
    expect(buildActorInput({mode:'fusion',city:'Berkeley'})).toHaveProperty('searchStringsArray',['East Asian fusion restaurant','Korean fusion restaurant','Japanese fusion restaurant']);
    expect(buildActorInput({mode:'fusion',city:'Berkeley',query:'Korean tacos'})).toHaveProperty('searchStringsArray',['Korean tacos']);
    expect(buildActorInput({mode:'for-you',city:'Berkeley'})).toHaveProperty('searchStringsArray',expect.arrayContaining(['Chinese restaurant','Japanese restaurant']));
  });
  it('caps paid expansion and uses a bounded polygon',()=>{
    const input=buildActorInput({lat:37.87,lng:-122.27,radiusKm:5,maxPlaces:999,maxReviews:999});
    expect(input).toMatchObject({maxCrawledPlacesPerSearch:40,maxReviews:40,maxImages:0,customGeolocation:{type:'Polygon'}});
    expect(buildActorInput({urls:['https://www.google.com/maps?cid=1']})).toHaveProperty('startUrls');
    expect(()=>buildActorInput({urls:['https://attacker.example/']})).toThrow();
    expect(()=>buildActorInput({lat:91,lng:0})).toThrow();
  });
  it('sets the provider charge cap, disables automatic restarts, and keeps tokens out of URLs',async()=>{
    const calls:Array<{url:string;init?:RequestInit}>=[];
    const fetcher=vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{calls.push({url:String(input),init});return Response.json({data:{id:'run1',actId:'actor',defaultDatasetId:'dataset1',status:'READY'}});}) as typeof fetch;
    const client=new ApifyClient('secret-token',fetcher);
    await client.start({query:'Noodles',city:'Berkeley'},1,'https://example.com/webhook','webhook-secret');
    const u=new URL(calls[0].url);
    expect(u.searchParams.get('maxTotalChargeUsd')).toBe('1');
    expect(u.searchParams.get('restartOnError')).toBe('false');
    expect(calls[0].url).not.toContain('secret-token');
    expect(calls[0].init?.headers).toMatchObject({Authorization:'Bearer secret-token'});
    const hooks=JSON.parse(atob(u.searchParams.get('webhooks')!));
    expect(JSON.parse(hooks[0].headersTemplate)).toEqual({'x-webhook-secret':'webhook-secret'});
  });
  it('does not automatically retry a failed paid launch',async()=>{
    const fetcher=vi.fn(async()=>{throw new Error('timeout');}) as typeof fetch;
    await expect(new ApifyClient('token',fetcher).start({query:'Noodles'})).rejects.toThrow('timeout');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

const queueJob={id:'job1',status:'running',kind:'details',input:{urls:['https://www.google.com/maps?cid=1']},run_id:'run1',dataset_id:'dataset1',reservation_id:'apify-budget',cursor_offset:0};
function dependencies(override:Partial<WorkerDependencies>={},responses:Record<string,unknown>={}) {
  const calls:Array<{name:string;args?:Record<string,unknown>}>=[];
  const rpc:Rpc=async(name,args)=>{calls.push({name,args});return {data:name in responses?responses[name]:name==='claim_refresh_jobs'?[queueJob]:name==='reserve_usage'?'reservation1':null,error:null};};
  const apify={start:vi.fn(),getRun:vi.fn(async()=>({id:'run1',actId:'actor',status:'SUCCEEDED',defaultDatasetId:'dataset1',usageTotalUsd:.01})),dataset:vi.fn(async()=>[place])};
  const extract=vi.fn(async()=>({foodQuality:.8,value:null,service:null,atmosphere:null,cuisines:['Chinese'],dishes:['noodles'],flavors:[],spice:null,fusion:false,reviewCount:1,confidence:.1,evidence:[],updatedAt:new Date().toISOString()}));
  return {deps:{rpc,apify,extract,anthropicKey:'test-key',extractModel:'claude-haiku-5-5',extractionVersion:'v1',...override} as WorkerDependencies,calls};
}

describe('durable worker',()=>{
  it('starts fresh discovery with twenty places and zero reviews',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'discovery',run_id:null,input:{query:'East Asian restaurant',city:'University Avenue, Waterloo'}}]});
    deps.apify.start=vi.fn(async()=>({id:'discovery-run',actId:'actor',status:'READY',defaultDatasetId:'discovery-dataset'}));
    await processRefreshJobs(deps);
    expect(deps.apify.start).toHaveBeenCalledWith({query:'East Asian restaurant',city:'University Avenue, Waterloo',maxPlaces:20,maxReviews:0},1,undefined,undefined);
    expect(calls.find(c=>c.name==='reserve_usage')?.args?.p_reserved_usd).toBe(1);
    expect(deps.extract).not.toHaveBeenCalled();
  });
  it('publishes all twenty discovery businesses without waiting for review extraction',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'discovery'}]});
    deps.apify.dataset=vi.fn(async(_id,offset)=>offset===0?Array.from({length:20},(_,i)=>({...place,placeId:`waterloo-${i}`,city:'Waterloo'})):[]);
    deps.extract=vi.fn(async()=>{throw new Error('Discovery must not invoke Claude');});
    expect(await processRefreshJobs(deps)).toEqual({processed:1,failed:0});
    const ingested=calls.filter(c=>c.name==='ingest_place');
    expect(ingested).toHaveLength(20);
    expect(ingested.every(c=>Array.isArray(c.args?.p_reviews)&&c.args.p_reviews.length===0)).toBe(true);
    expect(calls.filter(c=>c.name==='record_search_place').map(c=>c.args)).toEqual(Array.from({length:20},(_,i)=>({p_job_id:'job1',p_place_id:`waterloo-${i}`})));
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='succeeded'&&c.args?.p_offset===20)).toBe(true);
    expect(deps.apify.dataset).toHaveBeenNthCalledWith(1,'dataset1',0,20);
    expect(deps.apify.dataset).toHaveBeenNthCalledWith(2,'dataset1',20,1);
    expect(deps.extract).not.toHaveBeenCalled();
    expect(calls.filter(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic')).toHaveLength(0);
  });
  it('makes partial discovery businesses visible without settling an unfinished source run',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'discovery',cursor_offset:3}]});
    deps.apify.getRun=vi.fn(async()=>({id:'run1',actId:'actor',status:'RUNNING',defaultDatasetId:'dataset1',usageTotalUsd:.01}));
    deps.apify.dataset=vi.fn(async()=>Array.from({length:20},(_,i)=>({...place,placeId:`partial-waterloo-${i}`})));
    await processRefreshJobs(deps);
    expect(deps.apify.dataset).toHaveBeenCalledWith('dataset1',3,20);
    expect(calls.filter(c=>c.name==='ingest_place')).toHaveLength(20);
    expect(calls.filter(c=>c.name==='record_search_place')).toHaveLength(20);
    const recorded=calls.findIndex(c=>c.name==='record_search_place'&&c.args?.p_place_id==='partial-waterloo-0');
    const checkpoint=calls.findIndex(c=>c.name==='update_refresh_job'&&c.args?.p_offset===4);
    expect(recorded).toBeGreaterThan(-1);expect(recorded).toBeLessThan(checkpoint);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='running'&&c.args?.p_offset===23)).toBe(true);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='succeeded')).toBe(false);
    expect(calls.some(c=>c.name==='settle_usage')).toBe(false);
    expect(deps.extract).not.toHaveBeenCalled();
  });
  it('retains review scraping and Claude extraction for separate detail jobs',async()=>{
    const {deps,calls}=dependencies();
    await processRefreshJobs(deps);
    expect(deps.apify.dataset).toHaveBeenCalledWith('dataset1',0,1);
    expect(calls.find(c=>c.name==='ingest_place')?.args?.p_reviews).toHaveLength(1);
    expect(deps.extract).toHaveBeenCalledTimes(1);
    expect(calls.some(c=>c.name==='record_search_place')).toBe(false);
    expect(calls.some(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic')).toBe(true);
    const pending=dependencies({}, {claim_refresh_jobs:[{...queueJob,run_id:null}]});
    pending.deps.apify.start=vi.fn(async()=>({id:'details-run',actId:'actor',status:'READY',defaultDatasetId:'details-dataset'}));
    await processRefreshJobs(pending.deps);
    expect(pending.deps.apify.start).toHaveBeenCalledWith({urls:['https://www.google.com/maps?cid=1'],maxPlaces:20,maxReviews:40},1,undefined,undefined);
  });
  it('starts favorite lookup with five places and zero reviews, retaining the same spending cap',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'favorite-search',run_id:null,input:{query:'Pho 99',city:'Coquitlam'}}]});
    deps.apify.start=vi.fn(async()=>({id:'favorite-run',actId:'actor',status:'READY',defaultDatasetId:'favorite-dataset'}));
    await processRefreshJobs(deps);
    expect(deps.apify.start).toHaveBeenCalledWith({query:'Pho 99',city:'Coquitlam',maxPlaces:5,maxReviews:0},1,undefined,undefined);
    expect(calls.find(c=>c.name==='reserve_usage')?.args?.p_reserved_usd).toBe(1);
    expect(deps.extract).not.toHaveBeenCalled();
  });
  it('ingests all five favorite matches and completes immediately without Claude',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'favorite-search'}]});
    deps.apify.dataset=vi.fn(async(_id,offset)=>offset===0?Array.from({length:5},(_,i)=>({...place,placeId:`favorite-${i}`,title:`Pho 99 ${i}`})):[]);
    deps.extract=vi.fn(async()=>{throw new Error('Favorite search must not invoke Claude');});
    expect(await processRefreshJobs(deps)).toEqual({processed:1,failed:0});
    const ingested=calls.filter(c=>c.name==='ingest_place');
    expect(ingested).toHaveLength(5);
    expect(ingested.every(c=>Array.isArray(c.args?.p_reviews)&&c.args.p_reviews.length===0)).toBe(true);
    expect(calls.filter(c=>c.name==='record_search_place').map(c=>c.args)).toEqual(Array.from({length:5},(_,i)=>({p_job_id:'job1',p_place_id:`favorite-${i}`})));
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='succeeded'&&c.args?.p_offset===5)).toBe(true);
    expect(deps.apify.dataset).toHaveBeenNthCalledWith(1,'dataset1',0,5);
    expect(deps.apify.dataset).toHaveBeenNthCalledWith(2,'dataset1',5,1);
    expect(deps.extract).not.toHaveBeenCalled();
    expect(calls.filter(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic')).toHaveLength(0);
  });
  it('publishes partial favorite matches while the source is running without releasing its budget reservation',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'favorite-search',cursor_offset:2}]});
    deps.apify.getRun=vi.fn(async()=>({id:'run1',actId:'actor',status:'RUNNING',defaultDatasetId:'dataset1',usageTotalUsd:.01}));
    await processRefreshJobs(deps);
    expect(deps.apify.dataset).toHaveBeenCalledWith('dataset1',2,5);
    expect(calls.some(c=>c.name==='ingest_place')).toBe(true);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='running'&&c.args?.p_offset===3)).toBe(true);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='succeeded')).toBe(false);
    expect(calls.some(c=>c.name==='settle_usage')).toBe(false);
    expect(deps.extract).not.toHaveBeenCalled();
  });
  it('keeps an empty partial favorite dataset running until the source finishes',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,kind:'favorite-search'}]});
    deps.apify.getRun=vi.fn(async()=>({id:'run1',actId:'actor',status:'RUNNING',defaultDatasetId:'dataset1'}));
    deps.apify.dataset=vi.fn(async()=>[]);
    await processRefreshJobs(deps);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='succeeded')).toBe(false);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='running')).toBe(true);
  });
  it('keeps detailed review processing gated on source completion',async()=>{
    const {deps}=dependencies();
    deps.apify.getRun=vi.fn(async()=>({id:'run1',actId:'actor',status:'RUNNING',defaultDatasetId:'dataset1'}));
    await processRefreshJobs(deps);
    expect(deps.apify.dataset).not.toHaveBeenCalled();
    expect(deps.extract).not.toHaveBeenCalled();
  });
  it('holds an ambiguous Apify launch rather than launching it twice',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,status:'queued',run_id:null}]});
    deps.apify.start=vi.fn(async()=>{throw new Error('timeout');});
    await processRefreshJobs(deps);
    expect(deps.apify.start).toHaveBeenCalledTimes(1);
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='uncertain')).toBe(true);
    expect(calls.some(c=>c.name==='settle_usage')).toBe(false);
  });
  it('does not launch an Actor when a budget reservation is denied',async()=>{
    const {deps,calls}=dependencies({}, {claim_refresh_jobs:[{...queueJob,run_id:null}],reserve_usage:null});
    await processRefreshJobs(deps);
    expect(deps.apify.start).not.toHaveBeenCalled();
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='budget_limited')).toBe(true);
  });
  it('ingests detailed review pages, checkpoints, and explicitly releases the lease',async()=>{
    const {deps,calls}=dependencies();
    expect(await processRefreshJobs(deps)).toEqual({processed:1,failed:0});
    expect(calls.find(c=>c.name==='ingest_place')?.args?.p_record).toMatchObject({id:'place-1'});
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='ingesting'&&c.args?.p_offset===1)).toBe(true);
    expect(calls.some(c=>c.name==='release_refresh_job')).toBe(true);
    expect(calls.find(c=>c.name==='claim_refresh_jobs')?.args?.p_limit).toBe(1);
  });
  it('settles a failed analysis at what it cost, records why, and moves on instead of retrying the job',async()=>{
    const {deps,calls}=dependencies();
    deps.extract=vi.fn(async(_reviews,options)=>{await options.onUsage({model:'claude-haiku-5-5',inputTokens:1000,outputTokens:100});throw new TasteError('INVALID_RESPONSE','Taste provider returned an invalid interpretation. Please retry.','schema mismatch at observations.0.quote');});
    expect(await processRefreshJobs(deps)).toEqual({processed:1,failed:0});
    const charges=calls.filter(c=>c.name==='settle_usage'&&c.args?.p_id==='reservation1');
    expect(charges).toHaveLength(1);expect(charges[0].args?.p_actual_usd).toBeCloseTo(.00015,10);
    const hash=await sourceHash(normalizePlace(place)!.reviews,'v1','claude-haiku-5-5');
    expect(calls.find(c=>c.name==='record_analysis_failure')?.args).toEqual({p_place_id:'place-1',p_review_ids:['r1'],p_source_hash:hash,p_reason:'INVALID_RESPONSE: schema mismatch at observations.0.quote'});
    expect(calls.some(c=>c.name==='put_features')).toBe(false);
    expect(calls.filter(c=>c.name==='retry_refresh_job')).toHaveLength(0);
    // The job moved past this restaurant to the next one.
    expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='ingesting'&&c.args?.p_offset===1)).toBe(true);
    // A later run is a new paid operation with its own reservation, never a reuse of a settled one.
    await processRefreshJobs(deps);
    const paid=calls.filter(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic');
    expect(paid).toHaveLength(2);expect(paid[0].args?.p_operation).not.toBe(paid[1].args?.p_operation);
  });
  it.each([{inputTokens:100_000,expected:.0105},{inputTokens:100_001,expected:.0525005}])('accounts for the Haiku long-input pricing threshold at $inputTokens tokens',async({inputTokens,expected})=>{
    const {deps,calls}=dependencies();
    deps.extract=vi.fn(async(_reviews,options)=>{
      await options.onUsage({model:'claude-haiku-5-5',inputTokens,outputTokens:1000});
      return {foodQuality:null,value:null,service:null,atmosphere:null,cuisines:[],dishes:[],flavors:[],spice:null,fusion:false,reviewCount:1,confidence:0,evidence:[],updatedAt:new Date().toISOString()};
    });
    await processRefreshJobs(deps);
    const charge=calls.find(c=>c.name==='settle_usage'&&c.args?.p_id==='reservation1');
    expect(charge?.args?.p_actual_usd).toBeCloseTo(expected,8);
  });
  it('holds the full reservation during all eight concurrent chunks, then settles their total once',async()=>{
    const {deps,calls}=dependencies();
    deps.extract=vi.fn(async(_reviews,options)=>{
      await Promise.all(Array.from({length:8},()=>options.onUsage({model:'claude-haiku-5-5',inputTokens:1000,outputTokens:1000})));
      expect(calls.filter(c=>c.name==='settle_usage'&&c.args?.p_id==='reservation1')).toHaveLength(0);
      return {foodQuality:null,value:null,service:null,atmosphere:null,cuisines:[],dishes:[],flavors:[],spice:null,fusion:false,reviewCount:40,confidence:0,evidence:[],updatedAt:new Date().toISOString()};
    });
    await processRefreshJobs(deps);
    const charges=calls.filter(c=>c.name==='settle_usage'&&c.args?.p_id==='reservation1').map(c=>Number(c.args?.p_actual_usd));
    expect(charges).toHaveLength(1);expect(charges[0]).toBeCloseTo(.0048,8);
    expect(deps.apify.dataset).toHaveBeenCalledWith('dataset1',0,1);
    expect(deps.extract).toHaveBeenCalledWith(expect.any(Array),expect.objectContaining({timeoutMs:25_000}));
  });
  it('settles reported plus ceiling-estimated spending when one chunk has an unknown outcome',async()=>{
    const {deps,calls}=dependencies();
    deps.extract=vi.fn(async(_reviews,options)=>{
      await options.onUsage({model:'claude-haiku-5-5',inputTokens:1000,outputTokens:1000});
      await options.onUsage({model:'claude-haiku-5-5',inputTokens:20_000,outputTokens:6144,estimated:true});
      throw new TasteError('PROVIDER','Taste interpretation could not connect. Your answers have not been discarded.','timed out after 25s');
    });
    expect(await processRefreshJobs(deps)).toEqual({processed:1,failed:0});
    expect(calls.find(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic')?.args?.p_reserved_usd).toBe(.1);
    const charges=calls.filter(c=>c.name==='settle_usage'&&c.args?.p_id==='reservation1');
    expect(charges).toHaveLength(1);expect(charges[0].args?.p_actual_usd).toBeCloseTo((21_000*.1+7144*.5)/1_000_000,10);
    expect(calls.find(c=>c.name==='record_analysis_failure')?.args?.p_reason).toBe('PROVIDER: timed out after 25s');
    expect(calls.some(c=>c.name==='record_refresh_error')).toBe(false);
  });
  it('redacts secrets from recorded failure reasons and caps their length',()=>{
    const reason=failureReason(new TasteError('PROVIDER','x','HTTP 401 authentication_error: bad key sk-ant-api03-abc_DEF apify_api_XYZ sb_secret_123 Bearer eyJhbGciOi'));
    expect(reason).toBe('PROVIDER: HTTP 401 authentication_error: bad key [redacted] [redacted] [redacted] Bearer [redacted]');
    expect(failureReason(new Error('a'.repeat(500)))).toHaveLength(300);
    expect(failureReason('not an error')).toBe('Unknown failure');
  });
  it('keeps the reservation when a completed extraction supplies no usage information',async()=>{
    const {deps,calls}=dependencies();
    await processRefreshJobs(deps);
    expect(calls.filter(c=>c.name==='settle_usage'&&c.args?.p_id==='reservation1')).toHaveLength(0);
  });
  it('reserves the larger total needed by older Haiku extraction models',async()=>{
    const {deps,calls}=dependencies({extractModel:'claude-haiku-4-5-20251001'});
    await processRefreshJobs(deps);
    expect(calls.find(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic')?.args?.p_reserved_usd).toBe(.5);
  });
  it('uses feature cache without another paid extraction',async()=>{
    const {deps,calls}=dependencies();
    const hash=await sourceHash(normalizePlace(place)!.reviews,'v1','claude-haiku-5-5');
    const original=deps.rpc;
    deps.rpc=async(name,args)=>name==='get_cached_features'?{data:{sourceHash:hash,features:await dependencies().deps.extract([],{} as never)},error:null}:original(name,args);
    await processRefreshJobs(deps);
    expect(deps.extract).not.toHaveBeenCalled();
    expect(calls.filter(c=>c.name==='reserve_usage'&&c.args?.p_provider==='anthropic')).toHaveLength(0);
  });
  it('does not trust callback dataset IDs and treats a duplicate completed callback idempotently',async()=>{
    const {deps,calls}=dependencies({}, {get_job_by_run:{...queueJob,status:'succeeded'}});
    expect(await reconcileWebhook('run1',deps)).toBe(true);
    expect(deps.apify.getRun).not.toHaveBeenCalled();
    expect(calls.filter(c=>c.name==='update_refresh_job')).toHaveLength(0);
  });
  it('rejects callbacks for unowned runs before contacting the provider',async()=>{
    const {deps}=dependencies({}, {get_job_by_run:null});
    expect(await reconcileWebhook('unknown-run',deps)).toBe(false);
    expect(deps.apify.getRun).not.toHaveBeenCalled();
  });
  it('requires nonempty matching secrets',async()=>{
    expect(await safeSecretEqual('secret','secret')).toBe(true);
    expect(await safeSecretEqual('wrong','secret')).toBe(false);
    expect(await safeSecretEqual('',undefined)).toBe(false);
  });
});

it('retains translated reviews when the original text is blank',()=>{
 const result=normalizePlace({...place,reviews:[{reviewId:'translated',text:'  ',textTranslated:'The noodles are excellent.'}]});
 expect(result?.reviews[0]?.text).toBe('The noodles are excellent.');
});
it('does not launch a paid details scrape without an extraction key',async()=>{
 const {deps,calls}=dependencies({anthropicKey:undefined},{claim_refresh_jobs:[{...queueJob,run_id:null}]});
 expect(await processRefreshJobs(deps)).toEqual({processed:0,failed:1});
 expect(deps.apify.start).not.toHaveBeenCalled();
 expect(calls.some(c=>c.name==='retry_refresh_job')).toBe(true);
 expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='succeeded')).toBe(false);
});
it('reports model budget exhaustion without advancing past an unanalyzed restaurant',async()=>{
 const {deps,calls}=dependencies({}, {reserve_usage:null});
 expect(await processRefreshJobs(deps)).toEqual({processed:0,failed:1});
 expect(deps.extract).not.toHaveBeenCalled();
 expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_status==='budget_limited')).toBe(true);
 expect(calls.some(c=>c.name==='update_refresh_job'&&c.args?.p_offset===1)).toBe(false);
 expect(calls.some(c=>c.name==='release_refresh_job')).toBe(true);
});
