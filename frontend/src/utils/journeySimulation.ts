import {
  RouteGeometryLeg,
  RouteGeometryResponse,
  RouteOption,
  SimulationSnapshot,
  TransferDetails,
} from '../types/transit';

export type TimelineStop = {
  globalIndex: number;
  legIndex: number;
  localStopIndex: number;
  stopId: string;
  stopName: string;
  stopNameKn?: string;
  stopCode?: string | null;
  lat: number | null;
  lon: number | null;
  busNumber: string;
  distanceAlongLegM: number;
  globalArcDistanceM?: number;
  isOrigin: boolean;
  isDestination: boolean;
  isTransferAlight: boolean;
  isTransferBoard: boolean;
  isStopover?: boolean;
  stayMinutes?: number;
  transferNote?: string;
};

export type TimelineTransition = {
  fromIndex: number;
  toIndex: number;
  kind: 'bus' | 'walk';
  legIndex: number;
  busNumber: string;
  walkMeters: number;
  fromDistM: number;
  toDistM: number;
  fromCoord: [number, number] | null;
  toCoord: [number, number] | null;
};

export type TimelineLeg = {
  legIndex: number;
  busNumber: string;
  headsign?: string | null;
  tripId?: string | null;
  isTransferLeg: boolean;
  isAcOrVajra: boolean;
  geometrySource: 'shape_dist_traveled' | 'shape_order_matched' | 'stop_fallback';
  isApproximate: boolean;
  coordinates: Array<[number, number]>;
  cumDistancesM: number[];
  totalDistanceM: number;
  globalStartDistM?: number;
  globalEndDistM?: number;
  startGlobalIndex: number;
  endGlobalIndex: number;
};

export type WalkingConnector = {
  transferIndex: number;
  fromGlobalIndex: number;
  toGlobalIndex: number;
  fromName: string;
  toName: string;
  walkMeters: number;
  scheduledWaitMinutes?: number | null;
  coordinates: Array<[number, number]>;
  globalStartDistM?: number;
  globalEndDistM?: number;
};

export type RouteTimeline = {
  routeId: string;
  stops: TimelineStop[];
  transitions: TimelineTransition[];
  legs: TimelineLeg[];
  walkingConnectors: WalkingConnector[];
  hasApproximateLeg: boolean;
  totalArcDistanceM?: number;
  bounds: [[number, number], [number, number]] | null;
};

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function getTransferForGap(route: RouteOption, segIdx: number): TransferDetails | undefined {
  if (segIdx <= 0) return undefined;
  return route.transfers?.[segIdx - 1] ?? (segIdx === 1 ? route.transfer_details ?? undefined : undefined);
}

export function getSegmentStartIndices(route: RouteOption): number[] {
  const starts: number[] = [];
  let cursor = 0;
  for (let i = 0; i < route.segments.length; i += 1) {
    if (i > 0) {
      const prevLen = route.segments[i - 1].stops?.length || 0;
      const xfer = getTransferForGap(route, i);
      const overlap = xfer?.same_stop ? 1 : 0;
      cursor += prevLen - overlap;
    }
    starts.push(cursor);
  }
  return starts;
}

export function isStepWalkingTransition(route: RouteOption, fromStopIdx: number): boolean {
  const starts = getSegmentStartIndices(route);
  for (let i = 1; i < starts.length; i += 1) {
    const xfer = getTransferForGap(route, i);
    if (xfer && !xfer.same_stop && fromStopIdx === starts[i] - 1) {
      return true;
    }
  }
  return false;
}

