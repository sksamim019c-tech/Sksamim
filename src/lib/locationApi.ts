/**
 * Foreground, permission-gated Location Intelligence client for MYRAA LOCATION.
 * Zero mock places: queries live Google Maps (when configured) or live OpenStreetMap
 * Nominatim / Overpass / OSRM services via backend API (Web) or native Java bridge (Android APK).
 */
import { getMobileBridge } from '../mobile/mobileTypes';

export type LocationCategory = 'all' | 'mall' | 'shop' | 'restaurant' | 'hospital' | 'pharmacy' | 'atm';

export interface LocationCoordinates {
  lat: number;
  lng: number;
  accuracyMeters?: number;
  source?: 'gps' | 'network' | 'browser';
  capturedAt?: number;
}

export interface NearbyPlace {
  id: string;
  name: string;
  category: Exclude<LocationCategory, 'all'> | 'place';
  categoryLabel: string;
  address: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  distanceText: string;
  openNow?: boolean | null;
  rating?: number | null;
  mapsUrl: string;
  directionsUrl: string;
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  distanceText: string;
  durationMinutes: number;
}

export interface RouteDirections {
  destinationName: string;
  destinationLat: number;
  destinationLng: number;
  distanceMeters: number;
  distanceText: string;
  durationMinutes: number;
  durationText: string;
  mode: 'walking' | 'driving';
  steps: RouteStep[];
  mapsUrl: string;
  provider: string;
}

export interface LocationSummaryResponse {
  ok: boolean;
  answer: string;
  address: string;
  city: string;
  places: NearbyPlace[];
  directions?: RouteDirections | null;
  dateTimeText: string;
  provider: string;
  error?: string;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return 'Distance unavailable';
  if (meters < 1000) return `${Math.max(1, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} km`;
}

export function buildGoogleMapsDirectionsUrl(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(`${originLat},${originLng}`)}&destination=${encodeURIComponent(`${destLat},${destLng}`)}`;
}

export function detectDateTimeIntent(text: string): 'date' | 'time' | 'both' | null {
  const lower = (text || '').toLowerCase();
  if (!lower.trim()) return null;
  const asksDate =
    /\b(?:today'?s?\s+date|what\s+date|which\s+date|current\s+date|what\s+day\s+is\s+it|today\s+day|aaj\s+kya\s+tarik|aaj\s+tarikh|aaj\s+ki\s+tarikh|ajke\s+koto\s+tarikh|ajke\s+ki\s+bar)\b/i.test(
      lower,
    );
  const asksTime =
    /\b(?:what\s+time\s+is\s+it|current\s+time|tell\s+me\s+the\s+time|time\s+right\s+now|abhi\s+kitne\s+baje|koto\s+baje|ekhon\s+koyta\s+baje|ekhon\s+somoy\s+koto)\b/i.test(
      lower,
    );
  if (asksDate && asksTime) return 'both';
  if (asksDate) return 'date';
  if (asksTime) return 'time';
  return null;
}

export function formatLocalDateTimeAnswer(kind: 'date' | 'time' | 'both', now: Date = new Date()): string {
  try {
    const dateStr = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(now);
    const timeStr = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(now);
    if (kind === 'date') return `Today is ${dateStr}.`;
    if (kind === 'time') return `The current time is ${timeStr}.`;
    return `Today is ${dateStr}, and the current time is ${timeStr}.`;
  } catch {
    return now.toLocaleString();
  }
}

export function detectLocationIntent(
  text: string,
): { category: LocationCategory; query: string } | null {
  const lower = (text || '').toLowerCase().trim();
  if (!lower) return null;

  const hasGeoCue =
    /\b(?:near\s+me|nearby|nearest|closest|around\s+me|close\s+by|where\s+am\s+i|my\s+(?:current\s+)?location|current\s+address|how\s+far|directions?\s+to|route\s+to|kache|pashe|asepashe|kothay\s+achi|paas\s+mein|nazdik|kareeb|mera\s+location|meri\s+location|kahan\s+h(?:oon|u)|kitni\s+door|kitna\s+dur|koto\s+dur|rasta)\b/i.test(
      lower,
    );
  if (!hasGeoCue) return null;

  if (/\b(?:mall|malls|shopping\s+cent(?:er|re)s?|plaza)\b/i.test(lower)) {
    return { category: 'mall', query: text };
  }
  if (/\b(?:hospital|clinic|emergency|doctor|medical\s+cent(?:er|re)|aspatal)\b/i.test(lower)) {
    return { category: 'hospital', query: text };
  }
  if (/\b(?:pharmacy|chemist|medicine|medical\s+store|dawai)\b/i.test(lower)) {
    return { category: 'pharmacy', query: text };
  }
  if (/\b(?:atm|bank|cash)\b/i.test(lower)) {
    return { category: 'atm', query: text };
  }
  if (/\b(?:restaurant|food|cafe|coffee|dhaba|eat|dining|hotel|khana)\b/i.test(lower)) {
    return { category: 'restaurant', query: text };
  }
  if (/\b(?:shop|shops|store|market|supermarket|grocery|bazaar|dukaan|dukan|dokaan)\b/i.test(lower)) {
    return { category: 'shop', query: text };
  }
  return { category: 'all', query: text };
}

function invokeNativeLocationBridge<T>(
  action: 'location' | 'reverse' | 'nearby' | 'directions' | 'ask',
  payload?: Record<string, unknown>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const bridge = getMobileBridge();
    if (!bridge) {
      reject(new Error('Native location bridge is unavailable outside the Android APK.'));
      return;
    }
    const requestId = `loc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timeout = window.setTimeout(() => {
      window.removeEventListener('myraa:location-event', onEvent);
      reject(new Error('Location request timed out. Please check GPS or network connection.'));
    }, 24000);

    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (!detail || detail.requestId !== requestId) return;
      window.clearTimeout(timeout);
      window.removeEventListener('myraa:location-event', onEvent);
      if (detail.ok === false) {
        reject(new Error(detail.error || 'Location lookup failed.'));
      } else {
        resolve(detail as T);
      }
    };
    window.addEventListener('myraa:location-event', onEvent);

    if (action === 'location') {
      if (!bridge.getCurrentLocation) {
        window.clearTimeout(timeout);
        window.removeEventListener('myraa:location-event', onEvent);
        reject(new Error('Location access is unavailable in this APK version.'));
        return;
      }
      bridge.getCurrentLocation(requestId);
    } else {
      if (!bridge.queryLocationService) {
        window.clearTimeout(timeout);
        window.removeEventListener('myraa:location-event', onEvent);
        reject(new Error('Location query service is unavailable in this APK version.'));
        return;
      }
      bridge.queryLocationService(requestId, JSON.stringify({ action, ...(payload ?? {}) }));
    }
  });
}

