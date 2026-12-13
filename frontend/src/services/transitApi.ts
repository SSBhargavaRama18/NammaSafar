import {
  AssistantResponse,
  HealthResponse,
  Language,
  NearbyAttractionsResponse,
  RouteGeometryResponse,
  RouteOption,
  ShareDurationMinutes,
  SharedJourneyCreateResponse,
  SharedJourneyPublicState,
  StopCandidate,
  ViaStopInput,
} from '../types/transit';
import {
  getPreferredNeuralVoice,
  ParsedRouteApiOutcome,
  parseRouteApiPayload,
  ROUTE_LOAD_FALLBACK_ERROR,
} from './speechEngine';

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

export async function searchStopsApi(
  query: string,
  limit = 8,
  signal?: AbortSignal,
): Promise<StopCandidate[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const res = await fetch(`/api/stops/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`, {
    signal,
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { stops?: StopCandidate[] };
  return data.stops || [];
}

export type PlanOrRecoverParams = {
  origin: string;
  originStopId: string | null;
  destination: string;
  destinationStopId: string | null;
  serviceDate?: string;
  departureTime?: string;
  isRecovery: boolean;
};

export async function fetchPlanOrRecover(params: PlanOrRecoverParams): Promise<ParsedRouteApiOutcome> {
  const payload = params.isRecovery
    ? {
        current_stop: params.origin,
        current_stop_id: params.originStopId,
        destination: params.destination,
        destination_stop_id: params.destinationStopId,
        service_date: params.serviceDate || undefined,
        departure_time: params.departureTime || undefined,
      }
    : {
        origin: params.origin,
        origin_stop_id: params.originStopId,
        destination: params.destination,
        destination_stop_id: params.destinationStopId,
        service_date: params.serviceDate || undefined,
        departure_time: params.departureTime || undefined,
      };

  let response: Response;
  try {
    response = await fetch(params.isRecovery ? '/api/recover' : '/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(ROUTE_LOAD_FALLBACK_ERROR);
  }

  const bodyText = await response.text();
  return parseRouteApiPayload(response.status, response.ok, bodyText);
}

export type PlanMultiParams = {
  origin: string;
  originStopId: string | null;
  viaStops: ViaStopInput[];
  destination: string;
  destinationStopId: string | null;
  serviceDate?: string;
  departureTime?: string;
};

export async function fetchPlanMulti(params: PlanMultiParams): Promise<ParsedRouteApiOutcome> {
  const payload = {
    origin: params.origin,
    origin_stop_id: params.originStopId,
    via_stops: params.viaStops.map((v) => ({
      stop: v.stop,
      stop_id: v.stop_id,
      stay_minutes: v.stay_minutes,
    })),
    destination: params.destination,
    destination_stop_id: params.destinationStopId,
    service_date: params.serviceDate || undefined,
    departure_time: params.departureTime || undefined,
  };

  let response: Response;
  try {
    response = await fetch('/api/plan-multi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(ROUTE_LOAD_FALLBACK_ERROR);
  }

  const bodyText = await response.text();
  return parseRouteApiPayload(response.status, response.ok, bodyText);
}

export async function synthesizeIndianTtsBlob(
  text: string,
  lang: Language,
  signal?: AbortSignal,
  voice?: string,
): Promise<Blob> {
  const chosenVoice = voice || getPreferredNeuralVoice(lang).voice;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, lang, voice: chosenVoice }),
        signal,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') throw err;
      lastError = new Error('Neural TTS network request failed');
      continue;
    }
    if (res.ok) {
      return res.blob();
    }
    let detailMsg = 'Neural TTS unavailable';
    try {
      const payload = (await res.json()) as { detail?: { message?: string } | string };
      if (typeof payload?.detail === 'string' && payload.detail.trim()) {
        detailMsg = payload.detail;
      } else if (payload?.detail && typeof payload.detail === 'object' && payload.detail.message) {
        detailMsg = payload.detail.message;
      }
    } catch {
      // Ignore parse failure on error body.
    }
    lastError = new Error(detailMsg);
    if (res.status >= 400 && res.status < 500) break;
  }
  throw lastError || new Error('Neural TTS unavailable');
}