export function buildFallbackGeometry(route: RouteOption): RouteGeometryResponse {
  const allLats: number[] = [];
  const allLon: number[] = [];

  const legs: RouteGeometryLeg[] = route.segments.map((seg, legIdx) => {
    const segCoords = seg.stop_coordinates || [];
    const stopsCount = seg.stops.length;
    const coords: Array<[number, number]> = [];
    const cumM: number[] = [];
    const distByStop: number[] = [];
    let acc = 0;
    let prev: [number, number] | null = null;

    const geoStops = seg.stops.map((stopName, sIdx) => {
      let lat: number | null = segCoords[sIdx]?.[0] ?? null;
      let lon: number | null = segCoords[sIdx]?.[1] ?? null;
      if ((lat == null || lon == null) && sIdx === 0 && seg.boarding_stop) {
        lat = seg.boarding_stop.stop_lat ?? null;
        lon = seg.boarding_stop.stop_lon ?? null;
      } else if ((lat == null || lon == null) && sIdx === stopsCount - 1 && seg.alighting_stop) {
        lat = seg.alighting_stop.stop_lat ?? null;
        lon = seg.alighting_stop.stop_lon ?? null;
      }

      if (lat != null && lon != null) {
        if (prev) acc += haversineMeters(prev[0], prev[1], lat, lon);
        coords.push([lat, lon]);
        cumM.push(acc);
        prev = [lat, lon];
        allLats.push(lat);
        allLon.push(lon);
      }
      distByStop.push(acc);

      return {
        stop_index: sIdx,
        stop_id: seg.stop_ids?.[sIdx] || `stop-${legIdx}-${sIdx}`,
        stop_sequence: seg.stop_sequences?.[sIdx] ?? sIdx + 1,
        stop_name: stopName,
        kannada_name: seg.stops_kn?.[sIdx] || null,
        stop_code:
          sIdx === 0
            ? seg.boarding_stop?.stop_code || null
            : sIdx === stopsCount - 1
              ? seg.alighting_stop?.stop_code || null
              : null,
        lat,
        lon,
        distance_along_leg_m: acc,
      };
    });

    if (coords.length === 1) {
      coords.push([coords[0][0], coords[0][1]]);
      cumM.push(cumM[0]);
    }

    return {
      leg_index: legIdx,
      trip_id: seg.trip_id || null,
      shape_id: null,
      geometry_source: 'stop_fallback',
      is_approximate: true,
      total_distance_m: cumM.length > 0 ? cumM[cumM.length - 1] : 0,
      coordinates: coords,
      cum_distances_m: cumM,
      stops: geoStops,
    };
  });

  const bounds: [[number, number], [number, number]] | null =
    allLats.length > 0 && allLon.length > 0
      ? [
          [Math.min(...allLats), Math.min(...allLon)],
          [Math.max(...allLats), Math.max(...allLon)],
        ]
      : null;

  return {
    route_id: route.id,
    shape_available: false,
    has_approximate_leg: true,
    bounds,
    legs,
  };
}

export function interpolatePolylineAtDistance(
  coords: Array<[number, number]>,
  cumDistancesM: number[],
  targetDistM: number,
): [number, number] | null {
  if (coords.length === 0) return null;
  if (coords.length === 1 || cumDistancesM.length !== coords.length) {
    return coords[0];
  }
  const n = coords.length;
  if (targetDistM <= cumDistancesM[0]) return coords[0];
  if (targetDistM >= cumDistancesM[n - 1]) return coords[n - 1];

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDistancesM[mid] <= targetDistM) lo = mid;
    else hi = mid;
  }

  const d0 = cumDistancesM[lo];
  const d1 = cumDistancesM[hi];
  if (d1 <= d0 + 1e-6) return coords[lo];
  const t = Math.max(0, Math.min(1, (targetDistM - d0) / (d1 - d0)));
  return [
    coords[lo][0] + t * (coords[hi][0] - coords[lo][0]),
    coords[lo][1] + t * (coords[hi][1] - coords[lo][1]),
  ];
}

