import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Bus,
  Calendar,
  ChevronRight,
  CircleHelp,
  Clock,
  Footprints,
  Info,
  MapPin,
  Mic,
  MicOff,
  Play,
  RotateCcw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  DEMO_VOICE_SHORTCUTS,
  getLanguageConfig,
  HealthResponse,
  LANGS,
  Language,
  NearbyAlternative,
  RouteGeometryResponse,
  RouteOption,
  SimulationSnapshot,
  StopCandidate,
  VoiceDemoShortcut,
  VoiceState,
} from '../types/transit';
import { GeometryLoadStatus, RouteMapPreview } from './RouteJourneyMap';
import {
  formatApproximateWalk,
  formatDisplayTime,
  formatStopMeta,
  getFareHeadline,
  getFareSummaryDetails,
  getRouteTimingSummary,
  getSegmentFrequencyLabel,
  getServiceTierInfo,
  getTransferFareBreakdown,
} from '../utils/routeAdapter';

export type MobileTab = 'pass' | 'voice' | 'recovery';

interface MobileCommuterViewProps {
  mobileTab: MobileTab;
  onChangeMobileTab: (tab: MobileTab) => void;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  gtfsHealth: HealthResponse | null;
  onOpenGtfsModal: () => void;
  origin: string;
  originStopId: string | null;
  destination: string;
  destinationStopId: string | null;
  serviceDate: string;
  onServiceDateChange: (val: string) => void;
  departureTime: string;
  onDepartureTimeChange: (val: string) => void;
  originFocused: boolean;
  destFocused: boolean;
  onOriginFocus: (v: boolean) => void;
  onDestFocus: (v: boolean) => void;
  onOriginChange: (v: string) => void;
  onDestChange: (v: string) => void;
  originSuggestions: StopCandidate[];
  destSuggestions: StopCandidate[];
  onPickOriginSuggestion: (s: StopCandidate) => void;
  onPickDestSuggestion: (s: StopCandidate) => void;
  ambiguousOrigin: StopCandidate[];
  ambiguousDest: StopCandidate[];
  onPickAmbiguousOrigin: (s: StopCandidate) => void;
  onPickAmbiguousDest: (s: StopCandidate) => void;
  onSwapStops: () => void;
  onFindRoute: () => void;
  onReset: () => void;
  loading: boolean;
  error: string;
  confirmText: string;
  pendingConfirm: 'plan' | 'recovery' | null;
  onConfirmPending: () => void;
  hindiChoicePrompt?: { heardLabel: string; rrLabel: string } | null;
  onChooseHeardStop?: () => void;
  onSwitchToRrNagar?: () => void;
  transcript: string;
  voiceBackendNote: string;
  onRetrySpeech?: () => void;
  notice: string;
  routes: RouteOption[];
  nearbyAlternatives?: NearbyAlternative[];
  onSelectNearbyAlternative?: (alt: NearbyAlternative) => void;
  selectedRoute: number;
  onSelectRoute: (idx: number) => void;
  /** Called when rider explicitly clicks a card — selects the route AND opens the expanded map. */
  onSelectRouteAndOpen: (index: number) => void;
  /** Registers each card's button element so focus can return to it after the modal closes. */
  onRegisterCardRef?: (index: number, el: HTMLButtonElement | null) => void;
  recoveryMode: boolean;
  onEnterRecovery: () => void;
  onExitRecovery: () => void;
  onRunRecoveryStop: (stopName?: string) => void;
  activeJourney: boolean;
  journeyCompleted: boolean;
  stopIndex: number;
  isAnimating: boolean;
  routeGeometry: RouteGeometryResponse | null;
  geometryStatus: GeometryLoadStatus;
  getSimulationSnapshot: () => SimulationSnapshot;
  subscribeSimulation: (listener: (snap: SimulationSnapshot) => void) => () => void;
  onOpenExpandedMap: () => void;
  expandButtonRef: React.RefObject<HTMLButtonElement>;
  showMapPreview?: boolean;
  onStartJourney: () => void;
  onAdvanceStop: () => void;
  voiceState: VoiceState;
  listening: boolean;
  speaking: boolean;
  voiceEnabled: boolean;
  onToggleVoiceEnabled: () => void;
  spokenScript: string;
  onMicClick: () => void;
  onRepeatDestinationMic?: () => void;
  onSpeakGuide: () => void;
  onStopSpeaking: () => void;
  onRunShortcut: (sc: VoiceDemoShortcut) => void;
}

