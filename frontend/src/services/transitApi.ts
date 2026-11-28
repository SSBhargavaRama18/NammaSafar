import { HealthResponse, StopCandidate, StopResolutionResponse } from '../types/transit';
import {
  ParsedRouteApiOutcome,
  parseRouteApiPayload,
  ROUTE_LOAD_FALLBACK_ERROR,
} from './speechEngine';

export type { StopResolutionResponse };

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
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

export async function resolveStopApi(
  query: string,
  role: 'Origin' | 'Destination' | 'Stop' = 'Stop',
  signal?: AbortSignal,
): Promise<StopResolutionResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      query: '',
      resolved: null,
      candidates: [],
      match_stage: 'not_found',
      ambiguous: false,
      normalized_query: '',
    };
  }
  const res = await fetch(
    `/api/stops/resolve?q=${encodeURIComponent(trimmed)}&role=${encodeURIComponent(role)}`,
    { signal },
  );
  if (!res.ok) {
    const fallbackStops = await searchStopsApi(trimmed, 8, signal);
    return {
      query: trimmed,
      resolved: fallbackStops.length === 1 ? fallbackStops[0] : null,
      candidates: fallbackStops,
      match_stage: fallbackStops.length > 0 ? 'search_fallback' : 'not_found',
      ambiguous: fallbackStops.length > 0,
      normalized_query: trimmed,
    };
  }
  return (await res.json()) as StopResolutionResponse;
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
