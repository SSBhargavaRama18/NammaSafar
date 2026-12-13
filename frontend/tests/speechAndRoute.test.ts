import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeHindiConfusableSpeech,
  buildConductorKannadaSpeech,
  buildGpsStopAlertSpeech,
  buildRouteSummarySpeech,
  buildWeightedWordBoundaries,
  buildWhatsAppShareUrl,
  extractPlacesFromTranscript,
  extractViaStopPhrase,
  findBrowserVoice,
  formatShareDurationLabel,
  formatSpokenFare,
  getPreferredNeuralVoice,
  getWordIndexForCharOffset,
  getWordIndexForProgress,
  isStandaloneViaCommand,
  looksLikeComplexAssistantQuestion,
  looksLikeRouteSentence,
  normalizeSpokenPlaceName,
} from '../src/services/speechEngine';
import {
  formatDisplayTime,
  getFareSummaryDetails,
  getRouteTimingSummary,
  getSegmentFrequencyLabel,
} from '../src/utils/routeAdapter';
import {
  buildFallbackGeometry,
  buildRouteTimeline,
  createInitialGpsTrackerState,
  evaluateGpsProgress,
  getMarkerStateAtSnapshot,
  isStepWalkingTransition,
  snapGpsToTimeline,
} from '../src/utils/journeySimulation';
import type { PlanResponse, RouteFare, RouteGeometryResponse, RouteOption } from '../src/types/transit';

test('extracts origin and destination across Hindi, mixed-script, Kannada, and English', () => {
  assert.deepEqual(extractPlacesFromTranscript('बनशंकरी से आर आर नगर जाना है'), {
    origin: 'बनशंकरी',
    destination: 'आर आर नगर',
  });
  assert.deepEqual(extractPlacesFromTranscript('मुझे वनशंकरी से आर.आर. नगर तक जाना चाहता हूं'), {
    origin: 'वनशंकरी',
    destination: 'आर.आर. नगर',
  });
  assert.deepEqual(extractPlacesFromTranscript('Banashankari से R R नगर bus बताइए'), {
    origin: 'Banashankari',
    destination: 'R R नगर',
  });
  assert.deepEqual(extractPlacesFromTranscript('ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿಗೆ ಹೋಗಬೇಕು'), {
    origin: 'ಮೆಜೆಸ್ಟಿಕ್',
    destination: 'ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ',
  });
  assert.deepEqual(extractPlacesFromTranscript('From Majestic to Electronic City please'), {
    origin: 'Majestic',
    destination: 'Electronic City',
  });
});

test('Hindi confirmation triggers on competing alternatives while preserving confident genuine requests', () => {
  // Genuine high-confidence Dwarka Nagar with NO competing RR/other stop in alternatives -> no hijack!
  const genuineDwarka = analyzeHindiConfusableSpeech(
    'बनशंकरी से द्वारका नगर जाना है',
    0.93,
    [{ transcript: 'बनशंकरी से द्वारका नगर जाना है', confidence: 0.93 }],
    { origin: 'बनशंकरी', destination: 'द्वारका नगर' },
    '',
    false,
  );
  assert.equal(genuineDwarka, null);

  // Genuine high-confidence Mansa Nagar with NO competing alternative -> preserved!
  const genuineMansa = analyzeHindiConfusableSpeech(
    'बनशंकरी से मानसा नगर जाना है',
    0.91,
    [{ transcript: 'बनशंकरी से मानसा नगर जाना है', confidence: 0.91 }],
    { origin: 'बनशंकरी', destination: 'मानसा नगर' },
    '',
    false,
  );
  assert.equal(genuineMansa, null);

  // High-confidence Dwarka Nagar WITH competing RR Nagar / mixed-script alternative -> offer Hindi confirmation!
  const competingRr = analyzeHindiConfusableSpeech(
    'बनशंकरी से द्वारका नगर जाना है',
    0.92,
    [
      { transcript: 'बनशंकरी से द्वारका नगर जाना है', confidence: 0.92 },
      { transcript: 'बनशंकरी से R R नगर जाना है' },
    ],
    { origin: 'बनशंकरी', destination: 'द्वारका नगर' },
    '',
    false,
  );
  assert.ok(competingRr);
  assert.equal(competingRr.field, 'destination');
  assert.equal(competingRr.hasRrAlternative, true);

  // Competing non-Dwarka/non-Mansa alternatives (e.g. "आरा नगर" vs "आर आर नगर") -> offer confirmation!
  const competingGeneric = analyzeHindiConfusableSpeech(
    'बनशंकरी से आरा नगर जाना है',
    0.72,
    [
      { transcript: 'बनशंकरी से आरा नगर जाना है', confidence: 0.72 },
      { transcript: 'बनशंकरी से आर आर नगर जाना है' },
    ],
    { origin: 'बनशंकरी', destination: 'आरा नगर' },
    '',
    false,
  );
  assert.ok(competingGeneric);
  assert.equal(competingGeneric.field, 'destination');
  assert.ok(competingGeneric.rrQuery.includes('आर आर नगर'));
});