export const MobileCommuterView: React.FC<MobileCommuterViewProps> = ({
  mobileTab,
  onChangeMobileTab,
  language,
  onChangeLanguage,
  gtfsHealth,
  onOpenGtfsModal,
  origin,
  originStopId,
  destination,
  destinationStopId,
  serviceDate,
  onServiceDateChange,
  departureTime,
  onDepartureTimeChange,
  originFocused,
  destFocused,
  onOriginFocus,
  onDestFocus,
  onOriginChange,
  onDestChange,
  originSuggestions,
  destSuggestions,
  onPickOriginSuggestion,
  onPickDestSuggestion,
  ambiguousOrigin,
  ambiguousDest,
  onPickAmbiguousOrigin,
  onPickAmbiguousDest,
  onSwapStops,
  onFindRoute,
  onReset,
  loading,
  error,
  confirmText,
  pendingConfirm,
  onConfirmPending,
  hindiChoicePrompt,
  onChooseHeardStop,
  onSwitchToRrNagar,
  transcript,
  voiceBackendNote,
  onRetrySpeech,
  notice,
  routes,
  nearbyAlternatives = [],
  onSelectNearbyAlternative,
  selectedRoute,
  onSelectRoute,
  onSelectRouteAndOpen,
  onRegisterCardRef,
  recoveryMode,
  onEnterRecovery,
  onExitRecovery,
  onRunRecoveryStop,
  activeJourney,
  journeyCompleted,
  stopIndex,
  isAnimating,
  routeGeometry,
  geometryStatus,
  getSimulationSnapshot,
  subscribeSimulation,
  onOpenExpandedMap,
  expandButtonRef,
  showMapPreview = false,
  onStartJourney,
  onAdvanceStop,
  listening,
  speaking,
  voiceEnabled,
  onToggleVoiceEnabled,
  spokenScript,
  onMicClick,
  onRepeatDestinationMic,
  onSpeakGuide,
  onStopSpeaking,
  onRunShortcut,
}) => {
  const strings = getLanguageConfig(language);
  const activeRoute = routes[selectedRoute] || routes[0];
  const leg1 = activeRoute?.segments[0];
  const primaryBus = leg1?.route_short_name || leg1?.line_name || activeRoute?.label;
  const legTier = getServiceTierInfo(activeRoute?.fare?.legs[0]?.service_class, primaryBus);

  return (
    <div className="mobile-shell">
      {/* Compact Sticky Mobile Header */}
      <header className="mobile-sticky-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
          <span
            className="font-display"
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              background: '#E05A2B',
              color: '#FFFFFF',
              display: 'grid',
              placeItems: 'center',
              fontSize: 15,
              fontWeight: 700,
              flexShrink: 0,
            }}
            aria-hidden="true"
          >
            N
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="font-display" style={{ fontSize: 14.5, fontWeight: 700, lineHeight: 1.1 }}>
              NammaSafar
            </div>
            <button
              type="button"
              onClick={onOpenGtfsModal}
              className="font-mono-code"
              style={{
                border: 0,
                background: 'transparent',
                padding: 0,
                marginTop: 2,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 9.5,
                fontWeight: 700,
                color: '#0F766E',
                cursor: 'pointer',
              }}
            >
              <span className={gtfsHealth?.gtfs_ready ? 'status-dot-green' : 'status-dot-amber'} />
              <span>{gtfsHealth?.gtfs_ready ? 'BMTC GTFS READY' : 'CHECK GTFS'}</span>
              <Info size={10} />
            </button>
          </div>
        </div>

        <div className="lang-pill-switch" style={{ padding: 2 }}>
          {LANGS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeLanguage(item.id)}
              className={language === item.id ? 'lang-pill-btn active' : 'lang-pill-btn'}
              style={{ padding: '4px 7px', fontSize: 11 }}
              aria-label={item.native}
              aria-pressed={language === item.id}
            >
              {item.shortTag}
            </button>
          ))}
        </div>
      </header>

      {/* Compact Origin / Destination Bar */}
      <div className="mobile-stop-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {/* Origin / Current Stop */}
            <div className="autocomplete-field-wrap">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, borderRadius: 10, border: '1px solid #E6E2D8', background: '#FFFFFF', padding: '7px 10px' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: recoveryMode ? '#D97706' : '#0F766E', flexShrink: 0 }} />
                <input
                  value={origin}
                  onFocus={() => onOriginFocus(true)}
                  onBlur={() => window.setTimeout(() => onOriginFocus(false), 160)}
                  onChange={(e) => onOriginChange(e.target.value)}
                  placeholder={recoveryMode ? strings.currentStopLabel : strings.startingPoint}
                  style={{ width: '100%', border: 0, outline: 0, background: 'transparent', fontSize: 13, fontWeight: 600, minWidth: 0 }}
                />
                {originStopId && <span className="selected-id-pill" style={{ fontSize: 9, padding: '2px 6px' }}>ID</span>}
              </div>

              {originFocused && !originStopId && originSuggestions.length > 0 && (
                <div className="suggestions-dropdown" role="listbox">
                  {originSuggestions.map((item) => (
                    <button
                      key={item.stop_id}
                      type="button"
                      className="suggestion-item"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onPickOriginSuggestion(item);
                      }}
                    >
                      <strong>{item.stop_name}{item.kannada_name && <em> ({item.kannada_name})</em>}</strong>
                      <small>{formatStopMeta(item) || item.stop_id}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Destination */}
            <div className="autocomplete-field-wrap">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, borderRadius: 10, border: '1px solid #E6E2D8', background: '#FFFFFF', padding: '7px 10px' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#E05A2B', flexShrink: 0 }} />
                <input
                  value={destination}
                  onFocus={() => onDestFocus(true)}
                  onBlur={() => window.setTimeout(() => onDestFocus(false), 160)}
                  onChange={(e) => onDestChange(e.target.value)}
                  placeholder={strings.destinationPoint}
                  style={{ width: '100%', border: 0, outline: 0, background: 'transparent', fontSize: 13, fontWeight: 600, minWidth: 0 }}
                />
                {destinationStopId && <span className="selected-id-pill" style={{ fontSize: 9, padding: '2px 6px' }}>ID</span>}
                {onRepeatDestinationMic && (
                  <button
                    type="button"
                    onClick={onRepeatDestinationMic}
                    aria-label="Speak destination only"
                    style={{ border: 0, background: 'transparent', padding: 2, color: '#E05A2B', display: 'grid', placeItems: 'center', cursor: 'pointer', flexShrink: 0 }}
                  >
                    <Mic size={14} />
                  </button>
                )}
              </div>

              {destFocused && !destinationStopId && destSuggestions.length > 0 && (
                <div className="suggestions-dropdown" role="listbox">
                  {destSuggestions.map((item) => (
                    <button
                      key={item.stop_id}
                      type="button"
                      className="suggestion-item"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onPickDestSuggestion(item);
                      }}
                    >
                      <strong>{item.stop_name}{item.kannada_name && <em> ({item.kannada_name})</em>}</strong>
                      <small>{formatStopMeta(item) || item.stop_id}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onSwapStops}
            aria-label="Swap stops"
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              border: '1px solid #E6E2D8',
              background: '#FFFFFF',
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <ArrowUpDown size={16} color="#E05A2B" />
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, borderRadius: 9, border: '1px solid #E6E2D8', background: '#FFFFFF', padding: '6px 8px', flex: '1 1 135px' }}>
            <Calendar size={13} color="#E05A2B" />
            <input
              type="date"
              value={serviceDate}
              onChange={(e) => onServiceDateChange(e.target.value)}
              aria-label="Mobile service date"
              style={{ border: 0, outline: 0, background: 'transparent', fontSize: 11, fontFamily: 'var(--font-mono)', fontWeight: 600, width: '100%' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, borderRadius: 9, border: '1px solid #E6E2D8', background: '#FFFFFF', padding: '6px 8px', flex: '1 1 105px' }}>
            <Clock size={13} color="#0F766E" />
            <input
              type="time"
              value={departureTime}
              onChange={(e) => onDepartureTimeChange(e.target.value)}
              aria-label="Mobile depart at or after time"
              style={{ border: 0, outline: 0, background: 'transparent', fontSize: 11, fontFamily: 'var(--font-mono)', fontWeight: 600, width: '100%' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flex: '1 1 160px' }}>
            <button
              type="button"
              disabled={loading || (!origin.trim() && !originStopId) || (!destination.trim() && !destinationStopId)}
              onClick={onFindRoute}
              className="cta-terracotta"
              style={{ flex: 1, padding: '8px 12px', fontSize: 12.5, minHeight: 36 }}
            >
              <span>{loading ? 'Finding…' : recoveryMode ? 'Find recovery' : 'Find route'}</span>
              <ArrowRight size={14} />
            </button>

            <button
              type="button"
              onClick={onReset}
              aria-label="Reset journey"
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                border: '1px solid #E6E2D8',
                background: '#FFFFFF',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <RotateCcw size={14} color="#4A5056" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Feedback: Transcript / Confirm / Error / Ambiguity */}
      <div className="mobile-body">
        {transcript && (
          <div style={{ borderRadius: 11, border: '1px solid #E6E2D8', background: '#FFFFFF', padding: '8px 11px' }}>
            <span className="font-mono-code" style={{ fontSize: 9, fontWeight: 700, color: '#0F766E' }}>YOU SAID</span>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, fontWeight: 600 }}>“{transcript}”</p>
          </div>
        )}

        {confirmText && (
          <div className="notice-banner">
            <CircleHelp size={15} />
            <span style={{ flex: 1 }}>{confirmText}</span>
            {hindiChoicePrompt && onChooseHeardStop && onSwitchToRrNagar && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginLeft: 'auto' }}>
                <button
                  type="button"
                  onClick={onChooseHeardStop}
                  className="notice-action-btn"
                  style={{ background: '#4A5056' }}
                >
                  {hindiChoicePrompt.heardLabel}
                </button>
                <button
                  type="button"
                  onClick={onSwitchToRrNagar}
                  className="notice-action-btn"
                >
                  {hindiChoicePrompt.rrLabel}
                </button>
                {onRepeatDestinationMic && origin.trim() && (
                  <button
                    type="button"
                    onClick={onRepeatDestinationMic}
                    className="notice-action-btn"
                    style={{ background: '#0F766E' }}
                  >
                    {language === 'hi-IN' ? 'मंज़िल फिर बोलें' : 'Repeat destination'}
                  </button>
                )}
              </div>
            )}
            {pendingConfirm && !hindiChoicePrompt && (
              <button type="button" onClick={onConfirmPending} className="notice-action-btn">
                {pendingConfirm === 'recovery' ? 'Yes, recover' : 'Yes, find'}
              </button>
            )}
          </div>
        )}

        {voiceBackendNote && (
          <div className="notice-banner">
            <Volume2 size={15} />
            <span style={{ flex: 1 }}>{voiceBackendNote}</span>
            {onRetrySpeech && (
              <button type="button" onClick={onRetrySpeech} className="notice-action-btn" style={{ background: '#0F766E' }}>
                {language === 'kn-IN' ? 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ' : 'Retry'}
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="error-banner" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <AlertCircle size={15} />
            <span style={{ flex: 1 }}>{error}</span>
            {onRepeatDestinationMic && origin.trim() && (
              <button
                type="button"
                onClick={onRepeatDestinationMic}
                className="notice-action-btn"
                style={{ background: '#0F766E' }}
              >
                {language === 'hi-IN' ? 'मंज़िल फिर बोलें' : 'Repeat dest'}
              </button>
            )}
          </div>
        )}

        {(ambiguousOrigin.length > 0 || ambiguousDest.length > 0) && (
          <div className="ambiguity-panel">
            {ambiguousOrigin.length > 0 && (
              <div className="ambiguity-group">
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#92400E' }}>
                  CHOOSE EXACT {recoveryMode ? 'CURRENT' : 'BOARDING'} STOP
                </div>
                <div className="candidate-list">
                  {ambiguousOrigin.map((cand) => (
                    <button key={cand.stop_id} type="button" className="candidate-card" onClick={() => onPickAmbiguousOrigin(cand)}>
                      <strong>{cand.stop_name}</strong>
                      <small>{formatStopMeta(cand) || cand.stop_id}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {ambiguousDest.length > 0 && (
              <div className="ambiguity-group">
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#92400E' }}>
                  CHOOSE EXACT DESTINATION
                </div>
                <div className="candidate-list">
                  {ambiguousDest.map((cand) => (
                    <button key={cand.stop_id} type="button" className="candidate-card" onClick={() => onPickAmbiguousDest(cand)}>
                      <strong>{cand.stop_name}</strong>
                      <small>{formatStopMeta(cand) || cand.stop_id}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 1: ROUTE PASS */}
        {mobileTab === 'pass' && (
          <>
            {routes.length > 0 && activeRoute ? (
              <>
                {/* Option Switcher */}
                <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
                  {routes.map((route, idx) => {
                    const cardTiming = getRouteTimingSummary(route);
                    const fareInfo = getFareSummaryDetails(route.fare, recoveryMode);
                    return (
                      <button
                        key={route.id}
                        type="button"
                        ref={(el) => onRegisterCardRef?.(idx, el)}
                        onClick={() => onSelectRouteAndOpen(idx)}
                        style={{
                          flex: '1 0 155px',
                          borderRadius: 11,
                          border: idx === selectedRoute ? '1.5px solid #0F766E' : '1px solid #E6E2D8',
                          background: idx === selectedRoute ? '#FFFFFF' : '#EFECE6',
                          padding: '8px 10px',
                          textAlign: 'left',
                          cursor: 'pointer',
                        }}
                      >
                        <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: route.transfer_count > 0 ? '#D97706' : '#0F766E' }}>
                          {route.transfer_count === 0
                            ? 'Direct'
                            : `${route.transfer_count} ${route.transfer_count === 1 ? 'change' : 'changes'}`} · {cardTiming.arrivalTime ? `Arr ${cardTiming.arrivalTime}` : `${route.stop_count} stops`}
                        </div>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#111315', marginTop: 2 }}>
                          {route.label} · {route.fare?.total_display || (route.fare?.status === 'partial' ? 'Partial fare' : 'N/A')}
                        </div>
                        {(cardTiming.departureTime || cardTiming.arrivalTime) && (
                          <div className="font-mono-code" style={{ fontSize: 10, color: '#4A5056', marginTop: 2 }}>
                            {cardTiming.departureTime} → {cardTiming.arrivalTime} · {cardTiming.rideMinutes}m ride
                            {route.transfer_count > 0 ? ` + ${cardTiming.transferWaitMinutes}m wait` : ''}
                          </div>
                        )}
                        {route.fare?.status === 'partial' && fareInfo.breakdown && (
                          <div className="font-mono-code" style={{ fontSize: 9.5, color: '#92400E', marginTop: 2 }}>
                            {fareInfo.breakdown}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* High-Contrast Charcoal Boarding Pass */}
                {(() => {
                  const activeTiming = getRouteTimingSummary(activeRoute);
                  const fareInfo = getFareSummaryDetails(activeRoute.fare, recoveryMode);
                  const freqText = leg1 ? getSegmentFrequencyLabel(leg1) : null;
                  return (
                    <div className="mobile-boarding-pass">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#2DD4BF' }}>
                          {recoveryMode ? 'RECOVERY BUS' : 'BOARD BUS'} · {legTier.label.toUpperCase()}
                        </span>
                        <span className="font-mono-code" style={{ borderRadius: 6, background: 'rgba(255,255,255,0.14)', color: '#FBBF24', padding: '2px 8px', fontSize: 10.5, fontWeight: 700 }}>
                          {fareInfo.headline}
                        </span>
                      </div>

                      <div style={{ marginTop: 6, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                        <div className="font-mono-code" style={{ fontSize: 25, fontWeight: 700, color: legTier.tone === 'cobalt' ? '#93C5FD' : '#FFFFFF' }}>
                          {primaryBus}
                        </div>
                        {activeTiming.departureTime && activeTiming.arrivalTime && (
                          <div className="font-mono-code" style={{ fontSize: 11, color: '#2DD4BF' }}>
                            {activeTiming.departureTime} → {activeTiming.arrivalTime}
                          </div>
                        )}
                      </div>

                      <div style={{ marginTop: 6, fontSize: 11, color: 'rgba(255,255,255,0.82)', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        <span>{activeTiming.rideMinutes}m ride</span>
                        {activeRoute.transfer_count > 0 && <span>· {activeTiming.transferWaitMinutes}m xfer wait</span>}
                        <span>· {activeTiming.scheduledDurationMinutes}m trip</span>
                        {activeTiming.preBoardWaitMinutes > 0 && (
                          <span>(excl. {activeTiming.preBoardWaitMinutes}m wait before boarding)</span>
                        )}
                      </div>

                      {freqText && (
                        <div className="font-mono-code" style={{ marginTop: 4, fontSize: 10, color: 'rgba(255,255,255,0.7)' }}>
                          {freqText}
                        </div>
                      )}

                      {fareInfo.breakdown && (
                        <div className="font-mono-code" style={{ marginTop: 5, fontSize: 10.5, color: '#FDE68A' }}>
                          {fareInfo.breakdown}
                        </div>
                      )}

                      <div style={{ marginTop: 10, borderRadius: 11, background: 'rgba(255,255,255,0.1)', padding: '8px 11px' }}>
                        <div className="font-mono-code" style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.65)' }}>
                          BOARDING STOP {leg1?.boarding_stop?.stop_code ? `(#${leg1.boarding_stop.stop_code})` : ''}
                        </div>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: '#FFFFFF', marginTop: 2 }}>
                          {leg1?.boarding_stop?.stop_name || origin}
                        </div>
                        {leg1?.headsign && (
                          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.75)', marginTop: 2 }}>
                            Towards {leg1.headsign}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {showMapPreview && (
                  <div className="tactile-card" style={{ overflow: 'hidden' }}>
                    <RouteMapPreview
                      compact
                      language={language}
                      route={activeRoute}
                      geometry={routeGeometry}
                      geometryStatus={geometryStatus}
                      activeJourney={activeJourney}
                      journeyCompleted={journeyCompleted}
                      stopIndex={stopIndex}
                      isAnimating={isAnimating}
                      getSimulationSnapshot={getSimulationSnapshot}
                      subscribeSimulation={subscribeSimulation}
                      onStartJourney={onStartJourney}
                      onAdvanceStop={onAdvanceStop}
                      onEnterRecovery={onEnterRecovery}
                      onRunRecoveryStop={(st) => {
                        onRunRecoveryStop(st);
                        onChangeMobileTab('recovery');
                      }}
                      isSpeaking={speaking}
                      onSpeakGuide={onSpeakGuide}
                      onStopSpeaking={onStopSpeaking}
                      onOpenExpanded={onOpenExpandedMap}
                      expandButtonRef={expandButtonRef}
                    />
                  </div>
                )}

                {nearbyAlternatives.length > 0 && (
                  <div className="ambiguity-panel" style={{ borderColor: 'rgba(15,118,110,0.35)', background: '#F0FDFA' }}>
                    <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                      OPPOSITE-PLATFORM / WALKABLE OPTIONS
                    </div>
                    <div className="candidate-list">
                      {nearbyAlternatives.map((alt, idx) => (
                        <button
                          key={`${alt.alt_origin_stop.stop_id}-${alt.alt_destination_stop.stop_id}-${idx}`}
                          type="button"
                          className="candidate-card"
                          style={{ borderColor: 'rgba(15,118,110,0.25)' }}
                          onClick={() => onSelectNearbyAlternative?.(alt)}
                        >
                          <strong>{alt.note}</strong>
                          <small>
                            {alt.walk_verified ? 'Verified walk · ' : ''}
                            {alt.best_transfer_count === 0 ? 'Direct' : `${alt.best_transfer_count} transfer`} · {alt.best_route_label}
                            {alt.best_arrival_time ? ` · Arr ${formatDisplayTime(alt.best_arrival_time)}` : ''}
                            {alt.best_fare_display ? ` · ${alt.best_fare_display}` : ''}
                            {alt.total_walk_meters > 0 ? ` · ${formatApproximateWalk(alt.total_walk_meters)}` : ''}
                          </small>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Compact Vertical Route Spine */}
                <div className="tactile-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {activeRoute.segments.map((seg, sIdx) => {
                    const xfer =
                      sIdx > 0
                        ? activeRoute.transfers?.[sIdx - 1] ?? (sIdx === 1 ? activeRoute.transfer_details ?? undefined : undefined)
                        : undefined;
                    const xferLabel = xfer
                      ? xfer.from_stop_name === xfer.to_stop_name
                        ? xfer.from_stop_name
                        : `${xfer.from_stop_name} -> ${xfer.to_stop_name}`
                      : activeRoute.transfer_stop;
                    return (
                    <div key={`${seg.line_id}-${sIdx}`} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {sIdx > 0 && xferLabel && (
                        <div style={{ borderRadius: 10, border: '1px solid rgba(217,119,6,0.45)', background: '#FFFBEB', padding: 10 }}>
                          <div className="font-mono-code" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 700, color: '#B45309' }}>
                            <Footprints size={14} />
                            <span>CHANGE BUS{activeRoute.segments.length > 2 ? ` ${sIdx}` : ''} AT {xferLabel}</span>
                          </div>
                          {sIdx === 1 && getTransferFareBreakdown(activeRoute.fare) && (
                            <div style={{ fontSize: 11, color: '#4A5056', marginTop: 3 }}>
                              {getTransferFareBreakdown(activeRoute.fare)}
                            </div>
                          )}
                        </div>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ width: 9, height: 9, borderRadius: '50%', background: sIdx === 0 ? '#0F766E' : '#D97706' }} />
                          <strong>{seg.boarding_stop?.stop_name || seg.stops[0]}</strong>
                        </div>
                        <span className="font-mono-code" style={{ fontSize: 11, color: '#E05A2B', fontWeight: 700 }}>
                          {seg.route_short_name || seg.line_name}
                        </span>
                      </div>

                      <div style={{ marginLeft: 4, borderLeft: '2px dashed #D8D3C8', paddingLeft: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {seg.stops.slice(1, -1).map((st, idx) => (
                          <div key={`${st}-${idx}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5, color: '#4A5056' }}>
                            <span>• {st}</span>
                            <button
                              type="button"
                              onClick={() => {
                                onRunRecoveryStop(st);
                                onChangeMobileTab('recovery');
                              }}
                              className="font-mono-code"
                              style={{ border: 0, background: 'transparent', color: '#D97706', fontSize: 10.5, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', flexShrink: 0 }}
                            >
                              Missed?
                            </button>
                          </div>
                        ))}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                        <MapPin size={14} color="#E05A2B" />
                        <strong>{seg.alighting_stop?.stop_name || seg.stops[seg.stops.length - 1]}</strong>
                      </div>
                    </div>
                  );
                  })}

                  {/* Walkthrough Controls */}
                  <div style={{ borderTop: '1px solid #E6E2D8', paddingTop: 11 }}>
                    {!activeJourney ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {journeyCompleted && (
                          <div style={{ borderRadius: 9, border: '1px solid rgba(15,118,110,0.35)', background: '#F0FDFA', padding: '7px 10px', fontSize: 11.5, color: '#0F766E', fontWeight: 700 }}>
                            Arrived at {activeRoute.stops[activeRoute.stops.length - 1]} · Stop {activeRoute.stops.length} of {activeRoute.stops.length}
                          </div>
                        )}
                        <button type="button" className="cta-terracotta" onClick={onStartJourney} style={{ width: '100%', padding: '10px 14px', fontSize: 12.5 }}>
                          <Play size={14} fill="currentColor" />
                          <span>Start demo journey</span>
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#4A5056' }}>
                          <span>Journey simulation: <strong>{activeRoute.stops[stopIndex]}</strong></span>
                          <span className="font-mono-code">Stop {stopIndex + 1} of {activeRoute.stops.length}</span>
                        </div>
                        <button type="button" className="cta-terracotta" onClick={onAdvanceStop} aria-busy={isAnimating} style={{ width: '100%', padding: '10px 14px', fontSize: 12.5 }}>
                          <span>Simulate next stop</span>
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : nearbyAlternatives.length > 0 ? (
              <div className="ambiguity-panel" style={{ borderColor: 'rgba(15,118,110,0.35)', background: '#F0FDFA' }}>
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                  NEARBY SERVED PLATFORMS & WALKABLE STOPS
                </div>
                <div className="candidate-list">
                  {nearbyAlternatives.map((alt, idx) => (
                    <button
                      key={`${alt.alt_origin_stop.stop_id}-${alt.alt_destination_stop.stop_id}-${idx}`}
                      type="button"
                      className="candidate-card"
                      style={{ borderColor: 'rgba(15,118,110,0.25)' }}
                      onClick={() => onSelectNearbyAlternative?.(alt)}
                    >
                      <strong>{alt.note}</strong>
                      <small>
                        {alt.best_transfer_count === 0 ? 'Direct' : `${alt.best_transfer_count} transfer`} · {alt.best_route_label}
                        {alt.best_fare_display ? ` · ${alt.best_fare_display}` : ''}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="tactile-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                  MOBILE TRANSIT PASS
                </div>
                <h3 className="font-display" style={{ margin: 0, fontSize: 17 }}>
                  Tap Speak below or select your stops above
                </h3>
                <p style={{ margin: 0, fontSize: 12.5, color: '#4A5056', lineHeight: 1.5 }}>
                  Supports English, Hindi, and Kannada voice queries across all BMTC GTFS stops and fares.
                </p>
              </div>
            )}
          </>
        )}

        {/* TAB 2: VOICE */}
        {mobileTab === 'voice' && (
          <div className="obsidian-deck" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="font-mono-code" style={{ fontSize: 10.5, fontWeight: 700, color: '#2DD4BF' }}>
                {listening ? `LISTENING (${language})` : `VOICE READY (${language})`}
              </span>
              <button
                type="button"
                onClick={onToggleVoiceEnabled}
                style={{
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'rgba(255,255,255,0.08)',
                  color: voiceEnabled ? '#2DD4BF' : '#9CA3AF',
                  borderRadius: 8,
                  padding: '4px 9px',
                  fontSize: 11,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer',
                }}
              >
                {voiceEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                <span>{voiceEnabled ? 'Voice on' : 'Voice off'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onMicClick}
              className="cta-terracotta"
              style={{ width: '100%', padding: '12px 14px', fontSize: 13 }}
            >
              {listening ? <MicOff size={16} /> : <Mic size={16} />}
              <span>{listening ? 'Stop listening' : strings.tapToSpeak}</span>
            </button>

            {spokenScript && (
              <div style={{ borderRadius: 11, background: 'rgba(255,255,255,0.08)', padding: 11 }}>
                <div className="font-mono-code" style={{ fontSize: 9.5, color: '#2DD4BF', fontWeight: 700 }}>
                  SPOKEN ROUTE SUMMARY
                </div>
                <p style={{ margin: '5px 0 0', fontSize: 12.5, lineHeight: 1.5, color: '#FFFFFF' }}>
                  “{spokenScript}”
                </p>
              </div>
            )}

            <div>
              <div className="font-mono-code" style={{ fontSize: 10, color: 'rgba(255,255,255,0.6)', marginBottom: 7 }}>
                DEMO UTTERANCE SHORTCUTS (TESTS LIVE API)
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {DEMO_VOICE_SHORTCUTS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onRunShortcut(sc)}
                    style={{
                      border: '1px solid rgba(255,255,255,0.14)',
                      background: 'rgba(255,255,255,0.06)',
                      borderRadius: 10,
                      padding: '9px 11px',
                      textAlign: 'left',
                      color: '#FFFFFF',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#FBBF24' }}>“{sc.text[language]}”</div>
                    <div className="font-mono-code" style={{ fontSize: 10, color: 'rgba(255,255,255,0.58)', marginTop: 2 }}>{sc.hint}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: MISSED-STOP RECOVERY */}
        {mobileTab === 'recovery' && (
          <div className="amber-recovery-panel" style={{ borderRadius: 16, border: '2px solid #D97706' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={18} color="#D97706" />
                <strong className="font-display" style={{ fontSize: 15.5 }}>{strings.missedStopActiveTitle}</strong>
              </div>
              {recoveryMode && (
                <button
                  type="button"
                  onClick={onExitRecovery}
                  style={{ border: '1px solid rgba(217,119,6,0.4)', background: '#FFFFFF', borderRadius: 7, padding: '4px 8px', fontSize: 11, fontWeight: 600, color: '#92400E', cursor: 'pointer' }}
                >
                  Exit
                </button>
              )}
            </div>

            <div style={{ borderRadius: 10, background: '#FFFFFF', padding: '9px 11px', fontSize: 12 }}>
              <div className="font-mono-code" style={{ fontSize: 9.5, fontWeight: 700, color: '#B45309' }}>DESTINATION LOCKED</div>
              <strong>{destination || 'Enter destination above first'}</strong>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={onMicClick}
                style={{
                  flex: 1,
                  borderRadius: 10,
                  border: 0,
                  background: '#14171A',
                  color: '#FFFFFF',
                  padding: '10px 12px',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <Mic size={14} color="#E05A2B" /> Speak Stop
              </button>
              <button
                type="button"
                disabled={loading || (!origin.trim() && !originStopId) || !destination.trim()}
                onClick={() => onRunRecoveryStop()}
                className="cta-terracotta"
                style={{ flex: 1, padding: '10px 12px', fontSize: 12 }}
              >
                <span>Find recovery</span>
                <ArrowRight size={13} />
              </button>
            </div>

            {routes.length > 0 && activeRoute && recoveryMode && (
              <div style={{ borderRadius: 11, background: '#FFFFFF', padding: 11, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                  RECOVERY BUS READY · {getFareHeadline(activeRoute.fare, true)}
                </div>
                <strong style={{ fontSize: 14 }}>
                  {activeRoute.label} from {origin} → {destination}
                </strong>
                <div style={{ color: '#4A5056' }}>{activeRoute.stop_count} remaining stops</div>
              </div>
            )}
          </div>
        )}

        {notice && (
          <p style={{ margin: '4px 0 0', display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 10.5, color: '#787F87', lineHeight: 1.4 }}>
            <ShieldCheck size={13} color="#0F766E" style={{ flexShrink: 0 }} />
            <span>{notice}</span>
          </p>
        )}
      </div>

      {/* Persistent Bottom Thumb-Zone Dock */}
      <nav aria-label="Mobile quick actions" className="mobile-thumb-dock">
        <button
          type="button"
          onClick={() => onChangeMobileTab('pass')}
          className={mobileTab === 'pass' ? 'dock-tab-btn active' : 'dock-tab-btn'}
        >
          <Bus size={17} />
          <span>Route Pass</span>
        </button>

        <button
          type="button"
          onClick={onMicClick}
          className={`dock-mic-orb ${listening ? 'listening' : speaking ? 'speaking' : ''}`}
          aria-label={listening ? 'Stop listening' : 'Start voice input'}
        >
          {listening ? <MicOff size={21} /> : <Mic size={21} />}
          <span className="font-mono-code" style={{ fontSize: 8.5, fontWeight: 700 }}>
            {listening ? 'STOP' : 'SPEAK'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (!recoveryMode) onEnterRecovery();
            onChangeMobileTab('recovery');
          }}
          className={mobileTab === 'recovery' ? 'dock-tab-btn amber active' : 'dock-tab-btn amber'}
        >
          <AlertTriangle size={17} />
          <span>Missed Stop</span>
        </button>

        <button
          type="button"
          onClick={() => (speaking ? onStopSpeaking() : onSpeakGuide())}
          className="dock-tab-btn"
          style={{ color: '#2DD4BF' }}
        >
          <Volume2 size={17} />
          <span>{speaking ? 'Stop' : 'Hear Guide'}</span>
        </button>
      </nav>
    </div>
  );
};
