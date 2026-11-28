import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeHindiConfusableSpeech,
  buildRouteSummarySpeech,
  extractPlacesFromTranscript,
  extractSingleDestinationPhrase,
  formatSpokenFare,
  resolveVoiceEndpointWithAlternatives,
} from '../src/services/speechEngine';
import {
  formatDisplayTime,
  getFareSummaryDetails,
  getRouteTimingSummary,
  getSegmentFrequencyLabel,
} from '../src/utils/routeAdapter';
import type { PlanResponse, RouteFare, RouteOption } from '../src/types/transit';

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
  assert.deepEqual(extractPlacesFromTranscript('ಕೋರಮಂಗಲ ದಿಂದ ಕೆಆರ್ ಮಾರ್ಕೆಟ್ ರೇಟ್ 226'), {
    origin: 'ಕೋರಮಂಗಲ',
    destination: 'ಕೆಆರ್ ಮಾರ್ಕೆಟ್ ರೇಟ್ 226',
  });
  assert.deepEqual(extractPlacesFromTranscript('ಕೋರಮಂಗಲದಿಂದ ಕೆಆರ್ ಮಾರ್ಕೆಟ್ಟಿಗೆ ಹೋಗ್ತಾ ಇದ್ದೇನೆ'), {
    origin: 'ಕೋರಮಂಗಲ',
    destination: 'ಕೆಆರ್ ಮಾರ್ಕೆಟ್',
  });
  assert.deepEqual(extractPlacesFromTranscript('ಮೆಜೆಸ್ಟಿಕ್‌ನಿಂದ ಸಿಲ್ಕ್ ಬೋರ್ಡಿಗೆ ಹೋಗಬೇಕು'), {
    origin: 'ಮೆಜೆಸ್ಟಿಕ್',
    destination: 'ಸಿಲ್ಕ್ ಬೋರ್ಡ್',
  });
  assert.deepEqual(extractPlacesFromTranscript('ಮೆಜೆಸ್ಟಿಕ್ ಟು ಕೆಆರ್ ಮಾರ್ಕೆಟ್'), {
    origin: 'ಮೆಜೆಸ್ಟಿಕ್',
    destination: 'ಕೆಆರ್ ಮಾರ್ಕೆಟ್',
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

test('extracts Kannada Indiranagara variants and prevents auto-selecting fuzzy or unresolved stops', async () => {
  assert.deepEqual(extractPlacesFromTranscript('ಕೋರಮಂಗಲ ದಿಂದ ಇಂದ್ರನಗರಕ್ಕೆ ಹೋಗಬೇಕು'), {
    origin: 'ಕೋರಮಂಗಲ',
    destination: 'ಇಂದ್ರನಗರ',
  });
  assert.deepEqual(extractPlacesFromTranscript('ಕೋರಮಂಗಲದಿಂದ ಇಂದ್ರಾ ನಗರಕ್ಕೆ ಹೋಗ್ಬೇಕು'), {
    origin: 'ಕೋರಮಂಗಲ',
    destination: 'ಇಂದ್ರಾ ನಗರ',
  });
  assert.equal(extractSingleDestinationPhrase('ಇಂದ್ರನಗರಕ್ಕೆ ಹೋಗಬೇಕು'), 'ಇಂದ್ರನಗರ');

  const indiraStop = {
    stop_id: 'AfaWVDCH',
    display_name: 'Indiranagara (#28488)',
    stop_name: 'Indiranagara',
    kannada_name: 'ಇಂದಿರಾನಗರ',
    trip_count: 340,
    route_count: 14,
    sample_routes: ['201-R'],
    sample_headsigns: ['Indiranagara'],
  };

  // Single fuzzy candidate MUST remain ambiguous for confirmation rather than auto-resolving.
  const fuzzyOutcome = await resolveVoiceEndpointWithAlternatives(
    'Indiranagarxx',
    'Destination',
    undefined,
    (alt) => alt,
    async (query) => ({
      query,
      resolved: null,
      candidates: [indiraStop],
      match_stage: 'fuzzy_candidate',
      ambiguous: true,
      normalized_query: 'indiranagarxx',
    }),
  );
  assert.equal(fuzzyOutcome.status, 'ambiguous');
  if (fuzzyOutcome.status === 'ambiguous') {
    assert.equal(fuzzyOutcome.matchStage, 'fuzzy_candidate');
    assert.equal(fuzzyOutcome.candidates[0].stop_id, 'AfaWVDCH');
  }

  // Missing primary Kannada stop recovers from Web Speech alternatives when present.
  const recoveredOutcome = await resolveVoiceEndpointWithAlternatives(
    'ಅಜ್ಞಾತ ಪದ',
    'Destination',
    [{ transcript: 'ಕೋರಮಂಗಲ ದಿಂದ ಅಜ್ಞಾತ ಪದ' }, { transcript: 'ಕೋರಮಂಗಲ ದಿಂದ ಇಂದ್ರನಗರ' }],
    (alt) => extractPlacesFromTranscript(alt)?.destination || null,
    async (query) =>
      query === 'ಇಂದ್ರನಗರ'
        ? {
            query,
            resolved: indiraStop,
            candidates: [],
            match_stage: 'kannada_alias',
            ambiguous: false,
            normalized_query: query,
          }
        : {
            query,
            resolved: null,
            candidates: [],
            match_stage: 'not_found',
            ambiguous: false,
            normalized_query: query,
          },
  );
  assert.equal(recoveredOutcome.status, 'resolved');
  if (recoveredOutcome.status === 'resolved') {
    assert.equal(recoveredOutcome.stop.stop_id, 'AfaWVDCH');
  }

  // Totally unmatched Kannada text returns unresolved so UI does not call /api/plan with raw text.
  const unresolvedOutcome = await resolveVoiceEndpointWithAlternatives(
    'ಅಜ್ಞಾತಸ್ಥಳ',
    'Destination',
    undefined,
    (alt) => alt,
    async (query) => ({
      query,
      resolved: null,
      candidates: [],
      match_stage: 'not_found',
      ambiguous: false,
      normalized_query: query,
    }),
  );
  assert.equal(unresolvedOutcome.status, 'unresolved');
});
