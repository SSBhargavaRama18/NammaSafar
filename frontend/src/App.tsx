import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  Bus,
  Calendar,
  CheckCircle2,
  Clock,
  Database,
  HelpCircle,
  Languages,
  MapPin,
  Mic,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AcousticCommandDeck } from './components/AcousticCommandDeck';
import { ConductorTicketContext, ConductorTicketModal } from './components/ConductorTicketModal';
import { DestinationApproachModal } from './components/DestinationApproachModal';
import { AttractionTripPreview } from './components/ExploreNearbyPanel';
import { GeminiChatbotDrawer } from './components/GeminiChatbotDrawer';
import { JourneySchematicCard } from './components/JourneySchematicCard';
import { MobileCommuterView, MobileTab } from './components/MobileCommuterView';
import { ExpandedRouteMapModal, GeometryLoadStatus } from './components/RouteJourneyMap';
import { SharedJourneyViewer } from './components/SharedJourneyViewer';
import {
  analyzeHindiConfusableSpeech,
  buildConductorKannadaSpeech,
  buildGpsStopAlertSpeech,
  buildRouteChoiceSpeech,
  buildRouteSummarySpeech,
  buildWeightedWordBoundaries,
  buildWhatsAppShareUrl,
  cleanKannadaStopForSpeech,
  extractPlacesFromTranscript,
  extractRecoveryStopPhrase,
  extractSingleDestinationPhrase,
  extractViaStopPhrase,
  findBrowserVoice,
  formatBusNumberForKannadaSpeech,
  formatDateForKannadaSpeech,
  formatShareDurationLabel,
  getPreferredNeuralVoice,
  getSpeechConstructor,
  getWordIndexForCharOffset,
  getWordIndexForProgress,
  isStandaloneViaCommand,
  looksLikeComplexAssistantQuestion,
  looksLikeRouteSentence,
  normalizeSpokenPlaceName,
  parseRouteApiPayload,
  PlannerApiError,
} from './services/speechEngine';
import {
  askAssistant,
  createSharedJourneyApi,
  fetchHealth,
  fetchPlanMulti,
  fetchPlanOrRecover,
  fetchRouteGeometry,
  searchStopsApi,
  synthesizeIndianTtsBlob,
  updateSharedJourneyApi,
} from './services/transitApi';
import {
  ActiveShareSession,
  AssistantChatMessage,
  AssistantUiAction,
  AttractionItem,
  getLanguageConfig,
  GpsAlertBanner,
  HealthResponse,
  LANGS,
  Language,
  LastBusWarning,
  NearbyAlternative,
  PlanResponse,
  RouteGeometryResponse,
  RouteOption,
  ShareDurationMinutes,
  SimulationSnapshot,
  SpeechRecognitionLike,
  SpeechRecognitionResultLike,
  StopCandidate,
  TrackingMode,
  UserLocationPoint,
  ViaStopInput,
  VoiceDemoShortcut,
  VoiceState,
} from './types/transit';
import {
  formatStopMeta,
  getBengaluruCurrentHHMM,
  getBengaluruTodayIso,
  getErrorMessage,
} from './utils/routeAdapter';
import {
  buildRouteTimeline,
  createInitialGpsTrackerState,
  evaluateGpsProgress,
  getMarkerStateAtSnapshot,
  GpsTrackerState,
  isStepWalkingTransition,
  RouteTimeline,
} from './utils/journeySimulation';

// Preserve exported helpers from App.tsx for automated regression scripts.
export {
  analyzeHindiConfusableSpeech,
  buildConductorKannadaSpeech,
  buildGpsStopAlertSpeech,
  buildRouteChoiceSpeech,
  buildRouteSummarySpeech,
  buildWeightedWordBoundaries,
  buildWhatsAppShareUrl,
  cleanKannadaStopForSpeech,
  extractPlacesFromTranscript,
  extractRecoveryStopPhrase,
  extractSingleDestinationPhrase,
  findBrowserVoice,
  formatBusNumberForKannadaSpeech,
  formatDateForKannadaSpeech,
  formatShareDurationLabel,
  getPreferredNeuralVoice,
  getWordIndexForCharOffset,
  getWordIndexForProgress,
  looksLikeComplexAssistantQuestion,
  looksLikeRouteSentence,
  normalizeSpokenPlaceName,
  parseRouteApiPayload,
  PlannerApiError,
};