/**
 * One-shot foreground location request triggered ONLY by explicit user permission/action.
 * Never starts continuous background tracking.
 */
export async function requestForegroundLocation(): Promise<LocationCoordinates> {
  const bridge = getMobileBridge();
  if (bridge?.getCurrentLocation) {
    const res = await invokeNativeLocationBridge<{
      lat: number;
      lng: number;
      accuracyMeters?: number;
      source?: 'gps' | 'network';
    }>('location');
    if (typeof res.lat !== 'number' || typeof res.lng !== 'number') {
      throw new Error('Could not obtain GPS coordinates on this device.');
    }
    return {
      lat: res.lat,
      lng: res.lng,
      accuracyMeters: res.accuracyMeters,
      source: res.source || 'gps',
      capturedAt: Date.now(),
    };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Geolocation is not supported in this browser.');
  }

  return new Promise<LocationCoordinates>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy || 0),
          source: 'browser',
          capturedAt: Date.now(),
        });
      },
      (err) => {
        if (err.code === 1) {
          reject(new Error('Location permission denied. Please enable location access in your browser/device settings.'));
        } else if (err.code === 2) {
          reject(new Error('Current location is unavailable. Ensure GPS or Wi-Fi location is switched on.'));
        } else {
          reject(new Error(err.message || 'Could not determine your current location.'));
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

async function postLocationApi<T>(endpoint: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Location service failed (${res.status}).`);
  }
  return data as T;
}

export async function reverseGeocodeLocation(lat: number, lng: number): Promise<{
  address: string;
  city: string;
  area: string;
  provider: string;
}> {
  if (getMobileBridge()?.queryLocationService) {
    return invokeNativeLocationBridge('reverse', { lat, lng });
  }
  return postLocationApi('/api/location/reverse', { lat, lng });
}

export async function fetchNearbyPlaces(params: {
  lat: number;
  lng: number;
  category?: LocationCategory;
  radiusMeters?: number;
  query?: string;
}): Promise<{ places: NearbyPlace[]; provider: string }> {
  if (getMobileBridge()?.queryLocationService) {
    return invokeNativeLocationBridge('nearby', params);
  }
  return postLocationApi('/api/location/nearby', params);
}

export async function fetchRouteDirections(params: {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  destinationName: string;
  mode?: 'walking' | 'driving';
}): Promise<{ directions: RouteDirections }> {
  if (getMobileBridge()?.queryLocationService) {
    return invokeNativeLocationBridge('directions', params);
  }
  return postLocationApi('/api/location/directions', params);
}

export async function askLocationAssistant(params: {
  lat: number;
  lng: number;
  question: string;
  category?: LocationCategory;
}): Promise<LocationSummaryResponse> {
  if (getMobileBridge()?.queryLocationService) {
    return invokeNativeLocationBridge('ask', params);
  }
  return postLocationApi('/api/location/ask', params);
}