export async function synthesizeKannadaTtsBlob(
  text: string,
  signal?: AbortSignal,
  voice = 'kn-IN-SapnaNeural',
): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch('/api/tts/kn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
      signal,
    });
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
    throw new Error('Kannada TTS network request failed');
  }
  if (!res.ok) {
    let detailMsg = 'Kannada TTS fallback unavailable';
    try {
      const payload = (await res.json()) as { detail?: { message?: string } | string };
      if (typeof payload?.detail === 'string' && payload.detail.trim()) {
        detailMsg = payload.detail;
      } else if (payload?.detail && typeof payload.detail === 'object' && payload.detail.message) {
        detailMsg = payload.detail.message;
      }
    } catch {
      // Ignore parse failure on error body.
    }
    throw new Error(detailMsg);
  }
  return res.blob();
}

export async function fetchRouteGeometry(
  route: RouteOption,
  signal?: AbortSignal,
): Promise<RouteGeometryResponse> {
  const payload = {
    route_id: route.id,
    legs: route.segments.map((seg) => ({
      trip_id: seg.trip_id || undefined,
      route_id: seg.line_id || undefined,
      board_seq: seg.board_seq ?? undefined,
      alight_seq: seg.alight_seq ?? undefined,
      stop_ids: seg.stop_ids || [],
      stop_sequences: seg.stop_sequences || [],
    })),
  };

  const res = await fetch('/api/route-geometry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    throw new Error(`Route geometry request failed (${res.status})`);
  }
  return (await res.json()) as RouteGeometryResponse;
}

export type FetchNearbyAttractionsParams = {
  lat?: number | null;
  lon?: number | null;
  stopId?: string | null;
  radiusM?: number;
  limit?: number;
  signal?: AbortSignal;
};

export async function fetchNearbyAttractions(
  params: FetchNearbyAttractionsParams,
): Promise<NearbyAttractionsResponse> {
  const qs = new URLSearchParams();
  if (params.lat != null && params.lon != null) {
    qs.set('lat', String(params.lat));
    qs.set('lon', String(params.lon));
  }
  if (params.stopId) {
    qs.set('stop_id', params.stopId);
  }
  if (params.radiusM != null) {
    qs.set('radius_m', String(params.radiusM));
  }
  if (params.limit != null) {
    qs.set('limit', String(params.limit));
  }
  const res = await fetch(`/api/attractions/nearby?${qs.toString()}`, {
    signal: params.signal,
  });
  if (!res.ok) {
    throw new Error(`Nearby attractions request failed (${res.status})`);
  }
  return (await res.json()) as NearbyAttractionsResponse;
}

export async function askAssistant(
  payload: {
    message: string;
    lang: Language;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
    context?: { origin?: string; destination?: string; current_stop?: string };
  },
  signal?: AbortSignal,
): Promise<AssistantResponse> {
  const res = await fetch('/api/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    throw new Error('Could not reach NammaSafar AI Co-Pilot.');
  }
  return (await res.json()) as AssistantResponse;
}

export async function createSharedJourneyApi(payload: {
  origin_name: string;
  destination_name: string;
  via_stops?: Array<{ stop_name: string; stay_minutes: number }>;
  route_summary: RouteOption;
  geometry: RouteGeometryResponse | null;
  duration_minutes: ShareDurationMinutes;
}): Promise<SharedJourneyCreateResponse> {
  const res = await fetch('/api/share/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error('Could not create live share link.');
  }
  return (await res.json()) as SharedJourneyCreateResponse;
}

export async function updateSharedJourneyApi(
  token: string,
  payload: {
    lat?: number | null;
    lng?: number | null;
    arc_distance_m?: number | null;
    current_stop_name?: string | null;
    stops_remaining?: number | null;
    status?: string;
  },
): Promise<{ expired?: boolean; ok?: boolean }> {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 410) {
    return { expired: true };
  }
  if (!res.ok) {
    return { ok: false };
  }
  return (await res.json()) as { expired?: boolean; ok?: boolean };
}

export async function fetchSharedJourneyApi(
  token: string,
  signal?: AbortSignal,
): Promise<SharedJourneyPublicState | null> {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}`, { signal });
  if (res.status === 410) {
    try {
      const data = (await res.json()) as SharedJourneyPublicState;
      return { ...data, expired: true, token };
    } catch {
      return { expired: true, token };
    }
  }
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error('Could not load shared journey.');
  }
  return (await res.json()) as SharedJourneyPublicState;
}
