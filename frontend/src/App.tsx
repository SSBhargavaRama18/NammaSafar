import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  Bus,
  Calendar,
  CheckCircle2,
  CircleHelp,
  Database,
  HelpCircle,
  Languages,
  MapPin,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AcousticCommandDeck } from './components/AcousticCommandDeck';
import { JourneySchematicCard } from './components/JourneySchematicCard';
import { MobileCommuterView, MobileTab } from './components/MobileCommuterView';
import {
  analyzeHindiConfusableSpeech,
  buildRouteChoiceSpeech,
  buildRouteSummarySpeech,
  cleanKannadaStopForSpeech,
  extractPlacesFromTranscript,
  extractRecoveryStopPhrase,
  extractSingleDestinationPhrase,
  findBrowserVoice,
  formatBusNumberForKannadaSpeech,
  formatDateForKannadaSpeech,
  getSpeechConstructor,
  parseRouteApiPayload,
  PlannerApiError,
} from './services/speechEngine';
import {
  fetchHealth,
  fetchPlanOrRecover,
  searchStopsApi,
  synthesizeKannadaTtsBlob,
} from './services/transitApi';
import {
  getLanguageConfig,
  HealthResponse,
  LANGS,
  Language,
  NearbyAlternative,
  PlanResponse,
  RouteOption,
  SpeechRecognitionResultLike,
  StopCandidate,
  VoiceDemoShortcut,
  VoiceState,
} from './types/transit';
import {
  formatStopMeta,
  getErrorMessage,
} from './utils/routeAdapter';

// Preserve exported helpers from App.tsx for automated regression scripts.
export {
  analyzeHindiConfusableSpeech,
  buildRouteChoiceSpeech,
  buildRouteSummarySpeech,
  cleanKannadaStopForSpeech,
  extractPlacesFromTranscript,
  extractRecoveryStopPhrase,
  extractSingleDestinationPhrase,
  findBrowserVoice,
  formatBusNumberForKannadaSpeech,
  formatDateForKannadaSpeech,
  parseRouteApiPayload,
  PlannerApiError,
};