export function buildRouteTimeline(
  route: RouteOption,
  geometry?: RouteGeometryResponse | null,
): RouteTimeline {
  const effectiveGeo =
    geometry && geometry.legs.length === route.segments.length
      ? geometry
      : buildFallbackGeometry(route);
  const segStarts = getSegmentStartIndices(route);

  const stops: TimelineStop[] = [];
  const legs: TimelineLeg[] = [];
  const walkingConnectors: WalkingConnector[] = [];

  const allLats: number[] = [];
  const allLons: number[] = [];
  let arcCursor = 0;

  const stopoverByAfterSeg = new Map<number, NonNullable<RouteOption['via_stopovers']>[number]>();
  const stopoverByBeforeSeg = new Map<number, NonNullable<RouteOption['via_stopovers']>[number]>();
  for (const sv of route.via_stopovers || []) {
    stopoverByAfterSeg.set(sv.segment_index_after, sv);
    stopoverByBeforeSeg.set(sv.segment_index_before, sv);
  }

  route.segments.forEach((seg, legIdx) => {
    const legGeo = effectiveGeo.legs[legIdx];
    const busNumber = seg.route_short_name || seg.line_name;
    const legFare = route.fare?.legs?.[legIdx];
    const cls = `${legFare?.service_class || ''} ${busNumber}`.toUpperCase();
    const isAc = /VAJRA|VAYU|\bAC\b|KIA|^V-|^AC-/.test(cls);

    const startGlobal = segStarts[legIdx];
    const segLen = seg.stops.length;
    const endGlobal = startGlobal + segLen - 1;

    for (const [lat, lon] of legGeo.coordinates) {
      allLats.push(lat);
      allLons.push(lon);
    }

    const xferPrev = getTransferForGap(route, legIdx);
    const xferNext = getTransferForGap(route, legIdx + 1);
    const prevOverlap = legIdx > 0 && xferPrev?.same_stop ? 1 : 0;

    if (legIdx > 0 && xferPrev && !xferPrev.same_stop) {
      const prevLegGeo = effectiveGeo.legs[legIdx - 1];
      const fromGeoStop = prevLegGeo.stops[prevLegGeo.stops.length - 1];
      const toGeoStop = legGeo.stops[0];
      const fromLat = fromGeoStop?.lat ?? route.segments[legIdx - 1].alighting_stop?.stop_lat ?? null;
      const fromLon = fromGeoStop?.lon ?? route.segments[legIdx - 1].alighting_stop?.stop_lon ?? null;
      const toLat = toGeoStop?.lat ?? seg.boarding_stop?.stop_lat ?? null;
      const toLon = toGeoStop?.lon ?? seg.boarding_stop?.stop_lon ?? null;
      const walkCoords: Array<[number, number]> =
        fromLat != null && fromLon != null && toLat != null && toLon != null
          ? [
              [fromLat, fromLon],
              [toLat, toLon],
            ]
          : [];
      const walkSpanM =
        xferPrev.walk_meters && xferPrev.walk_meters > 0
          ? xferPrev.walk_meters
          : walkCoords.length === 2
            ? Math.max(1, Math.round(haversineMeters(walkCoords[0][0], walkCoords[0][1], walkCoords[1][0], walkCoords[1][1])))
            : 0;
      const walkStart = arcCursor;
      arcCursor += walkSpanM;
      walkingConnectors.push({
        transferIndex: legIdx - 1,
        fromGlobalIndex: startGlobal - 1,
        toGlobalIndex: startGlobal,
        fromName: xferPrev.from_stop_name,
        toName: xferPrev.to_stop_name,
        walkMeters: xferPrev.walk_meters ?? walkSpanM,
        scheduledWaitMinutes: xferPrev.scheduled_wait_minutes,
        coordinates: walkCoords,
        globalStartDistM: walkStart,
        globalEndDistM: arcCursor,
      });
    }

    const legGlobalStart = arcCursor;
    const legGlobalEnd = legGlobalStart + (legGeo.total_distance_m || 0);
    arcCursor = legGlobalEnd;

    legs.push({
      legIndex: legIdx,
      busNumber,
      headsign: seg.headsign,
      tripId: seg.trip_id,
      isTransferLeg: legIdx > 0,
      isAcOrVajra: isAc,
      geometrySource: legGeo.geometry_source,
      isApproximate: legGeo.is_approximate,
      coordinates: legGeo.coordinates,
      cumDistancesM: legGeo.cum_distances_m,
      totalDistanceM: legGeo.total_distance_m,
      globalStartDistM: legGlobalStart,
      globalEndDistM: legGlobalEnd,
      startGlobalIndex: startGlobal,
      endGlobalIndex: endGlobal,
    });

    const stopoverNext = stopoverByBeforeSeg.get(legIdx);
    const stopoverPrev = stopoverByAfterSeg.get(legIdx);
    if (stopoverPrev && prevOverlap === 1 && stops.length > 0) {
      const prevStop = stops[stops.length - 1];
      prevStop.isStopover = true;
      prevStop.stayMinutes = stopoverPrev.stay_minutes;
      prevStop.isTransferAlight = false;
      prevStop.transferNote = `Stay ${stopoverPrev.stay_minutes}m · Next Bus ${busNumber}`;
    }

    for (let localIdx = prevOverlap; localIdx < segLen; localIdx += 1) {
      const globalIdx = startGlobal + localIdx;
      const gStop = legGeo.stops[localIdx];
      const lat = gStop?.lat ?? seg.stop_coordinates?.[localIdx]?.[0] ?? null;
      const lon = gStop?.lon ?? seg.stop_coordinates?.[localIdx]?.[1] ?? null;
      if (lat != null && lon != null) {
        allLats.push(lat);
        allLons.push(lon);
      }

      const distInLeg = gStop?.distance_along_leg_m ?? 0;
      const isTransferBoard = legIdx > 0 && !xferPrev?.same_stop && localIdx === 0;
      const isStopoverHere = Boolean(stopoverNext && localIdx === segLen - 1);
      const isTransferAlight =
        !isStopoverHere && legIdx < route.segments.length - 1 && localIdx === segLen - 1;
      stops.push({
        globalIndex: globalIdx,
        legIndex: legIdx,
        localStopIndex: localIdx,
        stopId: gStop?.stop_id || seg.stop_ids?.[localIdx] || `stop-${legIdx}-${localIdx}`,
        stopName: seg.stops[localIdx],
        stopNameKn: seg.stops_kn?.[localIdx],
        stopCode:
          gStop?.stop_code ??
          (localIdx === 0
            ? seg.boarding_stop?.stop_code
            : localIdx === segLen - 1
              ? seg.alighting_stop?.stop_code
              : null),
        lat,
        lon,
        busNumber,
        distanceAlongLegM: distInLeg,
        globalArcDistanceM: legGlobalStart + distInLeg,
        isOrigin: globalIdx === 0,
        isDestination: globalIdx === route.stops.length - 1,
        isTransferAlight,
        isTransferBoard,
        isStopover: isStopoverHere,
        stayMinutes: isStopoverHere ? stopoverNext?.stay_minutes : undefined,
        transferNote: isStopoverHere
          ? `Stay ${stopoverNext?.stay_minutes ?? 30}m · Next Bus ${route.segments[legIdx + 1]?.route_short_name || route.segments[legIdx + 1]?.line_name}`
          : isTransferAlight
            ? xferNext?.same_stop
              ? `Change to Bus ${route.segments[legIdx + 1]?.route_short_name || route.segments[legIdx + 1]?.line_name}`
              : `Get off Bus ${busNumber} · Walk ~${xferNext?.walk_meters ?? 0}m`
            : isTransferBoard
              ? `Board Bus ${busNumber}`
              : undefined,
      });
    }
  });

  // Build step-by-step transitions for 0 -> totalStops - 1
  const transitions: TimelineTransition[] = [];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const currStop = stops[i];
    const nextStop = stops[i + 1];
    const walkConn = walkingConnectors.find((w) => w.fromGlobalIndex === i && w.toGlobalIndex === i + 1);
    if (walkConn) {
      transitions.push({
        fromIndex: i,
        toIndex: i + 1,
        kind: 'walk',
        legIndex: nextStop.legIndex,
        busNumber: nextStop.busNumber,
        walkMeters: walkConn.walkMeters,
        fromDistM: 0,
        toDistM: 0,
        fromCoord: walkConn.coordinates[0] ?? (currStop.lat != null && currStop.lon != null ? [currStop.lat, currStop.lon] : null),
        toCoord: walkConn.coordinates[1] ?? (nextStop.lat != null && nextStop.lon != null ? [nextStop.lat, nextStop.lon] : null),
      });
    } else {
      // Check if bridging across a same-stop transfer hub onto nextStop's leg
      const activeLegIdx = nextStop.legIndex;
      const geoLeg = effectiveGeo.legs[activeLegIdx];
      const legMeta = legs[activeLegIdx];
      const fromDistM =
        currStop.legIndex === activeLegIdx
          ? currStop.distanceAlongLegM
          : (geoLeg.stops[0]?.distance_along_leg_m ?? 0);
      const toDistM = nextStop.distanceAlongLegM;
      transitions.push({
        fromIndex: i,
        toIndex: i + 1,
        kind: 'bus',
        legIndex: activeLegIdx,
        busNumber: legMeta.busNumber,
        walkMeters: 0,
        fromDistM,
        toDistM,
        fromCoord:
          interpolatePolylineAtDistance(legMeta.coordinates, legMeta.cumDistancesM, fromDistM) ??
          (currStop.lat != null && currStop.lon != null ? [currStop.lat, currStop.lon] : null),
        toCoord:
          interpolatePolylineAtDistance(legMeta.coordinates, legMeta.cumDistancesM, toDistM) ??
          (nextStop.lat != null && nextStop.lon != null ? [nextStop.lat, nextStop.lon] : null),
      });
    }
  }

  const bounds: [[number, number], [number, number]] | null =
    allLats.length > 0 && allLons.length > 0
      ? [
          [Math.min(...allLats), Math.min(...allLons)],
          [Math.max(...allLats), Math.max(...allLons)],
        ]
      : null;

  return {
    routeId: route.id,
    stops,
    transitions,
    legs,
    walkingConnectors,
    hasApproximateLeg: legs.some((l) => l.isApproximate),
    totalArcDistanceM: arcCursor,
    bounds,
  };
}