export default function App() {
  const [sharedToken, setSharedToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('share');
    return raw && raw.trim() ? raw.trim() : null;
  });
  const [language, setLanguage] = useState<Language>('en-IN');
  const [mobileTab, setMobileTab] = useState<MobileTab>('pass');
  const [showGtfsModal, setShowGtfsModal] = useState<boolean>(false);

  // Shared journey & stop selection state
  const [origin, setOrigin] = useState('');
  const [originStopId, setOriginStopId] = useState<string | null>(null);
  const [destination, setDestination] = useState('');
  const [destinationStopId, setDestinationStopId] = useState<string | null>(null);
  const [serviceDate, setServiceDate] = useState(() => getBengaluruTodayIso());
  const [departureTime, setDepartureTime] = useState(() => getBengaluruCurrentHHMM());
  const departureTimeDirtyRef = useRef(false);

  const [originSuggestions, setOriginSuggestions] = useState<StopCandidate[]>([]);
  const [destSuggestions, setDestSuggestions] = useState<StopCandidate[]>([]);
  const [originFocused, setOriginFocused] = useState(false);
  const [destFocused, setDestFocused] = useState(false);
  const [ambiguousOrigin, setAmbiguousOrigin] = useState<StopCandidate[]>([]);
  const [ambiguousDest, setAmbiguousDest] = useState<StopCandidate[]>([]);

  // Feature 2: Multi-stop / Via-stop journeys with dwell duration
  const [viaStops, setViaStops] = useState<ViaStopInput[]>([]);
  const viaStopsRef = useRef<ViaStopInput[]>([]);
  const [viaFocusedIdx, setViaFocusedIdx] = useState<number | null>(null);
  const [viaSuggestions, setViaSuggestions] = useState<Record<number, StopCandidate[]>>({});
  const [ambiguousVia, setAmbiguousVia] = useState<Record<number, StopCandidate[]>>({});
  const [lastBusWarning, setLastBusWarning] = useState<LastBusWarning | null>(null);
  const viaAbortRef = useRef<AbortController | null>(null);
  const viaSeqRef = useRef(0);

  // Feature 3: Conductor-ready Kannada ticket card
  const [conductorContext, setConductorContext] = useState<ConductorTicketContext | null>(null);

  // Feature 1: Live phone / device GPS tracking & automated stop alerts
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('simulated');
  const trackingModeRef = useRef<TrackingMode>('simulated');
  const [gpsStatusText, setGpsStatusText] = useState('');
  const [gpsError, setGpsError] = useState('');
  const [gpsAlert, setGpsAlert] = useState<GpsAlertBanner | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const gpsTrackerStateRef = useRef<GpsTrackerState>(createInitialGpsTrackerState());
  const gpsArcDistanceRef = useRef<number | null>(null);
  const gpsTimelineRef = useRef<RouteTimeline | null>(null);
  const [userLocation, setUserLocation] = useState<UserLocationPoint | null>(null);
  const alerted200mRef = useRef(false);
  const [approachAlertModal, setApproachAlertModal] = useState<{
    stopName: string;
    stopNameKn?: string | null;
    routeShortName?: string;
    distanceM?: number;
  } | null>(null);
  const [activeShare, setActiveShare] = useState<ActiveShareSession | null>(null);
  const activeShareRef = useRef<ActiveShareSession | null>(null);
  const lastSharePushMsRef = useRef(0);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState('');

  // Shared plan, stop details, recovery, and walkthrough state
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [nearbyAlternatives, setNearbyAlternatives] = useState<NearbyAlternative[]>([]);
  const [lastPlanResult, setLastPlanResult] = useState<PlanResponse | null>(null);
  const [selectedRoute, setSelectedRoute] = useState(0);
  const [activeJourney, setActiveJourney] = useState(false);
  const [journeyCompleted, setJourneyCompleted] = useState(false);
  const [stopIndex, setStopIndex] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);

  // Selected-route geometry & expanded map view state
  const [routeGeometry, setRouteGeometry] = useState<RouteGeometryResponse | null>(null);
  const [geometryStatus, setGeometryStatus] = useState<GeometryLoadStatus>('idle');
  const [mapExpanded, setMapExpanded] = useState(false);
  const desktopExpandBtnRef = useRef<HTMLButtonElement>(null);
  const mobileExpandBtnRef = useRef<HTMLButtonElement>(null);
  // Per-shell card focus refs so mobile & desktop never overwrite each other across breakpoints
  const desktopCardRefsRef = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const mobileCardRefsRef = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  // Tracks whether the expanded modal was opened via explicit card click vs Expand map button
  const openedViaCardRef = useRef<boolean>(false);
  const modalReturnFocusRef = useRef<HTMLButtonElement | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );

  // Voice & TTS state
  const [listening, setListening] = useState(false);
  const [voiceTarget, setVoiceTarget] = useState<'full' | 'origin' | 'destination' | 'via' | 'chatbot'>('full');
  const voiceTargetRef = useRef<'full' | 'origin' | 'destination' | 'via' | 'chatbot'>('full');
  const viaVoiceIndexRef = useRef<number | null>(null);
  const [listeningViaIdx, setListeningViaIdx] = useState<number | null>(null);
  const originStateRef = useRef({ text: '', stopId: null as string | null });
  const destStateRef = useRef({ text: '', stopId: null as string | null });
  const recoveryModeRef = useRef(false);
  const [speaking, setSpeaking] = useState(false);
  const [speechRate, setSpeechRate] = useState(0.94);
  const [speechProgressIndex, setSpeechProgressIndex] = useState(-1);
  const [lastSpokenText, setLastSpokenText] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [transcript, setTranscript] = useState('');
  const [dictationText, setDictationText] = useState('');
  const [status, setStatus] = useState('Ready when you are');
  const [error, setError] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<'plan' | 'recovery' | null>(null);

  // Grounded Gemini Tier-2 AI Co-Pilot drawer state
  const [chatbotOpen, setChatbotOpen] = useState(false);
  const chatbotOpenRef = useRef(false);
  const [chatbotMessages, setChatbotMessages] = useState<AssistantChatMessage[]>([]);
  const chatbotMessagesRef = useRef<AssistantChatMessage[]>([]);
  const [chatbotLoading, setChatbotLoading] = useState(false);
  const [chatbotSpeakReplies, setChatbotSpeakReplies] = useState(true);
  const [chatbotInterimText, setChatbotInterimText] = useState('');
  const [chatbotVoiceError, setChatbotVoiceError] = useState('');
  const [chatbotVoiceLoop, setChatbotVoiceLoop] = useState(false);
  const chatbotVoiceLoopRef = useRef(false);
  const chatbotInputRef = useRef<HTMLInputElement | null>(null);
  const assistantAbortRef = useRef<AbortController | null>(null);
  const onSpeechEndFollowUpRef = useRef<(() => void) | null>(null);
  const [speechConfirm, setSpeechConfirm] = useState<{
    source: 'mic' | 'dictation';
    origin: string;
    viaStops: string[];
    destination: string;
    mode: 'plan' | 'recovery';
    promptText: string;
  } | null>(null);
  const desktopDictationInputRef = useRef<HTMLInputElement | null>(null);
  const mobileDictationInputRef = useRef<HTMLInputElement | null>(null);
  const dictationDebounceRef = useRef<number | null>(null);
  const fieldInterceptTimerRef = useRef<number | null>(null);
  const [hindiChoice, setHindiChoice] = useState<{
    field: 'origin' | 'destination' | 'single';
    heardPhrase: string;
    rrQuery: string;
    heardLabel: string;
    rrLabel: string;
    recovery: boolean;
  } | null>(null);
  const [voiceBackendNote, setVoiceBackendNote] = useState('');
  const [notice, setNotice] = useState('');
  const [scheduleNote, setScheduleNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [gtfsHealth, setGtfsHealth] = useState<HealthResponse | null>(null);
  const [highlightedAttraction, setHighlightedAttraction] = useState<AttractionItem | null>(null);
  const [activeSpokenAttractionId, setActiveSpokenAttractionId] = useState<string | null>(null);
  const [attractionTripPreview, setAttractionTripPreview] = useState<AttractionTripPreview | null>(null);
  const attractionPreviewAbortRef = useRef<AbortController | null>(null);
  const attractionPreviewPayloadRef = useRef<{
    attraction: AttractionItem;
    payload: PlanResponse;
    nextViaStops: ViaStopInput[];
    nextDestName: string;
    nextDestId: string;
  } | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recognitionSessionSeqRef = useRef(0);
  const originAbortRef = useRef<AbortController | null>(null);
  const destAbortRef = useRef<AbortController | null>(null);
  const originSeqRef = useRef(0);
  const destSeqRef = useRef(0);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const ttsAudioCacheRef = useRef<Map<string, string>>(new Map());
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsSeqRef = useRef(0);
  const speechTimerRef = useRef<number | null>(null);
  const speechRafRef = useRef<number | null>(null);
  const speechBoundaryFallbackTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const voiceResolveSeqRef = useRef(0);

  const geometryAbortRef = useRef<AbortController | null>(null);
  const geometrySeqRef = useRef(0);

  const activeRouteRef = useRef<RouteOption | undefined>(undefined);
  const activeJourneyRef = useRef(false);
  const journeyCompletedRef = useRef(false);
  const stopIndexRef = useRef(0);
  const languageRef = useRef<Language>('en-IN');
  const voiceEnabledRef = useRef(true);
  const speechRateRef = useRef(0.94);
  const animStateRef = useRef<{
    active: boolean;
    fromStopIndex: number;
    toStopIndex: number;
    startTimeMs: number;
    durationMs: number;
    isWalking: boolean;
  } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const simSubscribersRef = useRef<Set<(snap: SimulationSnapshot) => void>>(new Set());

  const currentLanguage = useMemo(() => getLanguageConfig(language), [language]);
  const activeRoute = routes[selectedRoute];
  const activeTimeline = useMemo(
    () => (activeRoute ? buildRouteTimeline(activeRoute, routeGeometry) : null),
    [activeRoute, routeGeometry],
  );

  useEffect(() => {
    gpsTimelineRef.current = activeTimeline;
  }, [activeTimeline]);

  useEffect(() => {
    viaStopsRef.current = viaStops;
  }, [viaStops]);

  useEffect(() => {
    trackingModeRef.current = trackingMode;
  }, [trackingMode]);

  useEffect(() => {
    activeShareRef.current = activeShare;
  }, [activeShare]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    originStateRef.current = { text: origin, stopId: originStopId };
    destStateRef.current = { text: destination, stopId: destinationStopId };
    recoveryModeRef.current = recoveryMode;
  }, [origin, originStopId, destination, destinationStopId, recoveryMode]);

  useEffect(() => {
    activeRouteRef.current = activeRoute;
    activeJourneyRef.current = activeJourney;
    journeyCompletedRef.current = journeyCompleted;
    stopIndexRef.current = stopIndex;
    languageRef.current = language;
    voiceEnabledRef.current = voiceEnabled;
    speechRateRef.current = speechRate;
  }, [activeRoute, activeJourney, journeyCompleted, stopIndex, language, voiceEnabled, speechRate]);

  function getSimulationSnapshot(): SimulationSnapshot {
    if (trackingModeRef.current === 'gps' && activeJourneyRef.current && gpsArcDistanceRef.current !== null) {
      return {
        activeJourney: activeJourneyRef.current,
        journeyCompleted: journeyCompletedRef.current,
        stopIndex: stopIndexRef.current,
        isAnimating: false,
        fromStopIndex: stopIndexRef.current,
        toStopIndex: stopIndexRef.current,
        progress: 0,
        isWalking: false,
        trackingMode: 'gps',
        gpsArcDistanceM: gpsArcDistanceRef.current,
      };
    }
    const anim = animStateRef.current;
    if (anim && anim.active) {
      const raw =
        anim.durationMs > 0
          ? Math.min(1, Math.max(0, (performance.now() - anim.startTimeMs) / anim.durationMs))
          : 1;
      const eased = raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2, 2) / 2;
      return {
        activeJourney: activeJourneyRef.current,
        journeyCompleted: journeyCompletedRef.current,
        stopIndex: stopIndexRef.current,
        isAnimating: true,
        fromStopIndex: anim.fromStopIndex,
        toStopIndex: anim.toStopIndex,
        progress: eased,
        isWalking: anim.isWalking,
        trackingMode: trackingModeRef.current,
      };
    }
    return {
      activeJourney: activeJourneyRef.current,
      journeyCompleted: journeyCompletedRef.current,
      stopIndex: stopIndexRef.current,
      isAnimating: false,
      fromStopIndex: stopIndexRef.current,
      toStopIndex: stopIndexRef.current,
      progress: 0,
      isWalking: false,
      trackingMode: trackingModeRef.current,
    };
  }

  function emitSimulationSnapshot() {
    const snap = getSimulationSnapshot();
    simSubscribersRef.current.forEach((cb) => {
      cb(snap);
    });
  }

  function subscribeSimulation(listener: (snap: SimulationSnapshot) => void): () => void {
    simSubscribersRef.current.add(listener);
    return () => {
      simSubscribersRef.current.delete(listener);
    };
  }

  function releaseWakeLock() {
    const wl = wakeLockRef.current;
    wakeLockRef.current = null;
    if (wl) {
      void wl.release().catch(() => {});
    }
  }

  function stopGpsWatch(resetPosition = false) {
    if (gpsWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
    releaseWakeLock();
    if (resetPosition) {
      gpsArcDistanceRef.current = null;
      gpsTrackerStateRef.current = createInitialGpsTrackerState();
      setGpsAlert(null);
      setGpsError('');
      setGpsStatusText('');
    }
  }

  function cancelSimulationAnimation(resetPosition = false) {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    stopGpsWatch(resetPosition);
    animStateRef.current = null;
    setIsAnimating(false);
    if (resetPosition) {
      activeJourneyRef.current = false;
      journeyCompletedRef.current = false;
      stopIndexRef.current = 0;
      alerted200mRef.current = false;
      setApproachAlertModal(null);
      setActiveJourney(false);
      setJourneyCompleted(false);
      setStopIndex(0);
    }
    emitSimulationSnapshot();
  }

  function handleServiceDateChange(nextDate: string) {
    setServiceDate(nextDate);
    if (!departureTimeDirtyRef.current && nextDate === getBengaluruTodayIso()) {
      setDepartureTime(getBengaluruCurrentHHMM());
    }
  }

  function handleDepartureTimeChange(nextTime: string) {
    departureTimeDirtyRef.current = Boolean(nextTime);
    setDepartureTime(nextTime);
  }

  const voiceState: VoiceState = listening
    ? 'listening'
    : loading
      ? 'parsing'
      : speaking
        ? 'speaking'
        : 'idle';

  function clearSpeechProgressTimer() {
    if (speechTimerRef.current !== null) {
      window.clearInterval(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    if (speechRafRef.current !== null) {
      window.cancelAnimationFrame(speechRafRef.current);
      speechRafRef.current = null;
    }
    if (speechBoundaryFallbackTimerRef.current !== null) {
      window.clearTimeout(speechBoundaryFallbackTimerRef.current);
      speechBoundaryFallbackTimerRef.current = null;
    }
  }

  function startWeightedFallbackProgress(text: string, rate: number, seq: number) {
    clearSpeechProgressTimer();
    const boundaries = buildWeightedWordBoundaries(text);
    if (boundaries.length === 0) {
      setSpeechProgressIndex(-1);
      return;
    }
    setSpeechProgressIndex(0);
    if (boundaries.length <= 1) return;
    const totalChars = boundaries[boundaries.length - 1]?.charEnd ?? text.length;
    const estimatedTotalMs = Math.max(900, Math.round((totalChars * 68) / Math.max(0.65, rate)));
    const startMs = performance.now();
    speechTimerRef.current = window.setInterval(() => {
      if (seq !== ttsSeqRef.current) {
        clearSpeechProgressTimer();
        return;
      }
      const elapsed = performance.now() - startMs;
      const progress = Math.max(0, Math.min(0.999, elapsed / estimatedTotalMs));
      setSpeechProgressIndex(getWordIndexForProgress(boundaries, progress));
      if (progress >= 0.999) {
        clearSpeechProgressTimer();
      }
    }, 55);
  }

  function stopAudioPlayback() {
    ttsSeqRef.current += 1;
    onSpeechEndFollowUpRef.current = null;
    clearSpeechProgressTimer();
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (activeAudioRef.current) {
      const prevAudio = activeAudioRef.current;
      prevAudio.onplaying = null;
      prevAudio.onpause = null;
      prevAudio.ontimeupdate = null;
      prevAudio.onended = null;
      prevAudio.onerror = null;
      prevAudio.pause();
      activeAudioRef.current = null;
    }
    activeAudioUrlRef.current = null;
    setSpeaking(false);
    setActiveSpokenAttractionId(null);
    setSpeechProgressIndex(-1);
  }

  function speakViaBrowserSynthesis(
    text: string,
    targetLanguage: Language,
    rateOverride: number,
    seq: number,
  ) {
    if (seq !== ttsSeqRef.current) return;
    const voices =
      availableVoices.length > 0
        ? availableVoices
        : typeof window !== 'undefined' && 'speechSynthesis' in window
          ? window.speechSynthesis.getVoices()
          : [];

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeaking(false);
      setSpeechProgressIndex(-1);
      if (targetLanguage === 'kn-IN') {
        setVoiceBackendNote(
          'ಈಗ ಕನ್ನಡ ಧ್ವನಿ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ (ಆಫ್‌ಲೈನ್ ಅಥವಾ ಸರ್ವರ್ ದೋಷ). ದಯವಿಟ್ಟು “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ.',
        );
      }
      return;
    }

    const voice = findBrowserVoice(voices, targetLanguage);
    if (targetLanguage === 'kn-IN' && !voice) {
      setSpeaking(false);
      setSpeechProgressIndex(-1);
      setVoiceBackendNote(
        'ಈಗ ಕನ್ನಡ ಧ್ವನಿ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ (ಆಫ್‌ಲೈನ್ ಅಥವಾ ಸರ್ವರ್ ದೋಷ). ದಯವಿಟ್ಟು “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ ಅಥವಾ Windows ನಲ್ಲಿ Kannada ಧ್ವನಿ ಸೇರಿಸಿ.',
      );
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const boundaries = buildWeightedWordBoundaries(text);
      let gotBoundary = false;
      setSpeaking(true);
      setSpeechProgressIndex(-1);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = voice?.lang || targetLanguage;
      utterance.rate = rateOverride;
      if (voice) utterance.voice = voice;
      utterance.onstart = () => {
        if (seq !== ttsSeqRef.current) return;
        setSpeechProgressIndex(boundaries.length > 0 ? 0 : -1);
        speechBoundaryFallbackTimerRef.current = window.setTimeout(() => {
          if (seq !== ttsSeqRef.current || gotBoundary) return;
          startWeightedFallbackProgress(text, rateOverride, seq);
        }, 350);
      };
      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (seq !== ttsSeqRef.current) return;
        if (event.name === 'word' || typeof event.charIndex === 'number') {
          gotBoundary = true;
          clearSpeechProgressTimer();
          setSpeechProgressIndex(getWordIndexForCharOffset(boundaries, event.charIndex));
        }
      };
      utterance.onend = () => {
        if (seq !== ttsSeqRef.current) return;
        clearSpeechProgressTimer();
        setSpeaking(false);
        setSpeechProgressIndex(-1);
        const followUp = onSpeechEndFollowUpRef.current;
        onSpeechEndFollowUpRef.current = null;
        followUp?.();
      };
      utterance.onerror = () => {
        if (seq !== ttsSeqRef.current) return;
        clearSpeechProgressTimer();
        setSpeaking(false);
        setSpeechProgressIndex(-1);
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      clearSpeechProgressTimer();
      setSpeaking(false);
      setSpeechProgressIndex(-1);
    }
  }

  function playNeuralAudioUrl(
    text: string,
    url: string,
    targetLanguage: Language,
    rateOverride: number,
    seq: number,
    isAutoGreeting: boolean,
  ) {
    if (seq !== ttsSeqRef.current) return;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const playbackRate = rateOverride < 0.9 ? 0.9 : 1.0;
    const boundaries = buildWeightedWordBoundaries(text);
    const audio = new Audio(url);
    activeAudioUrlRef.current = url;
    activeAudioRef.current = audio;
    audio.preservesPitch = true;
    audio.playbackRate = playbackRate;

    const syncAudioWordHighlight = () => {
      if (seq !== ttsSeqRef.current || activeAudioRef.current !== audio || audio.paused || audio.ended) {
        speechRafRef.current = null;
        return;
      }
      if (boundaries.length > 0) {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const progress = Math.max(0, Math.min(0.9999, audio.currentTime / audio.duration));
          setSpeechProgressIndex(getWordIndexForProgress(boundaries, progress));
        } else {
          setSpeechProgressIndex(0);
        }
      }
      speechRafRef.current = window.requestAnimationFrame(syncAudioWordHighlight);
    };

    audio.onplaying = () => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeaking(true);
      if (boundaries.length > 0) {
        setSpeechProgressIndex(0);
        speechRafRef.current = window.requestAnimationFrame(syncAudioWordHighlight);
      }
    };
    audio.ontimeupdate = () => {
      if (seq !== ttsSeqRef.current || boundaries.length === 0 || audio.paused || audio.ended) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const progress = Math.max(0, Math.min(0.9999, audio.currentTime / audio.duration));
        setSpeechProgressIndex(getWordIndexForProgress(boundaries, progress));
      }
    };
    audio.onpause = () => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      if (!audio.ended) {
        setSpeechProgressIndex(-1);
      }
    };
    audio.onended = () => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeaking(false);
      setSpeechProgressIndex(-1);
      activeAudioRef.current = null;
      const followUp = onSpeechEndFollowUpRef.current;
      onSpeechEndFollowUpRef.current = null;
      followUp?.();
    };
    audio.onerror = () => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeechProgressIndex(-1);
      activeAudioRef.current = null;
      speakViaBrowserSynthesis(text, targetLanguage, rateOverride, seq);
    };
    void audio.play().catch((playErr: unknown) => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeechProgressIndex(-1);
      activeAudioRef.current = null;
      const errName = (playErr as { name?: string })?.name || '';
      if (errName === 'NotAllowedError') {
        setSpeaking(false);
        if (!isAutoGreeting && targetLanguage === 'kn-IN') {
          setVoiceBackendNote(
            'ಬ್ರೌಸರ್ ಸ್ವಯಂ-ಧ್ವನಿಯನ್ನು ನಿರ್ಬಂಧಿಸಿದೆ. ಕನ್ನಡ ಧ್ವನಿಯನ್ನು ಕೇಳಲು “ಮಾರ್ಗ ಕೇಳಿ” ಅಥವಾ “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ.',
          );
        }
      } else {
        speakViaBrowserSynthesis(text, targetLanguage, rateOverride, seq);
      }
    });
  }

  function speakViaBackend(
    text: string,
    targetLanguage: Language,
    rateOverride: number,
    seq: number,
    isAutoGreeting: boolean,
  ) {
    if (seq !== ttsSeqRef.current) return;
    const { voice } = getPreferredNeuralVoice(targetLanguage);
    const cacheKey = `${targetLanguage}|${voice}|${text}`;
    const cachedUrl = ttsAudioCacheRef.current.get(cacheKey);
    if (cachedUrl) {
      setSpeaking(true);
      setSpeechProgressIndex(-1);
      playNeuralAudioUrl(text, cachedUrl, targetLanguage, rateOverride, seq, isAutoGreeting);
      return;
    }

    setSpeaking(true);
    setSpeechProgressIndex(-1);
    const controller = new AbortController();
    ttsAbortRef.current = controller;

    void synthesizeIndianTtsBlob(text, targetLanguage, controller.signal, voice)
      .then((blob) => {
        if (controller.signal.aborted || seq !== ttsSeqRef.current) return;
        const url = URL.createObjectURL(blob);
        const cache = ttsAudioCacheRef.current;
        if (cache.size >= 32) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey) {
            const oldestUrl = cache.get(oldestKey);
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            cache.delete(oldestKey);
          }
        }
        cache.set(cacheKey, url);
        playNeuralAudioUrl(text, url, targetLanguage, rateOverride, seq, isAutoGreeting);
      })
      .catch((err) => {
        if (seq !== ttsSeqRef.current || (err as { name?: string })?.name === 'AbortError') return;
        clearSpeechProgressTimer();
        setSpeechProgressIndex(-1);
        speakViaBrowserSynthesis(text, targetLanguage, rateOverride, seq);
      });
  }

  function speak(
    text: string,
    targetLanguage: Language,
    enabled: boolean,
    rateOverride = speechRate,
    onFinished?: () => void,
  ) {
    stopAudioPlayback();
    setVoiceBackendNote('');
    if (!enabled || !text.trim()) return;

    onSpeechEndFollowUpRef.current = onFinished || null;
    setLastSpokenText(text);
    const seq = ttsSeqRef.current;
    const isAutoGreeting = text === LANGS.find((l) => l.id === targetLanguage)?.greeting;
    speakViaBackend(text, targetLanguage, rateOverride, seq, isAutoGreeting);
  }

  useEffect(() => {
    if (sharedToken) return undefined;
    let active = true;
    let pollTimer: number | null = null;
    let pollCount = 0;
    let errorRetryCount = 0;

    const loadHealth = () => {
      fetchHealth()
        .then((data) => {
          if (!active) return;
          errorRetryCount = 0;
          setGtfsHealth(data);
          if (data.gtfs_ready) {
            setError((prev) =>
              prev && prev.toLowerCase().includes('gtfs') ? '' : prev,
            );
            setConfirmText((prev) =>
              prev && prev.toLowerCase().includes('gtfs') ? '' : prev,
            );
            setStatus((prev) =>
              prev === 'GTFS setup required' ||
              prev === 'Importing BMTC GTFS…' ||
              prev === 'Waking backend server…'
                ? 'Ready when you are'
                : prev,
            );
            return;
          }
          if (data.status === 'importing') {
            setStatus('Importing BMTC GTFS…');
            setError((prev) =>
              prev && prev.toLowerCase().includes('gtfs') ? '' : prev,
            );
            if (data.message) setConfirmText(data.message);
            if (pollCount < 225) {
              pollCount += 1;
              pollTimer = window.setTimeout(loadHealth, 4000);
            }
          } else if (data.message) {
            setError(data.message);
            setStatus('GTFS setup required');
          }
        })
        .catch(() => {
          if (!active) return;
          if (errorRetryCount < 24) {
            errorRetryCount += 1;
            setStatus((prev) =>
              prev === 'Ready when you are' ? 'Waking backend server…' : prev,
            );
            pollTimer = window.setTimeout(loadHealth, 5000);
          }
        });
    };

    loadHealth();

    return () => {
      active = false;
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
      }
    };
  }, [sharedToken]);

  useEffect(() => {
    const syncVoices = () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        setAvailableVoices(window.speechSynthesis.getVoices());
      }
    };
    syncVoices();
    if (typeof window !== 'undefined') {
      window.speechSynthesis?.addEventListener?.('voiceschanged', syncVoices);
    }

    return () => {
      terminateActiveRecognition();
      stopAudioPlayback();
      for (const cachedUrl of ttsAudioCacheRef.current.values()) {
        URL.revokeObjectURL(cachedUrl);
      }
      ttsAudioCacheRef.current.clear();
      if (typeof window !== 'undefined') {
        window.speechSynthesis?.removeEventListener?.('voiceschanged', syncVoices);
      }
      originAbortRef.current?.abort();
      destAbortRef.current?.abort();
      viaAbortRef.current?.abort();
      geometryAbortRef.current?.abort();
      assistantAbortRef.current?.abort();
      if (dictationDebounceRef.current !== null) {
        window.clearTimeout(dictationDebounceRef.current);
      }
      if (fieldInterceptTimerRef.current !== null) {
        window.clearTimeout(fieldInterceptTimerRef.current);
      }
      stopGpsWatch(true);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    speak(currentLanguage.greeting, language, voiceEnabled);
    // Speak only when the user changes the selected language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  function handleLanguageSwitch(nextLang: Language) {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      setStatus('Ready when you are');
    }
    setLanguage(nextLang);
    setError('');
  }

  async function runStopAutocomplete(
    query: string,
    seqRef: React.MutableRefObject<number>,
    abortRef: React.MutableRefObject<AbortController | null>,
    onSuccess: (items: StopCandidate[]) => void,
  ) {
    const trimmed = query.trim();
    if (!trimmed || looksLikeRouteSentence(trimmed)) {
      abortRef.current?.abort();
      seqRef.current += 1;
      onSuccess([]);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++seqRef.current;

    try {
      const stops = await searchStopsApi(trimmed, 8, controller.signal);
      if (reqId !== seqRef.current) return;
      onSuccess(stops);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
  }

  useEffect(() => {
    if (!originFocused || originStopId) return;
    const timer = window.setTimeout(() => {
      void runStopAutocomplete(origin, originSeqRef, originAbortRef, setOriginSuggestions);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [origin, originFocused, originStopId]);

  useEffect(() => {
    if (!destFocused || destinationStopId) return;
    const timer = window.setTimeout(() => {
      void runStopAutocomplete(destination, destSeqRef, destAbortRef, setDestSuggestions);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [destination, destFocused, destinationStopId]);

  useEffect(() => {
    if (viaFocusedIdx === null) return;
    const targetVia = viaStops[viaFocusedIdx];
    if (!targetVia || targetVia.stop_id) return;
    const idx = viaFocusedIdx;
    const timer = window.setTimeout(() => {
      void runStopAutocomplete(targetVia.stop, viaSeqRef, viaAbortRef, (items) => {
        setViaSuggestions((prev) => ({ ...prev, [idx]: items }));
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [viaStops, viaFocusedIdx]);

  // Re-acquire Screen Wake Lock when returning to visible tab while GPS tracking is active.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVisChange = () => {
      if (
        document.visibilityState === 'visible' &&
        activeJourneyRef.current &&
        trackingModeRef.current === 'gps' &&
        !wakeLockRef.current
      ) {
        const navWl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        if (navWl?.request) {
          void navWl.request('screen').then((lock) => { wakeLockRef.current = lock; }).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  // Passively track current user location on the map even while waiting at a bus stand / origin
  const hasActiveRoute = Boolean(activeRoute);
  useEffect(() => {
    if (!hasActiveRoute || (activeJourney && trackingMode === 'gps')) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null;
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: acc,
        });
      },
      () => {
        // Silently ignore passive geolocation errors so Simulated mode never shows noise
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [hasActiveRoute, activeJourney, trackingMode]);

  useEffect(() => {
    geometryAbortRef.current?.abort();
    geometryAbortRef.current = null;
    const reqSeq = ++geometrySeqRef.current;

    if (!activeRoute) {
      setRouteGeometry(null);
      setGeometryStatus('idle');
      setMapExpanded(false);
      return;
    }

    const controller = new AbortController();
    geometryAbortRef.current = controller;
    setRouteGeometry(null);
    setGeometryStatus('loading');

    void fetchRouteGeometry(activeRoute, controller.signal)
      .then((geo) => {
        if (controller.signal.aborted || reqSeq !== geometrySeqRef.current) return;
        setRouteGeometry(geo);
        setGeometryStatus('ready');
      })
      .catch((err) => {
        if (controller.signal.aborted || reqSeq !== geometrySeqRef.current) return;
        if ((err as { name?: string })?.name === 'AbortError') return;
        setRouteGeometry(null);
        setGeometryStatus('error');
      });

    return () => {
      controller.abort();
    };
  }, [activeRoute]);

  function getActiveSummaryText(result = lastPlanResult, routeIdx = selectedRoute, isRec = recoveryMode): string {
    if (result && result.routes.length > 0) {
      return buildRouteSummarySpeech(result, language, isRec, routeIdx);
    }
    return lastSpokenText || currentLanguage.greeting;
  }

  function speakRouteSummary(result: PlanResponse, isRecovery: boolean, routeIdx = 0) {
    const spoken = buildRouteSummarySpeech(result, language, isRecovery, routeIdx);
    if (spoken) speak(spoken, language, voiceEnabled);
  }

  async function findRoute(
    nextOrigin = origin,
    nextDestination = destination,
    isRecovery = recoveryMode,
    nextOriginStopId: string | null = originStopId,
    nextDestStopId: string | null = destinationStopId,
    nextServiceDate = serviceDate,
    nextDepartureTime = departureTime,
    nextViaStops: ViaStopInput[] = viaStopsRef.current,
  ) {
    setError('');
    setConfirmText('');
    setPendingConfirm(null);
    setSpeechConfirm(null);
    setHindiChoice(null);
    setNotice('');
    setScheduleNote('');
    setLastBusWarning(null);
    setAmbiguousOrigin([]);
    setAmbiguousDest([]);
    setAmbiguousVia({});
    setNearbyAlternatives([]);
    setHighlightedAttraction(null);
    attractionPreviewAbortRef.current?.abort();
    attractionPreviewPayloadRef.current = null;
    setAttractionTripPreview(null);
    cancelSimulationAnimation(true);
    geometryAbortRef.current?.abort();
    setRouteGeometry(null);
    setGeometryStatus('idle');
    setLoading(true);

    let resolvedOriginInput = nextOrigin;
    let resolvedDestInput = nextDestination;
    let resolvedOriginIdInput = nextOriginStopId;
    let resolvedDestIdInput = nextDestStopId;
    let resolvedViaInput = nextViaStops;

    if (!isRecovery) {
      const sentenceSource =
        looksLikeRouteSentence(nextOrigin)
          ? nextOrigin
          : looksLikeRouteSentence(nextDestination)
            ? nextDestination
            : null;
      if (sentenceSource) {
        const parsedSentence = extractPlacesFromTranscript(sentenceSource);
        if (parsedSentence) {
          resolvedOriginInput = parsedSentence.origin;
          resolvedDestInput = parsedSentence.destination;
          resolvedOriginIdInput = null;
          resolvedDestIdInput = null;
          resolvedViaInput = (parsedSentence.viaStops || []).slice(0, 3).map((v) => ({
            stop: v.stop,
            stop_id: null,
            stay_minutes: v.stayMinutes,
          }));
          setOrigin(resolvedOriginInput);
          setOriginStopId(null);
          setDestination(resolvedDestInput);
          setDestinationStopId(null);
          viaStopsRef.current = resolvedViaInput;
          setViaStops(resolvedViaInput);
        }
      }
    }

    const activeViaList = isRecovery
      ? []
      : resolvedViaInput.filter((v) => v.stop.trim() || v.stop_id);

    try {
      const outcome =
        activeViaList.length > 0
          ? await fetchPlanMulti({
              origin: resolvedOriginInput,
              originStopId: resolvedOriginIdInput,
              viaStops: activeViaList,
              destination: resolvedDestInput,
              destinationStopId: resolvedDestIdInput,
              serviceDate: nextServiceDate,
              departureTime: nextDepartureTime,
            })
          : await fetchPlanOrRecover({
              origin: resolvedOriginInput,
              originStopId: resolvedOriginIdInput,
              destination: resolvedDestInput,
              destinationStopId: resolvedDestIdInput,
              serviceDate: nextServiceDate,
              departureTime: nextDepartureTime,
              isRecovery,
            });

      if (outcome.kind === 'ambiguous') {
        const detail = outcome.detail;
        if (detail.resolved_origin) {
          setOrigin(detail.resolved_origin.display_name);
          setOriginStopId(detail.resolved_origin.stop_id);
        }
        if (detail.resolved_destination) {
          setDestination(detail.resolved_destination.display_name);
          setDestinationStopId(detail.resolved_destination.stop_id);
        }
        if (detail.resolved_via_stops && activeViaList.length > 0) {
          setViaStops((prev) =>
            prev.map((item, idx) => {
              const resolved = detail.resolved_via_stops?.[idx];
              return resolved
                ? { ...item, stop: resolved.display_name || resolved.stop_name, stop_id: resolved.stop_id }
                : item;
            }),
          );
        }
        const nextAmbigVia: Record<number, StopCandidate[]> = {};
        for (const vc of detail.via_candidates || []) {
          if (vc.candidates?.length) nextAmbigVia[vc.via_index] = vc.candidates;
        }
        setAmbiguousOrigin(detail.origin_candidates || []);
        setAmbiguousDest(detail.destination_candidates || []);
        setAmbiguousVia(nextAmbigVia);
        setRoutes([]);
        setLastPlanResult(null);
        setStatus('Select exact stop');
        const ambigSpeech =
          language === 'hi-IN'
            ? 'इस नाम से कई बस स्टॉप मिले हैं। कृपया नीचे दी गई सूची में से सही स्टॉप चुनें।'
            : language === 'kn-IN'
              ? 'ಈ ಹೆಸರಿನ ಹಲವು ಬಸ್ ನಿಲ್ದಾಣಗಳಿವೆ. ದಯವಿಟ್ಟು ಕೆಳಗಿನ ಪಟ್ಟಿಯಿಂದ ಸರಿಯಾದ ನಿಲ್ದಾಣವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.'
              : 'Multiple boarding stops matched. Please choose the exact stop from the list.';
        speak(ambigSpeech, language, voiceEnabled);
        return;
      }

      const result = outcome.result;
      setLastPlanResult(result);
      setOrigin(result.origin);
      setDestination(result.destination);
      if (result.origin_stop) setOriginStopId(result.origin_stop.stop_id);
      if (result.destination_stop) setDestinationStopId(result.destination_stop.stop_id);
      if (result.service_date) setServiceDate(result.service_date);
      if (result.departure_time) setDepartureTime(result.departure_time);
      setLastBusWarning(result.last_bus_warning || result.routes[0]?.last_bus_warning || null);
      setRoutes(result.routes);
      setNearbyAlternatives(result.nearby_alternatives || []);
      setSelectedRoute(0);
      cancelSimulationAnimation(true);
      setMapExpanded(false);
      setRecoveryMode(isRecovery);
      setMobileTab('pass');
      setScheduleNote(result.schedule_note || '');
      const rawNotice =
        result.notice ||
        'Scheduled routes from community-maintained BMTC GTFS data (ODbL). Not an official BMTC app.';
      setNotice(rawNotice.replace(/SafarSaathi/g, 'NammaSafar'));
      setStatus(isRecovery ? 'Recovery route ready' : 'Scheduled route options ready');
      speakRouteSummary(result, isRecovery, 0);
    } catch (err) {
      const msg = getErrorMessage(err);
      setRoutes([]);
      setLastPlanResult(null);
      cancelSimulationAnimation(true);
      setMapExpanded(false);
      if (err instanceof PlannerApiError) {
        if (err.nearbyAlternatives && err.nearbyAlternatives.length > 0) {
          setNearbyAlternatives(err.nearbyAlternatives);
        }
        const warn = err.detail?.last_bus_warning as LastBusWarning | undefined;
        if (warn) {
          setLastBusWarning(warn);
        }
        const resolvedOrig = err.detail?.resolved_origin as StopCandidate | undefined;
        if (resolvedOrig?.stop_id) {
          setOrigin(resolvedOrig.display_name || resolvedOrig.stop_name);
          setOriginStopId(resolvedOrig.stop_id);
        }
        const resolvedDest = err.detail?.resolved_destination as StopCandidate | undefined;
        if (resolvedDest?.stop_id) {
          setDestination(resolvedDest.display_name || resolvedDest.stop_name);
          setDestinationStopId(resolvedDest.stop_id);
        }
        const resolvedVias = err.detail?.resolved_via_stops as Array<StopCandidate | null> | undefined;
        if (Array.isArray(resolvedVias)) {
          setViaStops((prev) =>
            prev.map((item, idx) => {
              const r = resolvedVias[idx];
              return r?.stop_id ? { ...item, stop: r.display_name || r.stop_name, stop_id: r.stop_id } : item;
            }),
          );
        }
      }
      setError(msg);
      setStatus('Could not find a route');
      speak(msg, language, voiceEnabled);
    } finally {
      setLoading(false);
    }
  }

  function hasRemainingViaAmbiguity(nextAmbigVia: Record<number, StopCandidate[]> = ambiguousVia): boolean {
    return Object.values(nextAmbigVia).some((list) => list && list.length > 0);
  }

  function pickAmbiguousOrigin(candidate: StopCandidate) {
    setOrigin(candidate.display_name);
    setOriginStopId(candidate.stop_id);
    setAmbiguousOrigin([]);
    if (ambiguousDest.length === 0 && !hasRemainingViaAmbiguity() && (destinationStopId || destination.trim())) {
      void findRoute(candidate.display_name, destination, recoveryMode, candidate.stop_id, destinationStopId);
    }
  }

  function pickAmbiguousDestination(candidate: StopCandidate) {
    setDestination(candidate.display_name);
    setDestinationStopId(candidate.stop_id);
    setAmbiguousDest([]);
    if (ambiguousOrigin.length === 0 && !hasRemainingViaAmbiguity() && (originStopId || origin.trim())) {
      void findRoute(origin, candidate.display_name, recoveryMode, originStopId, candidate.stop_id);
    }
  }

  function pickAmbiguousVia(viaIdx: number, candidate: StopCandidate) {
    const updatedVia = viaStopsRef.current.map((item, idx) =>
      idx === viaIdx ? { ...item, stop: candidate.display_name, stop_id: candidate.stop_id } : item,
    );
    viaStopsRef.current = updatedVia;
    setViaStops(updatedVia);
    const nextAmbigVia = { ...ambiguousVia };
    delete nextAmbigVia[viaIdx];
    setAmbiguousVia(nextAmbigVia);
    if (
      ambiguousOrigin.length === 0 &&
      ambiguousDest.length === 0 &&
      !hasRemainingViaAmbiguity(nextAmbigVia) &&
      (originStopId || origin.trim()) &&
      (destinationStopId || destination.trim())
    ) {
      void findRoute(origin, destination, false, originStopId, destinationStopId, serviceDate, departureTime, updatedVia);
    }
  }

  function handleAddViaStop() {
    if (viaStopsRef.current.length >= 3) return;
    setViaStops((prev) => [...prev, { stop: '', stop_id: null, stay_minutes: 60 }]);
  }

  function handleRemoveViaStop(idx: number) {
    setViaStops((prev) => prev.filter((_, i) => i !== idx));
    setAmbiguousVia({});
    setViaSuggestions({});
    setViaFocusedIdx(null);
  }

  function handleViaStopChange(idx: number, val: string) {
    setViaStops((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, stop: val, stop_id: null } : item)),
    );
    setAmbiguousVia((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
  }

  function handleViaStayChange(idx: number, mins: number) {
    setViaStops((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, stay_minutes: mins } : item)),
    );
  }

  function handlePickViaSuggestion(idx: number, item: StopCandidate) {
    setViaStops((prev) =>
      prev.map((v, i) => (i === idx ? { ...v, stop: item.display_name, stop_id: item.stop_id } : v)),
    );
    setViaSuggestions((prev) => ({ ...prev, [idx]: [] }));
    setViaFocusedIdx(null);
    setAmbiguousVia((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
  }

  function handleApplySafeLeaveBy(hhmm: string) {
    departureTimeDirtyRef.current = true;
    setDepartureTime(hhmm);
    void findRoute(origin, destination, false, originStopId, destinationStopId, serviceDate, hhmm, viaStopsRef.current);
  }

  async function handleTranscript(
    text: string,
    confidence = 1,
    alternatives?: SpeechRecognitionResultLike[],
    targetOverride?: 'full' | 'origin' | 'destination' | 'via' | 'chatbot',
    viaIdxOverride?: number | null,
    inputSource: 'mic' | 'dictation' | 'shortcut' = 'mic',
  ) {
    const cleaned = text.trim();
    const targetMode = targetOverride || voiceTargetRef.current;
    const targetViaIdx = viaIdxOverride !== undefined ? viaIdxOverride : viaVoiceIndexRef.current;
    voiceTargetRef.current = 'full';
    viaVoiceIndexRef.current = null;
    setVoiceTarget('full');
    setListeningViaIdx(null);
    setTranscript(cleaned);
    setSpeechConfirm(null);
    setPendingConfirm(null);
    setHindiChoice(null);
    setError('');
    if (!cleaned) {
      setError(currentLanguage.retry);
      return;
    }

    const activeOrigin = originStateRef.current.text;
    const activeOriginId = originStateRef.current.stopId;
    const activeDest = destStateRef.current.text;
    const activeDestId = destStateRef.current.stopId;
    const activeRecovery = recoveryModeRef.current;

    if (targetMode === 'chatbot') {
      setChatbotInterimText('');
      setChatbotVoiceError('');
      void openAndAskAssistant(cleaned, true);
      return;
    }

    if (targetMode === 'via' || (targetMode === 'full' && !activeRecovery && (activeOrigin.trim() || activeOriginId) && (activeDest.trim() || activeDestId) && isStandaloneViaCommand(cleaned))) {
      const parsedVias = extractViaStopPhrase(cleaned);
      const fallbackStop = extractSingleDestinationPhrase(cleaned) || cleaned;
      const itemsToApply: ViaStopInput[] = (
        parsedVias.length > 0
          ? parsedVias.map((v) => ({ stop: v.stop, stop_id: null, stay_minutes: v.stayMinutes }))
          : [{ stop: fallbackStop, stop_id: null, stay_minutes: 30 }]
      ).filter((v) => Boolean(v.stop));

      if (itemsToApply.length > 0) {
        let nextViaList: ViaStopInput[];
        if (targetViaIdx !== null && targetViaIdx >= 0 && targetViaIdx < viaStopsRef.current.length) {
          nextViaList = viaStopsRef.current.map((existing, idx) =>
            idx === targetViaIdx ? itemsToApply[0] : existing,
          );
          if (itemsToApply.length > 1) {
            nextViaList = [...nextViaList, ...itemsToApply.slice(1)].slice(0, 3);
          }
        } else {
          nextViaList = [...viaStopsRef.current, ...itemsToApply].slice(0, 3);
        }
        viaStopsRef.current = nextViaList;
        setViaStops(nextViaList);
        setAmbiguousVia({});
        if ((activeOrigin.trim() || activeOriginId) && (activeDest.trim() || activeDestId)) {
          await findRoute(
            activeOrigin,
            activeDest,
            false,
            activeOriginId,
            activeDestId,
            serviceDate,
            departureTime,
            nextViaList,
          );
        } else {
          const addedNames = itemsToApply.map((v) => v.stop).join(', ');
          setConfirmText(`Added via stop: ${addedNames}. Enter starting point & destination to search.`);
        }
      }
      return;
    }

    if (
      targetMode === 'full' &&
      gpsAlert &&
      (gpsAlert.kind === 'overshoot' || gpsAlert.kind === 'off_route') &&
      /^(?:recover|reroute|recovery|find recovery|रीकवर|नया मार्ग|ರಿಕವರ್|ಮರುಮಾರ್ಗ)$/i.test(cleaned)
    ) {
      handleTriggerOvershootRecovery(gpsAlert.suggestedRecoveryStop || gpsAlert.stopName);
      return;
    }

    if (
      targetMode === 'full' &&
      /(missed my stop|missed the stop|wrong bus|wrong stop|ಮಿಸ್|ತಪ್ಪು ಬಸ್|ಸ್ಟಾಪ್ ಮಿಸ್|स्टॉप छूट|गलत बस)/i.test(
        cleaned,
      )
    ) {
      setRecoveryMode(true);
      setOrigin('');
      setOriginStopId(null);
      setPendingConfirm(null);
      setRoutes([]);
      setNearbyAlternatives([]);
      setLastPlanResult(null);
      setMobileTab('recovery');
      const msg =
        language === 'hi-IN'
          ? 'कोई बात नहीं। अभी आप किस स्टॉप पर हैं, बताइए—मैं नया मार्ग ढूँढता हूँ।'
          : language === 'kn-IN'
            ? 'ತೊಂದರೆಯಿಲ್ಲ. ನೀವು ಈಗ ಇರುವ ನಿಲ್ದಾಣವನ್ನು ಹೇಳಿ, ನಾನು ಮುಂದಿನ ಮಾರ್ಗವನ್ನು ಹುಡುಕುತ್ತೇನೆ.'
            : 'Tell me the stop where you are now. I’ll look for a scheduled route to your destination.';
      setConfirmText(msg);
      speak(
        language === 'en-IN'
          ? 'No problem. Tell me the stop where you are now, and I will find another route.'
          : msg,
        language,
        voiceEnabled,
      );
      return;
    }

    // Destination-only or Origin-only voice correction keeps the other confirmed stop & its GTFS ID intact.
    if (targetMode === 'destination') {
      const parsedPair = extractPlacesFromTranscript(cleaned);
      const nextDestPhrase = parsedPair?.destination || extractSingleDestinationPhrase(cleaned) || cleaned;
      setDestination(nextDestPhrase);
      setDestinationStopId(null);
      setAmbiguousDest([]);

      if (language === 'hi-IN') {
        const hindiCheck = analyzeHindiConfusableSpeech(
          cleaned,
          confidence,
          alternatives,
          null,
          nextDestPhrase,
          false,
        );
        if (hindiCheck) {
          setHindiChoice({
            field: 'destination',
            heardPhrase: hindiCheck.heardPhrase,
            rrQuery: hindiCheck.rrQuery,
            heardLabel: `“${hindiCheck.heardPhrase}” खोजें`,
            rrLabel: hindiCheck.competingPhrases[0] && hindiCheck.rrQuery === hindiCheck.competingPhrases[0]
              ? (/आर|raj|rr/i.test(hindiCheck.rrQuery) ? 'आर आर नगर (RR Nagar) चुनें' : `“${hindiCheck.rrQuery}” चुनें`)
              : 'आर आर नगर (RR Nagar) चुनें',
            recovery: activeRecovery,
          });
          const clarifyMsg = hindiCheck.hasRrAlternative || hindiCheck.competingPhrases.length > 0
            ? `शुरुआती स्टॉप (${activeOrigin || '—'}) सुरक्षित है। मंज़िल के लिए “${hindiCheck.heardPhrase}” या “${hindiCheck.rrQuery}”?`
            : `मैंने मंज़िल “${hindiCheck.heardPhrase}” सुनी — क्या आप यही चाहते हैं या “आर आर नगर”?`;
          setConfirmText(clarifyMsg);
          speak(clarifyMsg, language, voiceEnabled);
          return;
        }
      }

      if (activeOrigin.trim() || activeOriginId) {
        await findRoute(activeOrigin, nextDestPhrase, activeRecovery, activeOriginId, null);
      } else {
        setConfirmText(`मंज़िल ${nextDestPhrase} चुनी गई। अब शुरुआती स्टॉप चुनें।`);
      }
      return;
    }

    if (targetMode === 'origin') {
      const parsedPair = extractPlacesFromTranscript(cleaned);
      const nextOrigPhrase = parsedPair?.origin || extractRecoveryStopPhrase(cleaned) || cleaned;
      setOrigin(nextOrigPhrase);
      setOriginStopId(null);
      setAmbiguousOrigin([]);
      if (activeDest.trim() || activeDestId) {
        await findRoute(nextOrigPhrase, activeDest, activeRecovery, null, activeDestId);
      } else {
        setConfirmText(`शुरुआती स्टॉप ${nextOrigPhrase} चुना गया। अब मंज़िल बताएं।`);
      }
      return;
    }

    if (
      targetMode === 'full' &&
      inputSource !== 'shortcut' &&
      looksLikeComplexAssistantQuestion(cleaned)
    ) {
      void openAndAskAssistant(cleaned);
      return;
    }

    const found = extractPlacesFromTranscript(cleaned);
    const recPhrase = activeRecovery ? (extractRecoveryStopPhrase(cleaned) || cleaned) : '';
    const singlePhrase = !found && !activeRecovery ? extractSingleDestinationPhrase(cleaned) : '';

    if (language === 'hi-IN') {
      const hindiCheck = analyzeHindiConfusableSpeech(
        cleaned,
        confidence,
        alternatives,
        found,
        recPhrase || singlePhrase,
        activeRecovery,
      );
      if (hindiCheck) {
        if (found) {
          setOrigin(found.origin);
          setOriginStopId(null);
          setDestination(found.destination);
          setDestinationStopId(null);
        } else if (activeRecovery) {
          setOrigin(recPhrase);
          setOriginStopId(null);
        } else {
          setDestination(singlePhrase);
          setDestinationStopId(null);
        }
        setAmbiguousOrigin([]);
        setAmbiguousDest([]);
        const rrBtnLabel = /आर|raj|rr/i.test(hindiCheck.rrQuery)
          ? 'आर आर नगर (RR Nagar) चुनें'
          : `“${hindiCheck.rrQuery}” चुनें`;
        setHindiChoice({
          field: hindiCheck.field,
          heardPhrase: hindiCheck.heardPhrase,
          rrQuery: hindiCheck.rrQuery,
          heardLabel: `“${hindiCheck.heardPhrase}” खोजें`,
          rrLabel: rrBtnLabel,
          recovery: activeRecovery,
        });
        const altDisplay = /आर|raj|rr/i.test(hindiCheck.rrQuery) ? 'आर आर नगर' : hindiCheck.rrQuery;
        const clarifyMsg =
          hindiCheck.hasRrAlternative || hindiCheck.competingPhrases.length > 0
            ? `आवाज़ में “${hindiCheck.heardPhrase}” और “${altDisplay}” दोनों सुने गए। आप किस स्टॉप के लिए मार्ग चाहते हैं?`
            : `मैंने “${hindiCheck.heardPhrase}” सुना — क्या आप यही चाहते हैं या “आर आर नगर (RR Nagar)”?`;
        setConfirmText(clarifyMsg);
        speak(clarifyMsg, language, voiceEnabled);
        return;
      }
    }

    if (found) {
      const nextViaList: ViaStopInput[] = (found.viaStops || []).slice(0, 3).map((v) => ({
        stop: v.stop,
        stop_id: null,
        stay_minutes: v.stayMinutes,
      }));
      viaStopsRef.current = nextViaList;
      setViaStops(nextViaList);
      setOrigin(found.origin);
      setOriginStopId(null);
      setDestination(found.destination);
      setDestinationStopId(null);
      setOriginSuggestions([]);
      setDestSuggestions([]);
      setOriginFocused(false);
      setDestFocused(false);
      setAmbiguousOrigin([]);
      setAmbiguousDest([]);
      setAmbiguousVia({});
      if (inputSource === 'shortcut') {
        await findRoute(
          found.origin,
          found.destination,
          false,
          null,
          null,
          serviceDate,
          departureTime,
          nextViaList,
        );
      } else {
        const promptText =
          language === 'hi-IN'
            ? 'क्या यह सही है?'
            : language === 'kn-IN'
              ? 'ಇದು ಸರಿಯೇ?'
              : 'Is this right?';
        const viaNames = nextViaList.map((v) => v.stop);
        const viaConfirm = viaNames.length > 0 ? ` via ${viaNames.join(', ')}` : '';
        const confirmMsg =
          language === 'hi-IN'
            ? `मैंने ${found.origin} से ${found.destination}${viaNames.length ? ` (${viaNames.join(', ')} होकर)` : ''} सुना। क्या यह सही है?`
            : language === 'kn-IN'
              ? `ನಾನು ${found.origin} ನಿಂದ ${found.destination}${viaNames.length ? ` (${viaNames.join(', ')} ಮೂಲಕ)` : ''} ಎಂದು ಕೇಳಿಸಿಕೊಂಡೆ. ಇದು ಸರಿಯೇ?`
              : `From ${found.origin} to ${found.destination}${viaConfirm}. Is this right?`;
        setPendingConfirm('plan');
        setConfirmText(confirmMsg);
        setSpeechConfirm({
          source: inputSource === 'dictation' ? 'dictation' : 'mic',
          origin: found.origin,
          viaStops: viaNames,
          destination: found.destination,
          mode: 'plan',
          promptText,
        });
        setStatus('Confirm detected stops');
        speak(confirmMsg, language, voiceEnabled);
        void autoResolveParsedStops(
          found.origin,
          found.destination,
          nextViaList,
          inputSource === 'dictation' ? 'dictation' : 'mic',
        );
      }
      return;
    }

    if (activeRecovery) {
      const recStop = recPhrase || cleaned;
      setOrigin(recStop);
      setOriginStopId(null);
      if (activeDest.trim() || activeDestId) {
        if (confidence < 0.55) {
          setPendingConfirm('recovery');
          const confirmMsg =
            language === 'hi-IN'
              ? `मैंने आपका मौजूदा स्टॉप ${recStop} सुना। ${activeDest} तक मार्ग ढूँढें?`
              : language === 'kn-IN'
                ? `ನೀವು ಈಗ ${recStop} ನಲ್ಲಿ ಇದ್ದೀರಿ ಎಂದು ಕೇಳಿಸಿತು. ${activeDest} ಗೆ ಮಾರ್ಗ ಹುಡುಕಲೇ?`
                : `I heard your current stop is ${recStop}. Find a recovery route to ${activeDest}?`;
          setConfirmText(confirmMsg);
          speak(
            language === 'en-IN' ? `I heard ${recStop}. Should I find a recovery route?` : confirmMsg,
            language,
            voiceEnabled,
          );
        } else {
          await findRoute(recStop, activeDest, true, null, activeDestId);
        }
      } else {
        const askDest =
          language === 'hi-IN'
            ? `आपका मौजूदा स्टॉप ${recStop} चुना गया। अब अपनी मंज़िल बताइए।`
            : language === 'kn-IN'
              ? `ನಿಮ್ಮ ಪ್ರಸ್ತುತ ನಿಲ್ದಾಣ ${recStop}. ದಯವಿಟ್ಟು ತಲುಪಬೇಕಾದ ಸ್ಥಳವನ್ನು ತಿಳಿಸಿ.`
              : `I heard ${recStop} as your current stop. Now enter your destination below.`;
        setConfirmText(askDest);
        speak(
          language === 'en-IN' ? `I heard ${recStop}. Please enter your destination below.` : askDest,
          language,
          voiceEnabled,
        );
      }
      return;
    }

    const singleQuery = singlePhrase || extractSingleDestinationPhrase(cleaned);
    // If origin is already locked and user spoke only a destination phrase, keep confirmed origin!
    if ((activeOrigin.trim() || activeOriginId) && singleQuery) {
      setDestination(singleQuery);
      setDestinationStopId(null);
      await findRoute(activeOrigin, singleQuery, false, activeOriginId, null);
      return;
    }

    try {
      const hits = await searchStopsApi(singleQuery, 5);
      if (hits.length > 0) {
        const singleStop = hits.length === 1 ? hits[0] : null;
        const placeName = singleStop ? singleStop.display_name : singleQuery;
        const placeKn = singleStop
          ? cleanKannadaStopForSpeech(singleStop.kannada_name, singleStop.display_name)
          : singleQuery;
        setDestination(placeName);
        setDestinationStopId(singleStop ? singleStop.stop_id : null);
        const msg =
          language === 'hi-IN'
            ? `मंज़िल ${placeName} समझ आई। कृपया शुरुआती स्टॉप चुनें और मार्ग ढूँढें।`
            : language === 'kn-IN'
              ? `ನೀವು ತಲುಪಬೇಕಾದ ಸ್ಥಳ ${placeKn}. ದಯವಿಟ್ಟು ಪ್ರಾರಂಭದ ನಿಲ್ದಾಣವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.`
              : `I heard ${placeName} as your destination. Choose your starting point, then find your route.`;
        setConfirmText(msg);
        speak(
          language === 'en-IN'
            ? `I heard ${placeName} as your destination. Please choose your starting point too.`
            : msg,
          language,
          voiceEnabled,
        );
        return;
      }
    } catch {
      // Fall through to prompt below.
    }

    if (inputSource !== 'shortcut' && cleaned.split(/\s+/).length >= 3) {
      void openAndAskAssistant(cleaned);
      return;
    }

    const fallbackMsg =
      language === 'hi-IN'
        ? 'दोनों स्टॉप समझ नहीं आए। कृपया “मैजेस्टिक से इलेक्ट्रॉनिक सिटी जाना है” बोलें या नीचे लिखें।'
        : language === 'kn-IN'
          ? 'ಎರಡೂ ನಿಲ್ದಾಣಗಳು ಸ್ಪಷ್ಟವಾಗಲಿಲ್ಲ. “ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿಗೆ ಹೋಗಬೇಕು” ಎಂದು ಹೇಳಿ ಅಥವಾ ಕೆಳಗೆ ನಮೂದಿಸಿ.'
          : 'I could not identify both places. Try saying “Majestic to Electronic City”, or enter the places below.';
    setConfirmText(fallbackMsg);
    speak(
      language === 'en-IN'
        ? 'I could not identify both places. Please say your starting point and destination, or enter them below.'
        : fallbackMsg,
      language,
      voiceEnabled,
    );
  }

  async function autoResolveParsedStops(
    originQuery: string,
    destQuery: string,
    viaList: ViaStopInput[],
    sourceKind: 'mic' | 'dictation',
  ) {
    const resolveSeq = ++voiceResolveSeqRef.current;
    try {
      const [oHits, dHits, ...viaHitLists] = await Promise.all([
        searchStopsApi(originQuery, 8),
        searchStopsApi(destQuery, 8),
        ...viaList.map((v) => searchStopsApi(v.stop, 8)),
      ]);
      if (resolveSeq !== voiceResolveSeqRef.current) return;

      let resolvedOriginName = originQuery;
      if (oHits.length > 0) {
        const topO = oHits[0];
        if ((topO.duplicate_name_count ?? 1) <= 1) {
          resolvedOriginName = topO.display_name || topO.stop_name;
          setOrigin(resolvedOriginName);
          setOriginStopId(topO.stop_id);
          originStateRef.current = { text: resolvedOriginName, stopId: topO.stop_id };
        } else {
          setAmbiguousOrigin(oHits);
        }
      }

      let resolvedDestName = destQuery;
      if (dHits.length > 0) {
        const topD = dHits[0];
        if ((topD.duplicate_name_count ?? 1) <= 1) {
          resolvedDestName = topD.display_name || topD.stop_name;
          setDestination(resolvedDestName);
          setDestinationStopId(topD.stop_id);
          destStateRef.current = { text: resolvedDestName, stopId: topD.stop_id };
        } else {
          setAmbiguousDest(dHits);
        }
      }

      const resolvedViaNames: string[] = [];
      const ambigViaMap: Record<number, StopCandidate[]> = {};
      if (viaList.length > 0) {
        const updatedViaList = viaList.map((item, idx) => {
          const vHits = viaHitLists[idx] || [];
          if (vHits.length > 0) {
            const topV = vHits[0];
            if ((topV.duplicate_name_count ?? 1) <= 1) {
              const name = topV.display_name || topV.stop_name;
              resolvedViaNames.push(name);
              return { ...item, stop: name, stop_id: topV.stop_id };
            }
            ambigViaMap[idx] = vHits;
          }
          resolvedViaNames.push(item.stop);
          return item;
        });
        viaStopsRef.current = updatedViaList;
        setViaStops(updatedViaList);
        if (Object.keys(ambigViaMap).length > 0) {
          setAmbiguousVia(ambigViaMap);
        }
      }

      setSpeechConfirm((prev) =>
        prev
          ? {
              ...prev,
              source: sourceKind,
              origin: resolvedOriginName,
              viaStops: resolvedViaNames,
              destination: resolvedDestName,
            }
          : prev,
      );
    } catch {
      // Non-fatal: manual/confirm route search still runs backend resolution cleanly.
    }
  }

  function terminateActiveRecognition() {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    recognitionSessionSeqRef.current += 1;
    const prev = recognitionRef.current;
    if (prev) {
      prev.onresult = null;
      prev.onerror = null;
      prev.onend = null;
      try {
        prev.stop();
      } catch {
        // Ignore if recognition already stopped.
      }
      recognitionRef.current = null;
    }
  }

  function startListening(
    targetMode: 'full' | 'origin' | 'destination' | 'via' | 'chatbot' = 'full',
    viaIdx: number | null = null,
  ) {
    terminateActiveRecognition();
    const sessionSeq = recognitionSessionSeqRef.current;
    if (targetMode === 'chatbot') {
      setChatbotVoiceError('');
      setChatbotInterimText('');
    } else {
      setError('');
      setConfirmText('');
    }
    if (targetMode === 'full') {
      setTranscript('');
    }
    voiceTargetRef.current = targetMode;
    viaVoiceIndexRef.current = targetMode === 'via' ? viaIdx : null;
    setVoiceTarget(targetMode);
    setListeningViaIdx(targetMode === 'via' ? viaIdx : null);
    stopAudioPlayback();
    const SpeechRecognition = getSpeechConstructor();
    if (!SpeechRecognition) {
      voiceTargetRef.current = 'full';
      viaVoiceIndexRef.current = null;
      setVoiceTarget('full');
      setListeningViaIdx(null);
      if (targetMode === 'chatbot') {
        setChatbotVoiceError('Browser Web Speech is unavailable here — box is focused for Wispr Flow or typing.');
        window.setTimeout(() => chatbotInputRef.current?.focus(), 20);
      } else {
        setError(
          'Built-in browser SpeechRecognition is unavailable here. Use the Wispr Flow / dictation box above (focused for you) or Google Chrome.',
        );
        window.setTimeout(() => {
          const refToFocus = isMobileViewport ? mobileDictationInputRef.current : desktopDictationInputRef.current;
          refToFocus?.focus();
        }, 20);
      }
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      let gotFinalResult = false;
      let hadError = false;
      let committed = false;
      let latestSnapshot: {
        rawPrimary: string;
        finalConfidence: number;
        alternatives: SpeechRecognitionResultLike[];
      } | null = null;

      const commitBufferedSpeech = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        if (committed || sessionSeq !== recognitionSessionSeqRef.current) return;
        if (!latestSnapshot?.rawPrimary) return;
        committed = true;
        gotFinalResult = true;
        setListening(false);
        const snap = latestSnapshot;
        if (recognitionRef.current === recognition) {
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
          recognitionRef.current = null;
          try {
            recognition.stop();
          } catch {
            // Ignore if recognition already stopped.
          }
        }
        void handleTranscript(snap.rawPrimary, snap.finalConfidence, snap.alternatives, targetMode, viaIdx, 'mic');
      };

      recognition.lang = language;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 5;
      recognition.onresult = (event) => {
        if (sessionSeq !== recognitionSessionSeqRef.current || committed) return;
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        const combinedPrimaryParts: string[] = [];
        let confSum = 0;
        let confCount = 0;
        let allFinal = event.results.length > 0;
        const altBuckets: string[][] = [];
        for (let r = 0; r < event.results.length; r += 1) {
          const resList = event.results[r];
          if (!resList || resList.length === 0) continue;
          if (resList.isFinal === false) {
            allFinal = false;
          }
          const p0 = resList[0];
          if (p0?.transcript) {
            combinedPrimaryParts.push(p0.transcript.trim());
            if (typeof p0.confidence === 'number' && p0.confidence > 0) {
              confSum += p0.confidence;
              confCount += 1;
            }
          }
          for (let a = 0; a < resList.length; a += 1) {
            const altT = resList[a]?.transcript?.trim();
            if (!altT) continue;
            if (!altBuckets[a]) altBuckets[a] = [];
            altBuckets[a].push(altT);
          }
        }
        const rawPrimary = combinedPrimaryParts.join(' ').trim();
        if (!rawPrimary) return;
        const alternatives: SpeechRecognitionResultLike[] = altBuckets
          .map((parts, idx) => ({
            transcript: parts.join(' ').trim(),
            confidence: idx === 0 && confCount > 0 ? confSum / confCount : undefined,
          }))
          .filter((item) => Boolean(item.transcript));
        const finalConfidence = confCount > 0 ? confSum / confCount : 1;
        latestSnapshot = { rawPrimary, finalConfidence, alternatives };
        if (targetMode === 'chatbot') {
          setChatbotInterimText(rawPrimary);
        } else {
          setTranscript(rawPrimary);
        }

        if (allFinal) {
          // Wait ~850ms of trailing silence so mid-sentence pauses do not prematurely cut off dictation.
          silenceTimerRef.current = window.setTimeout(() => {
            silenceTimerRef.current = null;
            commitBufferedSpeech();
          }, 850);
        }
      };
      recognition.onerror = (event) => {
        if (sessionSeq !== recognitionSessionSeqRef.current) return;
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        if (event.error === 'aborted' && latestSnapshot?.rawPrimary) {
          commitBufferedSpeech();
          return;
        }
        hadError = true;
        voiceTargetRef.current = 'full';
        viaVoiceIndexRef.current = null;
        setVoiceTarget('full');
        setListeningViaIdx(null);
        const messages: Record<string, string> = {
          'not-allowed':
            'Microphone permission is blocked. Allow mic access in browser settings, or dictate in the Wispr Flow box above.',
          'service-not-allowed':
            'This browser blocked built-in Web Speech. Use Wispr Flow (or type your sentence) in the dictation box above.',
          'no-speech': currentLanguage.retry,
          'audio-capture':
            'No microphone was found for Web Speech. Check your mic or dictate in the Wispr Flow box above.',
          network:
            'Browser SpeechRecognition could not reach its speech service (common on Edge/offline). Use the Wispr Flow / dictation box above — it is focused for you.',
          aborted: currentLanguage.retry,
        };
        setError(targetMode === 'chatbot' ? '' : (messages[event.error] || currentLanguage.retry));
        if (targetMode === 'chatbot') {
          setChatbotInterimText('');
          setChatbotVoiceError(
            event.error === 'network' || event.error === 'service-not-allowed' || event.error === 'not-allowed'
              ? 'Browser mic blocked/offline — focus is in the box below so you can use Wispr Flow or type.'
              : currentLanguage.retry,
          );
        }
        setListening(false);
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
        setStatus('Voice input unavailable');
        if (event.error === 'network' || event.error === 'service-not-allowed' || event.error === 'not-allowed') {
          window.setTimeout(() => {
            if (targetMode === 'chatbot') {
              chatbotInputRef.current?.focus();
            } else {
              const refToFocus = isMobileViewport ? mobileDictationInputRef.current : desktopDictationInputRef.current;
              refToFocus?.focus();
            }
          }, 20);
        }
      };
      recognition.onend = () => {
        if (sessionSeq !== recognitionSessionSeqRef.current) return;
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
        setListening(false);
        if (!gotFinalResult && latestSnapshot?.rawPrimary) {
          commitBufferedSpeech();
          return;
        }
        if (!gotFinalResult && !hadError) {
          voiceTargetRef.current = 'full';
          viaVoiceIndexRef.current = null;
          setVoiceTarget('full');
          setListeningViaIdx(null);
          if (targetMode === 'chatbot') {
            setChatbotInterimText('');
            setChatbotVoiceError(currentLanguage.retry);
          } else {
            setError(currentLanguage.retry);
          }
          setStatus('Voice input unavailable');
          return;
        }
        setStatus((prev) => (prev.startsWith('Listening') ? 'Ready when you are' : prev));
      };
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setStatus(
        targetMode === 'destination'
          ? 'Listening for destination…'
          : targetMode === 'origin'
            ? 'Listening for origin…'
            : targetMode === 'via'
              ? `Listening for via stop${viaIdx !== null ? ` ${viaIdx + 1}` : ''}…`
              : targetMode === 'chatbot'
                ? 'Listening for AI Co-Pilot…'
                : 'Listening…',
      );
    } catch {
      if (sessionSeq !== recognitionSessionSeqRef.current) return;
      voiceTargetRef.current = 'full';
      viaVoiceIndexRef.current = null;
      setVoiceTarget('full');
      setListeningViaIdx(null);
      if (targetMode === 'chatbot') {
        setChatbotVoiceError('Could not start microphone. Type or dictate with Wispr Flow below.');
      } else {
        setError('Could not start the microphone. Allow browser mic permission or use the Wispr Flow dictation box above.');
      }
      setListening(false);
    }
  }

  function stopListening() {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    const active = recognitionRef.current;
    if (active) {
      // Call stop() while keeping onresult/onend intact so any interim spoken words finalize and parse cleanly.
      setListening(false);
      setStatus('Finishing speech…');
      try {
        active.stop();
        return;
      } catch {
        // Fall through to full teardown if stop() throws.
      }
    }
    terminateActiveRecognition();
    voiceTargetRef.current = 'full';
    viaVoiceIndexRef.current = null;
    setVoiceTarget('full');
    setListeningViaIdx(null);
    setListening(false);
    setStatus('Ready when you are');
  }

  function handleMicClick() {
    if (listening) {
      stopListening();
    } else {
      startListening();
    }
  }

  function handleSwapStops() {
    stopAudioPlayback();
    setOrigin(destination);
    setOriginStopId(destinationStopId);
    setDestination(origin);
    setDestinationStopId(originStopId);
    setAmbiguousOrigin([]);
    setAmbiguousDest([]);
    setRecoveryMode(false);
  }

  function triggerVibration(pattern: number[]) {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore vibration failures on unsupported desktop browsers.
      }
    }
  }

  function fireDestinationApproachAlert(
    stopName: string,
    stopNameKn?: string | null,
    distanceM?: number,
  ) {
    if (alerted200mRef.current) return;
    alerted200mRef.current = true;
    triggerVibration([500, 200, 500, 200, 800]);
    const route = activeRouteRef.current;
    const busLabel = route?.segments?.[0]?.route_short_name || route?.segments?.[0]?.line_name || route?.label || 'BMTC';
    setApproachAlertModal({
      stopName,
      stopNameKn,
      routeShortName: busLabel,
      distanceM,
    });
    const lang = languageRef.current;
    const vEnabled = voiceEnabledRef.current;
    const msg = buildGpsStopAlertSpeech('approach_200m', stopName, stopNameKn, lang);
    speak(msg, lang, vEnabled, speechRateRef.current);
  }

  function buildShareHref(session: ActiveShareSession): string {
    if (typeof window === 'undefined') return `/?share=${encodeURIComponent(session.token)}`;
    return `${window.location.origin}/?share=${encodeURIComponent(session.token)}`;
  }

  function pushLiveShareUpdate(
    lat: number | null | undefined,
    lng: number | null | undefined,
    arcDistanceM: number | null | undefined,
    currentStopName: string,
    stopsRemaining: number,
    statusLabel: string,
    force = false,
  ) {
    const session = activeShareRef.current;
    if (!session) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastSharePushMsRef.current < 8000) return;
    lastSharePushMsRef.current = nowMs;
    void updateSharedJourneyApi(session.token, {
      lat: lat ?? null,
      lng: lng ?? null,
      arc_distance_m: arcDistanceM ?? null,
      current_stop_name: currentStopName,
      stops_remaining: Math.max(0, stopsRemaining),
      status: statusLabel,
    })
      .then((res) => {
        if (res?.expired) {
          setActiveShare(null);
          activeShareRef.current = null;
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('expired')) {
          setActiveShare(null);
          activeShareRef.current = null;
        }
      });
  }

  async function handleStartShare(durationMinutes: ShareDurationMinutes): Promise<ActiveShareSession | null> {
    const route = activeRouteRef.current;
    if (!route) return null;
    setShareBusy(true);
    setShareError('');
    try {
      const originName = route.stops[0] || originStateRef.current.text || 'Origin';
      const destName = route.stops[route.stops.length - 1] || destStateRef.current.text || 'Destination';
      const viaSummary = viaStopsRef.current
        .filter((v) => v.stop.trim())
        .map((v) => ({ stop_name: v.stop.trim(), stay_minutes: v.stay_minutes }));
      const snap = getSimulationSnapshot();
      const tl = gpsTimelineRef.current;
      const currentCoord = tl ? getMarkerStateAtSnapshot(tl, snap) : null;

      const created = await createSharedJourneyApi({
        origin_name: originName,
        destination_name: destName,
        via_stops: viaSummary,
        route_summary: route,
        geometry: routeGeometry ?? null,
        duration_minutes: durationMinutes,
      });

      const shareUrl =
        typeof window === 'undefined'
          ? `/?share=${encodeURIComponent(created.token)}`
          : `${window.location.origin}/?share=${encodeURIComponent(created.token)}`;
      const session: ActiveShareSession = {
        token: created.token,
        expiresAtUtc: created.expires_at_utc,
        durationMinutes: created.duration_minutes,
        shareUrl,
      };
      setActiveShare(session);
      activeShareRef.current = session;
      lastSharePushMsRef.current = Date.now();
      const initialLat = userLocation?.lat ?? currentCoord?.lat ?? null;
      const initialLng = userLocation?.lng ?? currentCoord?.lon ?? null;
      if (initialLat != null && initialLng != null) {
        pushLiveShareUpdate(
          initialLat,
          initialLng,
          gpsArcDistanceRef.current ?? (tl?.stops[snap.stopIndex]?.globalArcDistanceM ?? 0),
          route.stops[snap.stopIndex] || originName,
          Math.max(0, route.stops.length - 1 - snap.stopIndex),
          snap.trackingMode === 'gps' ? 'live_gps' : snap.activeJourney ? 'simulated' : 'shared',
          true,
        );
      }
      return session;
    } catch (err) {
      setShareError(getErrorMessage(err));
      return null;
    } finally {
      setShareBusy(false);
    }
  }

  function handleStopShare() {
    setActiveShare(null);
    activeShareRef.current = null;
    setShareError('');
  }

  function handleTriggerOvershootRecovery(stopName: string) {
    stopGpsWatch(true);
    setMapExpanded(false);
    setOrigin(stopName);
    setOriginStopId(null);
    setRecoveryMode(true);
    void findRoute(stopName, destination, true, null, destinationStopId, serviceDate, getBengaluruCurrentHHMM(), []);
  }

  function startGpsTracking() {
    if (!activeRoute || activeRoute.stops.length < 2) return;
    if (activeJourneyRef.current && trackingModeRef.current === 'gps') {
      cancelSimulationAnimation(true);
      setStatus('Live GPS stopped');
      return;
    }

    setGpsError('');
    setGpsAlert(null);
    alerted200mRef.current = false;
    setApproachAlertModal(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsError('Live GPS requires HTTPS or localhost. Switch to Simulated mode for insecure HTTP URLs.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Geolocation is not supported in this browser/device. Use Simulated mode instead.');
      return;
    }

    cancelSimulationAnimation(false);
    gpsTrackerStateRef.current = createInitialGpsTrackerState();
    gpsArcDistanceRef.current = 0;
    activeJourneyRef.current = true;
    journeyCompletedRef.current = false;
    stopIndexRef.current = 0;
    setActiveJourney(true);
    setJourneyCompleted(false);
    setStopIndex(0);
    setStatus('Starting live GPS…');
    setGpsStatusText('Acquiring GPS / device location fix…');
    emitSimulationSnapshot();

    // Request Screen Wake Lock when supported (phones/tablets/laptops).
    const navWl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (navWl?.request) {
      void navWl.request('screen').then((lock) => { wakeLockRef.current = lock; }).catch(() => {});
    }

    let lastGpsTimestamp = 0;
    const handleGpsPosition = (pos: GeolocationPosition) => {
      if (!activeJourneyRef.current || trackingModeRef.current !== 'gps') return;
      if (pos.timestamp && pos.timestamp === lastGpsTimestamp) return;
      lastGpsTimestamp = pos.timestamp || Date.now();
      const tl = gpsTimelineRef.current;
      if (!tl) return;
      const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null;
      setUserLocation({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: acc,
      });
      const res = evaluateGpsProgress(tl, gpsTrackerStateRef.current, {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: acc,
      });

        if (!res.accepted || !res.snap) {
          setGpsStatusText(`Waiting for accurate fix (current ±${acc ?? '?'}m > 80m)`);
          return;
        }

        gpsTrackerStateRef.current = res.state;
        gpsArcDistanceRef.current = res.state.arcDistanceM;
        setGpsError('');
        setGpsStatusText(
          `Live GPS ±${acc ?? '?'}m · ${res.snap.distanceToTargetStopM}m to ${res.snap.targetStop?.stopName || 'destination'}`,
        );

        const stopChanged = res.state.confirmedStopIndex !== stopIndexRef.current;
        if (stopChanged) {
          stopIndexRef.current = res.state.confirmedStopIndex;
          setStopIndex(res.state.confirmedStopIndex);
        }
        emitSimulationSnapshot();

        const currentStopObj = tl.stops[res.state.confirmedStopIndex] ?? tl.stops[0];
        const stopsRemainingTotal = Math.max(0, tl.stops.length - 1 - res.state.confirmedStopIndex);
        const arrivedEvent = res.events.some((ev) => ev.type === 'arrived');
        pushLiveShareUpdate(
          pos.coords.latitude,
          pos.coords.longitude,
          res.state.arcDistanceM,
          currentStopObj?.stopName || '',
          stopsRemainingTotal,
          arrivedEvent ? 'arrived' : 'live_gps',
          stopChanged || arrivedEvent,
        );

        const lang = languageRef.current;
        const vEnabled = voiceEnabledRef.current;
        for (const ev of res.events) {
          if (ev.type === 'approach_200m') {
            fireDestinationApproachAlert(ev.stop.stopName, ev.stop.stopNameKn, ev.distanceM);
          } else if (ev.type === 'stage1') {
            triggerVibration([200, 100, 200]);
            const msg = buildGpsStopAlertSpeech(
              'stage1',
              ev.stop.stopName,
              ev.stop.stopNameKn,
              lang,
              ev.stopsRemaining,
              ev.stop.isTransferAlight || ev.stop.isStopover,
            );
            setGpsAlert({
              kind: 'stage1',
              stopName: ev.stop.stopName,
              stopNameKn: ev.stop.stopNameKn,
              stopsRemaining: ev.stopsRemaining,
              distanceM: ev.distanceM,
              message: msg,
            });
            speak(msg, lang, vEnabled, speechRateRef.current);
          } else if (ev.type === 'stage2') {
            triggerVibration([300, 100, 300, 100, 300]);
            const msg = buildGpsStopAlertSpeech(
              'stage2',
              ev.stop.stopName,
              ev.stop.stopNameKn,
              lang,
              ev.stopsRemaining,
              ev.stop.isTransferAlight || ev.stop.isStopover,
            );
            setGpsAlert({
              kind: 'stage2',
              stopName: ev.stop.stopName,
              stopNameKn: ev.stop.stopNameKn,
              stopsRemaining: ev.stopsRemaining,
              distanceM: ev.distanceM,
              message: msg,
            });
            speak(msg, lang, vEnabled, speechRateRef.current);
          } else if (ev.type === 'arrived') {
            triggerVibration([250, 100, 250]);
            const msg = buildGpsStopAlertSpeech('arrived', ev.stop.stopName, ev.stop.stopNameKn, lang);
            setGpsAlert({
              kind: 'arrived',
              stopName: ev.stop.stopName,
              stopNameKn: ev.stop.stopNameKn,
              message: msg,
            });
            activeJourneyRef.current = false;
            journeyCompletedRef.current = true;
            setActiveJourney(false);
            setJourneyCompleted(true);
            setStatus('Arrived via Live GPS');
            stopGpsWatch(false);
            emitSimulationSnapshot();
            speak(msg, lang, vEnabled, speechRateRef.current);
          } else if (ev.type === 'overshoot') {
            triggerVibration([400, 150, 400]);
            const msg = buildGpsStopAlertSpeech('overshoot', ev.stop.stopName, ev.stop.stopNameKn, lang);
            setGpsAlert({
              kind: 'overshoot',
              stopName: ev.stop.stopName,
              stopNameKn: ev.stop.stopNameKn,
              distanceM: ev.overshootMeters,
              suggestedRecoveryStop: ev.suggestedRecoveryStop.stopName,
              message: msg,
            });
            speak(msg, lang, vEnabled, speechRateRef.current);
          } else if (ev.type === 'off_route') {
            triggerVibration([400, 150, 400]);
            const msg = buildGpsStopAlertSpeech(
              'off_route',
              ev.suggestedRecoveryStop.stopName,
              ev.suggestedRecoveryStop.stopNameKn,
              lang,
            );
            setGpsAlert({
              kind: 'off_route',
              stopName: ev.suggestedRecoveryStop.stopName,
              stopNameKn: ev.suggestedRecoveryStop.stopNameKn,
              distanceM: ev.perpendicularDistanceM,
              suggestedRecoveryStop: ev.suggestedRecoveryStop.stopName,
              message: msg,
            });
            speak(msg, lang, vEnabled, speechRateRef.current);
          }
        }
    };

    navigator.geolocation.getCurrentPosition(
      handleGpsPosition,
      () => {},
      {
        enableHighAccuracy: true,
        maximumAge: 10000,
        timeout: 10000,
      },
    );

    const watchId = navigator.geolocation.watchPosition(
      handleGpsPosition,
      (geoErr) => {
        if (geoErr.code === 1) {
          setGpsError('Location permission denied. Allow location access in browser settings or switch to Simulated mode.');
          cancelSimulationAnimation(true);
        } else if (geoErr.code === 2) {
          setGpsError('Location unavailable right now. Move near a window or switch to Simulated mode.');
        } else if (geoErr.code === 3) {
          setGpsStatusText('Location fix timed out — still listening for GPS…');
        } else {
          setGpsError('Unable to read device GPS. Switch to Simulated mode.');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      },
    );
    gpsWatchIdRef.current = watchId;
  }

  function handleChangeTrackingMode(nextMode: TrackingMode) {
    if (nextMode === trackingModeRef.current) return;
    cancelSimulationAnimation(true);
    trackingModeRef.current = nextMode;
    setTrackingMode(nextMode);
    setGpsError('');
    setGpsAlert(null);
    setGpsStatusText('');
  }

  function startJourney() {
    if (trackingModeRef.current === 'gps') {
      startGpsTracking();
      return;
    }
    if (!activeRoute || activeRoute.stops.length < 2) return;
    cancelSimulationAnimation(false);
    alerted200mRef.current = false;
    setApproachAlertModal(null);
    activeJourneyRef.current = true;
    journeyCompletedRef.current = false;
    stopIndexRef.current = 0;
    setActiveJourney(true);
    setJourneyCompleted(false);
    setStopIndex(0);
    setStatus('Simulated journey in progress');
    emitSimulationSnapshot();
    const firstTl = gpsTimelineRef.current;
    const firstSnap = getSimulationSnapshot();
    const firstCoord = firstTl ? getMarkerStateAtSnapshot(firstTl, firstSnap) : null;
    pushLiveShareUpdate(
      firstCoord?.lat ?? null,
      firstCoord?.lon ?? null,
      0,
      activeRoute.stops[0] || origin,
      Math.max(0, activeRoute.stops.length - 1),
      'simulated',
      true,
    );
    const firstLeg = activeRoute.segments[0];
    const bus = firstLeg?.route_short_name || firstLeg?.line_name || '';
    const startName = activeRoute.stops[0] || origin;
    const nextName = activeRoute.stops[1];
    const startKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[0], startName);
    const nextKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[1], nextName);
    const busKn = formatBusNumberForKannadaSpeech(bus);
    const message =
      language === 'hi-IN'
        ? `आपकी सिम्युलेटेड यात्रा ${startName} से बस ${bus} में शुरू होती है। अगला स्टॉप ${nextName} है।`
        : language === 'kn-IN'
          ? `ಪ್ರಯಾಣ ${startKn} ನಿಂದ ಬಸ್ ${busKn} ನಲ್ಲಿ ಶುರುವಾಗುತ್ತದೆ. ಮುಂದಿನ ನಿಲ್ದಾಣ ${nextKn}.`
          : `Simulated journey starting at ${startName} on bus ${bus}. Next stop is ${nextName}.`;
    speak(message, language, voiceEnabled);
  }

  function announceArrivalAtStop(route: RouteOption, nextIdx: number) {
    const lang = languageRef.current;
    const vEnabled = voiceEnabledRef.current;
    const lastIdx = route.stops.length - 1;
    const destName = route.stops[lastIdx] || destStateRef.current.text;
    const tl = gpsTimelineRef.current;
    const arcAtStop = tl ? (tl.stops[nextIdx]?.globalArcDistanceM ?? 0) : 0;
    const coordAtStop = tl
      ? getMarkerStateAtSnapshot(tl, {
          activeJourney: nextIdx < lastIdx,
          journeyCompleted: nextIdx >= lastIdx,
          stopIndex: nextIdx,
          fromStopIndex: nextIdx,
          toStopIndex: nextIdx,
          progress: 0,
          isAnimating: false,
          isWalking: false,
          trackingMode: 'simulated',
          gpsArcDistanceM: null,
        })
      : null;
    pushLiveShareUpdate(
      coordAtStop?.lat ?? null,
      coordAtStop?.lon ?? null,
      arcAtStop,
      route.stops[nextIdx] || destName,
      Math.max(0, lastIdx - nextIdx),
      nextIdx >= lastIdx ? 'arrived' : 'simulated',
      true,
    );

    if (nextIdx >= lastIdx) {
      activeJourneyRef.current = false;
      journeyCompletedRef.current = true;
      setActiveJourney(false);
      setJourneyCompleted(true);
      setStatus('Simulated arrival at destination');
      const destKn = cleanKannadaStopForSpeech(route.stops_kn?.[lastIdx], destName);
      const message =
        lang === 'hi-IN'
          ? `आप ${destName} पहुँच गए हैं। आपकी यात्रा शुभ हो।`
          : lang === 'kn-IN'
            ? `ನೀವು ${destKn} ತಲುಪಿದ್ದೀರಿ. ನಿಮ್ಮ ಪ್ರಯಾಣ ಸುಖಕರವಾಗಿರಲಿ.`
            : `You have reached ${destName}. Have a safe journey.`;
      speak(message, lang, vEnabled, speechRateRef.current);
      return;
    }

    if (tl && !alerted200mRef.current) {
      const totalArc = tl.totalArcDistanceM ?? tl.stops[lastIdx]?.globalArcDistanceM ?? 0;
      const remDistM = Math.max(0, totalArc - arcAtStop);
      if (totalArc > 0 && remDistM <= 200) {
        fireDestinationApproachAlert(destName, route.stops_kn?.[lastIdx], Math.round(remDistM));
        return;
      }
    }

    const currName = route.stops[nextIdx];
    const nextName = route.stops[nextIdx + 1];
    const currKn = cleanKannadaStopForSpeech(route.stops_kn?.[nextIdx], currName);
    const nextKn = cleanKannadaStopForSpeech(route.stops_kn?.[nextIdx + 1], nextName);
    const message =
      lang === 'hi-IN'
        ? `अगला स्टॉप ${nextName} है। आप अभी ${currName} पर हैं।`
        : lang === 'kn-IN'
          ? `ನೀವು ಈಗ ${currKn} ನಲ್ಲಿ ಇದ್ದೀರಿ. ಮುಂದಿನ ನಿಲ್ದಾಣ ${nextKn}.`
          : `Next stop: ${nextName}. Simulated position: ${currName}.`;
    speak(message, lang, vEnabled, speechRateRef.current);
  }

  function advanceStop() {
    const route = activeRouteRef.current;
    if (!route || !activeJourneyRef.current) return;
    if (animStateRef.current?.active) return;

    const current = stopIndexRef.current;
    const next = current + 1;
    if (next >= route.stops.length) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

    if (prefersReducedMotion) {
      stopIndexRef.current = next;
      setStopIndex(next);
      emitSimulationSnapshot();
      announceArrivalAtStop(route, next);
      return;
    }

    const isWalking = isStepWalkingTransition(route, current);
    const durationMs = isWalking ? 650 : 900;
    const startTimeMs = performance.now();

    animStateRef.current = {
      active: true,
      fromStopIndex: current,
      toStopIndex: next,
      startTimeMs,
      durationMs,
      isWalking,
    };
    setIsAnimating(true);
    emitSimulationSnapshot();

    const stepFrame = (now: number) => {
      const anim = animStateRef.current;
      if (!anim || !anim.active || activeRouteRef.current?.id !== route.id) {
        rafIdRef.current = null;
        return;
      }
      const raw = (now - anim.startTimeMs) / anim.durationMs;
      if (raw < 1) {
        const tl = gpsTimelineRef.current;
        if (tl && !alerted200mRef.current) {
          const fromDist = tl.stops[anim.fromStopIndex]?.globalArcDistanceM ?? 0;
          const toDist = tl.stops[anim.toStopIndex]?.globalArcDistanceM ?? fromDist;
          const currentArc = fromDist + (toDist - fromDist) * Math.max(0, raw);
          const totalArc = tl.totalArcDistanceM ?? tl.stops[route.stops.length - 1]?.globalArcDistanceM ?? 0;
          const remToDestM = Math.max(0, totalArc - currentArc);
          if (totalArc > 0 && remToDestM <= 200) {
            const lastIdx = route.stops.length - 1;
            const destStopName = route.stops[lastIdx] || destStateRef.current.text;
            fireDestinationApproachAlert(destStopName, route.stops_kn?.[lastIdx], Math.round(remToDestM));
          }
        }
        emitSimulationSnapshot();
        rafIdRef.current = window.requestAnimationFrame(stepFrame);
        return;
      }

      animStateRef.current = null;
      rafIdRef.current = null;
      stopIndexRef.current = anim.toStopIndex;
      setIsAnimating(false);
      setStopIndex(anim.toStopIndex);
      emitSimulationSnapshot();
      announceArrivalAtStop(route, anim.toStopIndex);
    };

    rafIdRef.current = window.requestAnimationFrame(stepFrame);
  }

  function useMissedStopFlow() {
    cancelSimulationAnimation(true);
    geometryAbortRef.current?.abort();
    setRouteGeometry(null);
    setGeometryStatus('idle');
    setMapExpanded(false);
    setRecoveryMode(true);
    setPendingConfirm(null);
    const uiMsg =
      language === 'hi-IN'
        ? 'अभी आप किस बस स्टॉप पर हैं, चुनें और फिर नया मार्ग खोजें।'
        : language === 'kn-IN'
          ? 'ನೀವು ಈಗ ಇರುವ ನಿಲ್ದಾಣವನ್ನು ಹುಡುಕಿ ಆಯ್ಕೆ ಮಾಡಿ, ನಂತರ ಮಾರ್ಗ ಹುಡುಕಿ.'
          : 'Search and select the stop where you are now, then choose Find recovery route.';
    setConfirmText(uiMsg);
    setOrigin('');
    setOriginStopId(null);
    setOriginSuggestions([]);
    setAmbiguousOrigin([]);
    setRoutes([]);
    setLastPlanResult(null);
    setError('');
    speak(
      language === 'en-IN'
        ? 'That is okay. Tell me where you are now, and I will find a scheduled route.'
        : uiMsg,
      language,
      voiceEnabled,
    );
  }

  function handleRunRecoverySearch(overrideStopName?: string) {
    const queryStop = (overrideStopName ?? origin).trim();
    if (!queryStop && !originStopId) return;
    if (overrideStopName) {
      setOrigin(overrideStopName);
      setOriginStopId(null);
      setRecoveryMode(true);
      void findRoute(overrideStopName, destination, true, null, destinationStopId);
    } else {
      void findRoute(origin, destination, true, originStopId, destinationStopId);
    }
  }

  function chooseRoute(index: number) {
    cancelSimulationAnimation(true);
    setHighlightedAttraction(null);
    attractionPreviewAbortRef.current?.abort();
    attractionPreviewPayloadRef.current = null;
    setAttractionTripPreview(null);
    setSelectedRoute(index);
    const route = routes[index];
    if (route) {
      speak(buildRouteChoiceSpeech(route, language, recoveryMode), language, voiceEnabled);
    }
  }

  /** Called when the rider explicitly clicks a route card — selects AND opens the expanded map. */
  function chooseRouteAndOpen(index: number) {
    chooseRoute(index);
    openedViaCardRef.current = true;
    const targetMap = isMobileViewport ? mobileCardRefsRef.current : desktopCardRefsRef.current;
    modalReturnFocusRef.current = targetMap.get(index) ?? null;
    setMapExpanded(true);
  }

  function openExpandedMapFromPreview() {
    openedViaCardRef.current = false;
    modalReturnFocusRef.current = null;
    setMapExpanded(true);
  }

  function handleReset() {
    voiceResolveSeqRef.current += 1;
    stopAudioPlayback();
    cancelSimulationAnimation(true);
    geometryAbortRef.current?.abort();
    setRouteGeometry(null);
    setGeometryStatus('idle');
    setMapExpanded(false);
    setOrigin('');
    setOriginStopId(null);
    setDestination('');
    setDestinationStopId(null);
    setOriginSuggestions([]);
    setDestSuggestions([]);
    setAmbiguousOrigin([]);
    setAmbiguousDest([]);
    setViaStops([]);
    viaStopsRef.current = [];
    setViaSuggestions({});
    setAmbiguousVia({});
    setViaFocusedIdx(null);
    setLastBusWarning(null);
    setConductorContext(null);
    alerted200mRef.current = false;
    setApproachAlertModal(null);
    setActiveShare(null);
    activeShareRef.current = null;
    setShareError('');
    setRoutes([]);
    setNearbyAlternatives([]);
    setLastPlanResult(null);
    setError('');
    setConfirmText('');
    setPendingConfirm(null);
    setSpeechConfirm(null);
    setHindiChoice(null);
    setVoiceBackendNote('');
    setNotice('');
    setScheduleNote('');
    setRecoveryMode(false);
    setTranscript('');
    setDictationText('');
    departureTimeDirtyRef.current = false;
    setServiceDate(getBengaluruTodayIso());
    setDepartureTime(getBengaluruCurrentHHMM());
    setHighlightedAttraction(null);
    setActiveSpokenAttractionId(null);
    attractionPreviewAbortRef.current?.abort();
    attractionPreviewPayloadRef.current = null;
    setAttractionTripPreview(null);
    setStatus('Ready when you are');
  }

  useEffect(() => {
    if (!speaking) {
      setActiveSpokenAttractionId(null);
    }
  }, [speaking]);

  function toShortLang(lang: Language): 'en' | 'hi' | 'kn' {
    return lang === 'hi-IN' ? 'hi' : lang === 'kn-IN' ? 'kn' : 'en';
  }

  function handleShowAttractionOnMap(attraction: AttractionItem) {
    setHighlightedAttraction(attraction);
  }

  function handleClearAttractionHighlight() {
    setHighlightedAttraction(null);
  }

  function handleHearAttraction(attraction: AttractionItem) {
    const shortLang = toShortLang(language);
    const name = attraction.name[shortLang] || attraction.name.en;
    const desc = attraction.description[shortLang] || attraction.description.en;
    const text = `${name}. ${desc}`;
    setActiveSpokenAttractionId(attraction.id);
    speak(text, language, true);
  }

  async function handlePreviewAddAttraction(attraction: AttractionItem) {
    const finalSeg = activeRoute?.segments?.[activeRoute.segments.length - 1];
    const origDestId = finalSeg?.alighting_stop?.stop_id || destinationStopId || null;
    const origDestName = finalSeg?.alighting_stop?.stop_name || destination || '';

    if ((!origin.trim() && !originStopId) || !origDestName) {
      setAttractionTripPreview({
        status: 'unavailable',
        attraction,
        reason: 'Select an origin and destination route first.',
      });
      return;
    }

    if (viaStopsRef.current.length >= 3) {
      setAttractionTripPreview({
        status: 'unavailable',
        attraction,
        reason: 'Maximum 3 intermediate stopovers reached. Remove a stopover before adding this place.',
      });
      return;
    }

    if (origDestId && attraction.nearest_stop_id === origDestId) {
      setAttractionTripPreview({
        status: 'unavailable',
        attraction,
        reason: `Your route already ends at ${attraction.nearest_stop_name} (${attraction.stop_distance_m} m straight-line to the entrance).`,
      });
      return;
    }

    attractionPreviewAbortRef.current?.abort();
    const controller = new AbortController();
    attractionPreviewAbortRef.current = controller;
    attractionPreviewPayloadRef.current = null;
    setAttractionTripPreview({
      status: 'loading',
      attraction,
    });

    const nextViaStops: ViaStopInput[] = [
      ...viaStopsRef.current,
      { stop: origDestName, stop_id: origDestId, stay_minutes: 30 },
    ];

    try {
      const outcome = await fetchPlanMulti({
        origin: origin || (lastPlanResult?.origin ?? ''),
        originStopId: originStopId || null,
        viaStops: nextViaStops,
        destination: attraction.nearest_stop_name,
        destinationStopId: attraction.nearest_stop_id,
        serviceDate,
        departureTime,
      });
      if (controller.signal.aborted) return;

      if (outcome.kind !== 'ok' || !outcome.result.routes || outcome.result.routes.length === 0) {
        const msg =
          outcome.kind === 'ok'
            ? outcome.result.notice ||
              `No feasible onward bus found from ${origDestName} to ${attraction.nearest_stop_name} after ${departureTime}. You can still view it on the map.`
            : `No feasible onward bus found from ${origDestName} to ${attraction.nearest_stop_name} after ${departureTime}. You can still view it on the map.`;
        setAttractionTripPreview({
          status: 'unavailable',
          attraction,
          reason: msg,
        });
        return;
      }

      const payload = outcome.result;
      const previewRoute = payload.routes[0];
      const lastSeg = previewRoute.segments[previewRoute.segments.length - 1];
      attractionPreviewPayloadRef.current = {
        attraction,
        payload,
        nextViaStops,
        nextDestName: attraction.nearest_stop_name,
        nextDestId: attraction.nearest_stop_id,
      };
      setAttractionTripPreview({
        status: 'ready',
        attraction,
        planResult: payload,
        originalDestName: origDestName,
        proposedStopName: lastSeg?.alighting_stop?.stop_name || attraction.nearest_stop_name,
        stayMinutes: 30,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg =
        err instanceof Error
          ? err.message
          : `Could not find a bus leg to ${attraction.nearest_stop_name}.`;
      setAttractionTripPreview({
        status: 'unavailable',
        attraction,
        reason: msg,
      });
    }
  }

  function handleConfirmAddAttraction() {
    const saved = attractionPreviewPayloadRef.current;
    if (!saved) return;
    const { payload, nextViaStops, nextDestName, nextDestId, attraction } = saved;
    cancelSimulationAnimation(true);
    setViaStops(nextViaStops);
    viaStopsRef.current = nextViaStops;
    setDestination(nextDestName);
    setDestinationStopId(nextDestId);
    setRoutes(payload.routes);
    setSelectedRoute(0);
    setLastPlanResult(payload);
    setNotice(payload.notice || '');
    setScheduleNote(payload.schedule_note || '');
    setHighlightedAttraction(null);
    setAttractionTripPreview(null);
    attractionPreviewPayloadRef.current = null;
    const shortLang = toShortLang(language);
    const label = attraction.name[shortLang] || attraction.name.en;
    setStatus(`Added ${label} to your trip`);
  }

  function handleCancelAddAttraction() {
    attractionPreviewAbortRef.current?.abort();
    attractionPreviewPayloadRef.current = null;
    setAttractionTripPreview(null);
  }

  function handleToggleChatbotSpeakReplies() {
    setChatbotSpeakReplies((prev) => {
      const next = !prev;
      if (!next) stopAudioPlayback();
      return next;
    });
  }

  function handleOpenChatbot() {
    chatbotOpenRef.current = true;
    setChatbotOpen(true);
  }

  function handleCloseChatbot() {
    chatbotOpenRef.current = false;
    setChatbotOpen(false);
    onSpeechEndFollowUpRef.current = null;
    if (voiceTargetRef.current === 'chatbot' && listening) {
      stopListening();
    }
    setChatbotInterimText('');
  }

  function handleToggleChatbotVoiceLoop() {
    setChatbotVoiceLoop((prev) => {
      const next = !prev;
      chatbotVoiceLoopRef.current = next;
      if (next && !chatbotSpeakReplies) {
        setChatbotSpeakReplies(true);
      }
      return next;
    });
  }

  function handleChatbotMicClick() {
    if (listening && voiceTargetRef.current === 'chatbot') {
      stopListening();
    } else {
      startListening('chatbot');
    }
  }

  async function openAndAskAssistant(rawText: string, fromVoice = false) {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    chatbotOpenRef.current = true;
    setChatbotOpen(true);
    setChatbotVoiceError('');
    setConfirmText('');
    setError('');
    setPendingConfirm(null);
    setSpeechConfirm(null);

    const userMsg: AssistantChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: trimmed,
    };
    const priorHistory = chatbotMessagesRef.current.slice(-8).map((m) => ({
      role: m.role,
      text: m.text,
    }));
    const nextHistory = [...chatbotMessagesRef.current, userMsg];
    chatbotMessagesRef.current = nextHistory;
    setChatbotMessages(nextHistory);
    setChatbotLoading(true);

    assistantAbortRef.current?.abort();
    const controller = new AbortController();
    assistantAbortRef.current = controller;

    try {
      const res = await askAssistant(
        {
          message: trimmed,
          lang: languageRef.current,
          history: priorHistory,
          context: {
            origin: originStateRef.current.text || undefined,
            destination: destStateRef.current.text || undefined,
            current_stop: recoveryModeRef.current ? (originStateRef.current.text || undefined) : undefined,
          },
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const assistantMsg: AssistantChatMessage = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: res.reply,
        ui_action: res.ui_action,
        tools_used: res.tools_used,
        source: res.source,
      };
      const updated = [...chatbotMessagesRef.current, assistantMsg];
      chatbotMessagesRef.current = updated;
      setChatbotMessages(updated);
      const shouldSpeak = chatbotSpeakReplies && (voiceEnabledRef.current || fromVoice || chatbotVoiceLoopRef.current);
      if (shouldSpeak) {
        const shouldAutoContinue =
          chatbotVoiceLoopRef.current && res.ui_action?.type === 'NONE';
        speak(
          res.reply.replace(/\*\*/g, ''),
          languageRef.current,
          true,
          speechRateRef.current,
          shouldAutoContinue
            ? () => {
                if (chatbotOpenRef.current && chatbotVoiceLoopRef.current) {
                  startListening('chatbot');
                }
              }
            : undefined,
        );
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      const failMsg: AssistantChatMessage = {
        id: `a-${Date.now()}-err`,
        role: 'assistant',
        text:
          languageRef.current === 'hi-IN'
            ? 'माफ़ कीजिए, अभी AI सह-पायलट से संपर्क नहीं हो पाया। कृपया नीचे दिए बॉक्स से रूट खोजें।'
            : languageRef.current === 'kn-IN'
              ? 'ಕ್ಷಮಿಸಿ, AI ಸಹಾಯಕರಿಗೆ ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಕೆಳಗಿನ ಫಾರ್ಮ್ ಬಳಸಿ ಮಾರ್ಗ ಹುಡುಕಿ.'
              : 'Sorry, I could not reach the BMTC AI Co-Pilot right now. You can still search stops directly on the page.',
        source: 'fallback',
      };
      const updated = [...chatbotMessagesRef.current, failMsg];
      chatbotMessagesRef.current = updated;
      setChatbotMessages(updated);
    } finally {
      if (assistantAbortRef.current === controller) {
        assistantAbortRef.current = null;
        setChatbotLoading(false);
      }
    }
  }

  function handleApplyAssistantUiAction(action: AssistantUiAction) {
    const p = action.payload;
    if (!p || action.type === 'NONE') return;
    const isRec = action.type === 'APPLY_RECOVERY';
    const nextOrig = (isRec ? p.current_stop || p.origin : p.origin) || '';
    const nextDest = p.destination || '';
    const nextOrigId = p.origin_stop_id ?? null;
    const nextDestId = p.destination_stop_id ?? null;
    const nextVia: ViaStopInput[] = isRec
      ? []
      : (p.via_stops || []).slice(0, 3).map((v) => ({
          stop: v.stop,
          stop_id: null,
          stay_minutes: v.stay_minutes || 30,
        }));
    setRecoveryMode(isRec);
    recoveryModeRef.current = isRec;
    setOrigin(nextOrig);
    setOriginStopId(nextOrigId);
    originStateRef.current = { text: nextOrig, stopId: nextOrigId };
    setDestination(nextDest);
    setDestinationStopId(nextDestId);
    destStateRef.current = { text: nextDest, stopId: nextDestId };
    viaStopsRef.current = nextVia;
    setViaStops(nextVia);
    chatbotOpenRef.current = false;
    setChatbotOpen(false);
    if (isMobileViewport) {
      setMobileTab(isRec ? 'recovery' : 'pass');
    }
    void findRoute(
      nextOrig,
      nextDest,
      isRec,
      nextOrigId,
      nextDestId,
      p.service_date || serviceDate,
      p.departure_time || departureTime,
      nextVia,
    );
  }

  function handleRunShortcut(sc: VoiceDemoShortcut) {
    if (sc.id === 'silk-rec') {
      if (!destination.trim()) {
        setDestination('Electronic City');
        setDestinationStopId('5X5TGqzP');
      }
      setRecoveryMode(true);
      if (language === 'en-IN') {
        void handleTranscript('I missed my stop', 1);
      } else {
        setTranscript(sc.text[language]);
        setOrigin(sc.text[language]);
        setOriginStopId(null);
        void findRoute(sc.text[language], destination.trim() || 'Electronic City', true, null, destinationStopId || '5X5TGqzP');
      }
      return;
    }
    void handleTranscript(sc.text[language], 1, undefined, 'full', null, 'shortcut');
  }

  function handleDictationChange(val: string) {
    setDictationText(val);
    if (dictationDebounceRef.current !== null) {
      window.clearTimeout(dictationDebounceRef.current);
      dictationDebounceRef.current = null;
    }
    const trimmed = val.trim();
    if (!trimmed) return;
    dictationDebounceRef.current = window.setTimeout(() => {
      dictationDebounceRef.current = null;
      const isRecoveryPhrase = /(missed my stop|missed the stop|wrong bus|wrong stop|ಮಿಸ್|ತಪ್ಪು ಬಸ್|ಸ್ಟಾಪ್ ಮಿಸ್|स्टॉप छूट|गलत बस)/i.test(
        trimmed,
      );
      if (looksLikeRouteSentence(trimmed) || isStandaloneViaCommand(trimmed) || isRecoveryPhrase || looksLikeComplexAssistantQuestion(trimmed)) {
        void handleTranscript(trimmed, 1, undefined, 'full', null, 'dictation');
      }
    }, 650);
  }

  function handleDictationSubmit(overrideText?: string) {
    if (dictationDebounceRef.current !== null) {
      window.clearTimeout(dictationDebounceRef.current);
      dictationDebounceRef.current = null;
    }
    const text = (overrideText ?? dictationText).trim();
    if (!text) return;
    void handleTranscript(text, 1, undefined, 'full', null, 'dictation');
  }

  function scheduleSentenceInterception(val: string, field: 'origin' | 'destination', immediate = false) {
    if (fieldInterceptTimerRef.current !== null) {
      window.clearTimeout(fieldInterceptTimerRef.current);
      fieldInterceptTimerRef.current = null;
    }
    const trimmed = val.trim();
    if (!trimmed || !looksLikeRouteSentence(trimmed)) return;
    if (immediate) {
      void handleTranscript(trimmed, 1, undefined, 'full', null, 'dictation');
      return;
    }
    fieldInterceptTimerRef.current = window.setTimeout(() => {
      fieldInterceptTimerRef.current = null;
      const curVal = (field === 'origin' ? originStateRef.current.text : destStateRef.current.text).trim();
      if (looksLikeRouteSentence(curVal)) {
        void handleTranscript(curVal, 1, undefined, 'full', null, 'dictation');
      }
    }, 450);
  }

  function handleOriginFieldChange(val: string) {
    setOrigin(val);
    setOriginStopId(null);
    setAmbiguousOrigin([]);
    originStateRef.current = { text: val, stopId: null };
    scheduleSentenceInterception(val, 'origin', false);
  }

  function handleDestFieldChange(val: string) {
    setDestination(val);
    setDestinationStopId(null);
    setAmbiguousDest([]);
    destStateRef.current = { text: val, stopId: null };
    scheduleSentenceInterception(val, 'destination', false);
  }

  function handleFlushSentenceField(val: string, field: 'origin' | 'destination') {
    if (looksLikeRouteSentence(val)) {
      scheduleSentenceInterception(val, field, true);
    } else if ((origin.trim() || originStopId) && (destination.trim() || destinationStopId)) {
      void findRoute(origin, destination, recoveryMode, originStopId, destinationStopId);
    }
  }

  function handleConfirmSpeechRoute() {
    const mode = speechConfirm?.mode || pendingConfirm || 'plan';
    setSpeechConfirm(null);
    setPendingConfirm(null);
    setConfirmText('');
    if (mode === 'recovery') {
      void findRoute(origin, destination, true, originStopId, destinationStopId);
    } else {
      void findRoute(origin, destination, false, originStopId, destinationStopId, serviceDate, departureTime, viaStopsRef.current);
    }
  }

  function handleRepeatSpeechRoute() {
    voiceResolveSeqRef.current += 1;
    const src = speechConfirm?.source || 'mic';
    stopAudioPlayback();
    terminateActiveRecognition();
    if (dictationDebounceRef.current !== null) {
      window.clearTimeout(dictationDebounceRef.current);
      dictationDebounceRef.current = null;
    }
    if (fieldInterceptTimerRef.current !== null) {
      window.clearTimeout(fieldInterceptTimerRef.current);
      fieldInterceptTimerRef.current = null;
    }
    setOrigin('');
    setOriginStopId(null);
    originStateRef.current = { text: '', stopId: null };
    setDestination('');
    setDestinationStopId(null);
    destStateRef.current = { text: '', stopId: null };
    setViaStops([]);
    viaStopsRef.current = [];
    setOriginSuggestions([]);
    setDestSuggestions([]);
    setViaSuggestions({});
    setAmbiguousOrigin([]);
    setAmbiguousDest([]);
    setAmbiguousVia({});
    setSpeechConfirm(null);
    setPendingConfirm(null);
    setConfirmText('');
    setHindiChoice(null);
    setTranscript('');
    setError('');
    if (src === 'dictation') {
      setDictationText('');
      window.setTimeout(() => {
        const refToFocus = isMobileViewport ? mobileDictationInputRef.current : desktopDictationInputRef.current;
        refToFocus?.focus();
      }, 20);
    } else {
      startListening('full');
    }
  }

  function handleChooseHeardHindiStop() {
    if (!hindiChoice) return;
    const choice = hindiChoice;
    setHindiChoice(null);
    setConfirmText('');
    if (choice.field === 'single') {
      setDestination(choice.heardPhrase);
      setDestinationStopId(null);
      if (origin.trim() || originStopId) {
        void findRoute(origin, choice.heardPhrase, false, originStopId, null);
      } else {
        void searchStopsApi(choice.heardPhrase, 5).then((hits) => {
          if (hits.length > 0) setAmbiguousDest(hits);
        });
      }
      return;
    }
    void findRoute(origin, destination, choice.recovery, originStopId, destinationStopId);
  }

  function handleSwitchHindiChoiceToRr() {
    if (!hindiChoice) return;
    const choice = hindiChoice;
    setHindiChoice(null);
    setConfirmText('');
    if (choice.field === 'origin') {
      setOrigin(choice.rrQuery);
      setOriginStopId(null);
      if (destination.trim() || destinationStopId) {
        void findRoute(choice.rrQuery, destination, choice.recovery, null, destinationStopId);
      } else {
        void searchStopsApi(choice.rrQuery, 8).then((hits) => {
          if (hits.length > 0) setAmbiguousOrigin(hits);
        });
      }
      return;
    }
    setDestination(choice.rrQuery);
    setDestinationStopId(null);
    if (origin.trim() || originStopId) {
      void findRoute(origin, choice.rrQuery, choice.recovery, originStopId, null);
    } else {
      void searchStopsApi(choice.rrQuery, 8).then((hits) => {
        if (hits.length > 0) setAmbiguousDest(hits);
      });
    }
  }

  function handleSelectNearbyAlternative(alt: NearbyAlternative) {
    setOrigin(alt.alt_origin_stop.display_name);
    setOriginStopId(alt.alt_origin_stop.stop_id);
    setDestination(alt.alt_destination_stop.display_name);
    setDestinationStopId(alt.alt_destination_stop.stop_id);
    void findRoute(
      alt.alt_origin_stop.display_name,
      alt.alt_destination_stop.display_name,
      recoveryMode,
      alt.alt_origin_stop.stop_id,
      alt.alt_destination_stop.stop_id,
    );
  }

  function handleRetrySpeech() {
    const retryText = lastSpokenText || getActiveSummaryText(lastPlanResult, selectedRoute, recoveryMode);
    if (retryText) {
      speak(retryText, language, true);
    }
  }

  const headerStatusText = gtfsHealth?.gtfs_ready
    ? 'BMTC GTFS ready'
    : gtfsHealth?.status === 'importing'
      ? 'Importing GTFS…'
      : gtfsHealth
        ? 'Setup needed'
        : 'Connecting…';

  const currentSpokenSummary = getActiveSummaryText(lastPlanResult, selectedRoute, recoveryMode);

  const mobileViewProps = {
    mobileTab,
    onChangeMobileTab: setMobileTab,
    language,
    onChangeLanguage: handleLanguageSwitch,
    gtfsHealth,
    onOpenGtfsModal: () => setShowGtfsModal(true),
    origin,
    originStopId,
    destination,
    destinationStopId,
    serviceDate,
    onServiceDateChange: handleServiceDateChange,
    departureTime,
    onDepartureTimeChange: handleDepartureTimeChange,
    originFocused,
    destFocused,
    onOriginFocus: setOriginFocused,
    onDestFocus: setDestFocused,
    onOriginChange: handleOriginFieldChange,
    onDestChange: handleDestFieldChange,
    onFlushSentenceField: handleFlushSentenceField,
    originSuggestions,
    destSuggestions,
    onPickOriginSuggestion: (item: StopCandidate) => {
      setOrigin(item.display_name);
      setOriginStopId(item.stop_id);
      setOriginSuggestions([]);
      setOriginFocused(false);
      setAmbiguousOrigin([]);
    },
    onPickDestSuggestion: (item: StopCandidate) => {
      setDestination(item.display_name);
      setDestinationStopId(item.stop_id);
      setDestSuggestions([]);
      setDestFocused(false);
      setAmbiguousDest([]);
    },
    ambiguousOrigin,
    ambiguousDest,
    onPickAmbiguousOrigin: pickAmbiguousOrigin,
    onPickAmbiguousDest: pickAmbiguousDestination,
    onSwapStops: handleSwapStops,
    onFindRoute: () => void findRoute(origin, destination, recoveryMode, originStopId, destinationStopId),
    onReset: handleReset,
    loading,
    error,
    confirmText,
    pendingConfirm,
    onConfirmPending: () => {
      if (pendingConfirm === 'recovery') {
        void findRoute(origin, destination, true, originStopId, destinationStopId);
      } else {
        void findRoute();
      }
    },
    hindiChoicePrompt: hindiChoice ? { heardLabel: hindiChoice.heardLabel, rrLabel: hindiChoice.rrLabel } : null,
    onChooseHeardStop: handleChooseHeardHindiStop,
    onSwitchToRrNagar: handleSwitchHindiChoiceToRr,
    transcript,
    voiceBackendNote,
    onRetrySpeech: handleRetrySpeech,
    notice,
    routes,
    nearbyAlternatives,
    onSelectNearbyAlternative: handleSelectNearbyAlternative,
    selectedRoute,
    onSelectRoute: chooseRoute,
    onSelectRouteAndOpen: chooseRouteAndOpen,
    onRegisterCardRef: (idx: number, el: HTMLButtonElement | null) => {
      mobileCardRefsRef.current.set(idx, el);
    },
    onUseNowTime: () => {
      departureTimeDirtyRef.current = false;
      setDepartureTime(getBengaluruCurrentHHMM());
    },
    listeningTarget: voiceTarget === 'chatbot' ? ('full' as const) : voiceTarget,
    recoveryMode,
    onEnterRecovery: useMissedStopFlow,
    onExitRecovery: () => setRecoveryMode(false),
    onRunRecoveryStop: handleRunRecoverySearch,
    activeJourney,
    journeyCompleted,
    stopIndex,
    isAnimating,
    routeGeometry,
    geometryStatus,
    getSimulationSnapshot,
    subscribeSimulation,
    onOpenExpandedMap: openExpandedMapFromPreview,
    expandButtonRef: mobileExpandBtnRef,
    showMapPreview: isMobileViewport && !mapExpanded,
    onStartJourney: startJourney,
    onAdvanceStop: advanceStop,
    voiceState,
    listening: listening && voiceTarget !== 'chatbot',
    speaking,
    voiceEnabled,
    onToggleVoiceEnabled: () => {
      const next = !voiceEnabled;
      if (!next) stopAudioPlayback();
      setVoiceEnabled(next);
    },
    spokenScript: currentSpokenSummary,
    onMicClick: () => handleMicClick(),
    onRepeatDestinationMic: () => {
      if (listening && voiceTargetRef.current === 'destination') {
        stopListening();
      } else {
        startListening('destination');
      }
    },
    onSpeakGuide: () => speak(currentSpokenSummary, language, true),
    onStopSpeaking: stopAudioPlayback,
    onRunShortcut: handleRunShortcut,
    trackingMode,
    onChangeTrackingMode: handleChangeTrackingMode,
    gpsStatusText,
    gpsError,
    gpsAlert,
    onTriggerOvershootRecovery: handleTriggerOvershootRecovery,
    viaStops,
    viaFocusedIdx,
    viaSuggestions,
    ambiguousVia,
    onAddViaStop: handleAddViaStop,
    onRemoveViaStop: handleRemoveViaStop,
    onViaStopChange: handleViaStopChange,
    onViaStayChange: handleViaStayChange,
    onViaFocus: setViaFocusedIdx,
    onPickViaSuggestion: handlePickViaSuggestion,
    onPickAmbiguousVia: pickAmbiguousVia,
    onSpeakViaStop: (idx: number | null = null) => {
      if (listening && voiceTargetRef.current === 'via' && viaVoiceIndexRef.current === idx) {
        stopListening();
      } else {
        startListening('via', idx);
      }
    },
    listeningViaIdx,
    dictationText,
    onDictationChange: handleDictationChange,
    onDictationSubmit: handleDictationSubmit,
    dictationInputRef: mobileDictationInputRef,
    speechConfirm,
    onConfirmSpeechRoute: handleConfirmSpeechRoute,
    onRepeatSpeechRoute: handleRepeatSpeechRoute,
    lastBusWarning,
    onApplySafeLeaveBy: handleApplySafeLeaveBy,
    onOpenConductorCard: setConductorContext,
    activeShare,
    shareBusy,
    shareError,
    onStartShare: handleStartShare,
    onStopShare: handleStopShare,
    buildShareHref,
    userLocation,
    highlightedAttraction,
    activeSpokenAttractionId,
    attractionTripPreview,
    onShowAttractionOnMap: handleShowAttractionOnMap,
    onClearAttractionHighlight: handleClearAttractionHighlight,
    onHearAttraction: handleHearAttraction,
    onPreviewAddAttraction: handlePreviewAddAttraction,
    onConfirmAddAttraction: handleConfirmAddAttraction,
    onCancelAddAttraction: handleCancelAddAttraction,
  };

  if (sharedToken) {
    return (
      <SharedJourneyViewer
        token={sharedToken}
        onPlanNewTrip={() => {
          setSharedToken(null);
          if (typeof window !== 'undefined') {
            const nextUrl = `${window.location.pathname}${window.location.hash}`;
            window.history.replaceState({}, '', nextUrl || '/');
          }
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      {/* NATIVE RESPONSIVE MOBILE EXPERIENCE (< 768px — NO FAKE BEZEL) */}
      <MobileCommuterView {...mobileViewProps} />

      {/* DESKTOP & TABLET TRANSIT STUDIO (>= 768px) */}
      <div className="desktop-shell" style={{ display: undefined, flex: 1, flexDirection: 'column' }}>
        <header className="civic-header">
          <div className="civic-header-inner">
            <a
              href="#top"
              className="brand-group"
              aria-label="NammaSafar home"
            >
              <span className="brand-emblem">
                <Bus size={21} color="#E05A2B" strokeWidth={2.3} />
                <span className="brand-emblem-star">✦</span>
              </span>
              <span>
                <span className="brand-title-row">
                  <strong className="brand-title">NammaSafar</strong>
                  <span className="brand-indic-chip">नम्मासफ़र · ನಮ್ಮಸಫರ್</span>
                </span>
                <p className="brand-tagline">{currentLanguage.brandTagline}</p>
              </span>
            </a>

            <div className="header-right-controls">
              <button
                type="button"
                onClick={() => setShowGtfsModal(true)}
                className="gtfs-pill-btn online-indicator"
              >
                <span className={gtfsHealth?.gtfs_ready ? 'status-dot-green' : 'status-dot-amber'} />
                <span>{currentLanguage.pilotBadge}</span>
                <span style={{ color: '#D8D3C8' }}>·</span>
                <span style={{ color: '#0F766E' }}>{headerStatusText}</span>
              </button>

              <div className="lang-pill-switch" role="group" aria-label="Header language shortcut">
                {LANGS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={`Set interface language ${item.native}`}
                    onClick={() => handleLanguageSwitch(item.id)}
                    className={language === item.id ? 'lang-pill-btn active' : 'lang-pill-btn'}
                    aria-pressed={language === item.id}
                  >
                    {item.native}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>

        <main id="top" className="studio-main">
          <div>
            <div className="studio-grid">
              {/* LEFT 5 COLUMNS: EDITORIAL HERO + MANUAL JOURNEY PLANNER */}
              <div className="studio-left-col">
                <div className="hero-block">
                  <div className="hero-eyebrow">
                    <Sparkles size={14} />
                    <span>{currentLanguage.heroEyebrow}</span>
                  </div>

                  <h1 className="hero-h1">
                    <span>{currentLanguage.heroTitleLine1} </span>
                    <span className="hero-accent">{currentLanguage.heroTitleAccent}</span>
                    <span style={{ display: 'block', marginTop: 4 }}>{currentLanguage.heroTitleLine3}</span>
                  </h1>

                  <p className="hero-subtitle">{currentLanguage.heroSubtitle}</p>

                  <div className="trust-badges">
                    <span className="trust-pill">
                      <ShieldCheck size={14} color="#0F766E" />
                      Community BMTC GTFS
                    </span>
                    <span className="trust-pill">
                      <Languages size={14} color="#E05A2B" />
                      English · हिन्दी · ಕನ್ನಡ
                    </span>
                    <span className="trust-pill" style={{ color: '#0F766E' }}>
                      <CheckCircle2 size={14} />
                      Missed-Stop Recovery
                    </span>
                  </div>
                </div>

                {/* TACTILE MANUAL JOURNEY PLANNER TICKET */}
                <section className="tactile-card" aria-label="Manual stop planner">
                  <div className="ticket-form-header">
                    <span className="font-mono-code" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: '#4A5056' }}>
                      {currentLanguage.orManualEntry}
                    </span>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="font-mono-code"
                      style={{
                        border: 0,
                        background: 'transparent',
                        borderRadius: 8,
                        padding: '4px 9px',
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#787F87',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  </div>

                  <div className="ticket-form-body journey-fields">
                    <div className="stops-pair-stack">
                      {/* Starting Point / Current Stop */}
                      <div className="autocomplete-field-wrap autocomplete-wrap">
                        <div className="stop-well">
                          <div className="stop-well-top">
                            <label htmlFor="desktop-origin-input" className="stop-well-label" style={{ color: recoveryMode ? '#D97706' : '#0F766E' }}>
                              ● {recoveryMode ? currentLanguage.currentStopLabel : currentLanguage.startingPoint}
                            </label>
                            {originStopId ? (
                              <span className="selected-id-pill">Selected</span>
                            ) : (
                              <span className="font-mono-code" style={{ fontSize: 10, color: '#787F87' }}>GTFS STOP</span>
                            )}
                          </div>
                          <div className="stop-input-row">
                            <input
                              id="desktop-origin-input"
                              className="stop-input"
                              value={origin}
                              onFocus={() => setOriginFocused(true)}
                              onBlur={() => window.setTimeout(() => setOriginFocused(false), 160)}
                              onChange={(e) => handleOriginFieldChange(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && origin.trim()) {
                                  e.preventDefault();
                                  handleFlushSentenceField(origin, 'origin');
                                }
                              }}
                              placeholder="e.g. Majestic, Indiranagar, Banashankari"
                            />
                          </div>
                        </div>

                        {originFocused && !originStopId && originSuggestions.length > 0 && (
                          <div className="suggestions-dropdown" role="listbox" aria-label="Starting stop suggestions">
                            {originSuggestions.map((item) => (
                              <button
                                key={item.stop_id}
                                type="button"
                                className="suggestion-item"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setOrigin(item.display_name);
                                  setOriginStopId(item.stop_id);
                                  setOriginSuggestions([]);
                                  setOriginFocused(false);
                                  setAmbiguousOrigin([]);
                                }}
                              >
                                <strong>
                                  {item.stop_name}
                                  {item.kannada_name && <em> ({item.kannada_name})</em>}
                                </strong>
                                <small>{formatStopMeta(item) || item.stop_id}</small>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Intermediate Via Stops (1 to 3) */}
                      {!recoveryMode && viaStops.map((via, vIdx) => {
                        const vSuggs = viaSuggestions[vIdx] || [];
                        return (
                          <div key={`desktop-via-${vIdx}`} className="autocomplete-field-wrap autocomplete-wrap">
                            <div className="stop-well" style={{ borderColor: 'rgba(124,58,237,0.38)' }}>
                              <div className="stop-well-top">
                                <label htmlFor={`desktop-via-input-${vIdx}`} className="stop-well-label" style={{ color: '#7C3AED' }}>
                                  ◆ VIA STOP {vIdx + 1}
                                </label>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  {via.stop_id && <span className="selected-id-pill">Selected</span>}
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveViaStop(vIdx)}
                                    aria-label={`Remove via stop ${vIdx + 1}`}
                                    style={{ border: 0, background: 'transparent', padding: 2, color: '#787F87', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                              </div>
                              <div className="stop-input-row" style={{ gap: 6 }}>
                                <input
                                  id={`desktop-via-input-${vIdx}`}
                                  className="stop-input"
                                  value={via.stop}
                                  onFocus={() => setViaFocusedIdx(vIdx)}
                                  onBlur={() => window.setTimeout(() => setViaFocusedIdx(null), 160)}
                                  onChange={(e) => handleViaStopChange(vIdx, e.target.value)}
                                  placeholder="e.g. Jayanagar, Silk Board"
                                />
                                <select
                                  aria-label={`Stay duration at via stop ${vIdx + 1}`}
                                  value={[30, 60, 120].includes(via.stay_minutes) ? String(via.stay_minutes) : 'custom'}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (val !== 'custom') handleViaStayChange(vIdx, Number(val));
                                  }}
                                  className="font-mono-code"
                                  style={{
                                    border: '1px solid #D8D3C8',
                                    borderRadius: 7,
                                    background: '#FAF8F4',
                                    padding: '4px 6px',
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#5B21B6',
                                    flexShrink: 0,
                                  }}
                                >
                                  <option value="30">Stay 30m</option>
                                  <option value="60">Stay 1h</option>
                                  <option value="120">Stay 2h</option>
                                  <option value="custom">Custom</option>
                                </select>
                                <input
                                  type="number"
                                  min={5}
                                  max={720}
                                  step={5}
                                  value={via.stay_minutes}
                                  onChange={(e) => handleViaStayChange(vIdx, Math.max(0, Math.min(720, Number(e.target.value) || 0)))}
                                  aria-label={`Custom stay minutes for via stop ${vIdx + 1}`}
                                  className="font-mono-code"
                                  style={{
                                    width: 52,
                                    border: '1px solid #D8D3C8',
                                    borderRadius: 7,
                                    padding: '4px 5px',
                                    fontSize: 11,
                                    textAlign: 'center',
                                    flexShrink: 0,
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    listening && voiceTarget === 'via' && listeningViaIdx === vIdx
                                      ? stopListening()
                                      : startListening('via', vIdx)
                                  }
                                  title={`Speak via stop ${vIdx + 1}`}
                                  aria-label={`Speak via stop ${vIdx + 1}`}
                                  style={{
                                    border: 0,
                                    background:
                                      listening && voiceTarget === 'via' && listeningViaIdx === vIdx
                                        ? '#7C3AED'
                                        : 'transparent',
                                    color:
                                      listening && voiceTarget === 'via' && listeningViaIdx === vIdx
                                        ? '#FFFFFF'
                                        : '#7C3AED',
                                    borderRadius: 8,
                                    width: 26,
                                    height: 26,
                                    display: 'grid',
                                    placeItems: 'center',
                                    cursor: 'pointer',
                                    flexShrink: 0,
                                  }}
                                >
                                  <Mic size={13} />
                                </button>
                              </div>
                            </div>

                            {viaFocusedIdx === vIdx && !via.stop_id && vSuggs.length > 0 && (
                              <div className="suggestions-dropdown" role="listbox" aria-label={`Via stop ${vIdx + 1} suggestions`}>
                                {vSuggs.map((item) => (
                                  <button
                                    key={item.stop_id}
                                    type="button"
                                    className="suggestion-item"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      handlePickViaSuggestion(vIdx, item);
                                    }}
                                  >
                                    <strong>
                                      {item.stop_name}
                                      {item.kannada_name && <em> ({item.kannada_name})</em>}
                                    </strong>
                                    <small>{formatStopMeta(item) || item.stop_id}</small>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 4, paddingRight: 14 }}>
                        {!recoveryMode && viaStops.length < 3 ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                            <button
                              type="button"
                              onClick={handleAddViaStop}
                              className="font-mono-code"
                              style={{
                                border: 0,
                                background: 'transparent',
                                padding: '2px 6px',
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
                            <button
                              type="button"
                              onClick={() =>
                                listening && voiceTarget === 'via' && listeningViaIdx === null
                                  ? stopListening()
                                  : startListening('via', null)
                              }
                              className="font-mono-code"
                              aria-label="Add via stop by voice"
                              style={{
                                border: '1px solid rgba(124,58,237,0.35)',
                                background:
                                  listening && voiceTarget === 'via' && listeningViaIdx === null
                                    ? '#7C3AED'
                                    : '#F5F3FF',
                                color:
                                  listening && voiceTarget === 'via' && listeningViaIdx === null
                                    ? '#FFFFFF'
                                    : '#5B21B6',
                                borderRadius: 999,
                                padding: '3px 9px',
                                fontSize: 10.5,
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                cursor: 'pointer',
                              }}
                            >
                              <Mic size={11} />
                              <span>
                                {listening && voiceTarget === 'via' && listeningViaIdx === null
                                  ? 'Listening…'
                                  : 'Speak via'}
                              </span>
                            </button>
                          </div>
                        ) : (
                          <span />
                        )}
                        <button
                          type="button"
                          onClick={handleSwapStops}
                          className="swap-fab"
                          style={{ position: 'static', transform: 'none' }}
                          aria-label="Swap starting point and destination"
                          title="Swap origin and destination"
                        >
                          <ArrowUpDown size={15} />
                        </button>
                      </div>

                      {/* Destination */}
                      <div className="autocomplete-field-wrap autocomplete-wrap">
                        <div className="stop-well dest">
                          <div className="stop-well-top">
                            <label htmlFor="desktop-dest-input" className="stop-well-label" style={{ color: '#E05A2B' }}>
                              ◎ {currentLanguage.destinationPoint}
                            </label>
                            {destinationStopId ? (
                              <span className="selected-id-pill">Selected</span>
                            ) : (
                              <span className="font-mono-code" style={{ fontSize: 10, color: '#787F87' }}>GTFS STOP</span>
                            )}
                          </div>
                          <div className="stop-input-row">
                            <MapPin size={15} color="#E05A2B" style={{ flexShrink: 0 }} />
                            <input
                              id="desktop-dest-input"
                              className="stop-input"
                              value={destination}
                              onFocus={() => setDestFocused(true)}
                              onBlur={() => window.setTimeout(() => setDestFocused(false), 160)}
                              onChange={(e) => handleDestFieldChange(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && destination.trim()) {
                                  e.preventDefault();
                                  handleFlushSentenceField(destination, 'destination');
                                }
                              }}
                              placeholder="Where do you want to go?"
                            />
                            <button
                              type="button"
                              onClick={() => startListening('destination')}
                              title={
                                origin.trim()
                                  ? `Speak destination only (keep ${origin})`
                                  : 'Speak destination'
                              }
                              aria-label="Speak destination only"
                              style={{
                                border: 0,
                                background: listening && voiceTarget === 'destination' ? '#E05A2B' : 'transparent',
                                color: listening && voiceTarget === 'destination' ? '#FFFFFF' : '#E05A2B',
                                borderRadius: 8,
                                width: 28,
                                height: 28,
                                display: 'grid',
                                placeItems: 'center',
                                cursor: 'pointer',
                                flexShrink: 0,
                              }}
                            >
                              <Mic size={14} />
                            </button>
                          </div>
                        </div>

                        {destFocused && !destinationStopId && destSuggestions.length > 0 && (
                          <div className="suggestions-dropdown" role="listbox" aria-label="Destination stop suggestions">
                            {destSuggestions.map((item) => (
                              <button
                                key={item.stop_id}
                                type="button"
                                className="suggestion-item"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setDestination(item.display_name);
                                  setDestinationStopId(item.stop_id);
                                  setDestSuggestions([]);
                                  setDestFocused(false);
                                  setAmbiguousDest([]);
                                }}
                              >
                                <strong>
                                  {item.stop_name}
                                  {item.kannada_name && <em> ({item.kannada_name})</em>}
                                </strong>
                                <small>{formatStopMeta(item) || item.stop_id}</small>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Service Date (IST) & Common Depart At Or After Time */}
                    <div className="date-schedule-grid">
                      <div className="date-well">
                        <label htmlFor="desktop-service-date">
                          <Calendar size={12} color="#E05A2B" />
                          <span>{currentLanguage.serviceDateLabel} (IST)</span>
                        </label>
                        <input
                          id="desktop-service-date"
                          type="date"
                          value={serviceDate}
                          onChange={(e) => handleServiceDateChange(e.target.value)}
                          aria-label="Service date"
                          className="date-input"
                        />
                      </div>

                      <div className="date-well">
                        <label htmlFor="desktop-departure-time" style={{ justifyContent: 'space-between', width: '100%' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Clock size={12} color="#0F766E" />
                            <span>{currentLanguage.departureTimeLabel}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              departureTimeDirtyRef.current = false;
                              setDepartureTime(getBengaluruCurrentHHMM());
                            }}
                            style={{ border: 0, background: 'transparent', padding: 0, fontSize: 10, fontWeight: 700, color: '#0F766E', cursor: 'pointer' }}
                          >
                            Now
                          </button>
                        </label>
                        <input
                          id="desktop-departure-time"
                          type="time"
                          value={departureTime}
                          onChange={(e) => handleDepartureTimeChange(e.target.value)}
                          aria-label="Depart at or after time"
                          className="date-input"
                        />
                      </div>
                    </div>

                    {/* Inline Ambiguous Stop Picker (409 AMBIGUOUS_STOP) */}
                    {(ambiguousOrigin.length > 0 || ambiguousDest.length > 0 || hasRemainingViaAmbiguity()) && (
                      <div className="ambiguity-panel">
                        {ambiguousOrigin.length > 0 && (
                          <div className="ambiguity-group">
                            <p className="font-mono-code" style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: '#92400E' }}>
                              CHOOSE EXACT {recoveryMode ? 'CURRENT' : 'BOARDING'} STOP FOR “{origin}”
                            </p>
                            <div className="candidate-list">
                              {ambiguousOrigin.map((cand) => (
                                <button
                                  key={cand.stop_id}
                                  type="button"
                                  className="candidate-card"
                                  onClick={() => pickAmbiguousOrigin(cand)}
                                >
                                  <strong>{cand.stop_name}</strong>
                                  <small>{formatStopMeta(cand) || `Stop ID: ${cand.stop_id}`}</small>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {Object.entries(ambiguousVia).map(([idxStr, cands]) => {
                          const vIdx = Number(idxStr);
                          if (!cands || cands.length === 0) return null;
                          return (
                            <div key={`desktop-amb-via-${vIdx}`} className="ambiguity-group">
                              <p className="font-mono-code" style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: '#92400E' }}>
                                CHOOSE EXACT VIA STOP {vIdx + 1} FOR “{viaStops[vIdx]?.stop || ''}”
                              </p>
                              <div className="candidate-list">
                                {cands.map((cand) => (
                                  <button
                                    key={cand.stop_id}
                                    type="button"
                                    className="candidate-card"
                                    onClick={() => pickAmbiguousVia(vIdx, cand)}
                                  >
                                    <strong>{cand.stop_name}</strong>
                                    <small>{formatStopMeta(cand) || `Stop ID: ${cand.stop_id}`}</small>
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}

                        {ambiguousDest.length > 0 && (
                          <div className="ambiguity-group">
                            <p className="font-mono-code" style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: '#92400E' }}>
                              CHOOSE EXACT DESTINATION STOP FOR “{destination}”
                            </p>
                            <div className="candidate-list">
                              {ambiguousDest.map((cand) => (
                                <button
                                  key={cand.stop_id}
                                  type="button"
                                  className="candidate-card"
                                  onClick={() => pickAmbiguousDestination(cand)}
                                >
                                  <strong>{cand.stop_name}</strong>
                                  <small>{formatStopMeta(cand) || `Stop ID: ${cand.stop_id}`}</small>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {error && (
                      <div className="error-banner">
                        <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>{error}</span>
                      </div>
                    )}

                    <button
                      type="button"
                      className="cta-terracotta find-button"
                      disabled={loading || (!origin.trim() && !originStopId) || (!destination.trim() && !destinationStopId)}
                      onClick={() => void findRoute(origin, destination, recoveryMode, originStopId, destinationStopId)}
                      style={{ width: '100%', padding: '13px 16px', fontSize: 14 }}
                    >
                      <span>
                        {loading
                          ? 'Finding routes…'
                          : recoveryMode
                            ? 'Find recovery route'
                            : 'Find my bus route'}
                      </span>
                      <ArrowRight size={17} />
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderRadius: 11, background: '#FAF8F4', padding: '9px 12px', fontSize: 12, color: '#4A5056' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <HelpCircle size={15} color="#0F766E" style={{ flexShrink: 0 }} />
                        <span>Speak slowly or choose exact stops from suggestions.</span>
                      </span>
                    </div>
                  </div>
                </section>
              </div>

              {/* RIGHT 7 COLUMNS: TALK TO NAMMASAFAR VOICE DECK + JOURNEY CARD & RECOVERY */}
              <div className="studio-right-col">
                {/* ACOUSTIC COMMAND DECK (LIVE SpeechRecognition + Kannada Neural TTS) */}
                <AcousticCommandDeck
                  language={language}
                  onChangeLanguage={handleLanguageSwitch}
                  voiceState={voiceState}
                  listening={listening && voiceTarget !== 'chatbot'}
                  speaking={speaking}
                  voiceEnabled={voiceEnabled}
                  onToggleVoiceEnabled={() => {
                    const nextEnabled = !voiceEnabled;
                    if (!nextEnabled) stopAudioPlayback();
                    setVoiceEnabled(nextEnabled);
                  }}
                  speechRate={speechRate}
                  onToggleSpeechRate={() => setSpeechRate((r) => (r < 0.9 ? 0.94 : 0.85))}
                  statusText={status}
                  origin={origin}
                  destination={destination}
                  hasRouteLoaded={routes.length > 0}
                  recoveryMode={recoveryMode}
                  spokenScript={currentSpokenSummary}
                  speechProgressIndex={speechProgressIndex}
                  transcript={transcript}
                  dictationText={dictationText}
                  onDictationChange={handleDictationChange}
                  onDictationSubmit={handleDictationSubmit}
                  dictationInputRef={desktopDictationInputRef}
                  speechConfirm={speechConfirm}
                  onConfirmSpeechRoute={handleConfirmSpeechRoute}
                  onRepeatSpeechRoute={handleRepeatSpeechRoute}
                  confirmText={confirmText}
                  pendingConfirm={pendingConfirm}
                  onConfirmPending={() => {
                    if (pendingConfirm === 'recovery') {
                      void findRoute(origin, destination, true, originStopId, destinationStopId);
                    } else {
                      void findRoute();
                    }
                  }}
                  hindiChoicePrompt={
                    hindiChoice ? { heardLabel: hindiChoice.heardLabel, rrLabel: hindiChoice.rrLabel } : null
                  }
                  onChooseHeardStop={handleChooseHeardHindiStop}
                  onSwitchToRrNagar={handleSwitchHindiChoiceToRr}
                  error={error}
                  voiceBackendNote={voiceBackendNote}
                  onRetrySpeech={handleRetrySpeech}
                  onMicClick={handleMicClick}
                  onRepeatDestinationMic={origin.trim() ? () => startListening('destination') : undefined}
                  onSpeakGuide={() => speak(currentSpokenSummary, language, true)}
                  onStopSpeaking={stopAudioPlayback}
                  onRunShortcut={handleRunShortcut}
                />

                <JourneySchematicCard
                  language={language}
                  routes={routes}
                  selectedRoute={selectedRoute}
                  onSelectRoute={chooseRoute}
                  onSelectRouteAndOpen={chooseRouteAndOpen}
                  onRegisterCardRef={(idx, el) => { desktopCardRefsRef.current.set(idx, el); }}
                  origin={origin}
                  destination={destination}
                  originStopId={originStopId}
                  destinationStopId={destinationStopId}
                  serviceDate={serviceDate}
                  recoveryMode={recoveryMode}
                  onEnterRecovery={useMissedStopFlow}
                  onExitRecovery={() => setRecoveryMode(false)}
                  onOriginChange={(val) => {
                    setOrigin(val);
                    setOriginStopId(null);
                    setAmbiguousOrigin([]);
                  }}
                  onOriginFocus={setOriginFocused}
                  originFocused={originFocused}
                  originSuggestions={originSuggestions}
                  onPickOriginSuggestion={(item) => {
                    setOrigin(item.display_name);
                    setOriginStopId(item.stop_id);
                    setOriginSuggestions([]);
                    setOriginFocused(false);
                    setAmbiguousOrigin([]);
                  }}
                  ambiguousOrigin={ambiguousOrigin}
                  onPickAmbiguousOrigin={pickAmbiguousOrigin}
                  onRunRecoverySearch={handleRunRecoverySearch}
                  onMicForRecovery={startListening}
                  activeJourney={activeJourney}
                  journeyCompleted={journeyCompleted}
                  stopIndex={stopIndex}
                  isAnimating={isAnimating}
                  routeGeometry={routeGeometry}
                  geometryStatus={geometryStatus}
                  getSimulationSnapshot={getSimulationSnapshot}
                  subscribeSimulation={subscribeSimulation}
                  onOpenExpandedMap={openExpandedMapFromPreview}
                  expandButtonRef={desktopExpandBtnRef}
                  showMapPreview={!isMobileViewport && !mapExpanded}
                  onStartJourney={startJourney}
                  onAdvanceStop={advanceStop}
                  spokenScript={currentSpokenSummary}
                  isSpeaking={speaking}
                  onSpeakGuide={() => speak(currentSpokenSummary, language, true)}
                  onStopSpeaking={stopAudioPlayback}
                  loading={loading}
                  error={error}
                  notice={notice}
                  scheduleNote={scheduleNote}
                  nearbyAlternatives={nearbyAlternatives}
                  onSelectNearbyAlternative={handleSelectNearbyAlternative}
                  trackingMode={trackingMode}
                  onChangeTrackingMode={handleChangeTrackingMode}
                  gpsStatusText={gpsStatusText}
                  gpsError={gpsError}
                  gpsAlert={gpsAlert}
                  onTriggerOvershootRecovery={handleTriggerOvershootRecovery}
                  lastBusWarning={lastBusWarning}
                  onApplySafeLeaveBy={handleApplySafeLeaveBy}
                  onOpenConductorCard={setConductorContext}
                  activeShare={activeShare}
                  shareBusy={shareBusy}
                  shareError={shareError}
                  onStartShare={handleStartShare}
                  onStopShare={handleStopShare}
                  buildShareHref={buildShareHref}
                  userLocation={userLocation}
                  highlightedAttraction={highlightedAttraction}
                  activeSpokenAttractionId={activeSpokenAttractionId}
                  attractionTripPreview={attractionTripPreview}
                  onShowAttractionOnMap={handleShowAttractionOnMap}
                  onClearAttractionHighlight={handleClearAttractionHighlight}
                  onHearAttraction={handleHearAttraction}
                  onPreviewAddAttraction={handlePreviewAddAttraction}
                  onConfirmAddAttraction={handleConfirmAddAttraction}
                  onCancelAddAttraction={handleCancelAddAttraction}
                />
              </div>
            </div>

            {/* 3-STEP EXPLANATION STRIP */}
            <section className="steps-strip" aria-label="How NammaSafar works">
              {[
                { num: '01', title: currentLanguage.step1Title, desc: currentLanguage.step1Desc, color: '#E05A2B' },
                { num: '02', title: currentLanguage.step2Title, desc: currentLanguage.step2Desc, color: '#0F766E' },
                { num: '03', title: currentLanguage.step3Title, desc: currentLanguage.step3Desc, color: '#D97706' },
              ].map((step) => (
                <div key={step.num} className="tactile-card step-card">
                  <span className="step-num-badge" style={{ backgroundColor: step.color }}>{step.num}</span>
                  <div>
                    <h3 className="font-display" style={{ margin: 0, fontSize: 14.5, fontWeight: 700 }}>{step.title}</h3>
                    <p style={{ margin: '5px 0 0', fontSize: 12.5, lineHeight: 1.5, color: '#4A5056' }}>{step.desc}</p>
                  </div>
                </div>
              ))}
            </section>
          </div>
        </main>

        <footer className="civic-footer">
          <div className="civic-footer-inner">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <strong style={{ color: '#111315' }}>© 2026 NammaSafar</strong>
              <span>·</span>
              <span>Independent commuter project using community BMTC GTFS data ({gtfsHealth?.licence || 'ODbL'})</span>
            </div>
            <div className="font-mono-code" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 11 }}>
              <button
                type="button"
                onClick={() => setShowGtfsModal(true)}
                style={{ border: 0, background: 'transparent', padding: 0, color: '#0F766E', fontWeight: 700, cursor: 'pointer' }}
              >
                Inspect GTFS Metadata
              </button>
              <span>·</span>
              <span>Not affiliated with BMTC · No live bus GPS</span>
            </div>
          </div>
        </footer>
      </div>

      {/* EXPANDED INTERACTIVE ROUTE MAP & JOURNEY SIMULATION DIALOG */}
      {activeRoute && routes.length > 0 && (() => {
        const activeCardMap = isMobileViewport ? mobileCardRefsRef.current : desktopCardRefsRef.current;
        if (openedViaCardRef.current) {
          modalReturnFocusRef.current = activeCardMap.get(selectedRoute) ?? null;
        }
        return (
        <ExpandedRouteMapModal
          isOpen={mapExpanded}
          onClose={() => setMapExpanded(false)}
          returnFocusRef={openedViaCardRef.current && modalReturnFocusRef.current ? modalReturnFocusRef : (isMobileViewport ? mobileExpandBtnRef : desktopExpandBtnRef)}
          isMobile={isMobileViewport}
          language={language}
          route={activeRoute}
          geometry={routeGeometry}
          geometryStatus={geometryStatus}
          activeJourney={activeJourney}
          journeyCompleted={journeyCompleted}
          stopIndex={stopIndex}
          isAnimating={isAnimating}
          trackingMode={trackingMode}
          onChangeTrackingMode={handleChangeTrackingMode}
          gpsStatusText={gpsStatusText}
          gpsError={gpsError}
          gpsAlert={gpsAlert}
          onTriggerOvershootRecovery={handleTriggerOvershootRecovery}
          userLocation={userLocation}
          highlightedAttraction={highlightedAttraction}
          onClearHighlightedAttraction={handleClearAttractionHighlight}
          getSimulationSnapshot={getSimulationSnapshot}
          subscribeSimulation={subscribeSimulation}
          onStartJourney={startJourney}
          onAdvanceStop={advanceStop}
          onEnterRecovery={useMissedStopFlow}
          onRunRecoveryStop={handleRunRecoverySearch}
          isSpeaking={speaking}
          onSpeakGuide={() => speak(currentSpokenSummary, language, true)}
          onStopSpeaking={stopAudioPlayback}
        />
        );
      })()}

      {/* CONDUCTOR-READY KANNADA TICKET & STOP ALERT MODAL */}
      <ConductorTicketModal
        isOpen={Boolean(conductorContext)}
        context={conductorContext}
        onClose={() => setConductorContext(null)}
      />

      {/* AUTOMATIC 200M DESTINATION APPROACH POP-UP ALERT */}
      <DestinationApproachModal
        isOpen={Boolean(approachAlertModal)}
        language={language}
        destinationName={approachAlertModal?.stopName || ''}
        destinationNameKn={approachAlertModal?.stopNameKn}
        busLabel={approachAlertModal?.routeShortName || 'BMTC'}
        distanceMeters={approachAlertModal?.distanceM ?? 200}
        onAcknowledge={() => setApproachAlertModal(null)}
        onRecover={() => {
          setApproachAlertModal(null);
          useMissedStopFlow();
        }}
      />

      {/* GROUNDED GEMINI TIER-2 AI CO-PILOT */}
      <GeminiChatbotDrawer
        isOpen={chatbotOpen}
        onOpen={handleOpenChatbot}
        onClose={handleCloseChatbot}
        language={language}
        onChangeLanguage={handleLanguageSwitch}
        messages={chatbotMessages}
        isLoading={chatbotLoading}
        speakReplies={chatbotSpeakReplies}
        onToggleSpeakReplies={handleToggleChatbotSpeakReplies}
        isListening={listening && voiceTarget === 'chatbot'}
        interimTranscript={chatbotInterimText}
        voiceError={chatbotVoiceError}
        voiceLoop={chatbotVoiceLoop}
        onToggleVoiceLoop={handleToggleChatbotVoiceLoop}
        onMicClick={handleChatbotMicClick}
        inputRef={chatbotInputRef}
        onSendMessage={(txt) => void openAndAskAssistant(txt)}
        onApplyUiAction={handleApplyAssistantUiAction}
      />

      {/* LIVE GTFS TRANSPARENCY MODAL */}
      {showGtfsModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="BMTC GTFS Metadata">
          <div className="modal-card">
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid #E6E2D8', paddingBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 38, height: 38, borderRadius: 11, background: '#0F766E', color: '#FFFFFF', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                  <Database size={18} />
                </span>
                <div>
                  <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                    LIVE /api/health TELEMETRY
                  </div>
                  <h3 className="font-display" style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 700 }}>
                    Community BMTC GTFS Feed ({gtfsHealth?.licence || 'ODbL'})
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGtfsModal(false)}
                aria-label="Close modal"
                style={{ border: 0, background: 'transparent', padding: 4, cursor: 'pointer', color: '#787F87' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5, color: '#4A5056', lineHeight: 1.5 }}>
              <p style={{ margin: 0 }}>
                {(gtfsHealth?.status === 'importing'
                  ? gtfsHealth.message || gtfsHealth.data_notice || 'Importing BMTC GTFS schedule database into SQLite… Routes will enable automatically once ready.'
                  : gtfsHealth?.data_notice ||
                    'Community-maintained static BMTC GTFS schedule data (ODbL). NammaSafar is independent and not affiliated with BMTC.'
                ).replace(/SafarSaathi/g, 'NammaSafar')}
              </p>

              <div className="font-mono-code" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, borderRadius: 12, background: '#F7F5F0', padding: 12, fontSize: 11 }}>
                <div>
                  <div style={{ fontSize: 9.5, color: '#787F87' }}>STATUS / MODE</div>
                  <strong style={{ color: gtfsHealth?.gtfs_ready ? '#0F766E' : '#B45309' }}>
                    {gtfsHealth?.gtfs_ready
                      ? 'READY'
                      : gtfsHealth?.status === 'importing'
                        ? 'IMPORTING'
                        : gtfsHealth
                          ? 'SETUP NEEDED'
                          : 'CONNECTING'}{' '}
                    ({gtfsHealth?.status === 'importing' ? 'bootstrapping' : gtfsHealth?.mode || 'unknown'})
                  </strong>
                </div>
                <div>
                  <div style={{ fontSize: 9.5, color: '#787F87' }}>SERVICE WINDOW</div>
                  <strong style={{ color: '#111315' }}>
                    {gtfsHealth?.service_date_range?.start_date && gtfsHealth?.service_date_range?.end_date
                      ? `${gtfsHealth.service_date_range.start_date} .. ${gtfsHealth.service_date_range.end_date}`
                      : 'Unavailable'}
                  </strong>
                </div>
                <div>
                  <div style={{ fontSize: 9.5, color: '#787F87' }}>ROUTES / TRIPS</div>
                  <strong style={{ color: '#111315' }}>
                    {gtfsHealth?.counts ? `${gtfsHealth.counts.routes.toLocaleString()} routes · ${gtfsHealth.counts.trips.toLocaleString()} trips` : '—'}
                  </strong>
                </div>
                <div>
                  <div style={{ fontSize: 9.5, color: '#787F87' }}>STOPS / FARE RULES</div>
                  <strong style={{ color: '#111315' }}>
                    {gtfsHealth?.counts
                      ? `${(gtfsHealth.counts.boardable_stops ?? gtfsHealth.counts.stops).toLocaleString()} stops · ${(gtfsHealth.counts.fare_rules ?? 0).toLocaleString()} rules`
                      : '—'}
                  </strong>
                </div>
              </div>

              {gtfsHealth?.attributions && gtfsHealth.attributions.length > 0 && (
                <div style={{ fontSize: 11.5 }}>
                  <strong style={{ color: '#111315' }}>Feed Attributions:</strong>{' '}
                  {gtfsHealth.attributions.map((a) => a.organization_name).filter(Boolean).join(', ')}
                </div>
              )}

              {gtfsHealth?.zip_sha256 && (
                <div className="font-mono-code" style={{ fontSize: 10, color: '#787F87', wordBreak: 'break-all' }}>
                  SHA-256: {gtfsHealth.zip_sha256}
                </div>
              )}
            </div>

            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setShowGtfsModal(false)}
                className="font-mono-code"
                style={{ border: 0, borderRadius: 10, background: '#14171A', color: '#FFFFFF', padding: '9px 16px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
