import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Compass,
  Crosshair,
  Hospital,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  ShieldAlert,
  Store,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import {
  askLocationAssistant,
  fetchNearbyPlaces,
  fetchRouteDirections,
  requestForegroundLocation,
  reverseGeocodeLocation,
  type LocationCategory,
  type LocationCoordinates,
  type NearbyPlace,
  type RouteDirections,
} from '../../lib/locationApi';
import { getMobileBridge, type PermissionStatus } from '../../mobile/mobileTypes';

interface MyraaLocationPortalProps {
  isOpen: boolean;
  onClose: () => void;
  permissionStatus?: PermissionStatus | null;
  authorizedCoords?: LocationCoordinates | null;
  onCoordsAuthorized?: (coords: LocationCoordinates, address: string) => void;
  onSpeakText?: (text: string) => void;
}

const CATEGORIES: Array<{ id: LocationCategory; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'all', label: 'All Nearby', icon: Compass },
  { id: 'mall', label: 'Malls', icon: ShoppingBag },
  { id: 'shop', label: 'Shops', icon: Store },
  { id: 'restaurant', label: 'Food', icon: Utensils },
  { id: 'hospital', label: 'Hospitals', icon: Hospital },
  { id: 'atm', label: 'ATM / Bank', icon: Wallet },
];

const QUICK_QUESTIONS = [
  'Which is the nearest shopping mall?',
  'What shops are near me?',
  'How far is the nearest hospital?',
  'What places are around me?',
];