export function getMarkerStateAtSnapshot(
  timeline: RouteTimeline,
  snapshot: SimulationSnapshot,
): {
  lat: number | null;
  lon: number | null;
  mode: 'bus' | 'walk';
  busNumber: string;
  legIndex: number;
  effectiveStopIndex: number;
} {
  const maxIdx = Math.max(0, timeline.stops.length - 1);
  if (timeline.stops.length === 0) {
    return { lat: null, lon: null, mode: 'bus', busNumber: '', legIndex: 0, effectiveStopIndex: 0 };
  }

  if (
    snapshot.trackingMode === 'gps' &&
    snapshot.gpsArcDistanceM != null &&
    Number.isFinite(snapshot.gpsArcDistanceM)
  ) {
    const arcM = Math.max(0, snapshot.gpsArcDistanceM);
    for (const wc of timeline.walkingConnectors) {
      const startM = wc.globalStartDistM ?? 0;
      const endM = wc.globalEndDistM ?? 0;
      if (endM > startM && arcM >= startM && arcM <= endM && wc.coordinates.length >= 2) {
        const p = Math.max(0, Math.min(1, (arcM - startM) / (endM - startM)));
        const nextStop = timeline.stops[Math.min(maxIdx, wc.toGlobalIndex)];
        return {
          lat: wc.coordinates[0][0] + p * (wc.coordinates[1][0] - wc.coordinates[0][0]),
          lon: wc.coordinates[0][1] + p * (wc.coordinates[1][1] - wc.coordinates[0][1]),
          mode: 'walk',
          busNumber: nextStop?.busNumber || timeline.legs[0]?.busNumber || '',
          legIndex: nextStop?.legIndex ?? 0,
          effectiveStopIndex: Math.max(0, Math.min(maxIdx, snapshot.stopIndex)),
        };
      }
    }
    for (const leg of timeline.legs) {
      const startM = leg.globalStartDistM ?? 0;
      const endM = leg.globalEndDistM ?? leg.totalDistanceM;
      if (arcM <= endM + 1e-3 || leg.legIndex === timeline.legs.length - 1) {
        const localDist = Math.max(0, Math.min(leg.totalDistanceM, arcM - startM));
        const pt = interpolatePolylineAtDistance(leg.coordinates, leg.cumDistancesM, localDist);
        if (pt) {
          return {
            lat: pt[0],
            lon: pt[1],
            mode: 'bus',
            busNumber: leg.busNumber,
            legIndex: leg.legIndex,
            effectiveStopIndex: Math.max(0, Math.min(maxIdx, snapshot.stopIndex)),
          };
        }
      }
    }
  }

  if (snapshot.isAnimating && snapshot.fromStopIndex < maxIdx) {
    const tr = timeline.transitions[snapshot.fromStopIndex];
    if (tr) {
      const p = Math.max(0, Math.min(1, snapshot.progress));
      if (tr.kind === 'walk') {
        if (tr.fromCoord && tr.toCoord) {
          return {
            lat: tr.fromCoord[0] + p * (tr.toCoord[0] - tr.fromCoord[0]),
            lon: tr.fromCoord[1] + p * (tr.toCoord[1] - tr.fromCoord[1]),
            mode: 'walk',
            busNumber: tr.busNumber,
            legIndex: tr.legIndex,
            effectiveStopIndex: snapshot.fromStopIndex,
          };
        }
      } else {
        const leg = timeline.legs[tr.legIndex];
        const targetDist = tr.fromDistM + p * (tr.toDistM - tr.fromDistM);
        const pt = leg ? interpolatePolylineAtDistance(leg.coordinates, leg.cumDistancesM, targetDist) : null;
        if (pt) {
          return {
            lat: pt[0],
            lon: pt[1],
            mode: 'bus',
            busNumber: tr.busNumber,
            legIndex: tr.legIndex,
            effectiveStopIndex: snapshot.fromStopIndex,
          };
        }
      }
    }
  }

  const settledIdx = Math.max(0, Math.min(maxIdx, snapshot.stopIndex));
  const stop = timeline.stops[settledIdx];
  const leg = timeline.legs[stop.legIndex];
  const roadPt = leg ? interpolatePolylineAtDistance(leg.coordinates, leg.cumDistancesM, stop.distanceAlongLegM) : null;
  return {
    lat: roadPt?.[0] ?? stop.lat,
    lon: roadPt?.[1] ?? stop.lon,
    mode: 'bus',
    busNumber: stop.busNumber,
    legIndex: stop.legIndex,
    effectiveStopIndex: settledIdx,
  };
}

