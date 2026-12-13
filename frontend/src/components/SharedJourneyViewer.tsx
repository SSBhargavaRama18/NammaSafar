import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertCircle, ArrowRight, Bus, Clock, LocateFixed, MapPin, Navigation, RefreshCw } from 'lucide-react';
import { fetchSharedJourneyApi } from '../services/transitApi';
import { SharedJourneyPublicState } from '../types/transit';

type SharedJourneyViewerProps = {
  token: string;
  onPlanNewTrip: () => void;
};

function formatCountdown(seconds: number): string {
  if (seconds <= 0) return 'Expired';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${secs}s`;
}

export function SharedJourneyViewer({ token, onPlanNewTrip }: SharedJourneyViewerProps) {
  const [state, setState] = useState<SharedJourneyPublicState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [remainingSec, setRemainingSec] = useState<number>(0);

  const mapHostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const liveMarkerRef = useRef<L.Marker | null>(null);
  const polylineLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFitBoundsRef = useRef(false);

  useEffect(() => {
    let active = true;
    let pollTimer: number | null = null;
    let inFlightController: AbortController | null = null;

    const load = async () => {
      inFlightController?.abort();
      const controller = new AbortController();
      inFlightController = controller;
      let shouldContinue = true;
      try {
        const res = await fetchSharedJourneyApi(token, controller.signal);
        if (!active) return;
        setLoading(false);
        if (res === null) {
          setNotFound(true);
          shouldContinue = false;
          return;
        }
        setState(res);
        setErrorMsg('');
        if (res.expired) {
          setRemainingSec(0);
          shouldContinue = false;
          return;
        }
        if (res.expires_at_utc) {
          const secs = Math.max(0, Math.floor((Date.parse(res.expires_at_utc) - Date.now()) / 1000));
          setRemainingSec(secs);
        } else {
          setRemainingSec(res.remaining_seconds ?? 0);
        }
      } catch (err) {
        if (!active || (err as { name?: string })?.name === 'AbortError') return;
        setLoading(false);
        setErrorMsg('Checking live connection…');
      } finally {
        if (active && shouldContinue) {
          pollTimer = window.setTimeout(() => void load(), 5000);
        }
      }
    };

    void load();
    return () => {
      active = false;
      inFlightController?.abort();
      if (pollTimer !== null) window.clearTimeout(pollTimer);
    };
  }, [token]);

  const isShareExpired = Boolean(state?.expired);
  const shareExpiresAtUtc = state?.expires_at_utc;

  useEffect(() => {
    if (!state || isShareExpired) return;
    const timer = window.setInterval(() => {
      if (shareExpiresAtUtc) {
        const secs = Math.max(0, Math.floor((Date.parse(shareExpiresAtUtc) - Date.now()) / 1000));
        setRemainingSec(secs);
        if (secs <= 0) {
          setState((prev) => (prev ? { ...prev, expired: true } : prev));
        }
      } else {
        setRemainingSec((s) => Math.max(0, s - 1));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [Boolean(state), isShareExpired, shareExpiresAtUtc]);

  const routeCoordinates = useMemo(() => {
    const legs = state?.geometry?.legs || [];
    const lines: Array<{ coordinates: Array<[number, number]>; isTransfer: boolean }> = [];
    for (let i = 0; i < legs.length; i += 1) {
      const coords = (legs[i].coordinates || []).filter(
        (c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]),
      );
      if (coords.length >= 2) {
        lines.push({ coordinates: coords, isTransfer: i > 0 });
      }
    }
    if (lines.length === 0 && state?.route_summary?.segments) {
      for (let i = 0; i < state.route_summary.segments.length; i += 1) {
        const seg = state.route_summary.segments[i];
        const coords = (seg.stop_coordinates || []).filter(
          (c): c is [number, number] =>
            Array.isArray(c) && c[0] != null && c[1] != null && Number.isFinite(c[0]) && Number.isFinite(c[1]),
        );
        if (coords.length >= 2) {
          lines.push({ coordinates: coords, isTransfer: i > 0 });
        }
      }
    }
    return lines;
  }, [state]);

  const hasActiveViewerMap = Boolean(!loading && !notFound && state && !state.expired);

  useEffect(() => {
    const el = mapHostRef.current;
    if (!el || !hasActiveViewerMap || mapRef.current) return;

    const map = L.map(el, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: true,
    }).setView([12.9716, 77.5946], 12);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    polylineLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      polylineLayerRef.current = null;
      liveMarkerRef.current = null;
      hasFitBoundsRef.current = false;
    };
  }, [hasActiveViewerMap]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = polylineLayerRef.current;
    if (!map || !layer || !state || state.expired) return;

    layer.clearLayers();
    const bounds = L.latLngBounds([]);

    routeCoordinates.forEach((line, idx) => {
      const color = idx === 0 ? '#1D6F52' : '#D96B43';
      const poly = L.polyline(line.coordinates, {
        color,
        weight: 5,
        opacity: 0.9,
      });
      poly.addTo(layer);
      line.coordinates.forEach((pt) => bounds.extend(pt));
    });

    if (routeCoordinates.length > 0) {
      const firstLine = routeCoordinates[0].coordinates;
      const lastLine = routeCoordinates[routeCoordinates.length - 1].coordinates;
      const startPt = firstLine[0];
      const endPt = lastLine[lastLine.length - 1];

      L.circleMarker(startPt, {
        radius: 7,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#1D6F52',
        fillOpacity: 1,
      })
        .bindTooltip(state.origin_name || 'Start')
        .addTo(layer);

      L.circleMarker(endPt, {
        radius: 7,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#D96B43',
        fillOpacity: 1,
      })
        .bindTooltip(state.destination_name || 'Destination')
        .addTo(layer);
    }

    const lat = state.latest_lat;
    const lng = state.latest_lng;
    if (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
      bounds.extend([lat, lng]);
      const busIcon = L.divIcon({
        className: 'ns-map-div-icon',
        html: '<div class="ns-user-loc-pin"><span class="ns-user-loc-pulse"></span><span class="ns-user-loc-core"></span></div>',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      if (!liveMarkerRef.current) {
        liveMarkerRef.current = L.marker([lat, lng], { icon: busIcon, zIndexOffset: 900 }).addTo(map);
      } else {
        liveMarkerRef.current.setLatLng([lat, lng]);
      }
      liveMarkerRef.current.bindTooltip(
        state.current_stop_name ? `Live: ${state.current_stop_name}` : 'Live commuter position',
      );
    }

    if (bounds.isValid() && !hasFitBoundsRef.current) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
      hasFitBoundsRef.current = true;
    }
  }, [routeCoordinates, state]);

  if (loading) {
    return (
      <div className="app-shell">
        <div className="ns-shared-shell">
          <div className="tactile-card" style={{ padding: 28, textAlign: 'center' }}>
            <RefreshCw size={22} color="#D96B43" style={{ marginBottom: 10 }} />
            <h2 className="font-display" style={{ margin: '0 0 6px', fontSize: 20 }}>
              Loading Live BMTC Journey…
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: '#4A5056' }}>
              Fetching live bus route and commuter position.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (notFound || !state || state.expired) {
    return (
      <div className="app-shell">
        <div className="ns-shared-shell">
          <div className="tactile-card" style={{ padding: 28, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 46, height: 46, borderRadius: 14, background: 'rgba(217, 107, 67, 0.12)', color: '#D96B43', display: 'grid', placeItems: 'center' }}>
              <AlertCircle size={24} />
            </span>
            <h2 className="font-display" style={{ margin: 0, fontSize: 21, color: '#1C1B18' }}>
              This live journey link has expired
            </h2>
            <p style={{ margin: 0, fontSize: 13.5, color: '#4A5056', maxWidth: 420, lineHeight: 1.55 }}>
              {notFound
                ? 'This shared BMTC trip link could not be found or is no longer active.'
                : 'The shared tracking duration has ended and live coordinates are no longer accessible.'}
            </p>
            <button type="button" onClick={onPlanNewTrip} className="cta-terracotta" style={{ marginTop: 6 }}>
              <span>Plan a New NammaSafar Trip</span>
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const busNumbers = (state.route_summary?.segments || [])
    .map((s) => s.route_short_name || s.line_name)
    .filter(Boolean);

  return (
    <div className="app-shell">
      <div className="ns-shared-shell">
        <header className="ns-shared-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span style={{ width: 34, height: 34, borderRadius: 10, background: '#D96B43', color: '#FFFFFF', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Bus size={18} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#2DD4BF', letterSpacing: '0.06em' }}>
                NAMMASAFAR LIVE TRIP SHARE
              </div>
              <strong style={{ fontSize: 14.5, color: '#FFFFFF' }}>
                {state.origin_name} → {state.destination_name}
              </strong>
            </div>
          </div>

          <div className="ns-shared-timer font-mono-code">
            <Clock size={12} color="#2DD4BF" />
            <span>Expires in {formatCountdown(remainingSec)}</span>
          </div>
        </header>

        <section className="tactile-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {busNumbers.map((bus, i) => (
                <span key={`${bus}-${i}`} className="bus-badge-pill">
                  <Bus size={13} />
                  <span>{bus}</span>
                </span>
              ))}
              {state.via_stops && state.via_stops.length > 0 && (
                <span className="font-mono-code" style={{ fontSize: 11, color: '#4A5056' }}>
                  Via {state.via_stops.map((v) => v.stop_name || (v as { stop?: string }).stop || '').filter(Boolean).join(', ')}
                </span>
              )}
            </div>

            {state.latest_lat != null && state.latest_lng != null && (
              <button
                type="button"
                onClick={() => {
                  if (mapRef.current && state.latest_lat != null && state.latest_lng != null) {
                    mapRef.current.setView([state.latest_lat, state.latest_lng], 15, { animate: true });
                  }
                }}
                className="ns-share-copy-btn"
                style={{ minHeight: 36, padding: '6px 10px' }}
              >
                <LocateFixed size={13} color="#2563EB" />
                <span>Center Live Pin</span>
              </button>
            )}
          </div>

          <div className="ns-shared-meta-grid">
            <div className="ns-shared-meta-box">
              <div className="font-mono-code" style={{ fontSize: 9.5, color: '#787F87', fontWeight: 700 }}>
                CURRENT STOP
              </div>
              <div className="mobile-wrap-text" style={{ fontSize: 13.5, fontWeight: 700, color: '#1C1B18', display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                <Navigation size={13} color="#1D6F52" />
                <span>{state.current_stop_name || state.origin_name}</span>
              </div>
            </div>

            <div className="ns-shared-meta-box">
              <div className="font-mono-code" style={{ fontSize: 9.5, color: '#787F87', fontWeight: 700 }}>
                REMAINING STOPS
              </div>
              <div className="font-mono-code" style={{ fontSize: 13.5, fontWeight: 700, color: '#D96B43', marginTop: 3 }}>
                {state.status === 'arrived'
                  ? 'Arrived at destination'
                  : state.stops_remaining != null
                    ? `${state.stops_remaining} stops left`
                    : `${state.route_summary?.stop_count ?? '—'} total stops`}
              </div>
            </div>

            <div className="ns-shared-meta-box">
              <div className="font-mono-code" style={{ fontSize: 9.5, color: '#787F87', fontWeight: 700 }}>
                DESTINATION
              </div>
              <div className="mobile-wrap-text" style={{ fontSize: 13.5, fontWeight: 700, color: '#1C1B18', display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                <MapPin size={13} color="#D96B43" />
                <span>{state.destination_name}</span>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div style={{ fontSize: 11.5, color: '#B45309', fontWeight: 600 }}>
              {errorMsg}
            </div>
          )}

          <div
            ref={mapHostRef}
            className="ns-leaflet-canvas ns-shared-map"
            aria-label="Live shared BMTC journey map"
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 11.5, color: '#4A5056' }}>
              Auto-updates every 5 seconds · Read-only public link
            </span>
            <button type="button" onClick={onPlanNewTrip} className="ns-share-copy-btn">
              <span>Plan Your Own Trip</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