export const MyraaLocationPortal: React.FC<MyraaLocationPortalProps> = ({
  isOpen,
  onClose,
  permissionStatus,
  authorizedCoords,
  onCoordsAuthorized,
  onSpeakText,
}) => {
  const bridge = getMobileBridge();
  const [coords, setCoords] = useState<LocationCoordinates | null>(authorizedCoords ?? null);
  const [address, setAddress] = useState<string>('');
  const [city, setCity] = useState<string>('');
  const [category, setCategory] = useState<LocationCategory>('all');
  const [radiusMeters, setRadiusMeters] = useState<number>(5000);
  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [provider, setProvider] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedDirections, setSelectedDirections] = useState<RouteDirections | null>(null);
  const [directionsBusyId, setDirectionsBusyId] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [qaAnswer, setQaAnswer] = useState<string>('');
  const [qaBusy, setQaBusy] = useState(false);

  const [clockText, setClockText] = useState(() =>
    new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date()),
  );

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      setClockText(
        new Intl.DateTimeFormat('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        }).format(new Date()),
      );
    }, 15000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  const loadAreaData = useCallback(
    async (targetCoords: LocationCoordinates, activeCat: LocationCategory, radius: number) => {
      setLoading(true);
      setError(null);
      try {
        const [geo, nearby] = await Promise.all([
          reverseGeocodeLocation(targetCoords.lat, targetCoords.lng),
          fetchNearbyPlaces({
            lat: targetCoords.lat,
            lng: targetCoords.lng,
            category: activeCat,
            radiusMeters: radius,
          }),
        ]);
        setAddress(geo.address);
        setCity(geo.city);
        setPlaces(nearby.places || []);
        setProvider(nearby.provider || geo.provider || 'live');
        onCoordsAuthorized?.(targetCoords, geo.address);
      } catch (err: any) {
        setError(err?.message || 'Could not load nearby map data.');
      } finally {
        setLoading(false);
      }
    },
    [onCoordsAuthorized],
  );

  const handleAuthorizeAndLocate = async () => {
    setLoading(true);
    setError(null);
    setSelectedDirections(null);
    try {
      try {
        bridge?.requestLocationPermission?.();
      } catch {
        /* browser fallback runs below */
      }
      const pos = await requestForegroundLocation();
      setCoords(pos);
      await loadAreaData(pos, category, radiusMeters);
    } catch (err: any) {
      setError(err?.message || 'Location permission was declined or unavailable.');
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && authorizedCoords && !coords) {
      setCoords(authorizedCoords);
      void loadAreaData(authorizedCoords, category, radiusMeters);
    }
  }, [isOpen, authorizedCoords, coords, category, radiusMeters, loadAreaData]);

  const handleCategoryChange = (nextCat: LocationCategory) => {
    setCategory(nextCat);
    setSelectedDirections(null);
    if (coords) {
      void loadAreaData(coords, nextCat, radiusMeters);
    }
  };

  const handleRadiusChange = (nextRadius: number) => {
    setRadiusMeters(nextRadius);
    if (coords) {
      void loadAreaData(coords, category, nextRadius);
    }
  };

  const handleGetDirections = async (place: NearbyPlace, mode: 'walking' | 'driving' = 'driving') => {
    if (!coords) return;
    setDirectionsBusyId(place.id);
    setError(null);
    try {
      const res = await fetchRouteDirections({
        originLat: coords.lat,
        originLng: coords.lng,
        destLat: place.lat,
        destLng: place.lng,
        destinationName: place.name,
        mode,
      });
      setSelectedDirections(res.directions);
    } catch (err: any) {
      setError(err?.message || 'Could not calculate route directions.');
    } finally {
      setDirectionsBusyId(null);
    }
  };

  const handleAskQuestion = async (rawQ: string) => {
    const trimmed = rawQ.trim();
    if (!trimmed || !coords || qaBusy) return;
    setQaBusy(true);
    setError(null);
    setQuestion('');
    try {
      const lower = trimmed.toLowerCase();
      const inferredCat: LocationCategory = /\bmall|shopping\s+cent/i.test(lower)
        ? 'mall'
        : /\bhospital|clinic/i.test(lower)
          ? 'hospital'
          : /\bshop|store|market/i.test(lower)
            ? 'shop'
            : /\brestaurant|food|cafe/i.test(lower)
              ? 'restaurant'
              : /\batm|bank/i.test(lower)
                ? 'atm'
                : category;
      const res = await askLocationAssistant({
        lat: coords.lat,
        lng: coords.lng,
        question: trimmed,
        category: inferredCat,
      });
      setQaAnswer(res.answer);
      if (Array.isArray(res.places) && res.places.length > 0) {
        setPlaces(res.places);
      }
      onSpeakText?.(res.answer);
    } catch (err: any) {
      setError(err?.message || 'Could not answer that location question.');
    } finally {
      setQaBusy(false);
    }
  };

  const openExternalNav = (url: string) => {
    if (bridge?.openUrl) {
      bridge.openUrl(url);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#02060f]/92 p-3 sm:p-6 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="MYRAA Location Intelligence"
    >
      <div className="relative flex w-full max-w-3xl max-h-[92dvh] flex-col overflow-hidden rounded-2xl border border-cyan-400/25 bg-[#040b18] text-slate-100 shadow-[0_0_60px_rgba(6,182,212,0.2)]">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 border-b border-cyan-400/15 bg-[#061124]/95 px-4 py-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-300">
              <MapPin size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold tracking-wider text-white truncate">
                MYRAA LOCATION
              </h2>
              <p className="flex items-center gap-1.5 text-[10px] font-mono text-cyan-300/80 truncate">
                <Clock size={10} />
                <span>{clockText}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {coords && (
              <button
                type="button"
                onClick={() => void handleAuthorizeAndLocate()}
                disabled={loading}
                aria-label="Refresh current location"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-2.5 text-[11px] font-mono text-cyan-200 hover:bg-cyan-500/25 cursor-pointer disabled:opacity-40"
              >
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                <span className="hidden sm:inline">Refresh GPS</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close MYRAA Location"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {!coords ? (
            /* Foreground Permission Gate — Never accesses GPS until user explicitly taps */
            <div className="mx-auto max-w-md space-y-5 py-6 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-cyan-400/45 bg-cyan-500/15 text-cyan-300 shadow-[0_0_26px_rgba(34,211,238,0.28)]">
                <Crosshair size={28} />
              </div>

              <div>
                <h3 className="text-lg font-display font-semibold text-white">Location Access</h3>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Allow MYRAA to check your current location once while this screen is open to discover nearby malls, shops, restaurants, hospitals, exact distances, and directions. Location is never tracked in the background.
                </p>
              </div>

              {permissionStatus?.location === false && (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <ShieldAlert size={14} />
                  <span>Android location permission is not granted yet.</span>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleAuthorizeAndLocate()}
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(34,211,238,0.3)] hover:brightness-110 transition cursor-pointer disabled:opacity-50"
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : <MapPin size={16} />}
                <span>{loading ? 'Getting Current Location...' : 'Allow Location Access'}</span>
              </button>
            </div>
          ) : (
            <>
              {/* Current Position Card + Radar Distance Overview */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2 rounded-xl border border-cyan-400/25 bg-[#071327]/90 p-3.5 flex flex-col justify-between gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300">
                        Current Location {city ? `· ${city}` : ''}
                      </div>
                      <p className="mt-1 text-xs sm:text-sm font-medium text-white leading-snug break-words">
                        {address || `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`}
                      </p>
                    </div>
                    <select
                      aria-label="Search radius"
                      value={radiusMeters}
                      onChange={(e) => handleRadiusChange(Number(e.target.value))}
                      className="rounded-lg border border-cyan-400/30 bg-slate-950 px-2 py-1 text-[11px] font-mono text-cyan-200 outline-none cursor-pointer shrink-0"
                    >
                      <option value={2000}>2 km</option>
                      <option value={5000}>5 km</option>
                      <option value={10000}>10 km</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 pt-1 border-t border-white/5">
                    <span>
                      GPS: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                      {coords.accuracyMeters ? ` (±${coords.accuracyMeters}m)` : ''}
                    </span>
                    {provider && <span className="text-cyan-400/80 uppercase">{provider}</span>}
                  </div>
                </div>

                {/* Live Spatial Distance Radar */}
                <div className="rounded-xl border border-cyan-400/25 bg-[#050f20] p-2.5 flex flex-col items-center justify-center">
                  <svg viewBox="0 0 120 120" className="h-24 w-24">
                    <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(34,211,238,0.16)" strokeWidth="1" />
                    <circle cx="60" cy="60" r="34" fill="none" stroke="rgba(34,211,238,0.22)" strokeWidth="1" strokeDasharray="3 3" />
                    <circle cx="60" cy="60" r="16" fill="none" stroke="rgba(34,211,238,0.28)" strokeWidth="1" />
                    <line x1="60" y1="8" x2="60" y2="112" stroke="rgba(34,211,238,0.1)" strokeWidth="1" />
                    <line x1="8" y1="60" x2="112" y2="60" stroke="rgba(34,211,238,0.1)" strokeWidth="1" />
                    {places.slice(0, 10).map((p, idx) => {
                      const dLat = (p.lat - coords.lat) * 111000;
                      const dLng = (p.lng - coords.lng) * 111000 * Math.cos((coords.lat * Math.PI) / 180);
                      const maxR = Math.max(radiusMeters, 1000);
                      const px = Math.max(12, Math.min(108, 60 + (dLng / maxR) * 48));
                      const py = Math.max(12, Math.min(108, 60 - (dLat / maxR) * 48));
                      return (
                        <circle
                          key={p.id || idx}
                          cx={px}
                          cy={py}
                          r={idx === 0 ? 4 : 3}
                          fill={idx === 0 ? '#34d399' : '#38bdf8'}
                          opacity={0.9}
                        >
                          <title>{`${p.name} (${p.distanceText})`}</title>
                        </circle>
                      );
                    })}
                    <circle cx="60" cy="60" r="4.5" fill="#22d3ee" stroke="#ffffff" strokeWidth="1.5" />
                  </svg>
                  <span className="text-[9px] font-mono uppercase tracking-wider text-cyan-300/80">
                    {places.length} Live Pins Nearby
                  </span>
                </div>
              </div>

              {/* Category Filter Strip */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CATEGORIES.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleCategoryChange(id)}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer transition ${
                      category === id
                        ? 'border-cyan-400 bg-cyan-500/20 text-white'
                        : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {/* Ask MYRAA Location Q&A Bar */}
              <div className="rounded-xl border border-cyan-400/20 bg-[#061124] p-3 space-y-2.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAskQuestion(question);
                  }}
                  className="flex items-center gap-2"
                >
                  <Search size={14} className="text-cyan-400 shrink-0 ml-1" />
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask: Which is the nearest mall? What shops are near me?"
                    aria-label="Ask a location question"
                    className="min-w-0 flex-1 bg-transparent py-1.5 text-xs sm:text-sm text-white outline-none placeholder:text-slate-400"
                  />
                  <button
                    type="submit"
                    disabled={qaBusy || !question.trim()}
                    aria-label="Send location question"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer"
                  >
                    {qaBusy ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                  </button>
                </form>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void handleAskQuestion(q)}
                      disabled={qaBusy}
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-400/40 hover:text-white cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>

                {qaAnswer && (
                  <div className="rounded-xl border border-cyan-400/25 bg-cyan-500/10 p-3 text-xs text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {qaAnswer}
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              {/* Active Directions Drawer */}
              {selectedDirections && (
                <div className="rounded-xl border border-emerald-400/35 bg-emerald-950/30 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                        Route to {selectedDirections.destinationName}
                      </div>
                      <div className="text-sm font-semibold text-white">
                        {selectedDirections.distanceText} · {selectedDirections.durationText} ({selectedDirections.mode})
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {bridge?.openUrl ? (
                        <button
                          type="button"
                          onClick={() => openExternalNav(selectedDirections.mapsUrl)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-200 cursor-pointer"
                        >
                          <Navigation size={12} /> Open Navigation
                        </button>
                      ) : (
                        <a
                          href={selectedDirections.mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-200"
                        >
                          <Navigation size={12} /> Open Navigation
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedDirections(null)}
                        className="rounded-lg border border-white/10 p-1 text-slate-300 hover:text-white cursor-pointer"
                        aria-label="Close directions"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                  {selectedDirections.steps.length > 0 && (
                    <ol className="max-h-40 space-y-1 overflow-y-auto border-t border-white/10 pt-2 text-xs text-slate-200">
                      {selectedDirections.steps.map((st, idx) => (
                        <li key={idx} className="flex items-center justify-between gap-2">
                          <span>
                            {idx + 1}. {st.instruction}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-emerald-300">
                            {st.distanceText}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              {/* Nearby Places List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-widest text-slate-400">
                  <span>Nearby Places ({places.length})</span>
                  {loading && <span className="text-cyan-300">Updating live map results...</span>}
                </div>

                {!loading && places.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5 text-center text-xs text-slate-400">
                    No matching {category === 'all' ? 'places' : category} entries returned in this radius yet. Try increasing radius to 10 km or switching category.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {places.map((place) => (
                      <article
                        key={place.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3 hover:border-cyan-400/35 transition"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h4 className="text-xs sm:text-sm font-semibold text-white truncate">
                              {place.name}
                            </h4>
                            <span className="shrink-0 rounded-md border border-cyan-400/30 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-mono text-cyan-200">
                              {place.distanceText}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400 truncate">
                            {place.categoryLabel}
                            {place.address ? ` · ${place.address}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleGetDirections(place, 'driving')}
                            disabled={directionsBusyId === place.id}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-100 hover:bg-cyan-500/25 cursor-pointer disabled:opacity-50"
                          >
                            {directionsBusyId === place.id ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              <Compass size={11} />
                            )}
                            <span>Directions</span>
                          </button>

                          {bridge?.openUrl ? (
                            <button
                              type="button"
                              onClick={() => openExternalNav(place.directionsUrl)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                            >
                              <Navigation size={11} />
                              <span>Maps</span>
                            </button>
                          ) : (
                            <a
                              href={place.directionsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                            >
                              <Navigation size={11} />
                              <span>Maps</span>
                            </a>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