export const GPS_MAX_ACCURACY_M = 80;
export const GPS_GEOFENCE_RADIUS_M = 75;
export const GPS_CONSECUTIVE_FIXES_REQUIRED = 2;
export const GPS_STAGE1_STOPS = 2;
export const GPS_STAGE1_DISTANCE_M = 600;
export const GPS_STAGE2_STOPS = 1;
export const GPS_STAGE2_DISTANCE_M = 250;
export const GPS_DESTINATION_APPROACH_M = 200;
export const GPS_OVERSHOOT_M = 200;
export const GPS_OFF_ROUTE_M = 350;

export type GpsSnapResult = {
  snappedArcDistanceM: number;
  perpendicularDistanceM: number;
  currentStopIndex: number;
  nextStop: TimelineStop | null;
  stopsRemainingToTarget: number;
  distanceToTargetStopM: number;
  distanceToDestinationM: number;
  targetStop: TimelineStop | null;
  nearestStopIndex: number;
  nearestStopDistanceM: number;
  snappedLat: number | null;
  snappedLon: number | null;
};

type ProjectionCandidate = {
  arcDistanceM: number;
  perpendicularDistanceM: number;
  projLat: number;
  projLon: number;
};

function projectPointOntoPolyline(
  lat: number,
  lng: number,
  coords: Array<[number, number]>,
  cumDistancesM: number[],
  globalOffsetM: number,
): ProjectionCandidate[] {
  if (coords.length === 0) return [];
  if (coords.length === 1) {
    return [
      {
        arcDistanceM: globalOffsetM + (cumDistancesM[0] ?? 0),
        perpendicularDistanceM: haversineMeters(lat, lng, coords[0][0], coords[0][1]),
        projLat: coords[0][0],
        projLon: coords[0][1],
      },
    ];
  }

  const mPerDegLat = 111132.92;
  const mPerDegLon = 111320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const candidates: ProjectionCandidate[] = [];

  for (let i = 0; i < coords.length - 1; i += 1) {
    const [aLat, aLon] = coords[i];
    const [bLat, bLon] = coords[i + 1];
    const ax = (aLon - lng) * mPerDegLon;
    const ay = (aLat - lat) * mPerDegLat;
    const bx = (bLon - lng) * mPerDegLon;
    const by = (bLat - lat) * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const projLat = aLat + t * (bLat - aLat);
    const projLon = aLon + t * (bLon - aLon);
    const perpM = haversineMeters(lat, lng, projLat, projLon);
    const d0 = cumDistancesM[i] ?? 0;
    const d1 = cumDistancesM[i + 1] ?? d0 + haversineMeters(aLat, aLon, bLat, bLon);
    candidates.push({
      arcDistanceM: globalOffsetM + d0 + t * (d1 - d0),
      perpendicularDistanceM: perpM,
      projLat,
      projLon,
    });
  }
  return candidates;
}

