'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import FirstSearchTutorial from './FirstSearchTutorial';
import SearchLoadingScreen from './SearchLoadingScreen';
import FieldGuideHero from './FieldGuideHero';
import LocationSearch from './LocationSearch';
import HomeAddress from './HomeAddress';
import AccountDetails, { type AccountUser } from './AccountDetails';
import EmailAccount, { type EmailMode } from './EmailAccount';
import MatchInsights from './MatchInsights';
import SearchHistory from './SearchHistory';
import RadiusControl from './RadiusControl';
import SearchOptions from './SearchOptions';
import { DEFAULT_PREFERENCES, PREFERENCES_KEY, parsePreferences, type SearchPreferences, type DistanceUnits } from '@/lib/preferences';
import RestaurantActions from './RestaurantActions';
import { classifyRestaurant, CUISINES, FOOD_TYPES } from '@/lib/food-taxonomy';
import HomepageDemo from './HomepageDemo';
import PromoVideo from './PromoVideo';
import SiteFooter from './SiteFooter';
import InAppBrowserNotice from './InAppBrowserNotice';
import { GuestAccount, SavePrompt } from './SaveAccount';
import { buildDeviceCache, clearDeviceCache, readDeviceCache, savePromptKey, writeDeviceCache, type DeviceCache } from './device-cache';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { DiscoverInput, DiscoverResponse, Favorite, FeedbackItem, FeedbackSentiment, Location, MealCheckin, RankedRestaurant, RefreshJob, Restaurant, SavedLocation, SavedSearch, SavedSearchSummary, TasteInput, TasteProfile } from '@/lib/contracts';
import { parseTasteGoal, TASTE_GOAL_OPTIONS, type TasteGoal } from '@/lib/taste-goals';
import { authNotice, inAppBrowser, distanceLabel, favoriteFromRestaurant, goalDraftKey, mergeDiscoveryResults, parseDraft, parseGoalDraft, priceLabel, REASONS, safeExternalUrl, toggleReason, validFavorites } from './ui-helpers';

const RestaurantMap = dynamic(() => import('./RestaurantMap'), { ssr: false, loading: () => <div className="empty">Loading map…</div> });
type Session = { tutorialCompleted?: boolean; user: AccountUser | null; configured: boolean; providers?: { google: boolean; email: boolean; guest?: boolean }; adopted?: boolean; demo: boolean; dataMode: 'live' | 'demo'; profile: TasteProfile | null; answers: TasteInput | null; personalized?:boolean; warning?:string; homeAddress?: SavedLocation | null };
type Stage = 'loading' | 'connection-error' | 'login' | 'questionnaire' | 'interpretation' | 'location' | 'explore' | 'saved' | 'account' | 'options';
type FavoriteSearch = { id: number; searchId: string; query: string; city: string; proximity?: Location; startedAt: number; phase: 'searching' | 'complete' | 'stopped' };
type FavoriteSearchJob = { search: FavoriteSearch; job: RefreshJob };
type DiscoveryIntent = { id: string; input: DiscoverInput & { searchId: string }; startedAt: number };
type DiscoveryPayload = DiscoverResponse & { searchPhase?: 'places' | 'reviews' | 'complete'; enrichmentJob?: RefreshJob | null };
type DiscoveryJob = { job: RefreshJob; intent: DiscoveryIntent; phase: 'places' | 'reviews' };
const BAY_AREAS = [{ label: 'Berkeley', lat: 37.8715, lng: -122.273 }, { label: 'Oakland', lat: 37.8044, lng: -122.2712 }, { label: 'San Francisco', lat: 37.7749, lng: -122.4194 }];

async function request<T>(url: string, body?: unknown, method?: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: method ?? (body === undefined ? 'GET' : 'POST'), credentials: 'same-origin', cache: 'no-store', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { throw new Error('The response could not be read. Please try again.'); }
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'That did not finish. Please try again.');
  return data as T;
}