test('partial fare breakdown stays consistent across card, details, and EN/HI/KN speech', () => {
  const partialFare: RouteFare = {
    currency: 'INR',
    status: 'partial',
    ticket_model: 'unavailable',
    total_paise: null,
    total_rupees: null,
    total_display: null,
    breakdown_display: 'Bus A ₹18 · Bus B fare unknown · Total unavailable',
    label: 'Total fare unavailable',
    basis: 'Bus A ₹18 · Bus B fare unknown · Total unavailable',
    matched_fare_ids: ['F18'],
    legs: [
      {
        leg_index: 0,
        route_id: 'RA',
        bus_number: 'A',
        service_class: 'Ordinary',
        status: 'priced',
        amount_paise: 1800,
        amount_rupees: 18,
        amount_display: '₹18',
        currency: 'INR',
        fare_id: 'F18',
        source: 'GTFS fare_rules',
      },
      {
        leg_index: 1,
        route_id: 'RB',
        bus_number: 'B',
        service_class: 'Standard',
        status: 'unavailable',
        amount_paise: null,
        amount_rupees: null,
        amount_display: null,
        currency: 'INR',
        fare_id: null,
        source: null,
        reason: 'Missing fare rule',
      },
    ],
  };

  const details = getFareSummaryDetails(partialFare, false);
  assert.equal(details.headline, 'Total fare unavailable');
  assert.equal(details.breakdown, 'Bus A ₹18 · Bus B fare unknown · Total unavailable');

  const spokenEn = formatSpokenFare(partialFare, 'en-IN', false);
  const spokenHi = formatSpokenFare(partialFare, 'hi-IN', false);
  const spokenKn = formatSpokenFare(partialFare, 'kn-IN', false);
  assert.match(spokenEn, /Bus A ₹18.*Bus B fare unknown.*total unavailable/i);
  assert.match(spokenHi, /बस A ₹18.*बस B का किराया अज्ञात.*कुल किराया उपलब्ध नहीं/);
  assert.match(spokenKn, /ಬಸ್ ಎ ದರ 18 ರೂಪಾಯಿ.*ಬಸ್ ಬಿ ದರ ಲಭ್ಯವಿಲ್ಲ.*ಒಟ್ಟು ದರ ಲಭ್ಯವಿಲ್ಲ/);

  const route: RouteOption = {
    id: 'test-route',
    label: 'Bus A + Bus B',
    transfer_count: 1,
    stop_count: 10,
    fare: partialFare,
    segments: [
      { line_id: 'RA', line_name: 'A', route_short_name: 'A', stops: ['O', 'X'] },
      { line_id: 'RB', line_name: 'B', route_short_name: 'B', stops: ['X', 'D'] },
    ],
  };
  const planResp: PlanResponse = {
    origin: 'O',
    destination: 'D',
    service_date: '2026-11-28',
    routes: [route],
  };
  assert.match(buildRouteSummarySpeech(planResp, 'en-IN', false, 0), /Bus A ₹18/);
});

test('timing, wait breakdown, after-midnight formatting, and labeled bus frequency', () => {
  assert.equal(formatDisplayTime('24:30:00'), '12:30 am (+1d)');
  assert.equal(formatDisplayTime('11:28:13'), '11:28 am');

  const route: RouteOption = {
    id: '401-pair',
    label: 'Bus 401-KC + Bus 401-R',
    transfer_count: 1,
    stop_count: 24,
    departure_time: '11:28:13',
    arrival_time: '12:15:10',
    ride_minutes: 37,
    transfer_wait_minutes: 10,
    pre_board_wait_minutes: 0,
    scheduled_duration_minutes: 47,
    total_elapsed_from_search_minutes: 47,
    segments: [
      {
        line_id: 'L1',
        line_name: '401-KC',
        route_short_name: '401-KC',
        stops: ['KGR', 'ATG'],
        departures_on_date: 1,
        departures_from_time: 1,
        trip_frequency_label: 'Bus 401-KC: 1 scheduled trips on 2026-11-30',
      },
      {
        line_id: 'L2',
        line_name: '401-R',
        route_short_name: '401-R',
        stops: ['ATG', 'RRPB'],
        departures_on_date: 96,
        departures_from_time: 68,
        depart_after_time: '11:28',
        trip_frequency_label: 'Bus 401-R: 68 trips from 11:28 (96 total/day)',
      },
    ],
  };

  const timing = getRouteTimingSummary(route);
  assert.equal(timing.departureTime, '11:28 am');
  assert.equal(timing.arrivalTime, '12:15 pm');
  assert.equal(timing.rideMinutes, 37);
  assert.equal(timing.transferWaitMinutes, 10);
  assert.equal(timing.scheduledDurationMinutes, 47);

  assert.equal(
    getSegmentFrequencyLabel(route.segments[0]),
    'Bus 401-KC: 1 scheduled trips on 2026-11-30',
  );
  assert.equal(
    getSegmentFrequencyLabel(route.segments[1]),
    'Bus 401-R: 68 trips from 11:28 (96 total/day)',
  );
});