export function snapGpsToTimeline(
  timeline: RouteTimeline,
  lat: number,
  lng: number,
  prevArcDistanceM = 0,
): GpsSnapResult {
  const safePrev = Math.max(0, Number.isFinite(prevArcDistanceM) ? prevArcDistanceM : 0);
  if (timeline.stops.length === 0) {
    return {
      snappedArcDistanceM: safePrev,
      perpendicularDistanceM: 0,
      currentStopIndex: 0,
      nextStop: null,
      stopsRemainingToTarget: 0,
      distanceToTargetStopM: 0,
      distanceToDestinationM: 0,
      targetStop: null,
      nearestStopIndex: 0,
      nearestStopDistanceM: 0,
      snappedLat: null,
      snappedLon: null,
    };
  }

  const allCandidates: ProjectionCandidate[] = [];
  for (const leg of timeline.legs) {
    allCandidates.push(
      ...projectPointOntoPolyline(
        lat,
        lng,
        leg.coordinates,
        leg.cumDistancesM,
        leg.globalStartDistM ?? 0,
      ),
    );
  }
  for (const wc of timeline.walkingConnectors) {
    if (wc.coordinates.length >= 2) {
      const d = wc.walkMeters > 0 ? wc.walkMeters : haversineMeters(
        wc.coordinates[0][0],
        wc.coordinates[0][1],
        wc.coordinates[1][0],
        wc.coordinates[1][1],
      );
      allCandidates.push(
        ...projectPointOntoPolyline(
          lat,
          lng,
          wc.coordinates,
          [0, d],
          wc.globalStartDistM ?? 0,
        ),
      );
    }
  }

  let best: ProjectionCandidate | null = null;
  const backwardNoiseTolM = 35;
  const forwardWindowCandidates = allCandidates.filter(
    (c) => c.arcDistanceM >= safePrev - backwardNoiseTolM && c.arcDistanceM <= safePrev + 3000,
  );
  const forwardAllCandidates = allCandidates.filter((c) => c.arcDistanceM >= safePrev - backwardNoiseTolM);
  const pool =
    forwardWindowCandidates.length > 0
      ? forwardWindowCandidates
      : forwardAllCandidates.length > 0
        ? forwardAllCandidates
        : allCandidates;

  for (const cand of pool) {
    if (!best || cand.perpendicularDistanceM < best.perpendicularDistanceM) {
      best = cand;
    }
  }

  // Monotonic forward clamp: tolerate minor backward GPS noise without letting marker jump back.
  const rawArcM = best ? best.arcDistanceM : safePrev;
  const snappedArcDistanceM = Math.max(safePrev, rawArcM);
  const perpendicularDistanceM = best ? Math.round(best.perpendicularDistanceM * 10) / 10 : 0;

  let currentStopIndex = 0;
  for (let i = 0; i < timeline.stops.length; i += 1) {
    const sArc = timeline.stops[i].globalArcDistanceM ?? timeline.stops[i].distanceAlongLegM;
    if (sArc <= snappedArcDistanceM + 25) {
      currentStopIndex = i;
    }
  }

  let nearestStopIndex = currentStopIndex;
  let nearestStopDistanceM = Infinity;
  for (let i = 0; i < timeline.stops.length; i += 1) {
    const st = timeline.stops[i];
    if (st.lat == null || st.lon == null) continue;
    const d = haversineMeters(lat, lng, st.lat, st.lon);
    if (d < nearestStopDistanceM) {
      nearestStopDistanceM = d;
      nearestStopIndex = i;
    }
  }
  if (!Number.isFinite(nearestStopDistanceM)) nearestStopDistanceM = 0;

  const targetStop =
    timeline.stops.find(
      (s) =>
        s.globalIndex >= currentStopIndex &&
        (s.isTransferAlight || s.isStopover || s.isDestination),
    ) || timeline.stops[timeline.stops.length - 1];

  const targetArcM = targetStop.globalArcDistanceM ?? targetStop.distanceAlongLegM;
  const finalDestStop = timeline.stops[timeline.stops.length - 1];
  const destArcM = finalDestStop.globalArcDistanceM ?? finalDestStop.distanceAlongLegM;
  const nextStop =
    currentStopIndex + 1 < timeline.stops.length ? timeline.stops[currentStopIndex + 1] : null;
  const stopsRemainingToTarget = Math.max(0, targetStop.globalIndex - currentStopIndex);
  const distanceToTargetStopM = Math.max(0, Math.round(targetArcM - snappedArcDistanceM));
  const distanceToDestinationM = Math.max(0, Math.round(destArcM - snappedArcDistanceM));

  return {
    snappedArcDistanceM,
    perpendicularDistanceM,
    currentStopIndex,
    nextStop,
    stopsRemainingToTarget,
    distanceToTargetStopM,
    distanceToDestinationM,
    targetStop,
    nearestStopIndex,
    nearestStopDistanceM: Math.round(nearestStopDistanceM),
    snappedLat: best?.projLat ?? null,
    snappedLon: best?.projLon ?? null,
  };
}

