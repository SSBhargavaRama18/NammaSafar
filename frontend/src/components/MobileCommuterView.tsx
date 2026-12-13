import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Bus,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  Clock,
  Footprints,
  Info,
  LocateFixed,
  MapPin,
  Mic,
  MicOff,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Ticket,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ActiveShareSession,
  AttractionItem,
  DEMO_VOICE_SHORTCUTS,
  getLanguageConfig,
  GpsAlertBanner,
  HealthResponse,
  LANGS,
  Language,
  LastBusWarning,
  NearbyAlternative,
  RouteGeometryResponse,
  RouteOption,
  ShareDurationMinutes,
  SimulationSnapshot,
  StopCandidate,
  TrackingMode,
  UserLocationPoint,
  ViaStopInput,
  VoiceDemoShortcut,
  VoiceState,
} from '../types/transit';
import { ConductorTicketContext } from './ConductorTicketModal';
import { AttractionTripPreview, ExploreNearbyPanel } from './ExploreNearbyPanel';
import { GeometryLoadStatus, RouteMapPreview } from './RouteJourneyMap';
import { ShareJourneyControl } from './ShareJourneyControl';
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
  isRouteAcOrVajra,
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
  onUseNowTime?: () => void;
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
  listeningTarget?: 'full' | 'origin' | 'destination' | 'via';
  listeningViaIdx?: number | null;
  speaking: boolean;
  voiceEnabled: boolean;
  onToggleVoiceEnabled: () => void;
  spokenScript: string;
  onMicClick: () => void;
  onRepeatDestinationMic?: () => void;
  onSpeakGuide: () => void;
  onStopSpeaking: () => void;
  onRunShortcut: (sc: VoiceDemoShortcut) => void;
  trackingMode?: TrackingMode;
  onChangeTrackingMode?: (mode: TrackingMode) => void;
  gpsStatusText?: string;
  gpsError?: string;
  gpsAlert?: GpsAlertBanner | null;
  onTriggerOvershootRecovery?: (stopName: string) => void;
  userLocation?: UserLocationPoint | null;
  viaStops?: ViaStopInput[];
  viaFocusedIdx?: number | null;
  viaSuggestions?: Record<number, StopCandidate[]>;
  ambiguousVia?: Record<number, StopCandidate[]>;
  onAddViaStop?: () => void;
  onRemoveViaStop?: (idx: number) => void;
  onViaStopChange?: (idx: number, val: string) => void;
  onViaStayChange?: (idx: number, mins: number) => void;
  onViaFocus?: (idx: number | null) => void;
  onPickViaSuggestion?: (idx: number, s: StopCandidate) => void;
  onPickAmbiguousVia?: (idx: number, s: StopCandidate) => void;
  onSpeakViaStop?: (idx?: number | null) => void;
  lastBusWarning?: LastBusWarning | null;
  onApplySafeLeaveBy?: (hhmm: string) => void;
  onOpenConductorCard?: (ctx: ConductorTicketContext) => void;
  dictationText?: string;
  onDictationChange?: (val: string) => void;
  onDictationSubmit?: (overrideText?: string) => void;
  dictationInputRef?: React.RefObject<HTMLInputElement>;
  speechConfirm?: {
    source: 'mic' | 'dictation';
    origin: string;
    viaStops: string[];
    destination: string;
    mode: 'plan' | 'recovery';
    promptText: string;
  } | null;
  onConfirmSpeechRoute?: () => void;
  onRepeatSpeechRoute?: () => void;
  onFlushSentenceField?: (val: string, field: 'origin' | 'destination') => void;
  highlightedAttraction?: AttractionItem | null;
  activeSpokenAttractionId?: string | null;
  attractionTripPreview?: AttractionTripPreview | null;
  onShowAttractionOnMap?: (attraction: AttractionItem) => void;
  onClearAttractionHighlight?: () => void;
  onHearAttraction?: (attraction: AttractionItem) => void;
  onPreviewAddAttraction?: (attraction: AttractionItem) => void;
  onConfirmAddAttraction?: () => void;
  onCancelAddAttraction?: () => void;
  activeShare?: ActiveShareSession | null;
  shareBusy?: boolean;
  shareError?: string;
  onStartShare?: (durationMinutes: ShareDurationMinutes) => Promise<ActiveShareSession | null>;
  onStopShare?: () => void;
  buildShareHref?: (session: ActiveShareSession) => string;
}

function getMobileRouteDirectionText(route: RouteOption): string {
  const directions = route.segments
    .map((seg) => {
      const bus = seg.route_short_name || seg.line_name;
      return seg.headsign ? `${bus} → ${seg.headsign}` : bus;
    })
    .filter(Boolean);
  if (directions.length === 0) return route.label;
  return directions.join(' · ');
}

