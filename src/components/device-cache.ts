import type { RankedRestaurant, SavedSearch, TasteInput } from '@/lib/contracts';

// A copy of someone's latest list and quiz answers, kept in this browser. The server copy (in the
// guest's or the account's Supabase session) is always the real one; this copy lets a guest whose
// session was lost, for example after clearing cookies, open their last list again on this device.
// Signing out of an account or erasing guest data removes it.
export const DEVICE_KEY = 'east-eats:device:v1';
const MAX_ITEMS = 60;
const MAX_BYTES = 2_000_000;

export type DeviceCache = { v: 1; guest: boolean; savedAt: string; answers: TasteInput | null; search: SavedSearch };

export function savePromptKey(userId: string) { return `east-eats:save-prompt:${encodeURIComponent(userId)}`; }

function validSearch(value: unknown): value is SavedSearch {
  if (!value || typeof value !== 'object') return false;
  const search = value as Partial<SavedSearch>;
  return typeof search.id === 'string' && typeof search.title === 'string' && typeof search.areaLabel === 'string'
    && Array.isArray(search.items) && search.items.every(item => item && typeof item === 'object' && typeof (item as RankedRestaurant).restaurant?.id === 'string' && typeof (item as RankedRestaurant).restaurant?.name === 'string')
    && !!search.input && typeof search.input.lat === 'number' && typeof search.input.lng === 'number' && typeof search.input.radiusKm === 'number';
}

export function parseDeviceCache(raw: string | null): DeviceCache | null {
  if (!raw || raw.length > MAX_BYTES) return null;
  try {
    const value = JSON.parse(raw) as Partial<DeviceCache>;
    if (value.v !== 1 || typeof value.guest !== 'boolean' || typeof value.savedAt !== 'string' || !validSearch(value.search)) return null;
    const answers = value.answers && typeof value.answers === 'object' && Array.isArray(value.answers.favorites) ? value.answers : null;
    return { v: 1, guest: value.guest, savedAt: value.savedAt, answers, search: value.search };
  } catch { return null; }
}

export function buildDeviceCache(search: SavedSearch, answers: TasteInput | null, guest: boolean, now = new Date()): DeviceCache {
  return { v: 1, guest, savedAt: now.toISOString(), answers, search: { ...search, items: search.items.slice(0, MAX_ITEMS) } };
}

export function readDeviceCache(): DeviceCache | null {
  try { return parseDeviceCache(localStorage.getItem(DEVICE_KEY)); } catch { return null; }
}
export function writeDeviceCache(cache: DeviceCache) {
  try { const raw = JSON.stringify(cache); if (raw.length <= MAX_BYTES) localStorage.setItem(DEVICE_KEY, raw); } catch { /* Private browsing or a full disk only loses the extra copy. */ }
}
export function clearDeviceCache() {
  try { localStorage.removeItem(DEVICE_KEY); } catch { /* Nothing to clear. */ }
}