export type GpsFixInput = {
  lat: number;
  lng: number;
  accuracy?: number | null;
};

export type GpsProgressEvent =
  | { type: 'stage1'; stop: TimelineStop; stopsRemaining: number; distanceM: number }
  | { type: 'stage2'; stop: TimelineStop; stopsRemaining: number; distanceM: number }
  | { type: 'approach_200m'; stop: TimelineStop; distanceM: number }
  | { type: 'arrived'; stop: TimelineStop }
  | { type: 'overshoot'; stop: TimelineStop; overshootMeters: number; suggestedRecoveryStop: TimelineStop }
  | { type: 'off_route'; perpendicularDistanceM: number; suggestedRecoveryStop: TimelineStop };

export type GpsTrackerState = {
  arcDistanceM: number;
  confirmedStopIndex: number;
  pendingGeofenceStopIndex: number | null;
  pendingGeofenceCount: number;
  stage1FiredIndices: number[];
  stage2FiredIndices: number[];
  overshootFiredIndices: number[];
  offRouteFired: boolean;
  approached200m: boolean;
  arrived: boolean;
};

export function createInitialGpsTrackerState(): GpsTrackerState {
  return {
    arcDistanceM: 0,
    confirmedStopIndex: 0,
    pendingGeofenceStopIndex: null,
    pendingGeofenceCount: 0,
    stage1FiredIndices: [],
    stage2FiredIndices: [],
    overshootFiredIndices: [],
    offRouteFired: false,
    approached200m: false,
    arrived: false,
  };
}