function getMobileChangesLabel(route: RouteOption): string {
  if (route.transfer_count === 0) {
    return isRouteAcOrVajra(route) ? 'Direct · AC/Vajra' : 'Direct';
  }
  const changeWord = route.transfer_count === 1 ? '1 change' : `${route.transfer_count} changes`;
  return route.transfer_stop ? `${changeWord} · Via ${route.transfer_stop}` : changeWord;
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
  onUseNowTime,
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
  voiceState,
  listening,
  listeningTarget = 'full',
  listeningViaIdx = null,
  speaking,
  voiceEnabled,
  onToggleVoiceEnabled,
  spokenScript,
  onMicClick,
  onRepeatDestinationMic,
  onSpeakGuide,
  onStopSpeaking,
  onRunShortcut,
  trackingMode = 'simulated',
  onChangeTrackingMode,
  gpsStatusText = '',
  gpsError = '',
  gpsAlert = null,
  onTriggerOvershootRecovery,
  userLocation = null,
  viaStops = [],
  viaFocusedIdx = null,
  viaSuggestions = {},
  ambiguousVia = {},
  onAddViaStop,
  onRemoveViaStop,
  onViaStopChange,
  onViaStayChange,
  onViaFocus,
  onPickViaSuggestion,
  onPickAmbiguousVia,
  onSpeakViaStop,
  lastBusWarning = null,
  onApplySafeLeaveBy,
  onOpenConductorCard,
  highlightedAttraction = null,
  activeSpokenAttractionId = null,
  attractionTripPreview = null,
  onShowAttractionOnMap,
  onClearAttractionHighlight,
  onHearAttraction,
  onPreviewAddAttraction,
  onConfirmAddAttraction,
  onCancelAddAttraction,
  dictationText = '',
  onDictationChange,
  onDictationSubmit,
  dictationInputRef,
  speechConfirm = null,
  onConfirmSpeechRoute,
  onRepeatSpeechRoute,
  onFlushSentenceField,
  activeShare = null,
  shareBusy = false,
  shareError = '',
  onStartShare,
  onStopShare,
  buildShareHref,
}) => {
  const strings = getLanguageConfig(language);
  const activeRoute = routes[selectedRoute] || routes[0];
  const leg1 = activeRoute?.segments[0];
  const primaryBus = leg1?.route_short_name || leg1?.line_name || activeRoute?.label;
  const legTier = getServiceTierInfo(activeRoute?.fare?.legs[0]?.service_class, primaryBus);

  const [mobileSpineStopsOpen, setMobileSpineStopsOpen] = useState(false);
  const [viewportKeyboardShrunk, setViewportKeyboardShrunk] = useState(false);
  const originFieldRef = useRef<HTMLDivElement | null>(null);
  const destFieldRef = useRef<HTMLDivElement | null>(null);
  const ambiguityPanelRef = useRef<HTMLDivElement | null>(null);

  // Detect virtual keyboard height shrink via visualViewport when available.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return undefined;
    const vv = window.visualViewport;
    const onResize = () => {
      const shrunk = vv.height < window.innerHeight - 120;
      setViewportKeyboardShrunk(shrunk);
    };
    onResize();
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  // Collapse inline spine list when switching routes so controls remain easy to reach.
  useEffect(() => {
    setMobileSpineStopsOpen(false);
  }, [activeRoute?.id]);

  // Keep focused stop field + its dropdown clear inside the visible mobile viewport.
  useEffect(() => {
    const el = originFocused
      ? originFieldRef.current
      : destFocused
        ? destFieldRef.current
        : null;
    if (!el) return undefined;
    const timer = window.setTimeout(() => {
      el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [originFocused, destFocused]);

  // Bring the 409 ambiguous stop picker into view immediately when candidates load.
  useEffect(() => {
    if (ambiguousOrigin.length === 0 && ambiguousDest.length === 0) return;
    ambiguityPanelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [ambiguousOrigin.length, ambiguousDest.length]);

  const keyboardOpen = originFocused || destFocused || viewportKeyboardShrunk;

  const renderMobileVoiceStatusBanner = () => {
    if (!listening && voiceState !== 'parsing' && !speaking) return null;
    return (
      <div className="mobile-voice-live-card" role="status" aria-live="polite">
        <div className="mobile-voice-live-top">
          <span className="font-mono-code mobile-voice-pill">
            {listening
              ? listeningTarget === 'destination'
                ? 'LISTENING FOR DESTINATION'
                : strings.listening.toUpperCase()
              : voiceState === 'parsing'
                ? 'MATCHING STOPS…'
                : `SPEAKING (${language})`}
          </span>
          {listening ? (
            <button
              type="button"
              onClick={onMicClick}
              className="mobile-voice-stop-btn font-mono-code"
            >
              Stop mic
            </button>
          ) : speaking ? (
            <button
              type="button"
              onClick={onStopSpeaking}
              className="mobile-voice-stop-btn font-mono-code"
            >
              {strings.stopAudioBtn}
            </button>
          ) : null}
        </div>
        {listening && (
          <p className="mobile-wrap-text" style={{ margin: '6px 0 0', fontSize: 13, color: '#FFFFFF' }}>
            {strings.ask}
          </p>
        )}
      </div>
    );
  };

  const effectiveLastBusWarning = lastBusWarning || activeRoute?.last_bus_warning || null;

  const renderMobileSimulationControls = () => {
    if (!activeRoute) return null;
    return (
      <div className="mobile-sim-panel" data-testid="mobile-pass-sim-controls">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 8 }}>
          <span className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#4A5056' }}>
            {trackingMode === 'gps' ? 'LIVE DEVICE GPS' : 'TRACKING MODE'}
          </span>
          {onChangeTrackingMode && (
            <div className="lang-pill-switch" role="group" aria-label="Mobile tracking mode">
              <button
                type="button"
                onClick={() => onChangeTrackingMode('simulated')}
                className={trackingMode === 'simulated' ? 'lang-pill-btn active' : 'lang-pill-btn'}
                aria-pressed={trackingMode === 'simulated'}
                style={{ padding: '4px 8px', fontSize: 10.5 }}
              >
                Simulated
              </button>
              <button
                type="button"
                onClick={() => onChangeTrackingMode('gps')}
                className={trackingMode === 'gps' ? 'lang-pill-btn active' : 'lang-pill-btn'}
                aria-pressed={trackingMode === 'gps'}
                style={{ padding: '4px 8px', fontSize: 10.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <LocateFixed size={11} />
                <span>Live GPS</span>
              </button>
            </div>
          )}
        </div>

        {gpsAlert && (
          <div
            className="notice-banner"
            style={{
              marginBottom: 8,
              borderColor: gpsAlert.kind === 'overshoot' || gpsAlert.kind === 'off_route' ? '#D97706' : '#0F766E',
              background: gpsAlert.kind === 'overshoot' || gpsAlert.kind === 'off_route' ? '#FFFBEB' : '#F0FDFA',
              color: '#111315',
            }}
          >
            <AlertTriangle size={14} color={gpsAlert.kind === 'overshoot' || gpsAlert.kind === 'off_route' ? '#D97706' : '#0F766E'} style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text" style={{ flex: 1, fontSize: 11.5 }}>{gpsAlert.message}</span>
            {(gpsAlert.kind === 'overshoot' || gpsAlert.kind === 'off_route') && onTriggerOvershootRecovery && (
              <button
                type="button"
                onClick={() => {
                  onTriggerOvershootRecovery(gpsAlert.suggestedRecoveryStop || gpsAlert.stopName);
                  onChangeMobileTab('recovery');
                }}
                className="notice-action-btn"
              >
                Reroute
              </button>
            )}
          </div>
        )}

        {gpsError && (
          <div className="error-banner" style={{ marginBottom: 8, fontSize: 11.5 }}>
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text">{gpsError}</span>
          </div>
        )}

        {!activeJourney ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {journeyCompleted && (
              <div className="mobile-arrived-banner mobile-wrap-text">
                Arrived at {activeRoute.stops[activeRoute.stops.length - 1]} · Stop {activeRoute.stops.length} of{' '}
                {activeRoute.stops.length}
              </div>
            )}
            <div className="mobile-sim-btn-row">
              <button
                type="button"
                className="cta-terracotta mobile-touch-btn"
                onClick={onStartJourney}
                style={{ flex: '1 1 170px', fontSize: 13 }}
              >
                {trackingMode === 'gps' ? <LocateFixed size={14} /> : <Play size={14} fill="currentColor" />}
                <span>{trackingMode === 'gps' ? 'Start Live GPS' : 'Start demo journey'}</span>
              </button>
              <button
                type="button"
                onClick={() => (speaking ? onStopSpeaking() : onSpeakGuide())}
                className="mobile-outline-btn"
              >
                <Volume2 size={14} color="#0F766E" />
                <span>{speaking ? strings.stopAudioBtn : strings.speakInstructionsBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onEnterRecovery();
                  onChangeMobileTab('recovery');
                }}
                className="mobile-amber-btn"
              >
                <AlertTriangle size={14} />
                <span>I missed my stop</span>
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11.5, color: '#4A5056' }}>
              <span className="mobile-wrap-text">
                Current: <strong style={{ color: '#111315' }}>{activeRoute.stops[stopIndex]}</strong>
              </span>
              <span className="font-mono-code" style={{ flexShrink: 0, fontWeight: 700, color: '#0F766E' }}>
                Stop {stopIndex + 1} of {activeRoute.stops.length}
              </span>
            </div>
            {trackingMode === 'gps' && gpsStatusText && (
              <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10, color: '#0F766E' }}>
                {gpsStatusText}
              </div>
            )}
            {stopIndex + 1 < activeRoute.stops.length && (
              <div className="mobile-wrap-text" style={{ fontSize: 11.5, color: '#4A5056' }}>
                Next: <strong style={{ color: '#111315' }}>{activeRoute.stops[stopIndex + 1]}</strong>
              </div>
            )}
            <div className="mobile-sim-btn-row">
              {trackingMode === 'gps' ? (
                <button
                  type="button"
                  className="cta-terracotta mobile-touch-btn"
                  onClick={onStartJourney}
                  style={{ flex: '1 1 170px', fontSize: 13, background: '#14171A' }}
                >
                  <LocateFixed size={14} />
                  <span>Stop Live GPS</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="cta-terracotta mobile-touch-btn"
                  onClick={onAdvanceStop}
                  aria-busy={isAnimating}
                  style={{ flex: '1 1 170px', fontSize: 13 }}
                >
                  <span>Simulate next stop</span>
                  <ChevronRight size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={() => (speaking ? onStopSpeaking() : onSpeakGuide())}
                className="mobile-outline-btn"
              >
                <Volume2 size={14} color="#0F766E" />
                <span>{speaking ? strings.stopAudioBtn : strings.speakInstructionsBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onEnterRecovery();
                  onChangeMobileTab('recovery');
                }}
                className="mobile-amber-btn"
              >
                <AlertTriangle size={14} />
                <span>I missed my stop</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={keyboardOpen ? 'mobile-shell keyboard-open' : 'mobile-shell'}>
      {/* Compact Sticky Mobile Header */}
      <header className="mobile-sticky-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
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
                gap: 4,
                fontSize: 9.5,
                fontWeight: 700,
                color: '#0F766E',
                cursor: 'pointer',
              }}
            >
              <span className={gtfsHealth?.gtfs_ready ? 'status-dot-green' : 'status-dot-amber'} />
              <span>{gtfsHealth?.gtfs_ready ? 'GTFS READY' : gtfsHealth?.status === 'importing' ? 'IMPORTING' : 'CHECK GTFS'}</span>
              <Info size={10} />
            </button>
          </div>
        </div>

        <div className="lang-pill-switch mobile-lang-switch" role="group" aria-label="Choose language">
          {LANGS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeLanguage(item.id)}
              className={language === item.id ? 'lang-pill-btn active mobile-lang-btn' : 'lang-pill-btn mobile-lang-btn'}
              aria-label={`Set interface language ${item.native}`}
              aria-pressed={language === item.id}
            >
              {item.id === 'en-IN' ? 'EN' : item.native}
            </button>
          ))}
        </div>
      </header>

      {/* Manual Stop Entry & Quick Speak Header */}
      <div className="mobile-stop-bar">
        <div className="mobile-stopbar-head">
          <span className="font-mono-code mobile-wrap-text" style={{ fontSize: 10, fontWeight: 700, color: '#4A5056', letterSpacing: '0.04em' }}>
            {strings.orManualEntry}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              onClick={onMicClick}
              className={listening && listeningTarget !== 'destination' ? 'mobile-top-speak-btn listening' : 'mobile-top-speak-btn'}
              aria-label={listening ? 'Stop voice input' : 'Speak journey'}
            >
              {listening && listeningTarget !== 'destination' ? <MicOff size={13} /> : <Mic size={13} />}
              <span>{listening && listeningTarget !== 'destination' ? 'Stop' : 'Speak'}</span>
            </button>
            <button
              type="button"
              onClick={onReset}
              aria-label="Reset journey"
              className="mobile-reset-btn"
            >
              <RotateCcw size={14} color="#4A5056" />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {/* Origin / Current Stop */}
            <div ref={originFieldRef} className="autocomplete-field-wrap">
              <div className="mobile-input-well">
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: recoveryMode ? '#D97706' : '#0F766E', flexShrink: 0 }} />
                <input
                  id="mobile-origin-input"
                  className="mobile-stop-input"
                  value={origin}
                  onFocus={() => onOriginFocus(true)}
                  onBlur={() => window.setTimeout(() => onOriginFocus(false), 200)}
                  onChange={(e) => onOriginChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && origin.trim()) {
                      e.preventDefault();
                      onFlushSentenceField?.(origin, 'origin');
                    }
                  }}
                  placeholder={recoveryMode ? strings.currentStopLabel : strings.startingPoint}
                  aria-label={recoveryMode ? strings.currentStopLabel : strings.startingPoint}
                />
                {originStopId && <span className="selected-id-pill" style={{ fontSize: 9, padding: '2px 6px' }}>ID</span>}
                {origin && (
                  <button
                    type="button"
                    onClick={() => onOriginChange('')}
                    aria-label="Clear starting stop"
                    className="mobile-clear-btn"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {originFocused && !originStopId && originSuggestions.length > 0 && (
                <div className="suggestions-dropdown mobile-suggestions-dropdown" role="listbox" aria-label="Starting stop suggestions">
                  {originSuggestions.map((item) => (
                    <button
                      key={item.stop_id}
                      type="button"
                      className="suggestion-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPickOriginSuggestion(item)}
                    >
                      <strong className="mobile-wrap-text">{item.stop_name}{item.kannada_name && <em> ({item.kannada_name})</em>}</strong>
                      <small className="mobile-wrap-text">{formatStopMeta(item) || item.stop_id}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Intermediate Via Stops (max 3) */}
            {!recoveryMode && viaStops.map((via, vIdx) => {
              const vSuggs = viaSuggestions[vIdx] || [];
              return (
                <div key={`mobile-via-${vIdx}`} className="autocomplete-field-wrap">
                  <div className="mobile-input-well" style={{ borderColor: 'rgba(124,58,237,0.4)', gap: 6 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#7C3AED', flexShrink: 0 }} />
                    <input
                      id={`mobile-via-input-${vIdx}`}
                      className="mobile-stop-input"
                      value={via.stop}
                      onFocus={() => onViaFocus?.(vIdx)}
                      onBlur={() => window.setTimeout(() => onViaFocus?.(null), 200)}
                      onChange={(e) => onViaStopChange?.(vIdx, e.target.value)}
                      placeholder={`Via stop ${vIdx + 1}`}
                      aria-label={`Via stop ${vIdx + 1}`}
                    />
                    <select
                      aria-label={`Stay duration at via stop ${vIdx + 1}`}
                      value={[30, 60, 120].includes(via.stay_minutes) ? String(via.stay_minutes) : 'custom'}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== 'custom') onViaStayChange?.(vIdx, Number(val));
                      }}
                      className="font-mono-code"
                      style={{
                        border: '1px solid #D8D3C8',
                        borderRadius: 7,
                        background: '#FAF8F4',
                        padding: '3px 5px',
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: '#5B21B6',
                        flexShrink: 0,
                      }}
                    >
                      <option value="30">30m</option>
                      <option value="60">1h</option>
                      <option value="120">2h</option>
                      <option value="custom">{via.stay_minutes}m</option>
                    </select>
                    <input
                      type="number"
                      min={5}
                      max={720}
                      step={5}
                      value={via.stay_minutes}
                      onChange={(e) => onViaStayChange?.(vIdx, Math.max(0, Math.min(720, Number(e.target.value) || 0)))}
                      aria-label={`Custom stay minutes for via stop ${vIdx + 1}`}
                      className="font-mono-code"
                      style={{
                        width: 44,
                        border: '1px solid #D8D3C8',
                        borderRadius: 7,
                        padding: '3px 4px',
                        fontSize: 10.5,
                        textAlign: 'center',
                        flexShrink: 0,
                      }}
                    />
                    {onSpeakViaStop && (
                      <button
                        type="button"
                        onClick={() => onSpeakViaStop(vIdx)}
                        aria-label={`Speak via stop ${vIdx + 1}`}
                        className={listening && listeningTarget === 'via' && listeningViaIdx === vIdx ? 'mobile-dest-mic-btn listening' : 'mobile-dest-mic-btn'}
                        style={{ color: listening && listeningTarget === 'via' && listeningViaIdx === vIdx ? '#FFFFFF' : '#7C3AED' }}
                      >
                        <Mic size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveViaStop?.(vIdx)}
                      aria-label={`Remove via stop ${vIdx + 1}`}
                      className="mobile-clear-btn"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  {viaFocusedIdx === vIdx && !via.stop_id && vSuggs.length > 0 && (
                    <div className="suggestions-dropdown mobile-suggestions-dropdown" role="listbox" aria-label={`Via stop ${vIdx + 1} suggestions`}>
                      {vSuggs.map((item) => (
                        <button
                          key={item.stop_id}
                          type="button"
                          className="suggestion-item"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onPickViaSuggestion?.(vIdx, item)}
                        >
                          <strong className="mobile-wrap-text">{item.stop_name}{item.kannada_name && <em> ({item.kannada_name})</em>}</strong>
                          <small className="mobile-wrap-text">{formatStopMeta(item) || item.stop_id}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {!recoveryMode && viaStops.length < 3 && onAddViaStop && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  onClick={onAddViaStop}
                  className="font-mono-code"
                  style={{
                    border: 0,
                    background: 'transparent',
                    padding: '2px 4px',
                    color: '#0F766E',
                    fontSize: 11,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    cursor: 'pointer',
                  }}
                >
                  <Plus size={12} />
                  <span>Add via stop</span>
                </button>
                {onSpeakViaStop && (
                  <button
                    type="button"
                    onClick={() => onSpeakViaStop(null)}
                    aria-label="Add via stop by voice"
                    className="font-mono-code"
                    style={{
                      border: '1px solid rgba(124,58,237,0.35)',
                      background: listening && listeningTarget === 'via' && listeningViaIdx === null ? '#7C3AED' : '#F5F3FF',
                      color: listening && listeningTarget === 'via' && listeningViaIdx === null ? '#FFFFFF' : '#5B21B6',
                      borderRadius: 999,
                      padding: '2px 8px',
                      fontSize: 10.5,
                      fontWeight: 700,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <Mic size={11} />
                    <span>{listening && listeningTarget === 'via' && listeningViaIdx === null ? 'Listening…' : 'Speak via'}</span>
                  </button>
                )}
              </div>
            )}

            {/* Destination */}
            <div ref={destFieldRef} className="autocomplete-field-wrap">
              <div className="mobile-input-well dest">
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#E05A2B', flexShrink: 0 }} />
                <input
                  id="mobile-dest-input"
                  className="mobile-stop-input"
                  value={destination}
                  onFocus={() => onDestFocus(true)}
                  onBlur={() => window.setTimeout(() => onDestFocus(false), 200)}
                  onChange={(e) => onDestChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && destination.trim()) {
                      e.preventDefault();
                      onFlushSentenceField?.(destination, 'destination');
                    }
                  }}
                  placeholder={strings.destinationPoint}
                  aria-label={strings.destinationPoint}
                />
                {destinationStopId && <span className="selected-id-pill" style={{ fontSize: 9, padding: '2px 6px' }}>ID</span>}
                {destination && (
                  <button
                    type="button"
                    onClick={() => onDestChange('')}
                    aria-label="Clear destination stop"
                    className="mobile-clear-btn"
                  >
                    <X size={14} />
                  </button>
                )}
                {onRepeatDestinationMic && (
                  <button
                    type="button"
                    onClick={onRepeatDestinationMic}
                    aria-label="Speak destination only"
                    className={listening && listeningTarget === 'destination' ? 'mobile-dest-mic-btn listening' : 'mobile-dest-mic-btn'}
                  >
                    <Mic size={15} />
                  </button>
                )}
              </div>

              {destFocused && !destinationStopId && destSuggestions.length > 0 && (
                <div className="suggestions-dropdown mobile-suggestions-dropdown" role="listbox" aria-label="Destination stop suggestions">
                  {destSuggestions.map((item) => (
                    <button
                      key={item.stop_id}
                      type="button"
                      className="suggestion-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPickDestSuggestion(item)}
                    >
                      <strong className="mobile-wrap-text">{item.stop_name}{item.kannada_name && <em> ({item.kannada_name})</em>}</strong>
                      <small className="mobile-wrap-text">{formatStopMeta(item) || item.stop_id}</small>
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
            className="mobile-swap-btn"
          >
            <ArrowUpDown size={17} color="#E05A2B" />
          </button>
        </div>

        {/* Compact External Dictation (Wispr Flow / Voice Keyboard) */}
        {onDictationChange && onDictationSubmit && (
          <div className="mobile-input-well" style={{ marginTop: 8, borderColor: 'rgba(15, 118, 110, 0.3)', background: '#F8FFFE' }}>
            <Sparkles size={13} color="#0F766E" style={{ flexShrink: 0 }} />
            <input
              ref={dictationInputRef}
              type="text"
              className="mobile-stop-input"
              value={dictationText}
              onChange={(e) => onDictationChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && dictationText.trim()) {
                  e.preventDefault();
                  onDictationSubmit(dictationText);
                }
              }}
              placeholder={
                language === 'hi-IN'
                  ? 'Wispr Flow या पूरा वाक्य बोलें/लिखें...'
                  : language === 'kn-IN'
                    ? 'Wispr Flow ಅಥವಾ ಪೂರ್ಣ ವಾಕ್ಯ ನಮೂದಿಸಿ...'
                    : 'Wispr Flow: dictate full trip sentence...'
              }
              aria-label="Dictate with Wispr Flow or type a full trip sentence"
            />
            {dictationText.trim() && (
              <button
                type="button"
                onClick={() => onDictationSubmit(dictationText)}
                className="notice-action-btn"
                style={{ background: '#0F766E', marginLeft: 0, padding: '4px 9px' }}
              >
                {language === 'hi-IN' ? 'समझें' : language === 'kn-IN' ? 'ಸರಿ' : 'Parse'}
              </button>
            )}
          </div>
        )}

        {/* Date & Departure Time Row + Full-Width Primary Search CTA */}
        <div className="mobile-datetime-grid">
          <div className="mobile-date-well">
            <label htmlFor="mobile-service-date" className="font-mono-code mobile-well-label">
              <Calendar size={11} color="#E05A2B" />
              <span>{strings.serviceDateLabel}</span>
            </label>
            <input
              id="mobile-service-date"
              type="date"
              value={serviceDate}
              onChange={(e) => onServiceDateChange(e.target.value)}
              aria-label="Mobile service date"
              className="mobile-date-input font-mono-code"
            />
          </div>

          <div className="mobile-date-well">
            <div className="mobile-well-label-row">
              <label htmlFor="mobile-departure-time" className="font-mono-code mobile-well-label">
                <Clock size={11} color="#0F766E" />
                <span>DEPART AFTER</span>
              </label>
              {onUseNowTime && (
                <button
                  type="button"
                  onClick={onUseNowTime}
                  className="font-mono-code mobile-now-btn"
                >
                  Now
                </button>
              )}
            </div>
            <input
              id="mobile-departure-time"
              type="time"
              value={departureTime}
              onChange={(e) => onDepartureTimeChange(e.target.value)}
              aria-label="Mobile depart at or after time"
              className="mobile-date-input font-mono-code"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={loading || (!origin.trim() && !originStopId) || (!destination.trim() && !destinationStopId)}
          onClick={onFindRoute}
          className="cta-terracotta mobile-find-btn"
        >
          <span>{loading ? 'Finding routes…' : recoveryMode ? strings.findRecoveryCta : strings.findRouteCta}</span>
          <ArrowRight size={16} />
        </button>
      </div>

      {/* Inline Feedback: Live Voice / Transcript / Confirm / Error / Ambiguity */}
      <div className="mobile-body">
        {renderMobileVoiceStatusBanner()}

        {transcript && (
          <div style={{ borderRadius: 11, border: '1px solid #E6E2D8', background: '#FFFFFF', padding: '9px 12px' }}>
            <span className="font-mono-code" style={{ fontSize: 9.5, fontWeight: 700, color: '#0F766E' }}>YOU SAID</span>
            <p className="mobile-wrap-text" style={{ margin: '3px 0 0', fontSize: 13, fontWeight: 600 }}>“{transcript}”</p>
          </div>
        )}

        {speechConfirm && onConfirmSpeechRoute && onRepeatSpeechRoute && (
          <div
            className="notice-banner"
            data-testid="mobile-post-speech-confirm-bar"
            style={{
              flexDirection: 'column',
              alignItems: 'stretch',
              gap: 8,
              borderColor: '#0F766E',
              background: '#F0FDFA',
              color: '#111315',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5, fontSize: 12 }}>
              {speechConfirm.origin && (
                <span className="selected-id-pill" style={{ background: '#FFFFFF', border: '1px solid rgba(15,118,110,0.3)', color: '#0F766E' }}>
                  {language === 'hi-IN' ? 'शुरू:' : language === 'kn-IN' ? 'ಪ್ರಾರಂಭ:' : 'From:'} {speechConfirm.origin}
                </span>
              )}
              {speechConfirm.viaStops.map((vName, vIdx) => (
                <React.Fragment key={`${vName}-${vIdx}`}>
                  <ArrowRight size={11} color="#7C3AED" />
                  <span className="selected-id-pill" style={{ background: '#F5F3FF', border: '1px solid rgba(124,58,237,0.3)', color: '#5B21B6' }}>
                    {language === 'hi-IN' ? 'वाया:' : language === 'kn-IN' ? 'ಮೂಲಕ:' : 'Via:'} {vName}
                  </span>
                </React.Fragment>
              ))}
              <ArrowRight size={11} color="#E05A2B" />
              <span className="selected-id-pill" style={{ background: '#FFF7ED', border: '1px solid rgba(224,90,43,0.35)', color: '#C2410C' }}>
                {language === 'hi-IN' ? 'मंज़िल:' : language === 'kn-IN' ? 'ಗಮ್ಯ:' : 'To:'} {speechConfirm.destination}
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 7 }}>
              <span className="mobile-wrap-text" style={{ fontSize: 12, fontWeight: 700, color: '#0F766E' }}>
                {speechConfirm.promptText}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                <button
                  type="button"
                  onClick={onRepeatSpeechRoute}
                  className="notice-action-btn"
                  style={{ background: '#FFFFFF', color: '#111315', border: '1px solid #D8D3C8', marginLeft: 0 }}
                >
                  {language === 'hi-IN' ? 'फिर से बोलें' : language === 'kn-IN' ? 'ಮತ್ತೆ ಹೇಳಿ' : 'Repeat Again'}
                </button>
                <button
                  type="button"
                  onClick={onConfirmSpeechRoute}
                  className="notice-action-btn"
                  style={{ marginLeft: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <CheckCircle2 size={12} />
                  <span>{language === 'hi-IN' ? 'सही है · बस खोजें' : language === 'kn-IN' ? 'ಸರಿ · ಬಸ್ ಹುಡುಕಿ' : 'Correct · Find Bus'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmText && !speechConfirm && (
          <div className="notice-banner">
            <CircleHelp size={15} style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text" style={{ flex: 1 }}>{confirmText}</span>
            {hindiChoicePrompt && onChooseHeardStop && onSwitchToRrNagar && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, width: '100%', marginTop: 4 }}>
                <button
                  type="button"
                  onClick={onChooseHeardStop}
                  className="notice-action-btn mobile-choice-chip"
                  style={{ background: '#4A5056', marginLeft: 0 }}
                >
                  {hindiChoicePrompt.heardLabel}
                </button>
                <button
                  type="button"
                  onClick={onSwitchToRrNagar}
                  className="notice-action-btn mobile-choice-chip"
                  style={{ marginLeft: 0 }}
                >
                  {hindiChoicePrompt.rrLabel}
                </button>
                {onRepeatDestinationMic && origin.trim() && (
                  <button
                    type="button"
                    onClick={onRepeatDestinationMic}
                    className="notice-action-btn mobile-choice-chip"
                    style={{ background: '#0F766E', marginLeft: 0 }}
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
            <Volume2 size={15} style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text" style={{ flex: 1 }}>{voiceBackendNote}</span>
            {onRetrySpeech && (
              <button type="button" onClick={onRetrySpeech} className="notice-action-btn" style={{ background: '#0F766E' }}>
                {language === 'kn-IN' ? 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ' : 'Retry'}
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="error-banner" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text" style={{ flex: 1 }}>{error}</span>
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

        {(ambiguousOrigin.length > 0 || ambiguousDest.length > 0 || Object.keys(ambiguousVia).length > 0) && (
          <div ref={ambiguityPanelRef} className="ambiguity-panel mobile-ambiguity-panel">
            {ambiguousOrigin.length > 0 && (
              <div className="ambiguity-group">
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#92400E' }}>
                  CHOOSE EXACT {recoveryMode ? 'CURRENT' : 'BOARDING'} STOP
                </div>
                <div className="candidate-list">
                  {ambiguousOrigin.map((cand) => (
                    <button key={cand.stop_id} type="button" className="candidate-card" onClick={() => onPickAmbiguousOrigin(cand)}>
                      <strong className="mobile-wrap-text">{cand.stop_name}</strong>
                      <small className="mobile-wrap-text">{formatStopMeta(cand) || cand.stop_id}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {Object.entries(ambiguousVia).map(([idxStr, cands]) => {
              const vIdx = Number(idxStr);
              if (!cands || cands.length === 0) return null;
              return (
                <div key={`amb-via-${vIdx}`} className="ambiguity-group">
                  <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#92400E' }}>
                    CHOOSE EXACT VIA STOP {vIdx + 1}
                  </div>
                  <div className="candidate-list">
                    {cands.map((cand) => (
                      <button key={cand.stop_id} type="button" className="candidate-card" onClick={() => onPickAmbiguousVia?.(vIdx, cand)}>
                        <strong className="mobile-wrap-text">{cand.stop_name}</strong>
                        <small className="mobile-wrap-text">{formatStopMeta(cand) || cand.stop_id}</small>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            {ambiguousDest.length > 0 && (
              <div className="ambiguity-group">
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#92400E' }}>
                  CHOOSE EXACT DESTINATION
                </div>
                <div className="candidate-list">
                  {ambiguousDest.map((cand) => (
                    <button key={cand.stop_id} type="button" className="candidate-card" onClick={() => onPickAmbiguousDest(cand)}>
                      <strong className="mobile-wrap-text">{cand.stop_name}</strong>
                      <small className="mobile-wrap-text">{formatStopMeta(cand) || cand.stop_id}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {effectiveLastBusWarning && (
          <div className="notice-banner" style={{ borderColor: '#D97706', background: '#FFFBEB', color: '#78350F', flexWrap: 'wrap' }}>
            <AlertTriangle size={15} color="#D97706" style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text" style={{ flex: 1, fontSize: 11.5 }}>{effectiveLastBusWarning.message}</span>
            {effectiveLastBusWarning.latest_safe_leave_by && onApplySafeLeaveBy && (
              <button
                type="button"
                onClick={() => onApplySafeLeaveBy(effectiveLastBusWarning.latest_safe_leave_by!)}
                className="notice-action-btn"
                style={{ background: '#B45309' }}
              >
                Leave {effectiveLastBusWarning.latest_safe_leave_by}
              </button>
            )}
          </div>
        )}

        {/* TAB 1: ROUTE PASS */}
        {mobileTab === 'pass' && (
          <>
            {routes.length > 0 && activeRoute ? (
              <>
                {/* Full-Width Stacked Route Cards */}
                <div className="mobile-routes-list" aria-label="Matching bus routes">
                  {routes.map((route, idx) => {
                    const firstLeg = route.segments[0];
                    const busLabel = route.segments
                      .map((s) => s.route_short_name || s.line_name)
                      .filter(Boolean)
                      .join(' + ');
                    const directionText = getMobileRouteDirectionText(route);
                    const boardingStop = firstLeg?.boarding_stop;
                    const boardingName = boardingStop?.stop_name || firstLeg?.stops?.[0] || origin;
                    const boardingKn = boardingStop?.kannada_name;
                    const changesLabel = getMobileChangesLabel(route);
                    const cardTiming = getRouteTimingSummary(route);
                    const fareInfo = getFareSummaryDetails(route.fare, recoveryMode);
                    const isSelected = idx === selectedRoute;
                    const isTransfer = route.transfer_count > 0;
                    const acTier = isRouteAcOrVajra(route);

                    return (
                      <button
                        key={route.id}
                        type="button"
                        ref={(el) => onRegisterCardRef?.(idx, el)}
                        onClick={() => onSelectRouteAndOpen(idx)}
                        className={`mobile-route-card ${isSelected ? 'selected' : ''} ${isTransfer ? 'transfer' : ''}`}
                      >
                        <div className="mobile-route-card-top">
                          <span
                            className="font-mono-code mobile-route-changes mobile-wrap-text"
                            style={{ color: acTier ? '#1D4ED8' : isTransfer ? '#B45309' : '#0F766E' }}
                          >
                            {changesLabel}
                          </span>
                          <span className={route.fare?.status === 'priced' ? 'fare-pill-badge' : 'fare-pill-badge unavailable'}>
                            {fareInfo.headline}
                          </span>
                        </div>

                        <div className="mobile-route-card-bus">
                          <span
                            className={
                              acTier
                                ? 'bus-badge-pill cobalt mobile-bus-pill'
                                : isTransfer
                                  ? 'bus-badge-pill amber mobile-bus-pill'
                                  : 'bus-badge-pill mobile-bus-pill'
                            }
                          >
                            <Bus size={13} />
                            <span className="mobile-wrap-text">{busLabel || route.label}</span>
                          </span>
                        </div>

                        <div className="mobile-route-direction mobile-wrap-text">
                          {directionText}
                        </div>

                        <div className="mobile-route-boarding mobile-wrap-text">
                          <span className="font-mono-code" style={{ color: '#0F766E', fontWeight: 700 }}>BOARD: </span>
                          <strong>{boardingName}</strong>
                          {boardingKn && boardingKn !== boardingName && (
                            <span style={{ color: '#4A5056' }}> ({boardingKn})</span>
                          )}
                          {boardingStop?.stop_code && (
                            <span className="font-mono-code" style={{ color: '#787F87' }}> · #{boardingStop.stop_code}</span>
                          )}
                        </div>

                        <div className="mobile-route-card-foot font-mono-code mobile-wrap-text">
                          <span>
                            {cardTiming.departureTime && cardTiming.arrivalTime
                              ? `${cardTiming.departureTime} → ${cardTiming.arrivalTime}`
                              : `Arr ${cardTiming.arrivalTime || 'N/A'}`}
                            {` · ${cardTiming.scheduledDurationMinutes}m trip (${cardTiming.rideMinutes}m ride`}
                            {isTransfer ? ` + ${cardTiming.transferWaitMinutes}m wait)` : ')'}
                            {` · ${route.stop_count} stops`}
                            {cardTiming.walkMeters > 0 ? ` · ~${Math.round(cardTiming.walkMeters)}m walk` : ''}
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#E05A2B', fontWeight: 700, flexShrink: 0 }}>
                            <span>Map</span>
                            <ChevronRight size={13} />
                          </span>
                        </div>

                        {route.fare?.status === 'partial' && fareInfo.breakdown && (
                          <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10, color: '#92400E', marginTop: 2 }}>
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
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#2DD4BF' }}>
                          {recoveryMode ? 'RECOVERY BUS' : 'SELECTED ROUTE'} · {legTier.label.toUpperCase()}
                        </span>
                        <span className="font-mono-code" style={{ borderRadius: 6, background: 'rgba(255,255,255,0.14)', color: '#FBBF24', padding: '3px 8px', fontSize: 10.5, fontWeight: 700 }}>
                          {fareInfo.headline}
                        </span>
                      </div>

                      <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                        <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 21, fontWeight: 700, color: legTier.tone === 'cobalt' ? '#93C5FD' : '#FFFFFF', minWidth: 0 }}>
                          {primaryBus}
                        </div>
                        {activeTiming.departureTime && activeTiming.arrivalTime && (
                          <div className="font-mono-code" style={{ fontSize: 11.5, color: '#2DD4BF' }}>
                            {activeTiming.departureTime} → {activeTiming.arrivalTime}
                          </div>
                        )}
                      </div>

                      <div className="mobile-wrap-text" style={{ marginTop: 6, fontSize: 11.5, color: 'rgba(255,255,255,0.85)', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        <span>{activeTiming.rideMinutes}m ride</span>
                        {activeRoute.transfer_count > 0 && <span>· {activeTiming.transferWaitMinutes}m xfer wait</span>}
                        <span>· {activeTiming.scheduledDurationMinutes}m trip</span>
                        {activeTiming.preBoardWaitMinutes > 0 && (
                          <span>(excl. {activeTiming.preBoardWaitMinutes}m pre-board wait)</span>
                        )}
                      </div>

                      {freqText && (
                        <div className="font-mono-code mobile-wrap-text" style={{ marginTop: 4, fontSize: 10.5, color: 'rgba(255,255,255,0.74)' }}>
                          {freqText}
                        </div>
                      )}

                      {fareInfo.breakdown && (
                        <div className="font-mono-code mobile-wrap-text" style={{ marginTop: 5, fontSize: 10.5, color: '#FDE68A' }}>
                          {fareInfo.breakdown}
                        </div>
                      )}

                      <div style={{ marginTop: 10, borderRadius: 11, background: 'rgba(255,255,255,0.1)', padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div>
                          <div className="font-mono-code" style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.68)' }}>
                            BOARDING STOP {leg1?.boarding_stop?.stop_code ? `(#${leg1.boarding_stop.stop_code})` : ''}
                          </div>
                          <div className="mobile-wrap-text" style={{ fontSize: 13.5, fontWeight: 700, color: '#FFFFFF', marginTop: 2 }}>
                            {leg1?.boarding_stop?.stop_name || origin}
                          </div>
                          {leg1?.headsign && (
                            <div className="mobile-wrap-text" style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.78)', marginTop: 2 }}>
                              Towards {leg1.headsign}
                            </div>
                          )}
                        </div>
                        {leg1 && onOpenConductorCard && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenConductorCard({
                                segment: leg1,
                                legFare: activeRoute.fare?.legs[0],
                                legIndex: 0,
                                isTransferCovered: activeRoute.fare?.ticket_model === 'single_transfer_ticket',
                              })
                            }
                            className="font-mono-code"
                            style={{
                              alignSelf: 'flex-start',
                              border: '1px solid rgba(255,255,255,0.28)',
                              background: '#FFFFFF',
                              color: '#111315',
                              borderRadius: 8,
                              padding: '5px 10px',
                              fontSize: 11,
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              cursor: 'pointer',
                            }}
                          >
                            <Ticket size={13} color="#E05A2B" />
                            <span>Show Conductor Card</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* WhatsApp Live Journey Sharing (Mobile Action Bar) */}
                {onStartShare && onStopShare && buildShareHref && (
                  <div className="tactile-card" style={{ padding: 11 }}>
                    <ShareJourneyControl
                      compact
                      activeShare={activeShare}
                      shareBusy={shareBusy}
                      shareError={shareError}
                      onStartShare={onStartShare}
                      onStopShare={onStopShare}
                      buildShareHref={buildShareHref}
                    />
                  </div>
                )}

                {/* Always-reachable walkthrough actions directly above the map preview and stop spine */}
                <div className="tactile-card" style={{ padding: 13 }}>
                  {renderMobileSimulationControls()}
                </div>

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
                      trackingMode={trackingMode}
                      onChangeTrackingMode={onChangeTrackingMode}
                      gpsStatusText={gpsStatusText}
                      gpsError={gpsError}
                      gpsAlert={gpsAlert}
                      onTriggerOvershootRecovery={onTriggerOvershootRecovery}
                      userLocation={userLocation}
                      highlightedAttraction={highlightedAttraction}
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

                {onShowAttractionOnMap && onClearAttractionHighlight && onHearAttraction && onPreviewAddAttraction && onConfirmAddAttraction && onCancelAddAttraction && (
                  <div className="tactile-card" style={{ padding: 13 }}>
                    <ExploreNearbyPanel
                      compact
                      language={language}
                      route={activeRoute}
                      destinationName={
                        activeRoute.segments[activeRoute.segments.length - 1]?.alighting_stop?.stop_name ||
                        destination
                      }
                      destinationStopId={
                        activeRoute.segments[activeRoute.segments.length - 1]?.alighting_stop?.stop_id ||
                        destinationStopId
                      }
                      userLocation={userLocation}
                      highlightedAttractionId={highlightedAttraction?.id ?? null}
                      isSpeaking={speaking}
                      activeSpokenAttractionId={activeSpokenAttractionId}
                      tripPreview={attractionTripPreview}
                      onShowOnMap={onShowAttractionOnMap}
                      onClearMapHighlight={onClearAttractionHighlight}
                      onHearAttraction={onHearAttraction}
                      onStopSpeaking={onStopSpeaking}
                      onPreviewAddAttraction={onPreviewAddAttraction}
                      onConfirmAddAttraction={onConfirmAddAttraction}
                      onCancelAddAttraction={onCancelAddAttraction}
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
                          <strong className="mobile-wrap-text">{alt.note}</strong>
                          <small className="mobile-wrap-text">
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

                {/* Collapsible Vertical Route Spine so long 50-96 stop lists don't bury actions */}
                <div className="tactile-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button
                    type="button"
                    aria-expanded={mobileSpineStopsOpen}
                    onClick={() => setMobileSpineStopsOpen((v) => !v)}
                    className="mobile-spine-toggle"
                  >
                    <span className="font-mono-code" style={{ fontSize: 11.5, fontWeight: 700, color: '#111315' }}>
                      All stops ({activeRoute.stops.length})
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#4A5056' }}>
                      <span>{mobileSpineStopsOpen ? 'Hide list' : 'Show stop list'}</span>
                      {mobileSpineStopsOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </span>
                  </button>

                  {mobileSpineStopsOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {activeRoute.segments.map((seg, sIdx) => {
                        const stopover = activeRoute.via_stopovers?.find((v) => v.segment_index_after === sIdx);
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
                            {sIdx > 0 && stopover ? (
                              <div style={{ borderRadius: 10, border: '1px dashed rgba(124,58,237,0.5)', background: '#F5F3FF', padding: 10 }}>
                                <div className="font-mono-code mobile-wrap-text" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 700, color: '#5B21B6' }}>
                                  <Clock size={14} style={{ flexShrink: 0 }} />
                                  <span>
                                    STAY {stopover.stay_minutes}M AT {stopover.stop_name}
                                    {stopover.next_departure_time ? ` · NEXT BUS ${formatDisplayTime(stopover.next_departure_time)}` : ''}
                                  </span>
                                </div>
                              </div>
                            ) : sIdx > 0 && xferLabel ? (
                              <div style={{ borderRadius: 10, border: '1px solid rgba(217,119,6,0.45)', background: '#FFFBEB', padding: 10 }}>
                                <div className="font-mono-code mobile-wrap-text" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 700, color: '#B45309' }}>
                                  <Footprints size={14} style={{ flexShrink: 0 }} />
                                  <span>CHANGE BUS{activeRoute.segments.length > 2 ? ` ${sIdx}` : ''} AT {xferLabel}</span>
                                </div>
                                {sIdx === 1 && getTransferFareBreakdown(activeRoute.fare) && (
                                  <div className="mobile-wrap-text" style={{ fontSize: 11, color: '#4A5056', marginTop: 3 }}>
                                    {getTransferFareBreakdown(activeRoute.fare)}
                                  </div>
                                )}
                              </div>
                            ) : null}

                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                <span style={{ width: 9, height: 9, borderRadius: '50%', background: sIdx === 0 ? '#0F766E' : '#D97706', flexShrink: 0 }} />
                                <strong className="mobile-wrap-text">{seg.boarding_stop?.stop_name || seg.stops[0]}</strong>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span className="font-mono-code" style={{ fontSize: 11, color: '#E05A2B', fontWeight: 700, flexShrink: 0 }}>
                                  {seg.route_short_name || seg.line_name}
                                </span>
                                {onOpenConductorCard && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenConductorCard({
                                        segment: seg,
                                        legFare: activeRoute.fare?.legs[sIdx],
                                        legIndex: sIdx,
                                        isTransferCovered: activeRoute.fare?.ticket_model === 'single_transfer_ticket',
                                      })
                                    }
                                    className="font-mono-code"
                                    style={{
                                      border: '1px solid #14171A',
                                      background: '#FFFFFF',
                                      color: '#111315',
                                      borderRadius: 7,
                                      padding: '2px 7px',
                                      fontSize: 10,
                                      fontWeight: 700,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 4,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    <Ticket size={11} color="#E05A2B" />
                                    <span>Conductor Card</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            <div style={{ marginLeft: 4, borderLeft: '2px dashed #D8D3C8', paddingLeft: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {seg.stops.slice(1, -1).map((st, idx) => (
                                <div key={`${st}-${idx}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5, color: '#4A5056' }}>
                                  <span className="mobile-wrap-text">• {st}</span>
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
                              <MapPin size={14} color="#E05A2B" style={{ flexShrink: 0 }} />
                              <strong className="mobile-wrap-text">{seg.alighting_stop?.stop_name || seg.stops[seg.stops.length - 1]}</strong>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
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
                      <strong className="mobile-wrap-text">{alt.note}</strong>
                      <small className="mobile-wrap-text">
                        {alt.best_transfer_count === 0 ? 'Direct' : `${alt.best_transfer_count} transfer`} · {alt.best_route_label}
                        {alt.best_fare_display ? ` · ${alt.best_fare_display}` : ''}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="obsidian-deck" style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 11 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#2DD4BF' }}>
                    VOICE READY ({language.toUpperCase()})
                  </span>
                  <button
                    type="button"
                    onClick={onToggleVoiceEnabled}
                    style={{
                      border: '1px solid rgba(255,255,255,0.2)',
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

                <h3 className="font-display mobile-wrap-text" style={{ margin: 0, fontSize: 17.5, color: '#FFFFFF' }}>
                  {strings.voiceHeader}
                </h3>
                <p className="mobile-wrap-text" style={{ margin: 0, fontSize: 12.5, color: 'rgba(255,255,255,0.78)', lineHeight: 1.45 }}>
                  {strings.voiceSubheader}
                </p>

                <button
                  type="button"
                  onClick={onMicClick}
                  className="cta-terracotta mobile-touch-btn"
                  style={{ width: '100%', fontSize: 13.5 }}
                >
                  {listening ? <MicOff size={16} /> : <Mic size={16} />}
                  <span>{listening ? 'Stop listening' : strings.tapToSpeak}</span>
                </button>

                <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="font-mono-code" style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.6)' }}>
                    QUICK SAMPLE PHRASES
                  </div>
                  {DEMO_VOICE_SHORTCUTS.map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => onRunShortcut(sc)}
                      className="mobile-voice-shortcut-btn"
                    >
                      <div className="mobile-wrap-text" style={{ fontSize: 12.5, fontWeight: 600, color: '#FBBF24' }}>
                        “{sc.text[language]}”
                      </div>
                      <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10, color: 'rgba(255,255,255,0.62)', marginTop: 2 }}>
                        {sc.hint}
                      </div>
                    </button>
                  ))}
                </div>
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
              className="cta-terracotta mobile-touch-btn"
              style={{ width: '100%', fontSize: 13 }}
            >
              {listening ? <MicOff size={16} /> : <Mic size={16} />}
              <span>{listening ? 'Stop listening' : strings.tapToSpeak}</span>
            </button>

            {spokenScript && (
              <div style={{ borderRadius: 11, background: 'rgba(255,255,255,0.08)', padding: 11 }}>
                <div className="font-mono-code" style={{ fontSize: 9.5, color: '#2DD4BF', fontWeight: 700 }}>
                  SPOKEN ROUTE SUMMARY
                </div>
                <p className="mobile-wrap-text" style={{ margin: '5px 0 0', fontSize: 12.5, lineHeight: 1.5, color: '#FFFFFF' }}>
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
                    className="mobile-voice-shortcut-btn"
                  >
                    <div className="mobile-wrap-text" style={{ fontSize: 12.5, fontWeight: 600, color: '#FBBF24' }}>“{sc.text[language]}”</div>
                    <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10, color: 'rgba(255,255,255,0.58)', marginTop: 2 }}>{sc.hint}</div>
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
                <AlertTriangle size={18} color="#D97706" style={{ flexShrink: 0 }} />
                <strong className="font-display mobile-wrap-text" style={{ fontSize: 15.5 }}>{strings.missedStopActiveTitle}</strong>
              </div>
              {recoveryMode && (
                <button
                  type="button"
                  onClick={onExitRecovery}
                  style={{ border: '1px solid rgba(217,119,6,0.4)', background: '#FFFFFF', borderRadius: 7, padding: '5px 10px', fontSize: 11, fontWeight: 600, color: '#92400E', cursor: 'pointer', flexShrink: 0 }}
                >
                  Exit
                </button>
              )}
            </div>

            <div style={{ borderRadius: 10, background: '#FFFFFF', padding: '9px 11px', fontSize: 12 }}>
              <div className="font-mono-code" style={{ fontSize: 9.5, fontWeight: 700, color: '#B45309' }}>DESTINATION LOCKED</div>
              <strong className="mobile-wrap-text">{destination || 'Enter destination above first'}</strong>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                onClick={onMicClick}
                className="mobile-touch-btn"
                style={{
                  flex: '1 1 130px',
                  borderRadius: 10,
                  border: 0,
                  background: '#14171A',
                  color: '#FFFFFF',
                  padding: '10px 12px',
                  fontSize: 12.5,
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
                className="cta-terracotta mobile-touch-btn"
                style={{ flex: '1 1 130px', fontSize: 12.5 }}
              >
                <span>{strings.findRecoveryCta}</span>
                <ArrowRight size={13} />
              </button>
            </div>

            {routes.length > 0 && activeRoute && recoveryMode && (
              <button
                type="button"
                onClick={() => onSelectRouteAndOpen(selectedRoute)}
                style={{ borderRadius: 11, border: '1px solid rgba(15,118,110,0.35)', background: '#FFFFFF', padding: 11, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, textAlign: 'left', cursor: 'pointer' }}
              >
                <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                  RECOVERY BUS READY · {getFareHeadline(activeRoute.fare, true)}
                </div>
                <strong className="mobile-wrap-text" style={{ fontSize: 13.5, color: '#111315' }}>
                  {activeRoute.label} from {origin} → {destination}
                </strong>
                <div className="font-mono-code" style={{ fontSize: 11, color: '#E05A2B', fontWeight: 700 }}>
                  {activeRoute.stop_count} remaining stops · Tap for map & stops →
                </div>
              </button>
            )}
          </div>
        )}

        {notice && (
          <p className="mobile-wrap-text" style={{ margin: '4px 0 0', display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 10.5, color: '#787F87', lineHeight: 1.4 }}>
            <ShieldCheck size={13} color="#0F766E" style={{ flexShrink: 0 }} />
            <span>{notice}</span>
          </p>
        )}
      </div>

      {/* Persistent Bottom Thumb-Zone Dock (hides cleanly when soft keyboard opens) */}
      <nav
        aria-label="Mobile quick actions"
        className={keyboardOpen ? 'mobile-thumb-dock keyboard-hidden' : 'mobile-thumb-dock'}
      >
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