export default function App() {
  const [language, setLanguage] = useState<Language>('en-IN');
  const [mobileTab, setMobileTab] = useState<MobileTab>('pass');
  const [showGtfsModal, setShowGtfsModal] = useState<boolean>(false);

  // Shared journey & stop selection state
  const [origin, setOrigin] = useState('');
  const [originStopId, setOriginStopId] = useState<string | null>(null);
  const [destination, setDestination] = useState('');
  const [destinationStopId, setDestinationStopId] = useState<string | null>(null);
  const [serviceDate, setServiceDate] = useState('');

  const [originSuggestions, setOriginSuggestions] = useState<StopCandidate[]>([]);
  const [destSuggestions, setDestSuggestions] = useState<StopCandidate[]>([]);
  const [originFocused, setOriginFocused] = useState(false);
  const [destFocused, setDestFocused] = useState(false);
  const [ambiguousOrigin, setAmbiguousOrigin] = useState<StopCandidate[]>([]);
  const [ambiguousDest, setAmbiguousDest] = useState<StopCandidate[]>([]);

  // Shared plan, stop details, recovery, and walkthrough state
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [nearbyAlternatives, setNearbyAlternatives] = useState<NearbyAlternative[]>([]);
  const [lastPlanResult, setLastPlanResult] = useState<PlanResponse | null>(null);
  const [selectedRoute, setSelectedRoute] = useState(0);
  const [activeJourney, setActiveJourney] = useState(false);
  const [stopIndex, setStopIndex] = useState(0);
  const [recoveryMode, setRecoveryMode] = useState(false);

  // Voice & TTS state
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speechRate, setSpeechRate] = useState(0.94);
  const [speechProgressIndex, setSpeechProgressIndex] = useState(0);
  const [lastSpokenText, setLastSpokenText] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [transcript, setTranscript] = useState('');
  const [status, setStatus] = useState('Ready when you are');
  const [error, setError] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<'plan' | 'recovery' | null>(null);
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

  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const originAbortRef = useRef<AbortController | null>(null);
  const destAbortRef = useRef<AbortController | null>(null);
  const originSeqRef = useRef(0);
  const destSeqRef = useRef(0);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const lastKannadaAudioRef = useRef<{ text: string; url: string } | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsSeqRef = useRef(0);
  const speechTimerRef = useRef<number | null>(null);

  const currentLanguage = useMemo(() => getLanguageConfig(language), [language]);
  const activeRoute = routes[selectedRoute];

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
  }

  function startKaraokeProgress(text: string, rate: number) {
    clearSpeechProgressTimer();
    const words = text.trim().split(/\s+/).filter(Boolean);
    setSpeechProgressIndex(0);
    if (words.length <= 1) return;
    const msPerWord = Math.max(180, Math.round(320 / Math.max(0.6, rate)));
    let step = 0;
    speechTimerRef.current = window.setInterval(() => {
      step += 1;
      setSpeechProgressIndex(Math.min(step, words.length - 1));
      if (step >= words.length) {
        clearSpeechProgressTimer();
      }
    }, msPerWord);
  }

  function stopAudioPlayback() {
    ttsSeqRef.current += 1;
    clearSpeechProgressTimer();
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (activeAudioRef.current) {
      const prevAudio = activeAudioRef.current;
      prevAudio.onplaying = null;
      prevAudio.onended = null;
      prevAudio.onerror = null;
      prevAudio.pause();
      activeAudioRef.current = null;
    }
    if (activeAudioUrlRef.current && activeAudioUrlRef.current !== lastKannadaAudioRef.current?.url) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
    }
    activeAudioUrlRef.current = null;
    setSpeaking(false);
    setSpeechProgressIndex(0);
  }

  function playKannadaAudioUrl(text: string, url: string, rateOverride: number, seq: number) {
    if (seq !== ttsSeqRef.current) return;
    const playbackRate = rateOverride < 0.9 ? 0.9 : 1.0;
    const audio = new Audio(url);
    activeAudioUrlRef.current = url;
    activeAudioRef.current = audio;
    audio.playbackRate = playbackRate;
    audio.onplaying = () => {
      if (seq !== ttsSeqRef.current) return;
      setSpeaking(true);
      startKaraokeProgress(text, playbackRate);
    };
    audio.onended = () => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeaking(false);
      setSpeechProgressIndex(0);
      activeAudioRef.current = null;
    };
    audio.onerror = () => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeaking(false);
      activeAudioRef.current = null;
      setVoiceBackendNote(
        'ಕನ್ನಡ ಧ್ವನಿ ಪ್ಲೇ ಆಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ ಅಥವಾ Windows ನಲ್ಲಿ Kannada ಧ್ವನಿ ಪರಿಶೀಲಿಸಿ.',
      );
    };
    void audio.play().catch((playErr: unknown) => {
      if (seq !== ttsSeqRef.current) return;
      clearSpeechProgressTimer();
      setSpeaking(false);
      activeAudioRef.current = null;
      const errName = (playErr as { name?: string })?.name || '';
      if (errName === 'NotAllowedError') {
        setVoiceBackendNote(
          'ಬ್ರೌಸರ್ ಸ್ವಯಂ-ಧ್ವನಿಯನ್ನು ನಿರ್ಬಂಧಿಸಿದೆ. ಕನ್ನಡ ಧ್ವನಿಯನ್ನು ಕೇಳಲು “ಮಾರ್ಗ ಕೇಳಿ” ಅಥವಾ “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ.',
        );
      } else {
        setVoiceBackendNote(
          'ಕನ್ನಡ ಧ್ವನಿ ಪ್ಲೇ ಆಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ ಅಥವಾ Windows ನಲ್ಲಿ Kannada ಧ್ವನಿ ಪರಿಶೀಲಿಸಿ.',
        );
      }
    });
  }

  function speakKannadaViaBackend(text: string, rateOverride: number, seq: number) {
    if (seq !== ttsSeqRef.current) return;
    setSpeaking(true);
    startKaraokeProgress(text, 0.94);

    if (lastKannadaAudioRef.current && lastKannadaAudioRef.current.text === text) {
      playKannadaAudioUrl(text, lastKannadaAudioRef.current.url, rateOverride, seq);
      return;
    }

    const controller = new AbortController();
    ttsAbortRef.current = controller;

    void synthesizeKannadaTtsBlob(text, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted || seq !== ttsSeqRef.current) return;
        if (lastKannadaAudioRef.current) {
          URL.revokeObjectURL(lastKannadaAudioRef.current.url);
        }
        const url = URL.createObjectURL(blob);
        lastKannadaAudioRef.current = { text, url };
        playKannadaAudioUrl(text, url, rateOverride, seq);
      })
      .catch((err) => {
        if (seq !== ttsSeqRef.current || (err as { name?: string })?.name === 'AbortError') return;
        clearSpeechProgressTimer();
        setSpeaking(false);
        setVoiceBackendNote(
          'ಈಗ ಕನ್ನಡ ಧ್ವನಿ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ (ಆಫ್‌ಲೈನ್ ಅಥವಾ ಸರ್ವರ್ ದೋಷ). ದಯವಿಟ್ಟು “ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ” ಒತ್ತಿರಿ ಅಥವಾ Windows ನಲ್ಲಿ Kannada ಧ್ವನಿ ಸೇರಿಸಿ.',
        );
      });
  }

  function speak(text: string, targetLanguage: Language, enabled: boolean, rateOverride = speechRate) {
    stopAudioPlayback();
    setVoiceBackendNote('');
    if (!enabled || !text.trim()) return;

    setLastSpokenText(text);
    const seq = ttsSeqRef.current;

    const voices =
      availableVoices.length > 0
        ? availableVoices
        : typeof window !== 'undefined' && 'speechSynthesis' in window
          ? window.speechSynthesis.getVoices()
          : [];

    if (targetLanguage === 'kn-IN') {
      const knVoice = findBrowserVoice(voices, 'kn-IN');
      if (knVoice && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          setSpeaking(true);
          startKaraokeProgress(text, rateOverride);
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = knVoice.lang || 'kn-IN';
          utterance.voice = knVoice;
          utterance.rate = rateOverride;
          utterance.onend = () => {
            if (seq !== ttsSeqRef.current) return;
            clearSpeechProgressTimer();
            setSpeaking(false);
          };
          utterance.onerror = (event) => {
            if (seq !== ttsSeqRef.current) return;
            clearSpeechProgressTimer();
            if (event.error === 'canceled' || event.error === 'interrupted') {
              setSpeaking(false);
              return;
            }
            speakKannadaViaBackend(text, rateOverride, seq);
          };
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          clearSpeechProgressTimer();
          speakKannadaViaBackend(text, rateOverride, seq);
          return;
        }
      }

      // Browser has no Kannada voice: use backend Kannada-only neural TTS fallback.
      speakKannadaViaBackend(text, rateOverride, seq);
      return;
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      setSpeaking(true);
      startKaraokeProgress(text, rateOverride);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = targetLanguage;
      utterance.rate = rateOverride;
      const voice = findBrowserVoice(voices, targetLanguage);
      if (voice) utterance.voice = voice;
      utterance.onend = () => {
        if (seq !== ttsSeqRef.current) return;
        clearSpeechProgressTimer();
        setSpeaking(false);
      };
      utterance.onerror = () => {
        if (seq !== ttsSeqRef.current) return;
        clearSpeechProgressTimer();
        setSpeaking(false);
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      clearSpeechProgressTimer();
      setSpeaking(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((data) => {
        if (!active) return;
        setGtfsHealth(data);
        if (!data.gtfs_ready && data.message) {
          setError(data.message);
          setStatus('GTFS setup required');
        }
      })
      .catch(() => {
        // Backend health check failure will surface on route search if unreachable.
      });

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
      active = false;
      recognitionRef.current?.stop();
      stopAudioPlayback();
      if (lastKannadaAudioRef.current) {
        URL.revokeObjectURL(lastKannadaAudioRef.current.url);
        lastKannadaAudioRef.current = null;
      }
      if (typeof window !== 'undefined') {
        window.speechSynthesis?.removeEventListener?.('voiceschanged', syncVoices);
      }
      originAbortRef.current?.abort();
      destAbortRef.current?.abort();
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
    if (!trimmed) {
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
  ) {
    setError('');
    setConfirmText('');
    setPendingConfirm(null);
    setHindiChoice(null);
    setNotice('');
    setScheduleNote('');
    setAmbiguousOrigin([]);
    setAmbiguousDest([]);
    setNearbyAlternatives([]);
    setLoading(true);

    try {
      const outcome = await fetchPlanOrRecover({
        origin: nextOrigin,
        originStopId: nextOriginStopId,
        destination: nextDestination,
        destinationStopId: nextDestStopId,
        serviceDate,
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
        setAmbiguousOrigin(detail.origin_candidates || []);
        setAmbiguousDest(detail.destination_candidates || []);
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
      setRoutes(result.routes);
      setNearbyAlternatives(result.nearby_alternatives || []);
      setSelectedRoute(0);
      setStopIndex(0);
      setActiveJourney(false);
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
      if (err instanceof PlannerApiError && err.nearbyAlternatives && err.nearbyAlternatives.length > 0) {
        setNearbyAlternatives(err.nearbyAlternatives);
      }
      setError(msg);
      setStatus('Could not find a route');
      speak(msg, language, voiceEnabled);
    } finally {
      setLoading(false);
    }
  }

  function pickAmbiguousOrigin(candidate: StopCandidate) {
    setOrigin(candidate.display_name);
    setOriginStopId(candidate.stop_id);
    setAmbiguousOrigin([]);
    if (ambiguousDest.length === 0 && (destinationStopId || destination.trim())) {
      void findRoute(candidate.display_name, destination, recoveryMode, candidate.stop_id, destinationStopId);
    }
  }

  function pickAmbiguousDestination(candidate: StopCandidate) {
    setDestination(candidate.display_name);
    setDestinationStopId(candidate.stop_id);
    setAmbiguousDest([]);
    if (ambiguousOrigin.length === 0 && (originStopId || origin.trim())) {
      void findRoute(origin, candidate.display_name, recoveryMode, originStopId, candidate.stop_id);
    }
  }

  async function handleTranscript(
    text: string,
    confidence = 1,
    alternatives?: SpeechRecognitionResultLike[],
  ) {
    const cleaned = text.trim();
    setTranscript(cleaned);
    setHindiChoice(null);
    if (!cleaned) {
      setError(currentLanguage.retry);
      return;
    }

    if (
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

    const found = extractPlacesFromTranscript(cleaned);
    const recPhrase = recoveryMode ? (extractRecoveryStopPhrase(cleaned) || cleaned) : '';
    const singlePhrase = !found && !recoveryMode ? extractSingleDestinationPhrase(cleaned) : '';

    if (language === 'hi-IN') {
      const hindiCheck = analyzeHindiConfusableSpeech(
        cleaned,
        confidence,
        alternatives,
        found,
        recPhrase || singlePhrase,
        recoveryMode,
      );
      if (hindiCheck) {
        if (found) {
          setOrigin(found.origin);
          setOriginStopId(null);
          setDestination(found.destination);
          setDestinationStopId(null);
        } else if (recoveryMode) {
          setOrigin(recPhrase);
          setOriginStopId(null);
        } else {
          setDestination(singlePhrase);
          setDestinationStopId(null);
        }
        setAmbiguousOrigin([]);
        setAmbiguousDest([]);
        setHindiChoice({
          field: hindiCheck.field,
          heardPhrase: hindiCheck.heardPhrase,
          rrQuery: hindiCheck.rrQuery,
          heardLabel: `“${hindiCheck.heardPhrase}” खोजें`,
          rrLabel: 'आर आर नगर (RR Nagar) चुनें',
          recovery: recoveryMode,
        });
        const clarifyMsg = hindiCheck.hasRrAlternative
          ? `आवाज़ में “${hindiCheck.heardPhrase}” और “आर आर नगर” दोनों सुने गए। आप किस स्टॉप के लिए मार्ग चाहते हैं?`
          : `मैंने “${hindiCheck.heardPhrase}” सुना — क्या आप यही चाहते हैं या “आर आर नगर (RR Nagar)”?`;
        setConfirmText(clarifyMsg);
        speak(clarifyMsg, language, voiceEnabled);
        return;
      }
    }

    if (found) {
      setOrigin(found.origin);
      setOriginStopId(null);
      setDestination(found.destination);
      setDestinationStopId(null);
      setAmbiguousOrigin([]);
      setAmbiguousDest([]);
      if (confidence < 0.55) {
        setPendingConfirm('plan');
        const confirmMsg =
          language === 'hi-IN'
            ? `मैंने ${found.origin} से ${found.destination} सुना। क्या यह सही है?`
            : language === 'kn-IN'
              ? `ನಾನು ${found.origin} ನಿಂದ ${found.destination} ಎಂದು ಕೇಳಿಸಿಕೊಂಡೆ. ಇದು ಸರಿಯೇ?`
              : `I heard ${found.origin} to ${found.destination}. Is that correct?`;
        setConfirmText(confirmMsg);
        speak(confirmMsg, language, voiceEnabled);
      } else {
        await findRoute(found.origin, found.destination, false, null, null);
      }
      return;
    }

    if (recoveryMode) {
      const recStop = recPhrase || cleaned;
      setOrigin(recStop);
      setOriginStopId(null);
      if (destination.trim()) {
        if (confidence < 0.55) {
          setPendingConfirm('recovery');
          const confirmMsg =
            language === 'hi-IN'
              ? `मैंने आपका मौजूदा स्टॉप ${recStop} सुना। ${destination} तक मार्ग ढूँढें?`
              : language === 'kn-IN'
                ? `ನೀವು ಈಗ ${recStop} ನಲ್ಲಿ ಇದ್ದೀರಿ ಎಂದು ಕೇಳಿಸಿತು. ${destination} ಗೆ ಮಾರ್ಗ ಹುಡುಕಲೇ?`
                : `I heard your current stop is ${recStop}. Find a recovery route to ${destination}?`;
          setConfirmText(confirmMsg);
          speak(
            language === 'en-IN' ? `I heard ${recStop}. Should I find a recovery route?` : confirmMsg,
            language,
            voiceEnabled,
          );
        } else {
          await findRoute(recStop, destination, true, null, destinationStopId);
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

  function startListening() {
    setError('');
    setConfirmText('');
    setTranscript('');
    stopAudioPlayback();
    const SpeechRecognition = getSpeechConstructor();
    if (!SpeechRecognition) {
      setError(
        'Voice input is not supported in this browser. Open NammaSafar in the latest Google Chrome, or type your locations below.',
      );
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = language;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 5;
      recognition.onresult = (event) => {
        const resultList = event.results[0];
        const primary = resultList?.[0];
        const alternatives: SpeechRecognitionResultLike[] = [];
        if (resultList) {
          for (let i = 0; i < resultList.length; i += 1) {
            const alt = resultList[i];
            if (alt?.transcript) alternatives.push(alt);
          }
        }
        void handleTranscript(primary?.transcript || '', primary?.confidence ?? 1, alternatives);
      };
      recognition.onerror = (event) => {
        const messages: Record<string, string> = {
          'not-allowed': 'Microphone permission is blocked. Allow microphone access in your browser settings.',
          'no-speech': currentLanguage.retry,
          'audio-capture': 'No microphone was found. Check your microphone and try again.',
          network: 'Speech recognition needs a network connection in this browser. You can type your locations instead.',
        };
        setError(messages[event.error] || currentLanguage.retry);
        setListening(false);
        setStatus('Voice input unavailable');
      };
      recognition.onend = () => {
        setListening(false);
        setStatus((prev) => (prev === 'Listening…' ? 'Ready when you are' : prev));
      };
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setStatus('Listening…');
    } catch {
      setError('Could not start the microphone. Please check browser permission and try again.');
      setListening(false);
    }
  }

  function stopListening() {
    recognitionRef.current?.stop();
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

  function startJourney() {
    if (!activeRoute || activeRoute.stops.length < 2) return;
    setActiveJourney(true);
    setStopIndex(0);
    setStatus('Simulated journey in progress');
    const firstLeg = activeRoute.segments[0];
    const bus = firstLeg?.route_short_name || firstLeg?.line_name || '';
    const startKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[0], origin);
    const nextKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[1], activeRoute.stops[1]);
    const busKn = formatBusNumberForKannadaSpeech(bus);
    const message =
      language === 'hi-IN'
        ? `आपकी सिम्युलेटेड यात्रा ${origin} से बस ${bus} में शुरू होती है। अगला स्टॉप ${activeRoute.stops[1]} है।`
        : language === 'kn-IN'
          ? `ಪ್ರಯಾಣ ${startKn} ನಿಂದ ಬಸ್ ${busKn} ನಲ್ಲಿ ಶುರುವಾಗುತ್ತದೆ. ಮುಂದಿನ ನಿಲ್ದಾಣ ${nextKn}.`
          : `Simulated journey starting at ${origin} on bus ${bus}. Next stop is ${activeRoute.stops[1]}.`;
    speak(message, language, voiceEnabled);
  }

  function advanceStop() {
    if (!activeRoute) return;
    const next = Math.min(stopIndex + 1, activeRoute.stops.length - 1);
    setStopIndex(next);
    if (next === activeRoute.stops.length - 1) {
      setActiveJourney(false);
      setStatus('Simulated arrival at destination');
      const destKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[next], destination);
      const message =
        language === 'hi-IN'
          ? `आप ${destination} पहुँच गए हैं। आपकी यात्रा शुभ हो।`
          : language === 'kn-IN'
            ? `ನೀವು ${destKn} ತಲುಪಿದ್ದೀರಿ. ನಿಮ್ಮ ಪ್ರಯಾಣ ಸುಖಕರವಾಗಿರಲಿ.`
            : `You have reached ${destination}. Have a safe journey.`;
      speak(message, language, voiceEnabled);
    } else {
      const currKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[next], activeRoute.stops[next]);
      const nextKn = cleanKannadaStopForSpeech(activeRoute.stops_kn?.[next + 1], activeRoute.stops[next + 1]);
      const message =
        language === 'hi-IN'
          ? `अगला स्टॉप ${activeRoute.stops[next + 1]} है। आप अभी ${activeRoute.stops[next]} पर हैं।`
          : language === 'kn-IN'
            ? `ನೀವು ಈಗ ${currKn} ನಲ್ಲಿ ಇದ್ದೀರಿ. ಮುಂದಿನ ನಿಲ್ದಾಣ ${nextKn}.`
            : `Next stop: ${activeRoute.stops[next + 1]}. Simulated position: ${activeRoute.stops[next]}.`;
      speak(message, language, voiceEnabled);
    }
  }

  function useMissedStopFlow() {
    setRecoveryMode(true);
    setActiveJourney(false);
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
    setSelectedRoute(index);
    setStopIndex(0);
    setActiveJourney(false);
    const route = routes[index];
    if (route) {
      speak(buildRouteChoiceSpeech(route, language, recoveryMode), language, voiceEnabled);
    }
  }

  function handleReset() {
    stopAudioPlayback();
    setOrigin('');
    setOriginStopId(null);
    setDestination('');
    setDestinationStopId(null);
    setOriginSuggestions([]);
    setDestSuggestions([]);
    setAmbiguousOrigin([]);
    setAmbiguousDest([]);
    setRoutes([]);
    setNearbyAlternatives([]);
    setLastPlanResult(null);
    setActiveJourney(false);
    setStopIndex(0);
    setError('');
    setConfirmText('');
    setPendingConfirm(null);
    setHindiChoice(null);
    setVoiceBackendNote('');
    setNotice('');
    setScheduleNote('');
    setRecoveryMode(false);
    setTranscript('');
    setStatus('Ready when you are');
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
    void handleTranscript(sc.text[language], 1);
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
    onServiceDateChange: setServiceDate,
    originFocused,
    destFocused,
    onOriginFocus: setOriginFocused,
    onDestFocus: setDestFocused,
    onOriginChange: (v: string) => {
      setOrigin(v);
      setOriginStopId(null);
      setAmbiguousOrigin([]);
    },
    onDestChange: (v: string) => {
      setDestination(v);
      setDestinationStopId(null);
      setAmbiguousDest([]);
    },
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
    recoveryMode,
    onEnterRecovery: useMissedStopFlow,
    onExitRecovery: () => setRecoveryMode(false),
    onRunRecoveryStop: handleRunRecoverySearch,
    activeJourney,
    stopIndex,
    onStartJourney: startJourney,
    onAdvanceStop: advanceStop,
    voiceState,
    listening,
    speaking,
    voiceEnabled,
    onToggleVoiceEnabled: () => {
      const next = !voiceEnabled;
      if (!next) stopAudioPlayback();
      setVoiceEnabled(next);
    },
    spokenScript: currentSpokenSummary,
    onMicClick: handleMicClick,
    onSpeakGuide: () => speak(currentSpokenSummary, language, true),
    onStopSpeaking: stopAudioPlayback,
    onRunShortcut: handleRunShortcut,
  };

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
                                onChange={(e) => {
                                  setOrigin(e.target.value);
                                  setOriginStopId(null);
                                  setAmbiguousOrigin([]);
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

                        <button
                          type="button"
                          onClick={handleSwapStops}
                          className="swap-fab"
                          aria-label="Swap starting point and destination"
                          title="Swap origin and destination"
                        >
                          <ArrowUpDown size={15} />
                        </button>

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
                                onChange={(e) => {
                                  setDestination(e.target.value);
                                  setDestinationStopId(null);
                                  setAmbiguousDest([]);
                                }}
                                placeholder="Where do you want to go?"
                              />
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

                      {/* Service Date (IST) & GTFS Window Info */}
                      <div className="date-schedule-grid">
                        <div className="date-well">
                          <label htmlFor="desktop-service-date">
                            <Calendar size={12} color="#E05A2B" />
                            <span>SERVICE DATE (IST)</span>
                          </label>
                          <input
                            id="desktop-service-date"
                            type="date"
                            value={serviceDate}
                            onChange={(e) => setServiceDate(e.target.value)}
                            aria-label="Service date"
                            className="date-input"
                          />
                        </div>

                        <div className="date-well">
                          <label>FEED SCHEDULE SCOPE</label>
                          <div className="font-mono-code" style={{ marginTop: 5, fontSize: 11.5, fontWeight: 600, color: '#111315' }}>
                            {serviceDate ? `Selected: ${serviceDate}` : 'Blank = Today (Bengaluru IST)'}
                          </div>
                        </div>
                      </div>

                      {/* Inline Ambiguous Stop Picker (409 AMBIGUOUS_STOP) */}
                      {(ambiguousOrigin.length > 0 || ambiguousDest.length > 0) && (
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
                    listening={listening}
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
                    onSpeakGuide={() => speak(currentSpokenSummary, language, true)}
                    onStopSpeaking={stopAudioPlayback}
                    onRunShortcut={handleRunShortcut}
                  />

                  <JourneySchematicCard
                    language={language}
                    routes={routes}
                    selectedRoute={selectedRoute}
                    onSelectRoute={chooseRoute}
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
                    stopIndex={stopIndex}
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
                    onRunPresetPlan={(oName, oId, dName, dId) => {
                      setOrigin(oName);
                      setOriginStopId(oId);
                      setDestination(dName);
                      setDestinationStopId(dId);
                      void findRoute(oName, dName, false, oId, dId);
                    }}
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
                {(gtfsHealth?.data_notice ||
                  'Community-maintained static BMTC GTFS schedule data (ODbL). NammaSafar is independent and not affiliated with BMTC.'
                ).replace(/SafarSaathi/g, 'NammaSafar')}
              </p>

              <div className="font-mono-code" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, borderRadius: 12, background: '#F7F5F0', padding: 12, fontSize: 11 }}>
                <div>
                  <div style={{ fontSize: 9.5, color: '#787F87' }}>STATUS / MODE</div>
                  <strong style={{ color: '#0F766E' }}>{gtfsHealth?.gtfs_ready ? 'READY' : 'SETUP NEEDED'} ({gtfsHealth?.mode || 'unknown'})</strong>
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