test('route timeline distinguishes walking transfers, animates bus along shape distance, and builds approximate fallback', () => {
  const walkTransferRoute: RouteOption = {
    id: 'xfer-walk-route',
    label: 'Bus 263 + Bus 227-T',
    transfer_count: 1,
    stop_count: 2,
    stops: ['Stop O', 'Bay A', 'Bay B', 'Dest Z'],
    transfers: [
      {
        from_stop_id: 'BAY_A',
        from_stop_name: 'Bay A',
        to_stop_id: 'BAY_B',
        to_stop_name: 'Bay B',
        min_transfer_time: 120,
        scheduled_wait_minutes: 6,
        walk_meters: 85,
        same_stop: false,
      },
    ],
    segments: [
      {
        line_id: 'R1',
        line_name: '263',
        route_short_name: '263',
        stops: ['Stop O', 'Bay A'],
        stop_ids: ['O', 'BAY_A'],
        stop_coordinates: [
          [12.9000, 77.4800],
          [12.9100, 77.4850],
        ],
      },
      {
        line_id: 'R2',
        line_name: '227-T',
        route_short_name: '227-T',
        stops: ['Bay B', 'Dest Z'],
        stop_ids: ['BAY_B', 'Z'],
        stop_coordinates: [
          [12.9108, 77.4855],
          [12.9300, 77.5150],
        ],
      },
    ],
  };

  assert.equal(isStepWalkingTransition(walkTransferRoute, 0), false);
  assert.equal(isStepWalkingTransition(walkTransferRoute, 1), true);
  assert.equal(isStepWalkingTransition(walkTransferRoute, 2), false);

  const fallback = buildFallbackGeometry(walkTransferRoute);
  assert.equal(fallback.has_approximate_leg, true);
  assert.equal(fallback.legs[0].geometry_source, 'stop_fallback');

  const roadGeometry: RouteGeometryResponse = {
    route_id: walkTransferRoute.id,
    shape_available: true,
    has_approximate_leg: false,
    bounds: [
      [12.9000, 77.4800],
      [12.9300, 77.5150],
    ],
    legs: [
      {
        leg_index: 0,
        geometry_source: 'shape_dist_traveled',
        is_approximate: false,
        total_distance_m: 1400,
        coordinates: [
          [12.9000, 77.4800],
          [12.9050, 77.4830],
          [12.9100, 77.4850],
        ],
        cum_distances_m: [0, 700, 1400],
        stops: [
          { stop_index: 0, stop_id: 'O', stop_sequence: 1, stop_name: 'Stop O', lat: 12.9000, lon: 77.4800, distance_along_leg_m: 0 },
          { stop_index: 1, stop_id: 'BAY_A', stop_sequence: 2, stop_name: 'Bay A', lat: 12.9100, lon: 77.4850, distance_along_leg_m: 1400 },
        ],
      },
      {
        leg_index: 1,
        geometry_source: 'shape_dist_traveled',
        is_approximate: false,
        total_distance_m: 3800,
        coordinates: [
          [12.9108, 77.4855],
          [12.9200, 77.5000],
          [12.9300, 77.5150],
        ],
        cum_distances_m: [0, 1900, 3800],
        stops: [
          { stop_index: 0, stop_id: 'BAY_B', stop_sequence: 1, stop_name: 'Bay B', lat: 12.9108, lon: 77.4855, distance_along_leg_m: 0 },
          { stop_index: 1, stop_id: 'Z', stop_sequence: 2, stop_name: 'Dest Z', lat: 12.9300, lon: 77.5150, distance_along_leg_m: 3800 },
        ],
      },
    ],
  };

  const tl = buildRouteTimeline(walkTransferRoute, roadGeometry);
  assert.equal(tl.walkingConnectors.length, 1);
  assert.equal(tl.hasApproximateLeg, false);

  // Mid-animation on Leg 1 follows the curved road midpoint (12.9050, 77.4830), NOT straight line!
  const midBus1 = getMarkerStateAtSnapshot(tl, {
    activeJourney: true,
    journeyCompleted: false,
    stopIndex: 0,
    isAnimating: true,
    fromStopIndex: 0,
    toStopIndex: 1,
    progress: 0.5,
    isWalking: false,
  });
  assert.equal(midBus1.mode, 'bus');
  assert.equal(midBus1.busNumber, '263');
  assert.ok(Math.abs((midBus1.lat ?? 0) - 12.9050) < 1e-5);
  assert.ok(Math.abs((midBus1.lon ?? 0) - 77.4830) < 1e-5);

  // Mid-animation across Bay A -> Bay B MUST be walk mode (never animating a bus along walking link)!
  const midWalk = getMarkerStateAtSnapshot(tl, {
    activeJourney: true,
    journeyCompleted: false,
    stopIndex: 1,
    isAnimating: true,
    fromStopIndex: 1,
    toStopIndex: 2,
    progress: 0.5,
    isWalking: true,
  });
  assert.equal(midWalk.mode, 'walk');
});