function Bowl({ className = '' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 120 100" fill="none" aria-hidden="true"><path d="M18 47h84c-3 26-18 37-42 37S21 73 18 47Z" fill="currentColor"/><path d="M25 57h70M40 88h40" stroke="currentColor" strokeWidth="6" strokeLinecap="round"/><path d="M42 14c-12 12 10 14 0 25m21-29c-12 12 10 14 0 25m20-18c-12 12 10 14 0 25" stroke="currentColor" strokeWidth="5" strokeLinecap="round"/></svg>;
}

function RestaurantPhoto({ restaurant }: { restaurant: Restaurant }) {
  const [failed, setFailed] = useState(false);
  const image = safeExternalUrl(restaurant.imageUrl);
  return image && !failed ? <img className="restaurant-photo" src={image} alt={`Food at ${restaurant.name}`} loading="lazy" onError={() => setFailed(true)} /> : <div className="restaurant-photo photo-fallback"><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M9 14h8l3-4h8l3 4h8v23H9z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><circle cx="24" cy="25" r="7" stroke="currentColor" strokeWidth="2"/></svg><span>Photo unavailable</span></div>;
}

function RestaurantTags({ restaurant }: { restaurant: Restaurant }) {
  const tags = classifyRestaurant(restaurant);
  return <div className="restaurant-tags" aria-label="Cuisine and food types">{tags.cuisines.map(cuisine => <span key={`c-${cuisine}`}>{cuisine}</span>)}{tags.foodTypes.map(id => <span className="food-tag" key={`f-${id}`}>{FOOD_TYPES.find(food => food.id === id)?.label ?? id}</span>)}</div>;
}

function PriceInfo({ restaurant }: { restaurant: Restaurant }) {
  const value = priceLabel(restaurant.priceLevel, restaurant.priceText);
  if (restaurant.priceText || restaurant.priceLevel) return <>{value}</>;
  const source = safeExternalUrl(restaurant.websiteUrl) ?? safeExternalUrl(restaurant.sourceUrl);
  return source ? <a href={source} target="_blank" rel="noreferrer">Check prices ↗</a> : <>{value}</>;
}

type Filters = { radiusKm: number; mode: 'for-you' | 'fusion'; cuisine: string; foodType: string; query: string; maxPrice: number };
function SearchFilters({ filters, onChange, units, onValidityChange }: { filters: Filters; onChange: (patch: Partial<Filters>) => void; units: DistanceUnits; onValidityChange: (valid: boolean) => void }) {
  return <div className="filters"><RadiusControl key={units} value={filters.radiusKm} units={units} onChange={radiusKm => onChange({ radiusKm })} onValidityChange={onValidityChange} /><label>Price<select value={filters.maxPrice} onChange={event => onChange({ maxPrice: Number(event.target.value) })}><option value="4">Any price</option><option value="1">$</option><option value="2">Up to $$</option><option value="3">Up to $$$</option></select></label><label>Cuisine<select value={filters.cuisine} onChange={event => onChange({ cuisine: event.target.value })}><option value="">All cuisines</option>{CUISINES.map(cuisine => <option value={cuisine} key={cuisine}>{cuisine}</option>)}</select></label><label>Food type<select value={filters.foodType} onChange={event => onChange({ foodType: event.target.value })}><option value="">Any food</option>{FOOD_TYPES.map(food => <option value={food.id} key={food.id}>{food.label}</option>)}</select></label></div>;
}

function Details({ item, actions, onClose }: { item: RankedRestaurant; actions: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const r = item.restaurant;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, textarea, select') ?? []);
      if (!nodes.length) { event.preventDefault(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('keydown', handleKey); document.body.style.overflow = oldOverflow; previous?.focus(); };
  }, [onClose]);
  return <div className="dialog-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}><div className="detail-dialog" role="dialog" aria-modal="true" aria-labelledby="detail-title" tabIndex={-1} ref={dialog}>
    <button className="button close-dialog" onClick={onClose} aria-label="Close restaurant details">Close ×</button>
    <RestaurantPhoto restaurant={r} /><div className="detail-content"><p className="eyebrow">{r.cuisines.join(' · ') || 'Cuisine details pending'} · {r.city}</p><h2 id="detail-title">{r.name}</h2><p>{r.address}</p><p className="small">Pricing: <PriceInfo restaurant={r} /></p>
    {actions}<div className="inline-actions"><a className="button" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(r.address)}&destination_place_id=${encodeURIComponent(r.id)}`} target="_blank" rel="noreferrer">Get directions ↗</a></div>
    <section className="field-note"><MatchInsights item={item} expanded /></section>
    <div className="details-grid"><section><h3>Dishes to explore</h3><p>{r.features?.dishes.length ? r.features.dishes.join(', ') : 'We do not have enough dish information yet.'}</p></section><section><h3>Listed hours</h3>{r.hours.length ? <ul>{r.hours.map((hour, index) => <li key={index}>{hour}</li>)}</ul> : <p>Hours are unavailable. Check with the restaurant before visiting.</p>}<p className="small">Details checked {new Date(r.fetchedAt).toLocaleDateString()}. Hours can change.</p></section></div>
    <section><h3>What the reviews say</h3>{r.features?.evidence.length ? r.features.evidence.map(evidence => <blockquote key={`${evidence.id}-${evidence.aspect}`} className={evidence.aspect === 'cleanliness' ? 'concern' : ''}><span className="eyebrow">{evidence.aspect === 'cleanliness' ? 'Reported cleanliness concern' : evidence.aspect}</span><p>{evidence.text}</p>{safeExternalUrl(evidence.sourceUrl) && <a href={safeExternalUrl(evidence.sourceUrl)} target="_blank" rel="noreferrer">Review source ↗</a>}</blockquote>) : <p>There is not enough review evidence to explain this place yet.</p>}</section>
    <p className="small">Google rating: {r.googleRating ?? 'Unavailable'}{r.googleRating !== null ? '/5' : ''} · {r.reviewCount} reviews. Your recommendation order uses your tastes and food evidence.</p>
    {safeExternalUrl(r.sourceUrl) && <a href={safeExternalUrl(r.sourceUrl)} target="_blank" rel="noreferrer">View the Google Maps listing ↗</a>}
    </div></div></div>;
}

function FavoritePicker({ editing, children }: { editing: boolean; children: ReactNode }) {
  return editing ? <details className="taste-add-favorite"><summary>Add a favourite restaurant</summary>{children}</details> : <>{children}</>;
}

export default function EastEatsApp() {
  const [stage, setStage] = useState<Stage>('loading');
  const [quizStep, setQuizStep] = useState(0);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showSearchGuide, setShowSearchGuide] = useState(true);
  const [toast, setToast] = useState('');
  const [gps, setGps] = useState<Location | null>(null);
  const gpsRef = useRef<Location | null>(null); gpsRef.current = gps;
  const [geoStatus, setGeoStatus] = useState<'pending' | 'ready' | 'unavailable'>('pending');
  const historyPop = useRef(false);
  const historyReady = useRef(false);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const locationOperation = useRef(0);
  const accountReturn = useRef<Stage>('location');
  const optionsReturn = useRef<Stage>('location');
  const [preferences, setPreferences] = useState<SearchPreferences>({ ...DEFAULT_PREFERENCES });
  const preferencesRef = useRef(preferences); preferencesRef.current = preferences;
  const [radiusValid, setRadiusValid] = useState(true);
  const [preferenceWarning, setPreferenceWarning] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [goal, setGoal] = useState<TasteGoal>('balanced');
  const [draftReady, setDraftReady] = useState(false);
  const [profile, setProfile] = useState<TasteProfile | null>(null);
  const [personalized, setPersonalized] = useState(true);
  const [correction, setCorrection] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [emailMode, setEmailMode] = useState<EmailMode>('closed');
  const [emailFocus, setEmailFocus] = useState(0);
  // With guest mode on, the first screen is just "Try it now"; sign-in only appears after the header's Sign in link.
  const [signInOpen, setSignInOpen] = useState(false);
  const [inApp, setInApp] = useState<string | null>(null);
  const [savePrompt, setSavePrompt] = useState(false);
  const [deviceList, setDeviceList] = useState<DeviceCache | null>(null);
  const pendingRestore = useRef<DeviceCache | null>(null);
  const [searchName, setSearchName] = useState('');
  const [searchCity, setSearchCity] = useState('');
  const [searchResults, setSearchResults] = useState<Restaurant[] | null>(null);
  const [favoriteSearch, setFavoriteSearch] = useState<FavoriteSearch | null>(null);
  const [favoriteJob, setFavoriteJob] = useState<FavoriteSearchJob | null>(null);
  const favoriteSearchId = useRef(0);
  const favoriteRequest = useRef<AbortController | null>(null);
  const [location, setLocation] = useState<Location | null>(null);
  const [areaLabel, setAreaLabel] = useState('Nearby');
  const [homeAddress, setHomeAddress] = useState<SavedLocation | null>(null);
  const [addressField, setAddressField] = useState({ label: '', clear: false, version: 0 });
  const locationChoice = useRef<'home' | 'manual' | 'gps' | null>(null);
  const [filters, setFilters] = useState({ radiusKm: 1, mode: 'for-you' as 'for-you' | 'fusion', cuisine: '', foodType: '', query: '', maxPrice: 4 });
  useEffect(() => {
    try { const saved = parsePreferences(localStorage.getItem(PREFERENCES_KEY)); setPreferences(saved); preferencesRef.current = saved; setFilters(current => ({ ...current, radiusKm: saved.radiusKm })); } catch { /* Defaults work without browser storage. */ }
  }, []);
  const [queryDraft, setQueryDraft] = useState('');
  const [results, setResults] = useState<DiscoverResponse | null>(null);
  const [pendingResults, setPendingResults] = useState<DiscoverResponse | null>(null);
  const [discoveryIntent, setDiscoveryIntent] = useState<DiscoveryIntent | null>(null);
  const activeDiscovery = useRef<DiscoveryIntent | null>(null);
  const [discoveryJob, setDiscoveryJob] = useState<DiscoveryJob | null>(null);
  const [discoveryPhase, setDiscoveryPhase] = useState<'idle' | 'places' | 'reviews' | 'complete' | 'stopped'>('idle');
  const appliedResults = useRef<DiscoverResponse | null>(null);
  const displayedLocation = useRef<Location | null>(null);
  const displayedInput = useRef<DiscoverInput | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [savedPlaces, setSavedPlaces] = useState<Restaurant[]>([]);
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const savingRef = useRef(new Set<string>());
  const tutorialSaves = useRef(new Set<string>());
  const [selected, setSelected] = useState<RankedRestaurant | null>(null);
  const mounted = useRef(true);
  const bootVersion = useRef(0);

  const [searchHistory, setSearchHistory] = useState<SavedSearchSummary[]>([]);
  const [currentSearch, setCurrentSearch] = useState<SavedSearchSummary | null>(null);
  const currentSearchId = useRef<string | null>(null);
  const snapshotVersion = useRef(0);
  const historyRequest = useRef<AbortController | null>(null);
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [feedbackIds, setFeedbackIds] = useState<string[]>([]);
  const feedbackPending = useRef(new Set<string>());
  const feedbackReadVersion = useRef(0);
  const [mealIds, setMealIds] = useState<string[]>([]);
  const mealPending = useRef(new Set<string>());
  const [pendingMeal, setPendingMeal] = useState<MealCheckin | null>(null);
  const [completedRun, setCompletedRun] = useState<{ searchId: string; account: number; context: number } | null>(null);

  useEffect(() => {
    if (!session?.user) return;
    let cancelled = false;
    if (!navigator.geolocation) { setGeoStatus('unavailable'); return; }
    setGeoStatus('pending');
    navigator.geolocation.getCurrentPosition(position => {
      if (cancelled) return;
      const point = { lat: position.coords.latitude, lng: position.coords.longitude };
      setGps(point); setGeoStatus('ready');
      if (!locationChoice.current) { setLocation(current => current ?? point); setAreaLabel('Near you'); }
    }, () => { if (!cancelled) setGeoStatus('unavailable'); }, { timeout: 10000, maximumAge: 300000 });
    return () => { cancelled = true; };
  }, [session?.user?.id]);
  useEffect(() => {
    if (stage === 'loading' || stage === 'connection-error') return;
    if (historyPop.current) { historyPop.current = false; return; }
    const previous = window.history.state?.eastEats;
    const state = { ...window.history.state, eastEats: { stage, quizStep, user: session?.user?.id ?? null, previousStage: previous?.stage, previousQuizStep: previous?.quizStep } };
    if (!historyReady.current || stage === 'login') { window.history.replaceState(state, ''); historyReady.current = true; }
    else if (window.history.state?.eastEats?.stage !== stage || window.history.state?.eastEats?.quizStep !== quizStep) window.history.pushState(state, '');
  }, [stage, quizStep, session?.user?.id]);
  useEffect(() => {
    const back = (event: PopStateEvent) => {
      const entry = event.state?.eastEats;
      if (!entry || !session?.user || entry.user !== session.user.id || ['login', 'loading', 'connection-error'].includes(entry.stage)) return;
      historyPop.current = true; setSelected(null); setError(''); setStage(entry.stage); setQuizStep(Math.min(entry.quizStep ?? 0, 2 + favorites.length));
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [session?.user, favorites.length]);
  useEffect(() => { if (stage === 'questionnaire') requestAnimationFrame(() => document.querySelector<HTMLElement>('.quiz-heading')?.focus()); }, [stage, quizStep, showTutorial]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 8000); return () => clearTimeout(timer); }, [toast]);
  async function dismissTutorial() {
    await request('/api/tutorial', {}, 'PUT');
    // Places saved only because the tutorial asked are put back, so the real list starts clean.
    const practice = [...tutorialSaves.current];
    tutorialSaves.current.clear();
    const removed: string[] = [];
    for (const id of practice) {
      try { await request(`/api/saved/${encodeURIComponent(id)}`, undefined, 'DELETE'); removed.push(id); } catch { /* It stays saved; they can remove it from Saved. */ }
    }
    if (removed.length) setSavedPlaces(places => places.filter(place => !removed.includes(place.id)));
    setShowTutorial(false); setSession(current => current ? { ...current, tutorialCompleted: true } : current);
    setNotice(`That’s the end of the demo.${removed.length ? ' The place you saved during it was removed.' : ''} Your search stays in Your searches, and everything from here is yours.`);
  }


  function rememberSearch(summary: SavedSearchSummary) {
    setSearchHistory(items => [summary, ...items.filter(item => item.id !== summary.id)]);
  }
  function stopDiscovery() {
    activeDiscovery.current = null; setDiscoveryIntent(null); setDiscoveryJob(null); setPendingResults(null); setDiscoveryPhase('idle');
    setBusy(value => value === 'discover' ? '' : value);
  }
  function applySnapshot(search: SavedSearch, dataMode: 'live' | 'demo' = 'live') {
    const input = search.input; displayedInput.current = input; setRadiusValid(true);
    displayedLocation.current = { lat: input.lat, lng: input.lng };
    currentSearchId.current = search.id; setCurrentSearch(search); rememberSearch(search);
    setLocation({ lat: input.lat, lng: input.lng }); setAreaLabel(search.areaLabel); locationChoice.current = 'manual';
    setFilters({ radiusKm: input.radiusKm, mode: input.mode, cuisine: input.cuisine, foodType: input.foodType ?? '', query: input.query, maxPrice: input.maxPrice ?? 4 }); setQueryDraft(input.query);
    const snapshot: DiscoverResponse = { items: search.items, job: null, refreshing: false, profileVersion: 0, dataMode };
    appliedResults.current = snapshot; setResults(snapshot); setDiscoveryPhase('complete'); setSelected(null); setStage('explore');
    if (search.warning) setNotice(search.warning);
  }
  function applyDeviceSnapshot(search: SavedSearch) {
    // The list came from this device, not the server, so it isn't a saved search to reopen or update.
    const input = search.input; displayedInput.current = input; setRadiusValid(true);
    displayedLocation.current = { lat: input.lat, lng: input.lng };
    currentSearchId.current = null; setCurrentSearch({ id: search.id, title: search.title, areaLabel: search.areaLabel, resultCount: search.items.length, createdAt: search.createdAt, updatedAt: search.updatedAt, lastOpenedAt: search.lastOpenedAt });
    setLocation({ lat: input.lat, lng: input.lng }); setAreaLabel(search.areaLabel); locationChoice.current = 'manual';
    setFilters({ radiusKm: input.radiusKm, mode: input.mode, cuisine: input.cuisine, foodType: input.foodType ?? '', query: input.query, maxPrice: input.maxPrice ?? 4 }); setQueryDraft(input.query);
    const snapshot: DiscoverResponse = { items: search.items, job: null, refreshing: false, profileVersion: 0, dataMode: 'live' };
    appliedResults.current = snapshot; setResults(snapshot); setDiscoveryPhase('complete'); setSelected(null); setStage('explore');
    setNotice('Here’s your last list from this device. Refresh search for fresh results.');
  }
  async function openSearch(id: string) {
    const version = ++snapshotVersion.current; const account = bootVersion.current;
    historyRequest.current?.abort(); const controller = new AbortController(); historyRequest.current = controller;
    stopDiscovery(); setSelected(null); setBusy('history'); setError('');
    try {
      const data = await request<{ search: SavedSearch }>(`/api/searches/${encodeURIComponent(id)}`, undefined, undefined, controller.signal);
      if (controller.signal.aborted || version !== snapshotVersion.current || account !== bootVersion.current) return;
      applySnapshot(data.search, session?.dataMode ?? 'live');
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.current-search-title')?.focus({ preventScroll: true }));
    } catch (e) { if (!controller.signal.aborted && version === snapshotVersion.current) setError(e instanceof Error ? e.message : 'Could not open that saved search.'); }
    finally { if (!controller.signal.aborted && version === snapshotVersion.current) setBusy(''); }
  }
  function newSearch() {
    locationOperation.current += 1;
    snapshotVersion.current += 1; historyRequest.current?.abort(); stopDiscovery();
    currentSearchId.current = null; setCurrentSearch(null); setResults(null); appliedResults.current = null; setSelected(null);
    setRadiusValid(true); setFilters({ radiusKm: preferencesRef.current.radiusKm, mode: 'for-you', cuisine: '', foodType: '', query: '', maxPrice: 4 }); setQueryDraft('');
    displayedInput.current = null;
    setLocation(homeAddress ?? gps); setAreaLabel(homeAddress?.label ?? (gps ? 'Near you' : 'Nearby')); locationChoice.current = homeAddress ? 'home' : null;
    setAddressField(current => ({ label: homeAddress?.label ?? '', clear: Boolean(homeAddress), version: current.version + 1 }));
    setError(''); setNotice(''); setBusy(''); setStage('location');
  }

  const boot = useCallback(async () => {
    const version = ++bootVersion.current;
    setError('');
    try {
      const data = await request<Session>('/api/session');
      // Two session reads can overlap (a page restored from the back-forward cache, React's dev double
      // mount). Only the one that moved the guest says so, so keep its message even if a newer read wins.
      const adopted = 'You’re signed in. Your tastes, lists and likes from this device came with you.';
      if (data.adopted && mounted.current && version !== bootVersion.current) { setNotice(adopted); return; }
      if (!mounted.current || version !== bootVersion.current) return;
      setSession(data); setShowTutorial(Boolean(data.user && data.tutorialCompleted === false)); setProfile(data.profile); setPersonalized(data.personalized ?? true); if(data.warning)setNotice(data.warning);
      if (data.adopted) setNotice(adopted);
      // Signed out with a list still on this device: offer it back on the welcome screen.
      setDeviceList(data.user ? null : readDeviceCache());
      let draft: Favorite[] | null = null;
      let goalDraft: TasteGoal | undefined;
      if (data.user) {
        try {
          draft = parseDraft(localStorage.getItem(`east-eats:taste:${data.user.id}`));
          goalDraft = parseGoalDraft(localStorage.getItem(goalDraftKey(data.user.id)));
        } catch { /* Saved answers still work when browser storage is unavailable. */ }
      }
      setGoal(goalDraft ?? parseTasteGoal(data.answers?.goal) ?? 'balanced');
      setFavorites(draft ?? data.answers?.favorites ?? []); setDraftReady(true);
      const home = data.user ? data.homeAddress ?? null : null;
      setHomeAddress(home); locationChoice.current = home ? 'home' : null;
      setAddressField(current => ({ label: home?.label ?? '', clear: Boolean(home), version: current.version + 1 }));
      setLocation(home ?? gpsRef.current); setAreaLabel(home?.label ?? (gpsRef.current ? 'Near you' : 'Nearby'));
      setCurrentSearch(null); currentSearchId.current = null; setSearchHistory([]); setFeedback([]); setPendingMeal(null);
      if (data.user) {
        request<{ items: Restaurant[] }>('/api/saved').then(saved => { if (mounted.current && version === bootVersion.current) setSavedPlaces(saved.items); }).catch(() => {});
        const feedbackVersion = ++feedbackReadVersion.current;
        request<{ items: FeedbackItem[] }>('/api/feedback').then(value => { if (mounted.current && version === bootVersion.current && feedbackVersion === feedbackReadVersion.current) setFeedback(value.items); }).catch(() => {});
        request<{ pendingMeal: MealCheckin | null }>('/api/meal').then(value => { if (mounted.current && version === bootVersion.current) setPendingMeal(value.pendingMeal); }).catch(() => {});
      }
      if (data.user && data.profile) {
        try {
          const history = await request<{ items: SavedSearchSummary[] }>('/api/searches');
          if (!mounted.current || version !== bootVersion.current) return;
          setSearchHistory(history.items);
          if (history.items.length) {
            const saved = await request<{ search: SavedSearch }>(`/api/searches/${encodeURIComponent(history.items[0].id)}`);
            if (!mounted.current || version !== bootVersion.current) return;
            stopDiscovery(); applySnapshot(saved.search, data.dataMode);
          } else setStage('location');
        } catch (e) { if (mounted.current && version === bootVersion.current) { setStage('location'); setNotice(e instanceof Error ? e.message : 'Saved searches could not load. You can start a new search.'); } }
      } else if (data.user && !data.profile && pendingRestore.current) {
        // A guest whose session was lost reopened their last list from this device: rebuild their tastes
        // from the saved answers, then show the list as it was. Refresh runs it again for fresh results.
        const restore = pendingRestore.current; pendingRestore.current = null;
        if (restore.answers) { setFavorites(restore.answers.favorites); setGoal(parseTasteGoal(restore.answers.goal) ?? 'balanced'); }
        try {
          if (!restore.answers) throw new Error('No saved answers');
          const taste = await request<{ profile: TasteProfile; personalized: boolean }>('/api/taste', restore.answers);
          if (!mounted.current || version !== bootVersion.current) return;
          setProfile(taste.profile); setPersonalized(taste.personalized); applyDeviceSnapshot(restore.search);
        } catch { if (mounted.current && version === bootVersion.current) { setStage('questionnaire'); setNotice('Your answers from this device are filled in. Finish the questions to see your list again.'); } }
      } else setStage(data.user ? 'questionnaire' : 'login');
    } catch (e) { if (mounted.current && version === bootVersion.current) { setError(e instanceof Error ? e.message : 'Could not load the app.'); setStage('connection-error'); } }
  }, []);
  useEffect(() => {
    // Chrome may restore the pre-OAuth login page from its back/forward cache.
    // Recheck cookies rather than trusting that page's old signed-out state.
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void boot(); };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [boot]);

  useEffect(() => {
    mounted.current = true; void boot();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    const signInNotice = authNotice(window.location.search);
    // Detected after mount so the server render and first client render match.
    const app = inAppBrowser(navigator.userAgent);
    if (app) setInApp(app);
    if (signInNotice) setNotice(signInNotice);
    return () => { mounted.current = false; bootVersion.current += 1; favoriteRequest.current?.abort(); historyRequest.current?.abort(); };
  }, [boot]);
  useEffect(() => { if (draftReady && session?.user) { try { localStorage.setItem(`east-eats:taste:${session.user.id}`, JSON.stringify(favorites)); } catch { /* A private browsing storage limit must not block the questionnaire. */ } } }, [favorites, draftReady, session?.user]);
  useEffect(() => { if (draftReady && session?.user) { try { localStorage.setItem(goalDraftKey(session.user.id), JSON.stringify(goal)); } catch { /* A preference can still be saved to the account without local storage. */ } } }, [goal, draftReady, session?.user]);
  useEffect(() => {
    locationOperation.current += 1; setBusy(current => current === 'location' ? '' : current);
  }, [stage]);

  // Without guest mode, someone inside a social app's browser can only sign up by email, so open it for them.
  useEffect(() => { if (inApp && session && !session.user && !session.providers?.guest && session.providers?.email) setEmailMode(mode => mode === 'closed' ? 'signup' : mode); }, [inApp, session]);
  // Keep a copy of each finished list on this device (see device-cache.ts).
  useEffect(() => {
    const input = displayedInput.current;
    if (stage !== 'explore' || discoveryPhase !== 'complete' || !results?.items.length || !session?.user || !input || session.dataMode === 'demo') return;
    const stamp = new Date().toISOString();
    const search: SavedSearch = { id: currentSearch?.id ?? 'device', title: currentSearch?.title ?? 'Your last search', areaLabel, input, items: results.items, resultCount: results.items.length, createdAt: currentSearch?.createdAt ?? stamp, updatedAt: stamp, lastOpenedAt: stamp };
    writeDeviceCache(buildDeviceCache(search, validFavorites(favorites) ? { favorites, goal } : null, Boolean(session.user.guest)));
  }, [stage, discoveryPhase, results, currentSearch, areaLabel, session, favorites, goal]);
  // Once a guest's search has finished, ask once whether to keep it with an account.
  useEffect(() => {
    if (!session?.user?.guest || stage !== 'explore' || discoveryPhase !== 'complete' || !results?.items.length || showTutorial || selected) return;
    try { if (localStorage.getItem(savePromptKey(session.user.id))) return; } catch { /* Ask anyway. */ }
    setSavePrompt(true);
  }, [session?.user, stage, discoveryPhase, results, showTutorial, selected]);
  const closeSavePrompt = useCallback(() => {
    setSavePrompt(false);
    if (session?.user) { try { localStorage.setItem(savePromptKey(session.user.id), 'asked'); } catch { /* It may ask again next visit. */ } }
  }, [session?.user]);

  const discover = useCallback(async (intent: DiscoveryIntent, offerUpdate = false, signal?: AbortSignal) => {
    const data = await request<DiscoveryPayload>('/api/discover', intent.input, undefined, signal);
    if (signal?.aborted || activeDiscovery.current?.id !== intent.id) return;
    if (data.savedSearch) { currentSearchId.current = data.savedSearch.id; setCurrentSearch(data.savedSearch); rememberSearch(data.savedSearch); }
    // Every new place reaches both views. Browse stays stable; explicit food,
    // cuisine, and text searches immediately follow fresh relevance tiers.
    const preferRelevance = Boolean(intent.input.query.trim() || intent.input.foodType || intent.input.cuisine);
    const next = offerUpdate ? mergeDiscoveryResults(appliedResults.current, data, preferRelevance) : { applied: data, pending: null };
    appliedResults.current = next.applied; setResults(next.applied); setPendingResults(next.pending);
    const businessPending = data.job && ['queued', 'running'].includes(data.job.status);
    const reviewPending = data.enrichmentJob && ['queued', 'running'].includes(data.enrichmentJob.status);
    const nextJob = businessPending ? data.job : reviewPending ? data.enrichmentJob : null;
    if (nextJob) {
      const phase = businessPending ? 'places' : 'reviews';
      setDiscoveryPhase(phase); setDiscoveryJob({ job: nextJob, intent, phase });
    } else {
      const searchId = data.savedSearch?.id ?? currentSearchId.current;
      if (searchId) setCompletedRun({ searchId, account: bootVersion.current, context: snapshotVersion.current });
      setDiscoveryJob(null); activeDiscovery.current = null; setDiscoveryIntent(null); setBusy(current => current === 'discover' ? '' : current);
      const failed = (data.job && ['failed', 'uncertain', 'budget_limited'].includes(data.job.status))
        || (data.dataMode === 'live' && !data.job && Boolean(data.warning));
      setDiscoveryPhase(failed ? 'stopped' : 'complete');
      if (failed && !data.warning) setNotice('The live search did not finish. You can keep browsing any saved results.');
    }
    if (data.job?.status === 'budget_limited') setNotice('We are showing saved results while live searches are paused.');
    if (data.warning) setNotice(data.warning);
  }, []);
  useEffect(() => {
    if (!completedRun) return;
    const controller = new AbortController();
    const valid = () => mounted.current && completedRun.account === bootVersion.current && completedRun.context === snapshotVersion.current && completedRun.searchId === currentSearchId.current;
    const timer = setTimeout(() => {
      if (!valid()) return;
      request<{ items: SavedSearchSummary[] }>('/api/searches', undefined, undefined, controller.signal).then(data => {
        if (controller.signal.aborted || !valid()) return;
        setSearchHistory(data.items);
        const summary = data.items.find(item => item.id === completedRun.searchId);
        if (summary) setCurrentSearch(summary);
      }).catch(() => {});
    }, 10_000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [completedRun]);
  useEffect(() => {
    if (stage !== 'explore' || !discoveryIntent || !profile) return;
    const controller = new AbortController();
    setDiscoveryJob(null); setBusy('discover'); setError('');
    discover(discoveryIntent, false, controller.signal).catch(e => {
      if (!controller.signal.aborted && activeDiscovery.current?.id === discoveryIntent.id) {
        setDiscoveryPhase('stopped'); setError(e instanceof Error ? e.message : 'Could not find nearby places.');
      }
    }).finally(() => { if (!controller.signal.aborted && activeDiscovery.current?.id === discoveryIntent.id) setBusy(''); });
    return () => controller.abort();
  }, [stage, discover, discoveryIntent]);

  const searchFavorites = useCallback(async () => {
    if (!searchName.trim()) return;
    favoriteRequest.current?.abort();
    const controller = new AbortController();
    favoriteRequest.current = controller;
    const search: FavoriteSearch = { id: ++favoriteSearchId.current, searchId: crypto.randomUUID(), query: searchName.trim(), city: searchCity.trim(), ...(!searchCity.trim() && (gps ?? location) ? { proximity: gps ?? location! } : {}), startedAt: Date.now(), phase: 'searching' };
    setFavoriteSearch(search); setFavoriteJob(null); setSearchResults(null);
    setBusy('search'); setError(''); setNotice('');
    try {
      const data = await request<{ items: Restaurant[]; job: RefreshJob | null }>('/api/places/search', { query: search.query, city: search.city, searchId: search.searchId, ...(search.proximity ? { proximity: search.proximity } : {}) }, undefined, controller.signal);
      if (controller.signal.aborted || search.id !== favoriteSearchId.current) return;
      setSearchResults(data.items);
      if (data.job && ['queued', 'running'].includes(data.job.status)) setFavoriteJob({ job: data.job, search });
      else if (data.job && data.job.status !== 'succeeded') {
        setFavoriteSearch({ ...search, phase: 'stopped' });
        setNotice(data.job.status === 'budget_limited' ? 'Live search is paused. Try a restaurant already in the list, or retry later.' : 'The live search could not finish. Please try again.');
      } else setFavoriteSearch({ ...search, phase: 'complete' });
    } catch (e) {
      if (!controller.signal.aborted && search.id === favoriteSearchId.current) {
        setFavoriteSearch({ ...search, phase: 'stopped' });
        setError(e instanceof Error ? e.message : 'Restaurant search did not finish.');
      }
    } finally { if (search.id === favoriteSearchId.current) setBusy(''); }
  }, [searchName, searchCity, gps, location]);
  // Poll the submitted query, never the current text-field drafts. Each new
  // submitted search invalidates every response and timer from its predecessor.
  useEffect(() => {
    if (!favoriteJob || stage !== 'questionnaire') return;
    const current = favoriteJob;
    const controller = new AbortController();
    let cancelled = false, polls = 0;
    let timer: ReturnType<typeof setTimeout>;
    const isCurrent = () => !cancelled && current.search.id === favoriteSearchId.current;
    const stop = (message: string) => {
      if (!isCurrent()) return;
      setFavoriteSearch({ ...current.search, phase: 'stopped' }); setFavoriteJob(null); setNotice(message);
    };
    const timeoutMessage = 'This search is taking longer than expected. Your results will be saved. Try the same search again shortly.';
    const deadline = setTimeout(() => { stop(timeoutMessage); controller.abort(); }, Math.max(0, 180_000 - (Date.now() - current.search.startedAt)));
    const updateResults = async (finished: boolean): Promise<'continue' | 'moved' | 'complete'> => {
      const data = await request<{ items: Restaurant[]; job: RefreshJob | null }>('/api/places/search', { query: current.search.query, city: current.search.city, searchId: current.search.searchId, ...(current.search.proximity ? { proximity: current.search.proximity } : {}) }, undefined, controller.signal);
      if (!isCurrent()) return 'complete';
      setSearchResults(data.items);
      if (data.job && ['queued', 'running'].includes(data.job.status)) {
        if (data.job.id !== current.job.id) { setFavoriteJob({ search: current.search, job: data.job }); return 'moved'; }
        return 'continue';
      }
      if (finished) {
        if (data.job && data.job.status !== 'succeeded') { stop('The live search could not finish. Please try again.'); return 'complete'; }
        setFavoriteSearch({ ...current.search, phase: 'complete' }); setFavoriteJob(null); return 'complete';
      }
      return 'continue';
    };
    const poll = async () => {
      if (!isCurrent()) return;
      if (Date.now() - current.search.startedAt >= 180_000) { stop(timeoutMessage); return; }
      try {
        const data = await request<{ job: RefreshJob }>(`/api/jobs/${encodeURIComponent(current.job.id)}`, undefined, undefined, controller.signal);
        if (!isCurrent()) return;
        if (data.job.status === 'succeeded') { if (await updateResults(true) !== 'continue') return; }
        else if (!['queued', 'running'].includes(data.job.status)) {
          stop(data.job.status === 'budget_limited' ? 'Live search is paused. Your existing results are still available.' : 'The live search could not finish. Please try again.'); return;
        } else {
          polls += 1;
          if (polls % 3 === 0 && await updateResults(false) !== 'continue') return;
        }
        if (isCurrent()) timer = setTimeout(poll, 3000);
      } catch { if (isCurrent() && !controller.signal.aborted) stop('We could not check the live search. Please try again.'); }
    };
    timer = setTimeout(poll, 3000);
    return () => { cancelled = true; controller.abort(); clearTimeout(timer); clearTimeout(deadline); };
  }, [favoriteJob?.job.id, favoriteJob?.search.id, stage]);
  useEffect(() => {
    if (!discoveryJob || stage !== 'explore') return;
    const current = discoveryJob;
    const controller = new AbortController();
    let cancelled = false, polls = 0;
    let timer: ReturnType<typeof setTimeout>;
    const isCurrent = () => !cancelled && activeDiscovery.current?.id === current.intent.id;
    const stop = (message: string) => {
      if (!isCurrent()) return;
      setDiscoveryJob(null); setDiscoveryPhase('stopped'); setNotice(message);
    };
    const timeoutMs = current.phase === 'places' ? 600_000 : 1_200_000;
    const timeoutMessage = current.phase === 'places' ? 'This area search is taking longer than expected. You can keep browsing any results already found.' : 'Food details are still being checked. You can keep browsing the places we found.';
    const deadline = setTimeout(() => { stop(timeoutMessage); controller.abort(); }, Math.max(0, timeoutMs - (Date.now() - current.intent.startedAt)));
    const poll = async () => {
      if (!isCurrent()) return;
      try {
        const data = await request<{ job: RefreshJob }>(`/api/jobs/${encodeURIComponent(current.job.id)}`, undefined, undefined, controller.signal);
        if (!isCurrent()) return;
        if (data.job.status === 'succeeded') { await discover(current.intent, true, controller.signal); return; }
        if (!['queued', 'running'].includes(data.job.status)) {
          stop(data.job.status === 'budget_limited' ? 'Live searches are paused. You can keep browsing saved results.' : 'The live search did not finish. Any places already found are still available.'); return;
        }
        polls += 1;
        if (polls % 3 === 0) await discover(current.intent, true, controller.signal);
        if (isCurrent()) timer = setTimeout(poll, 3000);
      } catch { if (isCurrent() && !controller.signal.aborted) stop('We could not check the live search. You can keep browsing your results.'); }
    };
    timer = setTimeout(poll, 3000);
    return () => { cancelled = true; controller.abort(); clearTimeout(timer); clearTimeout(deadline); };
  }, [discoveryJob?.job.id, discoveryJob?.intent.id, discoveryJob?.phase, stage, discover]);

  async function submitTaste(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!validFavorites(favorites)) { setError('Choose at least one favorite and tell us what you like about each one.'); return; }
    setBusy('taste');
    try {
      const data = await request<{ profile: TasteProfile; personalized: boolean; warning?: string }>('/api/taste', { favorites, goal, ...(correction.trim() ? { correction: correction.trim() } : {}) });
      setProfile(data.profile); setPersonalized(data.personalized); setNotice(data.warning ?? ''); setCorrection(''); if (stage === 'questionnaire' && profile) { setNotice(data.warning ?? 'Taste preferences saved.'); } else setStage('interpretation');
    } catch (e) { setError(e instanceof Error ? e.message : 'Your answers are still here. Please try again.'); } finally { setBusy(''); }
  }
  function beginDiscovery(value: Location, nextFilters = filters, options: { savedSearchId?: string; areaLabel?: string } = {}) {
    snapshotVersion.current += 1; historyRequest.current?.abort();
    const id = crypto.randomUUID(); const label = options.areaLabel ?? areaLabel;
    const intent: DiscoveryIntent = { id, input: { lat: value.lat, lng: value.lng, ...nextFilters, variety: preferences.variety, searchId: id, areaLabel: label, ...(options.savedSearchId ? { savedSearchId: options.savedSearchId } : {}) }, startedAt: Date.now() };
    if (!options.savedSearchId) { currentSearchId.current = null; setCurrentSearch(null); }
    displayedInput.current = intent.input; displayedLocation.current = { lat: value.lat, lng: value.lng };
    activeDiscovery.current = intent; setDiscoveryIntent(intent); setDiscoveryJob(null); setDiscoveryPhase('places');
    appliedResults.current = null; setResults(null); setPendingResults(null); setNotice(''); setStage('explore');
  }
  function updateFilters(patch: Partial<typeof filters>) { setFilters(current => ({ ...current, ...patch })); }
  function runAdjustedSearch(event: FormEvent) {
    event.preventDefault();
    if (!location || !radiusValid) return;
    const next = { ...filters, query: queryDraft.trim() }; setFilters(next); beginDiscovery(location, next);
  }
  function refreshCurrentSearch() {
    const input = displayedInput.current; if (!input) return;
    const applied: Filters = { radiusKm: input.radiusKm, mode: input.mode, cuisine: input.cuisine, foodType: input.foodType ?? '', query: input.query, maxPrice: input.maxPrice ?? 4 };
    setFilters(applied); setQueryDraft(input.query);
    beginDiscovery(input, applied, { savedSearchId: currentSearchId.current ?? undefined, areaLabel: input.areaLabel ?? areaLabel });
  }
  function updateHome(value: SavedLocation | null) {
    setHomeAddress(value);
    setSession(current => current ? { ...current, homeAddress: value } : current);
    if (locationChoice.current !== 'manual' && locationChoice.current !== 'gps') {
      locationChoice.current = value ? 'home' : null; setLocation(value); setAreaLabel(value?.label ?? 'Nearby');
      setAddressField(current => ({ label: value?.label ?? '', clear: Boolean(value), version: current.version + 1 }));
    }
  }
  function returnToExplore() { const point = displayedLocation.current; const changed = location && point && (location.lat !== point.lat || location.lng !== point.lng); setStage(appliedResults.current && !changed ? 'explore' : 'location'); }
  function prepareLocation(value: Location, label: string, source: 'manual' | 'gps' | 'home' = 'manual') {
    locationOperation.current += 1; locationChoice.current = source; setBusy(current => current === 'location' ? '' : current); setLocation(value); setAreaLabel(label); setError('');
    setAddressField(current => ({ label, clear: source === 'home', version: current.version + (source === 'manual' ? 0 : 1) }));
  }
  function openOptions() {
    if (stage === 'options') return;
    optionsReturn.current = stage; locationOperation.current += 1;
    snapshotVersion.current += 1; historyRequest.current?.abort();
    setBusy(current => current === 'location' || current === 'history' ? '' : current);
    setStage('options');
  }
  function saveOptions(value: SearchPreferences) {
    if (value.units !== preferences.units) setRadiusValid(true);
    setPreferences(value); preferencesRef.current = value;
    try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(value)); setPreferenceWarning(''); }
    catch { setPreferenceWarning('Your options work for this visit, but browser storage is unavailable, so they may reset when you reload.'); }
    if (!displayedInput.current) { setFilters(current => ({ ...current, radiusKm: value.radiusKm })); setRadiusValid(true); }
    setNotice('Search options saved. They apply to your next search.');
  }
  function openAccount() {
    if (stage === 'account') return;
    accountReturn.current = stage;
    locationOperation.current += 1;
    snapshotVersion.current += 1; historyRequest.current?.abort();
    setBusy(current => current === 'location' || current === 'history' ? '' : current);
    setStage('account');
  }
  function chooseLocation(value: Location, label: string) { prepareLocation(value, label); const input = displayedInput.current; const applied = input ? { radiusKm: input.radiusKm, mode: input.mode, cuisine: input.cuisine, foodType: input.foodType ?? '', query: input.query, maxPrice: input.maxPrice ?? 4 } : filters; beginDiscovery(value, applied, { areaLabel: label }); }
  function locate() {
    setError('');
    if (!navigator.geolocation) { setError('This browser cannot find your location. Enter an address or area below.'); return; }
    const operation = ++locationOperation.current;
    const fromStage = stageRef.current;
    const isCurrent = () => mounted.current && locationOperation.current === operation && stageRef.current === fromStage;
    setBusy('location');
    navigator.geolocation.getCurrentPosition(position => {
      if (!isCurrent()) return;
      const point = { lat: position.coords.latitude, lng: position.coords.longitude };
      setGps(point); setGeoStatus('ready'); setBusy('');
      if (fromStage === 'questionnaire') { locationChoice.current = 'gps'; setLocation(point); setAreaLabel('Near you'); setNotice('Current location is ready for your next search. Your saved home has not changed.'); }
      else prepareLocation(point, 'Near you', 'gps');
    }, () => { if (!isCurrent()) return; setBusy(''); setError('We could not use your location. Enter an address or area below.'); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }
  async function toggleSaved(restaurant: Restaurant) {
    if (savingRef.current.has(restaurant.id)) return;
    savingRef.current.add(restaurant.id); setSavingIds([...savingRef.current]);
    setError('');
    const isSaved = savedPlaces.some(place => place.id === restaurant.id);
    try { await request(`/api/saved/${encodeURIComponent(restaurant.id)}`, undefined, isSaved ? 'DELETE' : 'PUT'); if (showTutorial && !isSaved) tutorialSaves.current.add(restaurant.id); else tutorialSaves.current.delete(restaurant.id); setSavedPlaces(places => isSaved ? places.filter(place => place.id !== restaurant.id) : places.some(place => place.id === restaurant.id) ? places : [...places, restaurant]); setNotice(isSaved ? `${restaurant.name} removed from Saved.` : `${restaurant.name} saved.`); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this place.'); } finally { savingRef.current.delete(restaurant.id); setSavingIds([...savingRef.current]); }
  }
  async function saveFeedback(restaurantId: string, sentiment: FeedbackSentiment | null, answerMeal = false) {
    if (feedbackPending.current.size) return;
    feedbackReadVersion.current += 1;
    feedbackPending.current.add(restaurantId); setFeedbackIds([...feedbackPending.current]);
    const account = bootVersion.current; const context = snapshotVersion.current; const searchId = currentSearchId.current;
    setError(''); let opinionSaved = false;
    try {
      const data = await request<{ items: FeedbackItem[] }>('/api/feedback', { restaurantId, sentiment, ...(answerMeal ? { answerMeal: true } : {}) }, 'PUT');
      if (!mounted.current || account !== bootVersion.current) return;
      opinionSaved = true; setFeedback(data.items);
      if (answerMeal) setPendingMeal(null);
      setNotice(answerMeal ? 'Thanks. Your meal feedback is saved.' : sentiment === null ? 'Opinion removed.' : sentiment === 'like' ? 'Added to Liked places.' : sentiment === 'dislike' ? 'Dislike saved.' : 'Neutral feedback saved.');
      if (searchId) {
        const saved = await request<{ search: SavedSearch }>(`/api/searches/${encodeURIComponent(searchId)}`);
        if (!mounted.current || account !== bootVersion.current || context !== snapshotVersion.current || searchId !== currentSearchId.current) return;
        const snapshot: DiscoverResponse = { items: saved.search.items, job: null, refreshing: false, profileVersion: profile?.version ?? 0, dataMode: session?.dataMode ?? 'live' };
        appliedResults.current = snapshot; setResults(snapshot); setPendingResults(null); setCurrentSearch(saved.search); rememberSearch(saved.search);
        setSelected(item => item ? saved.search.items.find(next => next.restaurant.id === item.restaurant.id) ?? item : null);
      }
    } catch (e) { if (mounted.current && account === bootVersion.current) { if (opinionSaved) setNotice('Your opinion is saved. The list could not update yet; open this search again to retry.'); else setError(e instanceof Error ? e.message : 'Your opinion could not be saved. Please retry.'); } }
    finally { feedbackPending.current.delete(restaurantId); if (mounted.current && account === bootVersion.current) setFeedbackIds([...feedbackPending.current]); }
  }
  async function chooseMeal(restaurant: Restaurant) {
    if (mealPending.current.has(restaurant.id)) return;
    mealPending.current.add(restaurant.id); setMealIds([...mealPending.current]); const account = bootVersion.current;
    try {
      await request('/api/meal', { restaurantId: restaurant.id, ...(currentSearchId.current ? { searchId: currentSearchId.current } : {}) }, 'PUT');
      if (mounted.current && account === bootVersion.current) setToast(`You chose ${restaurant.name}. We’ll ask how your meal was on your next visit.`);
    } catch (e) { if (mounted.current && account === bootVersion.current) setError(e instanceof Error ? e.message : 'Your choice could not be saved. Please retry.'); }
    finally { mealPending.current.delete(restaurant.id); if (mounted.current && account === bootVersion.current) setMealIds([...mealPending.current]); }
  }
  function actionsFor(restaurant: Restaurant) {
    return <RestaurantActions name={restaurant.name} sentiment={feedback.find(item => item.restaurantId === restaurant.id)?.sentiment} saved={savedPlaces.some(item => item.id === restaurant.id)} feedbackBusy={feedbackIds.length > 0} saveBusy={savingIds.includes(restaurant.id)} mealBusy={mealIds.includes(restaurant.id)} onFeedback={sentiment => { void saveFeedback(restaurant.id, sentiment); }} onSave={() => { void toggleSaved(restaurant); }} onMeal={() => { void chooseMeal(restaurant); }} />;
  }
  function collectionCard(restaurant: Restaurant) {
    return <article className="saved-card" key={restaurant.id}><RestaurantPhoto restaurant={restaurant} /><div className="card-content"><p className="eyebrow">{restaurant.city}</p><button className="restaurant-title" onClick={() => setSelected({ restaurant, score: 0, distanceKm: 0, confidence: restaurant.features?.confidence ?? 0, explanation: '' })}>{restaurant.name}</button><RestaurantTags restaurant={restaurant} /><p><PriceInfo restaurant={restaurant} /></p><MatchInsights item={{ restaurant, score: 0, distanceKm: 0, confidence: restaurant.features?.confidence ?? 0, explanation: '' }} />{actionsFor(restaurant)}</div></article>;
  }
  async function logout() {
    locationOperation.current += 1; snapshotVersion.current += 1; historyRequest.current?.abort(); stopDiscovery();
    favoriteSearchId.current += 1; favoriteRequest.current?.abort(); setFavoriteJob(null); setFavoriteSearch(null); setSearchResults(null);
    setBusy('logout'); setError('');
    try { await request('/auth/logout', {}, 'POST'); clearDeviceCache(); setSession(null); setProfile(null); setFavorites([]); setGoal('balanced'); setHomeAddress(null); locationChoice.current = null; setDraftReady(false); setResults(null); setSavedPlaces([]); setFeedback([]); setPendingMeal(null); setSearchHistory([]); setCurrentSearch(null); currentSearchId.current = null; setLocation(null); activeDiscovery.current = null; setDiscoveryIntent(null); setDiscoveryJob(null); setDiscoveryPhase('idle'); appliedResults.current = null; setStage('login'); await boot(); } catch (e) { setError(e instanceof Error ? e.message : 'Sign-out did not finish.'); } finally { setBusy(''); }
  }
  const closeDetails = useCallback(() => setSelected(null), []);

  const mainNavigation = session?.user && profile && stage !== 'loading' && stage !== 'login' && stage !== 'location' && stage !== 'options' && <nav className="bottom-nav" aria-label="Main navigation"><button aria-current={stage === 'explore' ? 'page' : undefined} onClick={returnToExplore}>Explore</button><button aria-current={stage === 'saved' ? 'page' : undefined} onClick={() => setStage('saved')}>Saved{savedPlaces.length ? ` (${savedPlaces.length})` : ''}</button><button aria-current={stage === 'questionnaire' || stage === 'interpretation' ? 'page' : undefined} onClick={() => setStage('questionnaire')}>Taste</button></nav>;

  async function startGuest(restore: DeviceCache | null = null) {
    if (busy === 'guest') return;
    setBusy('guest'); setError(''); setNotice('');
    try { await request('/auth/guest', {}); pendingRestore.current = restore; setStage('loading'); await boot(); }
    catch (e) { pendingRestore.current = null; setError(e instanceof Error ? e.message : 'We couldn’t start just now. Please try again.'); }
    finally { setBusy(value => value === 'guest' ? '' : value); }
  }
  async function eraseGuest() {
    await request('/api/account', { confirmation: 'DELETE' }, 'DELETE');
    clearDeviceCache();
    try { if (session?.user) { localStorage.removeItem(`east-eats:taste:${session.user.id}`); localStorage.removeItem(goalDraftKey(session.user.id)); localStorage.removeItem(savePromptKey(session.user.id)); } } catch { /* Nothing else to clear. */ }
    setSession(null); setProfile(null); setFavorites([]); setResults(null); appliedResults.current = null; setSavedPlaces([]); setFeedback([]); setSearchHistory([]); setCurrentSearch(null); currentSearchId.current = null; setStage('loading');
    await boot(); setNotice('Your guest data is erased.');
  }
  async function accountSignedIn() { setSavePrompt(false); setStage('loading'); await boot(); }
  const googleReady = session?.providers ? session.providers.google : Boolean(session?.configured);
  const guestReady = Boolean(session?.providers?.guest) && !session?.user;
  const emailReady = Boolean(session?.providers?.email);
  // The promo's "Try East Eats free" button: start as a guest when that's on, otherwise open email sign-up,
  // otherwise go straight to Google, otherwise bring the sign-in area (the setup note) into view.
  // The header's Sign in link: reveal the sign-in options (guest mode hides them), then take people to them.
  function openSignIn() {
    setSignInOpen(true);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (emailReady) {
      setEmailMode('signin'); setEmailFocus(value => value + 1);
      requestAnimationFrame(() => document.getElementById('email-sign-in')?.scrollIntoView({ block: 'center', behavior: motion }));
      return;
    }
    requestAnimationFrame(() => { const options = document.getElementById('sign-in-options'); options?.scrollIntoView({ block: 'center', behavior: motion }); options?.focus(); });
  }
  // Signed-in people (guests included) can look at the home screen again without signing out, then go back.
  const homeReturn = useRef<Stage>('explore');
  function goHome() { homeReturn.current = stage; setSelected(null); setStage('login'); window.scrollTo({ top: 0 }); }
  function leaveHome() { setStage(homeReturn.current); window.scrollTo({ top: 0 }); }
  function startFree() {
    if (session?.user) { leaveHome(); return; }
    if (guestReady) { void startGuest(); return; }
    if (emailReady) {
      setEmailMode('signup'); setEmailFocus(value => value + 1);
      requestAnimationFrame(() => document.getElementById('email-sign-in')?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
      return;
    }
    if (googleReady) { window.location.assign('/auth/login'); return; }
    const actions = document.getElementById('get-started');
    actions?.scrollIntoView({ block: 'center' });
    (actions?.querySelector<HTMLElement>('button:not(:disabled)') ?? actions)?.focus();
  }
  const demoActive = Boolean(showTutorial && session?.user && profile && (stage === 'location' || stage === 'explore'));
  return <div className="app-shell" data-stage={stage} data-demo={demoActive || undefined}>
    {demoActive && <><div className="demo-frame" aria-hidden="true" /><p className="demo-badge"><span className="demo-dot" aria-hidden="true" />Demo<span className="sr-only">: you’re in the guided tutorial</span></p></>}
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header"><a className="wordmark" href="/" onClick={event => { if (session?.user) { event.preventDefault(); if (stage === 'login') leaveHome(); else returnToExplore(); } }} aria-label={session?.user ? 'East Eats, back to my list' : 'East Eats home'}>east eats<span className="wordmark-dot">.</span></a><span className="header-note">find food you’ll love</span>{session?.user && stage !== 'login' && stage !== 'loading' && stage !== 'connection-error' && <button className="button home-access" aria-label="Home" onClick={goHome}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M5.5 10v10h13V10" /></svg><span className="home-label">Home</span></button>}{stage === 'login' && !session?.user && (emailReady || guestReady ? <a className="button header-signin" href="#sign-in-options" onClick={event => { event.preventDefault(); openSignIn(); }}>Sign in</a> : <a className="button header-signin" href="/auth/login" aria-disabled={!googleReady} onClick={event => { if (!googleReady) event.preventDefault(); }}>Sign in</a>)}{session?.user && <button className="button options-access" aria-current={stage === 'options' ? 'page' : undefined} onClick={openOptions}>Options</button>}{session?.user && <button className="button account-access" aria-current={stage === 'account' ? 'page' : undefined} onClick={openAccount}>{session.user.guest ? 'Save my list' : 'Account'}</button>}{mainNavigation}</header>
    {session?.dataMode === 'demo' && session.user && <div className="demo-banner">Demo mode · Fictional restaurants and sample recommendations. No live scraping.</div>}
    {showTutorial && session?.user && profile && <FirstSearchTutorial stage={stage === 'explore' && (discoveryPhase === 'places' || discoveryPhase === 'reviews') && !results?.items.length ? 'search-loading' : stage} locationReady={Boolean(location) && geoStatus !== 'pending'} craving={queryDraft} hasResults={Boolean(results?.items.length)} searching={discoveryPhase === 'places' || discoveryPhase === 'reviews'} restaurantOpen={Boolean(selected)} onSkipCraving={() => setQueryDraft('')} onCloseRestaurant={closeDetails} onNewSearch={newSearch} onClose={dismissTutorial} />}
    {toast && <div className="confirmation-toast" role="status">{toast}<button className="text-button" aria-label="Dismiss meal confirmation" onClick={() => setToast('')}>×</button></div>}
    <main id="main" className={stage === 'login' ? 'main-login' : stage === 'explore' || stage === 'saved' ? 'main-wide' : 'main-narrow'}>
      {error && <div className="message error" role="alert">{error}<button className="text-button" onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
      {notice && <div className="message" role="status">{notice}<button className="text-button" onClick={() => setNotice('')} aria-label="Dismiss notification">×</button></div>}
      {session?.user && profile && (stage === 'explore' || stage === 'location') && <SearchHistory items={searchHistory} currentId={currentSearch?.id ?? null} loading={busy === 'history'} onOpen={id => { void openSearch(id); }} onNew={newSearch} />}
      {session?.user && pendingMeal && <section className="meal-checkin" aria-label="Meal check-in"><h2>How was {pendingMeal.restaurant.name}?</h2><p className="small">You picked this place on an earlier visit.</p><div className="meal-checkin-actions">{(['like', 'neutral', 'dislike'] as const).map(sentiment => <button className="button" key={sentiment} disabled={feedbackIds.length > 0} onClick={() => { void saveFeedback(pendingMeal.restaurantId, sentiment, true); }}>{sentiment === 'like' ? 'Like' : sentiment === 'neutral' ? 'Neutral' : 'Dislike'}</button>)}<button className="text-button" onClick={() => setPendingMeal(null)}>Not yet</button></div></section>}
      {stage === 'connection-error' && <section><h1>We couldn’t load your account yet.</h1><p>Your connection may have dropped. Try again to check your sign-in.</p><button className="button primary" onClick={() => { setStage('loading'); void boot(); }}>Retry connection</button></section>}
      {stage === 'loading' && <div className="empty" role="status"><Bowl className="loading-bowl" /><p>Getting the table ready…</p></div>}
      {stage === 'login' && <FieldGuideHero promo={<PromoVideo onStart={startFree} />} demo={<HomepageDemo configured={Boolean(session?.configured)} onStart={session?.user ? leaveHome : guestReady ? () => { void startGuest(); } : undefined} startLabel={session?.user ? 'Back to my list' : undefined} />}>{session?.user ? <div className="guest-start"><button className="button primary start-guest" onClick={leaveHome}>Back to my list</button><p className="small start-guest-note">You’re still signed in. Everything you saved is right where you left it.</p></div> : <>{deviceList && <section className="welcome-back" aria-labelledby="welcome-back-title"><h2 id="welcome-back-title">Welcome back.</h2>{deviceList.guest && guestReady ? <><p>Your last list, {deviceList.search.title}, is still on this device.</p><button className="button" disabled={busy === 'guest'} onClick={() => { void startGuest(deviceList); }}>Open my last list</button></> : <><p>Sign in to pick up {deviceList.search.title} where you left off.</p>{guestReady && !signInOpen && <button className="button" onClick={openSignIn}>Sign in</button>}</>}</section>}{guestReady && <div className="guest-start"><button className="button primary start-guest" disabled={busy === 'guest'} onClick={() => { void startGuest(); }}>{busy === 'guest' ? 'Getting the table ready…' : 'Try it now'}</button><p className="small start-guest-note">No account needed. Tell us a restaurant you love and we’ll find you more.</p></div>}{(!guestReady || signInOpen) && <>{guestReady && <p className="signin-divider" id="sign-in-options" tabIndex={-1}><span>Sign in to your account</span></p>}{inApp && <InAppBrowserNotice app={inApp} emailReady={emailReady} />}{(googleReady || !emailReady) && !(inApp && emailReady) && <a className={`button login-button ${!googleReady ? 'disabled' : ''}`} href='/auth/login' onClick={event => { if (!googleReady) event.preventDefault(); }} aria-disabled={!googleReady}><img src="/google-g.png" width="20" height="20" alt="" aria-hidden="true" />Continue with Google</a>}{emailReady && <div id="email-sign-in"><EmailAccount mode={emailMode} onModeChange={setEmailMode} focusKey={emailFocus} openMode={guestReady ? 'signin' : 'signup'} onSignedIn={async destination => { if (destination === '/delete-account') { window.location.assign(destination); return; } setEmailMode('closed'); setStage('loading'); await boot(); }} /></div>}</>}{!session?.configured && <p className="small">Google sign-in is waiting for setup. Your account and recommendations will be available once it’s connected.</p>}{!session && <button className="button" onClick={() => { setStage('loading'); void boot(); }}>Retry connection</button>}</>}</FieldGuideHero>}

      {stage === 'questionnaire' && <section className={profile ? 'taste-editor' : 'taste-quiz'}><p className="eyebrow">{profile ? 'Make it yours' : `Your taste · Question ${quizStep + 1} of ${3 + favorites.length}`}</p>{!profile && <progress className="quiz-progress" value={quizStep + 1} max={3 + favorites.length} aria-label="Taste questions progress" />}
        <h1 className="quiz-heading" tabIndex={-1}>{profile ? 'Your taste preferences' : quizStep === 0 ? 'Where should we look near home?' : quizStep === 1 ? 'What’s your favorite restaurant?' : quizStep < 2 + favorites.length ? `What do you love about ${favorites[quizStep - 2]?.name}?` : 'What matters most right now?'}</h1>
        {!profile && quizStep === 0 && <><p className="lede">Save a home address for nearby searches, or skip this question. Your address stays private to you.</p><p className="small" role="status">{geoStatus === 'pending' ? 'Finding your location to suggest nearby addresses…' : gps ? 'Address suggestions start near your current location.' : 'Enter an address or area. Location access is optional.'}</p><button className="button" disabled={busy === 'location'} onClick={locate}>Use my location</button><HomeAddress locating={geoStatus === 'pending'} proximity={gps} key={session?.user?.id} value={homeAddress} onChange={updateHome} /></>}
        {(profile || quizStep === 1) && <FavoritePicker editing={Boolean(profile)}><p className="lede">{profile ? "Add another favourite and tell us what you enjoy about it. You can keep up to five." : "Choose a restaurant you already love, so we can learn your taste. One is enough, and you can add up to five."}</p><p className="small" role="status">{geoStatus === 'pending' ? 'Finding your location before searching…' : gps || location ? 'We’ll look nearby first unless you enter a city.' : 'Enter a city to narrow your favorite restaurant search.'}</p>
        <form className="search-form" onSubmit={event => { event.preventDefault(); void searchFavorites(); }}><label>Restaurant name<input value={searchName} onChange={event => setSearchName(event.target.value)} maxLength={150} required placeholder="A favorite noodle shop…" /></label><label>City <span className="muted">(optional)</span><input value={searchCity} onChange={event => setSearchCity(event.target.value)} maxLength={100} placeholder="Any city" /></label><button className="button" disabled={busy === 'search' || geoStatus === 'pending'}>{busy === 'search' ? 'Searching…' : 'Find restaurant'}</button></form>
        {favoriteSearch?.phase === 'searching' && <p role="status" className="search-progress"><span className="search-spinner" aria-hidden="true" />Searching Google Maps… <span>We’re checking {favoriteSearch.query}{favoriteSearch.city ? ` in ${favoriteSearch.city}` : ''}. Results appear here as they arrive. <Link href="/questions" target="_blank" rel="noreferrer">Questions?</Link></span></p>}
        {searchResults !== null && <div className="search-results" aria-live="polite"><h2 className="small-heading">Search results{favoriteSearch ? ` for ${favoriteSearch.query}` : ''}</h2>{searchResults.length === 0 ? favoriteSearch?.phase === 'complete' ? <p>No places matched this search. Try adding a city or checking the restaurant name.</p> : favoriteSearch?.phase === 'stopped' ? <p>The search has not finished. Please try again.</p> : null : searchResults.map(restaurant => <div className="search-result" key={restaurant.id}><div><strong>{restaurant.name}</strong><span className="small">{restaurant.city} · {restaurant.cuisines.join(', ')}</span></div><button className="button" disabled={favorites.length >= 5 || favorites.some(favorite => favorite.restaurantId === restaurant.id)} onClick={() => setFavorites(current => [...current, favoriteFromRestaurant(restaurant)])}>{favorites.some(favorite => favorite.restaurantId === restaurant.id) ? 'Added' : 'Add favorite'}</button></div>)}</div>}
<p className="small">{favorites.length} favorite{favorites.length === 1 ? '' : 's'} selected{favorites.length ? `: ${favorites.map(f => f.name).join(', ')}` : ''}.</p></FavoritePicker>}
        {(profile || quizStep >= 2 && quizStep < 2 + favorites.length) && <div className="favorites-list">{favorites.map((favorite, index) => profile || quizStep === index + 2 ? (<fieldset className="favorite-card" key={favorite.restaurantId}><legend>{favorite.name}</legend><div className="favorite-top"><p className="small">{favorite.city}</p><button type="button" className="text-button" onClick={() => { setFavorites(current => current.filter(value => value.restaurantId !== favorite.restaurantId)); if (!profile) setQuizStep(1); }} aria-label={`Remove ${favorite.name}`}>Remove</button></div><p>What keeps you coming back?</p><div className="reason-options">{REASONS.map(reason => <button className="chip" type="button" key={reason} aria-pressed={favorite.reasons.includes(reason)} onClick={() => setFavorites(current => current.map((value, i) => i === index ? toggleReason(value, reason) : value))}>{reason}</button>)}</div><label htmlFor={`notes-${index}`}>Tell us more <span className="muted">(optional)</span></label><textarea id={`notes-${index}`} value={favorite.notes} maxLength={1500} onChange={event => setFavorites(current => current.map((value, i) => i === index ? { ...value, notes: event.target.value } : value))} placeholder="The noodles have a great chew, and I don’t mind a rushed ordering experience." rows={3} /></fieldset>) : null)}</div>}
        {(profile || quizStep === 2 + favorites.length) && <form id="quiz-submit" onSubmit={submitTaste}>        <fieldset className="taste-goal-fieldset" aria-describedby="taste-goal-help"><legend>What matters most right now?</legend><p id="taste-goal-help" className="small">Pick one. You can change it anytime in Taste.</p><div className="taste-goal-options">{TASTE_GOAL_OPTIONS.map(option => <label className={`taste-goal-card${goal === option.value ? ' is-selected' : ''}`} key={option.value}><input type="radio" name="taste-goal" value={option.value} checked={goal === option.value} onChange={() => setGoal(option.value)} aria-labelledby={`taste-goal-label-${option.value}`} aria-describedby={`taste-goal-${option.value}`} /><span><strong id={`taste-goal-label-${option.value}`}>{option.label}</strong><span id={`taste-goal-${option.value}`}>{option.description}</span></span></label>)}</div></fieldset>
</form>}
        <div className="inline-actions quiz-navigation">{profile ? <><button type="submit" className="button primary" form="quiz-submit" disabled={busy === 'taste' || !validFavorites(favorites)}>{busy === 'taste' ? 'Saving tastes…' : 'Save taste preferences'}</button><button type="button" className="button" onClick={returnToExplore}>Back to exploring</button></> : <>{quizStep > 0 && <button type="button" className="button" disabled={busy === 'taste'} onClick={() => { if (window.history.state?.eastEats?.stage === 'questionnaire' && window.history.state?.eastEats?.quizStep === quizStep && window.history.state?.eastEats?.previousStage === 'questionnaire' && window.history.state?.eastEats?.previousQuizStep === quizStep - 1) window.history.back(); else setQuizStep(step => step - 1); }}>Back</button>}{quizStep < 2 + favorites.length ? <button key="quiz-next" type="button" className={quizStep === 0 && !homeAddress ? 'button' : 'button primary'} disabled={quizStep === 1 ? favorites.length === 0 : quizStep >= 2 ? !validFavorites([favorites[quizStep - 2]]) : false} onClick={event => { event.preventDefault(); setQuizStep(step => step + 1); }}>{quizStep === 0 && !homeAddress ? 'Skip home address' : 'Next'}</button> : <button key="quiz-finish" type="submit" className="button primary" form="quiz-submit" disabled={busy === 'taste' || !validFavorites(favorites)}>{busy === 'taste' ? 'Getting to know your tastes…' : 'Find my next meal'}</button>}</>}</div>
      </section>}

      {stage === 'interpretation' && profile && <section><p className="eyebrow">Your taste profile</p><h1>{personalized ? 'Here’s what we’re hearing.' : 'Your answers are saved.'}</h1><p className="taste-goal-summary"><span>Right now:</span><strong>{TASTE_GOAL_OPTIONS.find(option => option.value === goal)?.label}</strong></p><div className="field-note interpretation"><p>{personalized ? profile.interpretation : 'Your priority is applied. We could not finish learning from your favorites yet. You can retry or start exploring.'}</p></div><form onSubmit={submitTaste}><label htmlFor="correction">Anything we missed?</label><textarea id="correction" rows={3} maxLength={1500} value={correction} onChange={event => setCorrection(event.target.value)} placeholder="Actually, I prefer mild food and I’d travel farther for great dumplings." /><div className="inline-actions"><button className="button" disabled={busy === 'taste'}>{busy === 'taste' ? 'Updating…' : personalized ? 'Update my tastes' : 'Retry personalization'}</button><button className="button primary" type="button" onClick={returnToExplore}>Let’s find somewhere</button></div></form><button className="text-button" onClick={() => setStage('questionnaire')}>Edit my favorites</button></section>}

      {stage === 'options' && <><SearchOptions key={`${preferences.units}:${preferences.radiusKm}:${preferences.variety}`} value={preferences} onSave={saveOptions} onBack={() => setStage(optionsReturn.current)} />{preferenceWarning && <p className="message" role="status">{preferenceWarning}</p>}</>}

      {stage === 'account' && session?.user?.guest && <section className="account-screen"><div className="account-heading"><h1>Save your list</h1><button className="button" onClick={() => setStage(accountReturn.current)}>Back</button></div><GuestAccount googleReady={googleReady} emailReady={emailReady} inApp={inApp} onSignedIn={accountSignedIn} onErase={eraseGuest} /><HomeAddress locating={geoStatus === 'pending'} proximity={gps} value={homeAddress} onChange={updateHome} /><button className="button" onClick={() => { returnToExplore(); setShowTutorial(true); }}>Show tutorial</button><section className="account-preferences"><h2>Taste preferences</h2><p className="small">Update your favorites and what matters most when you eat out.</p><button className="button" onClick={() => setStage('questionnaire')}>Edit taste preferences</button></section></section>}

      {stage === 'account' && session?.user && !session.user.guest && <section className="account-screen"><div className="account-heading"><h1>Your account</h1><button className="button" onClick={() => setStage(accountReturn.current)}>Back</button></div><AccountDetails key={session.user.id} user={session.user} demo={session.dataMode === 'demo'} onChange={user => setSession(current => current?.user?.id === user.id ? { ...current, user } : current)} /><HomeAddress locating={geoStatus === 'pending'} proximity={gps} value={homeAddress} onChange={updateHome} /><button className="button" onClick={() => { returnToExplore(); setShowTutorial(true); }}>Show tutorial</button><section className="account-preferences"><h2>Taste preferences</h2><p className="small">Update your favorites and what matters most when you eat out.</p><button className="button" onClick={() => setStage('questionnaire')}>Edit taste preferences</button></section><div className="account-actions"><button className="button" onClick={logout} disabled={busy === 'logout'}>{busy === 'logout' ? 'Signing out…' : 'Sign out'}</button><a className="text-button" href="/delete-account">Delete account</a></div></section>}

      {stage === 'location' && <section className="search-composer" aria-labelledby="search-heading"><h1 id="search-heading">Where are we eating?</h1><p className="search-intro">Find food near home or somewhere new.</p>{!showTutorial && showSearchGuide && searchHistory.length === 0 && <aside className="field-note first-search-guide" aria-label="Your first search"><h2>Your first search</h2><p>Choose an address or use your location, add a craving if you have one, then press Start search. Results appear as we find them, and the spinner stays visible until the search finishes.</p><button className="text-button" onClick={() => setShowSearchGuide(false)}>Skip search guide</button></aside>}
        {session?.dataMode === 'demo' && <div className="city-shortcuts">{BAY_AREAS.map(area => <button key={area.label} className="button" onClick={() => { prepareLocation(area, area.label); setAddressField(current => ({ label: area.label, clear: false, version: current.version + 1 })); }}>{area.label}</button>)}</div>}
        <LocationSearch disabled={geoStatus === 'pending'} key={addressField.version} proximity={gps ?? location} initialValue={addressField.label} clearInitialOnFocus={addressField.clear} compact hint="" actions={<button type="button" className="button use-location" onClick={locate} disabled={busy === 'location'}>{busy === 'location' ? 'Locating…' : 'Use my location'}</button>} onQueryChange={value => { setAddressField(current => ({ ...current, label: value, clear: false })); locationOperation.current += 1; setBusy(current => current === 'location' ? '' : current); setLocation(null); locationChoice.current = null; }} onSelect={area => prepareLocation(area, area.label)} />
        <label className="new-search-query" htmlFor="new-food-query">What are you craving? <span className="muted">(optional)</span><input id="new-food-query" value={queryDraft} maxLength={150} onChange={event => setQueryDraft(event.target.value)} placeholder="Noodles, dumplings, a restaurant name..." /></label><SearchFilters filters={filters} onChange={updateFilters} units={preferences.units} onValidityChange={setRadiusValid} />
        <div className="new-search-start"><p aria-live="polite">{location ? `Search near ${areaLabel}` : 'Choose an address or use your location.'}{homeAddress && locationChoice.current !== 'home' && <button className="text-button restore-home" onClick={() => prepareLocation(homeAddress, homeAddress.label, 'home')}>Use saved home</button>}</p><button className="button primary" disabled={!location || geoStatus === 'pending' || busy === 'location' || !radiusValid} onClick={() => { if (location && radiusValid) { const next = { ...filters, query: queryDraft.trim() }; setFilters(next); beginDiscovery(location, next); } }}>Start search</button></div>{results && <button className="text-button" onClick={() => setStage('explore')}>Back to results</button>}</section>}

      {stage === 'explore' && <section><div className="explore-heading"><div><p className="eyebrow">Picked for you · {areaLabel}</p><h1 tabIndex={-1} className="current-search-title">{currentSearch?.title ?? 'Your search'}</h1></div></div><div className="search-toolbar"><p className="small">{results ? `${results.items.length} ${results.items.length === 1 ? 'place' : 'places'}` : 'Finding places...'}</p><div className="inline-actions"><button className="button" disabled={!location || busy === 'discover'} onClick={refreshCurrentSearch}>Refresh search</button><button className="button mobile-map-toggle" onClick={() => setShowMap(!showMap)} aria-pressed={showMap}>{showMap ? 'Show list' : 'Show map'}</button></div></div>
        <details key={snapshotVersion.current} className="search-adjust"><summary>Adjust search</summary><p className="small">Search with these options creates a new list.</p><form className="adjust-search-form" onSubmit={runAdjustedSearch}><label htmlFor="food-search">Search dishes or restaurant names</label><input id="food-search" value={queryDraft} onChange={event => setQueryDraft(event.target.value)} maxLength={150} placeholder="Noodles, dumplings, a restaurant name..." /><SearchFilters filters={filters} onChange={updateFilters} units={preferences.units} onValidityChange={setRadiusValid} /><button className="button primary" type="submit" disabled={!radiusValid}>Search</button></form><p className="small area-search-help">Looking for a street, campus, or city? <button className="text-button" onClick={newSearch}>Change area</button></p></details>

        {discoveryPhase === 'places' && <p className="refresh-status search-progress" role="status"><span className="search-spinner" aria-hidden="true" /><span>Searching Google Maps for places in {areaLabel}… Results and map pins appear as they arrive. <Link href="/questions" target="_blank" rel="noreferrer">Questions?</Link></span></p>}{discoveryPhase === 'reviews' && <p className="refresh-status search-progress" role="status"><span className="search-spinner" aria-hidden="true" /><span>Places are ready. We’re checking food details to improve your recommendations. <Link href="/questions" target="_blank" rel="noreferrer">Questions?</Link></span></p>}{pendingResults && <button className="button refresh-button" onClick={() => { appliedResults.current = pendingResults; setResults(pendingResults); setPendingResults(null); }}>Fresh details are ready. Update results</button>}
        <div className={`discovery-grid ${showMap ? 'show-map' : ''}`}><div className="restaurant-list" aria-busy={discoveryPhase === 'places' || discoveryPhase === 'reviews'}>{busy === 'discover' && !results && <div className="empty" role="status">Finding your next spot…</div>}{results?.items.length === 0 && discoveryPhase === 'complete' && <div className="empty"><Bowl /><h2>No matching places found</h2><p>Try a wider distance, a different cuisine, or change the area.</p></div>}{results?.items.map((item, index) => <article className="restaurant-card" key={item.restaurant.id}><div className="card-photo"><RestaurantPhoto restaurant={item.restaurant} /><span className="list-position" aria-label={`Recommendation ${index + 1}`}>{index + 1}</span></div><div className="card-content"><RestaurantTags restaurant={item.restaurant} /><button className="restaurant-title" onClick={() => setSelected(item)}>{item.restaurant.name}</button><p className="small">{item.restaurant.city} · {<PriceInfo restaurant={item.restaurant} />} · {distanceLabel(item.distanceKm, preferences.units)}</p><div className="field-note"><MatchInsights item={item} /></div><div className="card-footer"><span className="small card-source"><span>Google: {item.restaurant.googleRating ?? 'unrated'}{item.restaurant.googleRating !== null ? '/5' : ''}</span><span>Checked {new Date(item.restaurant.fetchedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></span></div>{actionsFor(item.restaurant)}</div></article>)}</div><aside className="map-column" aria-label="Map view">{location && <RestaurantMap items={results?.items ?? []} center={location} selectedId={selected?.restaurant.id} searching={discoveryPhase === 'places'} onSelect={setSelected} onSearchArea={area => chooseLocation(area, 'Selected map area')} />}</aside></div></section>}

      {stage === 'saved' && <section><p className="eyebrow">For another day</p><h1>Your places.</h1><section aria-labelledby="liked-places-heading"><h2 className="saved-section-heading" id="liked-places-heading">Liked places</h2>{feedback.some(item => item.sentiment === 'like') ? <div className="saved-grid">{feedback.filter(item => item.sentiment === 'like').map(item => collectionCard(item.restaurant))}</div> : <p className="liked-empty">Like a restaurant to keep it here and help shape future recommendations.</p>}</section><section aria-labelledby="saved-places-heading"><h2 className="saved-section-heading" id="saved-places-heading">Saved places</h2>{savedPlaces.length ? <div className="saved-grid">{savedPlaces.map(collectionCard)}</div> : <p className="liked-empty">Save a place to bookmark it. Saving and liking are separate.</p>}</section><button className="button saved-return" onClick={returnToExplore}>Back to your search</button></section>}

    </main>
    <SiteFooter />
    <SearchLoadingScreen active={stage === 'explore' && (discoveryPhase === 'places' || discoveryPhase === 'reviews') && !results?.items.length} searchKey={discoveryIntent?.id ?? ''} area={areaLabel} checkingReviews={discoveryPhase === 'reviews'} />
    {selected && <Details item={selected} actions={actionsFor(selected.restaurant)} onClose={closeDetails} />}
    {savePrompt && session?.user?.guest && !selected && <SavePrompt googleReady={googleReady} emailReady={emailReady} inApp={inApp} onSignedIn={accountSignedIn} onClose={closeSavePrompt} />}
  </div>;
}
