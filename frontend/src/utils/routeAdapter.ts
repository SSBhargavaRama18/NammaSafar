import { RouteFare, RouteOption, StopCandidate } from '../types/transit';

export function getErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'Something went wrong. Please try again.';
}

export function formatStopMeta(candidate: StopCandidate): string {
  const parts: string[] = [];
  if (candidate.stop_code) parts.push(`#${candidate.stop_code}`);
  if (candidate.platform_code) parts.push(`Platform ${candidate.platform_code}`);
  if (candidate.sample_routes.length > 0) {
    parts.push(`Buses: ${candidate.sample_routes.slice(0, 3).join(', ')}`);
  }
  if (candidate.sample_headsigns.length > 0) {
    parts.push(`Towards ${candidate.sample_headsigns.slice(0, 2).join(', ')}`);
  }
  if ((candidate.duplicate_name_count ?? 1) > 1 && candidate.stop_lat != null && candidate.stop_lon != null) {
    parts.push(`${candidate.stop_lat.toFixed(4)}, ${candidate.stop_lon.toFixed(4)}`);
  }
  return parts.join(' · ');
}

export function formatShortTime(timeStr?: string | null): string {
  if (!timeStr) return '';
  const parts = timeStr.split(':');
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : timeStr;
}

export function computeTripDurationMinutes(depStr?: string | null, arrStr?: string | null): number | null {
  if (!depStr || !arrStr) return null;
  const parseSec = (value: string): number | null => {
    const parts = value.split(':').map((p) => Number(p));
    if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return null;
    return parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0);
  };
  const d = parseSec(depStr);
  const a = parseSec(arrStr);
  if (d == null || a == null || a < d) return null;
  return Math.round((a - d) / 60);
}

export function getFareHeadline(fare: RouteFare | undefined, isRecovery: boolean): string {
  if (!fare || fare.status === 'unavailable') {
    return 'Fare unavailable';
  }
  if (fare.status === 'partial' || !fare.total_display) {
    return 'Total fare unavailable';
  }
  if (isRecovery || fare.is_recovery_remaining) {
    return `Estimated remaining fare ${fare.total_display}`;
  }
  return `Estimated fare ${fare.total_display}`;
}

export function getTransferFareBreakdown(fare: RouteFare | undefined): string | null {
  if (!fare || fare.legs.length <= 1) {
    return null;
  }
  if (fare.ticket_model === 'single_transfer_ticket') {
    const buses = fare.legs.map((leg) => `Bus ${leg.bus_number}`).join(' + ');
    return `${buses} · One ticket covers both legs`;
  }
  const legParts = fare.legs.map(
    (leg) =>
      `Bus ${leg.bus_number}: ${leg.status === 'priced' && leg.amount_display ? leg.amount_display : 'Fare unavailable'}`,
  );
  if (fare.ticket_model === 'separate_tickets') {
    return `${legParts.join(' + ')} (${fare.legs.length} separate tickets)`;
  }
  return legParts.join(' · ');
}

export function formatApproximateWalk(meters: number): string {
  if (meters <= 0) return 'Same stop';
  return `~${Math.round(meters)}m walk`;
}

export type ServiceTierTone = 'emerald' | 'cobalt' | 'amber';

export function getServiceTierInfo(
  serviceClass?: string | null,
  busNumber?: string | null,
): { label: string; tone: ServiceTierTone } {
  const cls = (serviceClass || '').trim();
  const bus = (busNumber || '').trim().toUpperCase();
  if (
    /vayu|vajra|\bac\b/i.test(cls) ||
    bus.startsWith('V-') ||
    bus.startsWith('KIA') ||
    bus.startsWith('AC-')
  ) {
    return { label: cls || 'Vajra AC', tone: 'cobalt' };
  }
  if (/express/i.test(cls)) {
    return { label: cls, tone: 'emerald' };
  }
  return { label: cls || 'Standard BMTC', tone: 'emerald' };
}

export function isRouteAcOrVajra(route?: RouteOption): boolean {
  if (!route) return false;
  return route.segments.some((seg, idx) => {
    const legFare = route.fare?.legs[idx];
    const bus = seg.route_short_name || seg.line_name;
    return getServiceTierInfo(legFare?.service_class, bus).tone === 'cobalt';
  });
}