test('snapGpsToTimeline, 2-fix geofence, 2-stage pre-arrival, and overshoot/off-route recovery', () => {
  const gpsRoute: RouteOption = {
    id: 'gps-direct',
    label: 'Bus 500D',
    transfer_count: 0,
    stop_count: 4,
    stops: ['Stop 0', 'Stop 1', 'Stop 2', 'Stop 3', 'Stop 4'],
    segments: [
      {
        line_id: 'R500',
        line_name: '500D',
        route_short_name: '500D',
        stops: ['Stop 0', 'Stop 1', 'Stop 2', 'Stop 3', 'Stop 4'],
        stop_ids: ['S0', 'S1', 'S2', 'S3', 'S4'],
        stop_coordinates: [
          [12.9000, 77.5000],
          [12.9045, 77.5000],
          [12.9090, 77.5000],
          [12.9125, 77.5000],
          [12.9150, 77.5000],
        ],
      },
    ],
  };

  const geo: RouteGeometryResponse = {
    route_id: gpsRoute.id,
    shape_available: true,
    has_approximate_leg: false,
    bounds: [
      [12.9000, 77.5000],
      [12.9150, 77.5000],
    ],
    legs: [
      {
        leg_index: 0,
        geometry_source: 'shape_dist_traveled',
        is_approximate: false,
        total_distance_m: 1668,
        coordinates: [
          [12.9000, 77.5000],
          [12.9045, 77.5000],
          [12.9090, 77.5000],
          [12.9125, 77.5000],
          [12.9150, 77.5000],
        ],
        cum_distances_m: [0, 500, 1000, 1390, 1668],
        stops: [
          { stop_index: 0, stop_id: 'S0', stop_sequence: 1, stop_name: 'Stop 0', lat: 12.9000, lon: 77.5000, distance_along_leg_m: 0 },
          { stop_index: 1, stop_id: 'S1', stop_sequence: 2, stop_name: 'Stop 1', lat: 12.9045, lon: 77.5000, distance_along_leg_m: 500 },
          { stop_index: 2, stop_id: 'S2', stop_sequence: 3, stop_name: 'Stop 2', lat: 12.9090, lon: 77.5000, distance_along_leg_m: 1000 },
          { stop_index: 3, stop_id: 'S3', stop_sequence: 4, stop_name: 'Stop 3', lat: 12.9125, lon: 77.5000, distance_along_leg_m: 1390 },
          { stop_index: 4, stop_id: 'S4', stop_sequence: 5, stop_name: 'Stop 4', lat: 12.9150, lon: 77.5000, distance_along_leg_m: 1668 },
        ],
      },
    ],
  };

  const tl = buildRouteTimeline(gpsRoute, geo);

  // 1. Snapping projects onto road and clamps backward jitter monotonically forward.
  const snapForward = snapGpsToTimeline(tl, 12.9090, 77.5000, 0);
  assert.ok(Math.abs(snapForward.snappedArcDistanceM - 1000) < 5);
  assert.equal(snapForward.currentStopIndex, 2);
  assert.equal(snapForward.stopsRemainingToTarget, 2);
  assert.ok(Math.abs(snapForward.distanceToTargetStopM - 668) < 10);

  const snapBackwardNoise = snapGpsToTimeline(tl, 12.9070, 77.5000, snapForward.snappedArcDistanceM);
  assert.equal(snapBackwardNoise.snappedArcDistanceM, snapForward.snappedArcDistanceM);

  // 2. Discard inaccurate fixes (> 80m).
  let state = createInitialGpsTrackerState();
  const poorFix = evaluateGpsProgress(tl, state, { lat: 12.9090, lng: 77.5000, accuracy: 120 });
  assert.equal(poorFix.accepted, false);
  assert.equal(poorFix.state.confirmedStopIndex, 0);

  // 3. Single fix inside 75m of Stop 2 does NOT advance confirmedStopIndex until 2nd consecutive fix.
  const fix2a = evaluateGpsProgress(tl, state, { lat: 12.9091, lng: 77.5000, accuracy: 15 });
  assert.equal(fix2a.accepted, true);
  assert.equal(fix2a.state.confirmedStopIndex, 0);
  state = fix2a.state;

  const fix2b = evaluateGpsProgress(tl, state, { lat: 12.9090, lng: 77.5000, accuracy: 12 });
  assert.equal(fix2b.state.confirmedStopIndex, 2);
  // Now 2 stops away (~668m -> Wait: let's check Stage 1 at <=2 stops!)
  assert.ok(fix2b.events.some((e) => e.type === 'stage1'));
  state = fix2b.state;

  // 4. Advance to Stop 3 (within 1 stop / ~250m of Stop 4) -> fires Stage 2!
  const fix3a = evaluateGpsProgress(tl, state, { lat: 12.9126, lng: 77.5000, accuracy: 12 });
  state = fix3a.state;
  const fix3b = evaluateGpsProgress(tl, state, { lat: 12.9125, lng: 77.5000, accuracy: 10 });
  assert.equal(fix3b.state.confirmedStopIndex, 3);
  assert.ok(fix3b.events.some((e) => e.type === 'stage2'));
  state = fix3b.state;

  // 5. Two consecutive fixes inside 75m of Stop 4 -> marks arrived!
  const fix4a = evaluateGpsProgress(tl, state, { lat: 12.9149, lng: 77.5000, accuracy: 10 });
  const fix4b = evaluateGpsProgress(tl, fix4a.state, { lat: 12.9150, lng: 77.5000, accuracy: 10 });
  assert.equal(fix4b.state.arrived, true);
  assert.ok(fix4b.events.some((e) => e.type === 'arrived'));

  // 6. Off-route (>350m perpendicular) and Overshoot (>200m past transfer target) triggers recovery events.
  const offRouteRes = evaluateGpsProgress(tl, createInitialGpsTrackerState(), {
    lat: 12.9050,
    lng: 77.5050, // ~540m east of polyline!
    accuracy: 15,
  });
  assert.ok(offRouteRes.events.some((e) => e.type === 'off_route'));

  // Transfer overshoot test: 1-transfer route where Leg 1 goes S0 -> XFER (1000m) and Leg 2 extends further.
  const xferRoute: RouteOption = {
    id: 'xfer-overshoot',
    label: 'Bus A + Bus B',
    transfer_count: 1,
    stop_count: 2,
    stops: ['Start', 'Transfer Hub', 'End'],
    transfers: [
      {
        from_stop_id: 'X',
        from_stop_name: 'Transfer Hub',
        to_stop_id: 'X',
        to_stop_name: 'Transfer Hub',
        min_transfer_time: 120,
        same_stop: true,
      },
    ],
    segments: [
      { line_id: 'RA', line_name: 'A', route_short_name: 'A', stops: ['Start', 'Transfer Hub'] },
      { line_id: 'RB', line_name: 'B', route_short_name: 'B', stops: ['Transfer Hub', 'End'] },
    ],
  };
  const xferGeo: RouteGeometryResponse = {
    route_id: 'xfer-overshoot',
    shape_available: true,
    has_approximate_leg: false,
    bounds: [[12.9000, 77.5000], [12.9200, 77.5000]],
    legs: [
      {
        leg_index: 0,
        geometry_source: 'shape_dist_traveled',
        is_approximate: false,
        total_distance_m: 1000,
        coordinates: [[12.9000, 77.5000], [12.9090, 77.5000]],
        cum_distances_m: [0, 1000],
        stops: [
          { stop_index: 0, stop_id: 'S0', stop_sequence: 1, stop_name: 'Start', lat: 12.9000, lon: 77.5000, distance_along_leg_m: 0 },
          { stop_index: 1, stop_id: 'X', stop_sequence: 2, stop_name: 'Transfer Hub', lat: 12.9090, lon: 77.5000, distance_along_leg_m: 1000 },
        ],
      },
      {
        leg_index: 1,
        geometry_source: 'shape_dist_traveled',
        is_approximate: false,
        total_distance_m: 1200,
        coordinates: [[12.9090, 77.5000], [12.9200, 77.5000]],
        cum_distances_m: [0, 1200],
        stops: [
          { stop_index: 0, stop_id: 'X', stop_sequence: 1, stop_name: 'Transfer Hub', lat: 12.9090, lon: 77.5000, distance_along_leg_m: 0 },
          { stop_index: 1, stop_id: 'E', stop_sequence: 2, stop_name: 'End', lat: 12.9200, lon: 77.5000, distance_along_leg_m: 1200 },
        ],
      },
    ],
  };
  const xferTl = buildRouteTimeline(xferRoute, xferGeo);
  const overshootRes = evaluateGpsProgress(xferTl, createInitialGpsTrackerState(), {
    lat: 12.9125, // ~388m past Transfer Hub while confirmedStopIndex is still 0!
    lng: 77.5000,
    accuracy: 15,
  });
  assert.ok(overshootRes.events.some((e) => e.type === 'overshoot' && e.stop.stopName === 'Transfer Hub'));
});