export function evaluateGpsProgress(
  timeline: RouteTimeline,
  prevState: GpsTrackerState,
  fix: GpsFixInput,
  maxAccuracyM = GPS_MAX_ACCURACY_M,
): {
  accepted: boolean;
  state: GpsTrackerState;
  snap: GpsSnapResult | null;
  events: GpsProgressEvent[];
} {
  if (fix.accuracy != null && Number.isFinite(fix.accuracy) && fix.accuracy > maxAccuracyM) {
    return { accepted: false, state: prevState, snap: null, events: [] };
  }

  const snap = snapGpsToTimeline(timeline, fix.lat, fix.lng, prevState.arcDistanceM);
  const events: GpsProgressEvent[] = [];
  const lastIdx = Math.max(0, timeline.stops.length - 1);

  let nextConfirmed = prevState.confirmedStopIndex;
  let nextPendingStop = prevState.pendingGeofenceStopIndex;
  let nextPendingCount = prevState.pendingGeofenceCount;
  let nextArrived = prevState.arrived;

  // 2 consecutive fixes within ~75m geofence advance confirmedStopIndex (and detect final arrival).
  let closestGeofenceStop: TimelineStop | null = null;
  let closestGeofenceDist = Infinity;
  for (const st of timeline.stops) {
    if (st.globalIndex <= prevState.confirmedStopIndex) continue;
    if (st.lat == null || st.lon == null) continue;
    const d = haversineMeters(fix.lat, fix.lng, st.lat, st.lon);
    if (d <= GPS_GEOFENCE_RADIUS_M && d < closestGeofenceDist) {
      closestGeofenceDist = d;
      closestGeofenceStop = st;
    }
  }

  if (closestGeofenceStop) {
    if (nextPendingStop === closestGeofenceStop.globalIndex) {
      nextPendingCount += 1;
    } else {
      nextPendingStop = closestGeofenceStop.globalIndex;
      nextPendingCount = 1;
    }
    if (nextPendingCount >= GPS_CONSECUTIVE_FIXES_REQUIRED) {
      nextConfirmed = closestGeofenceStop.globalIndex;
      if (nextConfirmed >= lastIdx && !nextArrived) {
        nextArrived = true;
        events.push({ type: 'arrived', stop: closestGeofenceStop });
      }
    }
  } else {
    nextPendingStop = null;
    nextPendingCount = 0;
  }

  const nextStage1 = [...prevState.stage1FiredIndices];
  const nextStage2 = [...prevState.stage2FiredIndices];
  const nextOvershoot = [...prevState.overshootFiredIndices];
  let nextOffRoute = prevState.offRouteFired;
  let nextApproached200m = prevState.approached200m;

  const nearestStop = timeline.stops[snap.nearestStopIndex] || timeline.stops[nextConfirmed] || timeline.stops[0];

  // Off-route check (>350m perpendicular from BMTC polyline)
  if (snap.perpendicularDistanceM > GPS_OFF_ROUTE_M) {
    if (!nextOffRoute && nearestStop) {
      nextOffRoute = true;
      events.push({
        type: 'off_route',
        perpendicularDistanceM: Math.round(snap.perpendicularDistanceM),
        suggestedRecoveryStop: nearestStop,
      });
    }
  } else {
    nextOffRoute = false;
  }

  // Overshoot check (>200m past active transfer, stopover, or destination stop)
  if (!nextArrived) {
    const activeTarget =
      timeline.stops.find(
        (s) =>
          s.globalIndex >= prevState.confirmedStopIndex &&
          (s.isTransferAlight || s.isStopover || s.isDestination),
      ) || timeline.stops[lastIdx];

    if (activeTarget) {
      const targetArc = activeTarget.globalArcDistanceM ?? activeTarget.distanceAlongLegM;
      const overshootM = Math.round(snap.snappedArcDistanceM - targetArc);
      if (overshootM > GPS_OVERSHOOT_M) {
        if (!nextOvershoot.includes(activeTarget.globalIndex)) {
          nextOvershoot.push(activeTarget.globalIndex);
          events.push({
            type: 'overshoot',
            stop: activeTarget,
            overshootMeters: overshootM,
            suggestedRecoveryStop: nearestStop || activeTarget,
          });
        }
      } else {
        // 2-stage pre-arrival alerts before active transfer / stopover / destination
        const upcomingTarget =
          timeline.stops.find(
            (s) =>
              s.globalIndex > nextConfirmed &&
              (s.isTransferAlight || s.isStopover || s.isDestination),
          ) || (nextConfirmed < lastIdx ? timeline.stops[lastIdx] : null);

        if (upcomingTarget) {
          const upArc = upcomingTarget.globalArcDistanceM ?? upcomingTarget.distanceAlongLegM;
          const distRem = Math.max(0, Math.round(upArc - snap.snappedArcDistanceM));
          const stopsRem = Math.max(0, upcomingTarget.globalIndex - nextConfirmed);
          const hasMovedOrClose = snap.snappedArcDistanceM > 20 || nextConfirmed > 0 || distRem <= GPS_STAGE1_DISTANCE_M;

          if (hasMovedOrClose) {
            if ((stopsRem <= GPS_STAGE2_STOPS || distRem <= GPS_STAGE2_DISTANCE_M) && !nextStage2.includes(upcomingTarget.globalIndex)) {
              if (!nextStage1.includes(upcomingTarget.globalIndex)) {
                nextStage1.push(upcomingTarget.globalIndex);
              }
              nextStage2.push(upcomingTarget.globalIndex);
              events.push({
                type: 'stage2',
                stop: upcomingTarget,
                stopsRemaining: stopsRem,
                distanceM: distRem,
              });
            } else if (
              (stopsRem <= GPS_STAGE1_STOPS || distRem <= GPS_STAGE1_DISTANCE_M) &&
              !nextStage1.includes(upcomingTarget.globalIndex) &&
              !nextStage2.includes(upcomingTarget.globalIndex)
            ) {
              nextStage1.push(upcomingTarget.globalIndex);
              events.push({
                type: 'stage1',
                stop: upcomingTarget,
                stopsRemaining: stopsRem,
                distanceM: distRem,
              });
            }
          }
        }
      }
    }
  }

  // Dedicated 200m Destination Approach geofence alert (fires once per trip automatically).
  if (!nextArrived && !nextApproached200m && snap.distanceToDestinationM <= GPS_DESTINATION_APPROACH_M) {
    nextApproached200m = true;
    events.push({
      type: 'approach_200m',
      stop: timeline.stops[lastIdx],
      distanceM: snap.distanceToDestinationM,
    });
  }

  return {
    accepted: true,
    state: {
      arcDistanceM: snap.snappedArcDistanceM,
      confirmedStopIndex: nextConfirmed,
      pendingGeofenceStopIndex: nextPendingStop,
      pendingGeofenceCount: nextPendingCount,
      stage1FiredIndices: nextStage1,
      stage2FiredIndices: nextStage2,
      overshootFiredIndices: nextOvershoot,
      offRouteFired: nextOffRoute,
      approached200m: nextApproached200m,
      arrived: nextArrived,
    },
    snap,
    events,
  };
}