test('multi-stop EN/HI/KN voice parsing, GPS alert copy, and conductor Kannada TTS script', () => {
  assert.deepEqual(
    extractPlacesFromTranscript('Kengeri to Banashankari via Jayanagar for 1 hour'),
    {
      origin: 'Kengeri',
      destination: 'Banashankari',
      viaStops: [{ stop: 'Jayanagar', stayMinutes: 60 }],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('केन्गेरी से जयनगर में 45 मिनट रुककर बनशंकरी जाना है'),
    {
      origin: 'केन्गेरी',
      destination: 'बनशंकरी',
      viaStops: [{ stop: 'जयनगर', stayMinutes: 45 }],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('ಕೆಂಗೇರಿಯಿಂದ ಜಯನಗರದಲ್ಲಿ 1 ಗಂಟೆ ನಿಂತು ಬನಶಂಕರಿಗೆ ಹೋಗಬೇಕು'),
    {
      origin: 'ಕೆಂಗೇರಿ',
      destination: 'ಬನಶಂಕರಿ',
      viaStops: [{ stop: 'ಜಯನಗರ', stayMinutes: 60 }],
    },
  );

  const stage2Kn = buildGpsStopAlertSpeech('stage2', 'Central Silk Board', 'ಸಿಲ್ಕ್ ಬೋರ್ಡ್', 'kn-IN', 1, false);
  assert.match(stage2Kn, /ಮುಂದಿನ ನಿಲ್ದಾಣ ನಿಮ್ಮದು.*ಸಿಲ್ಕ್ ಬೋರ್ಡ್/);

  const overshootEn = buildGpsStopAlertSpeech('overshoot', 'Jayanagar', null, 'en-IN');
  assert.match(overshootEn, /passed Jayanagar.*Recover/i);

  const conductorScript = buildConductorKannadaSpeech('ಜಯನಗರ (Jayanagar)', 'Jayanagar', 2, false);
  assert.equal(conductorScript, '2 ಜಯನಗರ, Jayanagar ಟಿಕೆಟ್ ಕೊಡಿ. ಜಯನಗರ, Jayanagar ಬಂದಾಗ ದಯವಿಟ್ಟು ತಿಳಿಸಿ.');

  const shaktiScript = buildConductorKannadaSpeech('ಸಿಲ್ಕ್ ಬೋರ್ಡ್', 'Silk Board', 1, true);
  assert.equal(shaktiScript, 'ಶಕ್ತಿ ಪಾಸ್. ಸಿಲ್ಕ್ ಬೋರ್ಡ್ ಬಂದಾಗ ದಯವಿಟ್ಟು ತಿಳಿಸಿ.');

  // ASR homophones for "via" ("Vihar"), halt phrasing, 3rd-to-5th location chains, and standalone via voice input.
  assert.deepEqual(
    extractPlacesFromTranscript('Bellandur to Basavanagudi Vihar Jayanagar.'),
    {
      origin: 'Bellandur',
      destination: 'Basavanagudi',
      viaStops: [{ stop: 'Jayanagar', stayMinutes: 30 }],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('Bellandur to Basavanagudi halt at Jayanagar for 45 mins'),
    {
      origin: 'Bellandur',
      destination: 'Basavanagudi',
      viaStops: [{ stop: 'Jayanagar', stayMinutes: 45 }],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('Bellandur to Koramangala to Silk Board to Jayanagar to Basavanagudi'),
    {
      origin: 'Bellandur',
      destination: 'Basavanagudi',
      viaStops: [
        { stop: 'Koramangala', stayMinutes: 30 },
        { stop: 'Silk Board', stayMinutes: 30 },
        { stop: 'Jayanagar', stayMinutes: 30 },
      ],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('Bellandur to Basavanagudi, Jayanagar, Silk Board'),
    {
      origin: 'Bellandur',
      destination: 'Basavanagudi',
      viaStops: [
        { stop: 'Jayanagar', stayMinutes: 30 },
        { stop: 'Silk Board', stayMinutes: 30 },
      ],
    },
  );
  assert.deepEqual(extractViaStopPhrase('add via stop Jayanagar for 1 hour'), [
    { stop: 'Jayanagar', stayMinutes: 60 },
  ]);
  assert.equal(isStandaloneViaCommand('via Jayanagar for 1 hour'), true);
  assert.equal(isStandaloneViaCommand('Bellandur to Basavanagudi'), false);
});

test('free-speech natural language, Indian-English quirks, typo tolerance, and Wispr Flow sentence detection', () => {
  // Exact multi-clause free-speech example with ASR typo ("basanangudi") and mid/end halt phrase
  assert.deepEqual(
    extractPlacesFromTranscript(
      'I want to go to basanangudi to kengeri and in between I have to halt at jayanagar',
    ),
    {
      origin: 'Basavanagudi',
      destination: 'Kengeri',
      viaStops: [{ stop: 'Jayanagar', stayMinutes: 30 }],
    },
  );

  // End-positioned halt clause + ASR typos
  assert.deepEqual(
    extractPlacesFromTranscript('Majestic to Whitefield and halt at Indranagar'),
    {
      origin: 'Majestic',
      destination: 'Whitefield',
      viaStops: [{ stop: 'Indiranagar', stayMinutes: 30 }],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('Please take me from banashankri to electronicity, drop by koramangla for 45 mins'),
    {
      origin: 'Banashankari',
      destination: 'Electronic City',
      viaStops: [{ stop: 'Koramangala', stayMinutes: 45 }],
    },
  );

  // Hindi & Kannada conversational free speech with mid/trailing stopovers
  assert.deepEqual(
    extractPlacesFromTranscript('मुझे बनशंकरी से केन्गेरी जाना है और बीच में जयनगर रुकना है'),
    {
      origin: 'बनशंकरी',
      destination: 'केन्गेरी',
      viaStops: [{ stop: 'जयनगर', stayMinutes: 30 }],
    },
  );
  assert.deepEqual(
    extractPlacesFromTranscript('ನನಗೆ ಬಸವನಗುಡಿಯಿಂದ ಕೆಂಗೇರಿಗೆ ಹೋಗಬೇಕು ಮತ್ತು ಮಧ್ಯದಲ್ಲಿ ಜಯನಗರ ನಿಲ್ಲಬೇಕು'),
    {
      origin: 'ಬಸವನಗುಡಿ',
      destination: 'ಕೆಂಗೇರಿ',
      viaStops: [{ stop: 'ಜಯನಗರ', stayMinutes: 30 }],
    },
  );

  // Direct typo normalization helper
  assert.equal(normalizeSpokenPlaceName('basanangudi'), 'Basavanagudi');
  assert.equal(normalizeSpokenPlaceName('indranagar'), 'Indiranagar');
  assert.equal(normalizeSpokenPlaceName('koramangla'), 'Koramangala');
  assert.equal(normalizeSpokenPlaceName('banashankri'), 'Banashankari');
  assert.equal(normalizeSpokenPlaceName('electronicity'), 'Electronic City');

  // Wispr Flow & input-field sentence interception guard: true for route sentences, false for single stops
  assert.equal(looksLikeRouteSentence('I want to go to basanangudi to kengeri and in between I have to halt at jayanagar'), true);
  assert.equal(looksLikeRouteSentence('बनशंकरी से केन्गेरी जाना है'), true);
  assert.equal(looksLikeRouteSentence('ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿಗೆ'), true);
  assert.equal(looksLikeRouteSentence('Basavanagudi'), false);
  assert.equal(looksLikeRouteSentence('Central Silk Board'), false);
  assert.equal(looksLikeRouteSentence('Kempegowda Bus Station(Majestic/KBS)'), false);
});

test('trilingual code-switched voice parsing, attached Kannada suffixes, and Indian neural voices', () => {
  // Mixed-script Hindi + English stop names and Hinglish
  assert.deepEqual(extractPlacesFromTranscript('मुझे Majestic से Banashankari जाना है'), {
    origin: 'Majestic',
    destination: 'Banashankari',
  });
  assert.deepEqual(extractPlacesFromTranscript('Mujhe Majestic se Banashankari jana hai'), {
    origin: 'Majestic',
    destination: 'Banashankari',
  });

  // Mixed-script Kannada + English stop names and Kanglish (including optional via stop)
  assert.deepEqual(extractPlacesFromTranscript('ನನಗೆ Majestic ಇಂದ Banashankari ಗೆ ಹೋಗಬೇಕು'), {
    origin: 'Majestic',
    destination: 'Banashankari',
  });
  assert.deepEqual(extractPlacesFromTranscript('Nanage Majestic inda Banashankari ge hogabeku'), {
    origin: 'Majestic',
    destination: 'Banashankari',
  });
  assert.deepEqual(
    extractPlacesFromTranscript('Nanage Majestic inda Koramangala madhyadalli Banashankari ge hogabeku'),
    {
      origin: 'Majestic',
      destination: 'Banashankari',
      viaStops: [{ stop: 'Koramangala', stayMinutes: 30 }],
    },
  );

  // Attached Kannada case suffixes written without spaces
  assert.deepEqual(extractPlacesFromTranscript('ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ ಬನಶಂಕರಿಗೆ'), {
    origin: 'ಮೆಜೆಸ್ಟಿಕ್',
    destination: 'ಬನಶಂಕರಿ',
  });

  // Preferred Indian-accent neural voices for all three locales
  assert.deepEqual(getPreferredNeuralVoice('en-IN'), { lang: 'en-IN', voice: 'en-IN-NeerjaNeural' });
  assert.deepEqual(getPreferredNeuralVoice('hi-IN'), { lang: 'hi-IN', voice: 'hi-IN-SwaraNeural' });
  assert.deepEqual(getPreferredNeuralVoice('kn-IN'), { lang: 'kn-IN', voice: 'kn-IN-SapnaNeural' });

  // Browser fallback voice selection prefers Indian / Natural voices over US voices
  const fakeVoices = [
    { name: 'Microsoft David Desktop - English (United States)', lang: 'en-US' },
    { name: 'Microsoft Hazel Desktop - English (Great Britain)', lang: 'en-GB' },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN' },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN' },
    { name: 'Microsoft Sapna Online (Natural) - Kannada (India)', lang: 'kn-IN' },
  ] as SpeechSynthesisVoice[];
  assert.equal(findBrowserVoice(fakeVoices, 'en-IN')?.lang, 'en-IN');
  assert.equal(findBrowserVoice(fakeVoices, 'hi-IN')?.lang, 'hi-IN');
  assert.equal(findBrowserVoice(fakeVoices, 'kn-IN')?.lang, 'kn-IN');
});

test('Tier-2 Gemini complex-question routing leaves Tier-1 direct route & recovery commands fast', () => {
  assert.equal(looksLikeComplexAssistantQuestion('Majestic to Electronic City'), false);
  assert.equal(
    looksLikeComplexAssistantQuestion('I want to go to basanangudi to kengeri and in between I have to halt at jayanagar'),
    false,
  );
  assert.equal(looksLikeComplexAssistantQuestion('Kengeri to Banashankari via Jayanagar for 1 hour'), false);

  // Complex, policy, nearby-places, and ambiguous multi-part queries escalate cleanly to Tier-2 Co-Pilot
  assert.equal(
    looksLikeComplexAssistantQuestion('Which AC bus goes from Kengeri to MG Road and is Shakti scheme valid?'),
    true,
  );
  assert.equal(
    looksLikeComplexAssistantQuestion('Plan a trip to Banashankari with a 1-hour halt at Jayanagar'),
    true,
  );
  assert.equal(looksLikeComplexAssistantQuestion('Is Shakti pass valid on Vajra AC?'), true);
  assert.equal(looksLikeComplexAssistantQuestion('Places to visit near Lalbagh'), true);
  assert.equal(looksLikeRouteSentence('Which AC bus goes from Kengeri to MG Road and is Shakti scheme valid?'), false);
});

test('weighted word-boundary audio sync, 200m approach trigger, and WhatsApp share helpers', () => {
  // 1. Character-weighted word boundaries across uneven word lengths
  const text = 'Go via ElectronicCity now';
  const boundaries = buildWeightedWordBoundaries(text);
  assert.equal(boundaries.length, 4);
  assert.equal(boundaries[0].word, 'Go');
  assert.equal(boundaries[2].word, 'ElectronicCity');
  // ElectronicCity occupies most of the character budget -> progress 0.5 should land on word 2
  assert.equal(getWordIndexForProgress(boundaries, 0.02), 0);
  assert.equal(getWordIndexForProgress(boundaries, 0.5), 2);
  assert.equal(getWordIndexForProgress(boundaries, 0.99), 3);
  assert.equal(getWordIndexForCharOffset(boundaries, 7), 2);
  assert.equal(getWordIndexForCharOffset(boundaries, 22), 3);

  // 2. 200m destination approach alert triggers once per trip when distanceToDestinationM <= 200
  const syntheticRoute: RouteOption = {
    id: 'approach-test',
    line_name: '375-D',
    duration_min: 10,
    stops_count: 3,
    stops: ['Start Stop', 'Mid Stop', 'End Stop'],
    fare: null,
    segments: [
      {
        mode: 'bus',
        line_name: '375-D',
        route_short_name: '375-D',
        board_stop: 'Start Stop',
        alight_stop: 'End Stop',
        duration_min: 10,
        stops: ['Start Stop', 'Mid Stop', 'End Stop'],
      },
    ],
  };
  const syntheticGeom: RouteGeometryResponse = {
    route_id: 'approach-test',
    bounds: [
      [12.9000, 77.5000],
      [12.9000, 77.5100],
    ],
    legs: [
      {
        leg_index: 0,
        geometry_source: 'shape_dist_traveled',
        is_approximate: false,
        total_distance_m: 1085,
        coordinates: [
          [12.9000, 77.5000],
          [12.9000, 77.5050],
          [12.9000, 77.5100],
        ],
        cum_distances_m: [0, 542, 1085],
        stops: [
          { stop_index: 0, stop_id: 's1', stop_sequence: 1, stop_name: 'Start Stop', lat: 12.9000, lon: 77.5000, distance_along_leg_m: 0 },
          { stop_index: 1, stop_id: 's2', stop_sequence: 2, stop_name: 'Mid Stop', lat: 12.9000, lon: 77.5050, distance_along_leg_m: 542 },
          { stop_index: 2, stop_id: 's3', stop_sequence: 3, stop_name: 'End Stop', lat: 12.9000, lon: 77.5100, distance_along_leg_m: 1085 },
        ],
      },
    ],
  };
  const timeline = buildRouteTimeline(syntheticRoute, syntheticGeom);
  let state = createInitialGpsTrackerState();
  // Move within ~150m of End Stop (lng 77.5086 is ~150m west of 77.5100)
  const rApproach = evaluateGpsProgress(timeline, state, {
    lat: 12.9000,
    lng: 77.5086,
    accuracy: 10,
  });
  state = rApproach.state;
  assert.equal(rApproach.accepted, true);
  assert.ok((rApproach.snap?.distanceToDestinationM ?? 999) <= 200);
  assert.ok(rApproach.events.some((ev) => ev.type === 'approach_200m'));

  // Second fix still inside 200m does NOT re-trigger approach_200m
  const rApproach2 = evaluateGpsProgress(timeline, state, {
    lat: 12.9000,
    lng: 77.5089,
    accuracy: 10,
  });
  assert.equal(rApproach2.events.some((ev) => ev.type === 'approach_200m'), false);

  // 3. Share duration formatting & WhatsApp URL encoding
  assert.equal(formatShareDurationLabel(15), '15 min');
  assert.equal(formatShareDurationLabel(30), '30 min');
  assert.equal(formatShareDurationLabel(60), '1 hour');
  assert.equal(formatShareDurationLabel(120), '2 hours');

  const waUrl = buildWhatsAppShareUrl({
    originName: 'Kengeri',
    destinationName: 'Banashankari',
    busLabel: '375-D -> 210-AA',
    durationMinutes: 60,
    shareUrl: 'https://nammabus.example/?share=abc123',
  });
  assert.ok(waUrl.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(waUrl).includes('Kengeri → Banashankari'));
  assert.ok(decodeURIComponent(waUrl).includes('https://nammabus.example/?share=abc123'));
  assert.ok(decodeURIComponent(waUrl).includes('1 hour'));
});
