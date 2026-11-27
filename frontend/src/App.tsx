import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowDown, ArrowRight, AudioLines, Bus, Check, ChevronDown,
  CircleHelp, Compass, Languages, MapPin, Mic, MicOff, Navigation, Pause,
  Play, RotateCcw, ShieldCheck, Volume2, VolumeX, Waves,
} from 'lucide-react';

type Language = 'en-IN' | 'hi-IN' | 'kn-IN';
type RouteSegment = { line_id: string; line_name: string; stops: string[] };
type RouteOption = {
  id: string; label: string; segments: RouteSegment[]; stops: string[];
  transfer_count: number; transfer_stop?: string; stop_count: number;
};
type PlanResponse = { origin: string; destination: string; routes: RouteOption[]; notice?: string };
type SpeechRecognitionResultLike = { transcript: string; confidence?: number };
type SpeechRecognitionEventLike = { results: ArrayLike<ArrayLike<SpeechRecognitionResultLike>> };
type SpeechRecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null; start: () => void; stop: () => void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };

const LANGS: { id: Language; label: string; native: string; greeting: string; ask: string; listening: string; retry: string }[] = [
  { id: 'en-IN', label: 'English', native: 'English', greeting: 'Hi! Where would you like to go?', ask: 'Tell me your starting point and destination.', listening: 'I’m listening…', retry: 'Sorry, I couldn’t hear that clearly. Please try again.' },
  { id: 'hi-IN', label: 'Hindi', native: 'हिन्दी', greeting: 'नमस्ते! आप कहाँ जाना चाहते हैं?', ask: 'अपना शुरुआती स्थान और मंज़िल बताइए।', listening: 'मैं सुन रहा हूँ…', retry: 'माफ़ कीजिए, आवाज़ साफ़ नहीं आई। फिर से बोलिए।' },
  { id: 'kn-IN', label: 'Kannada', native: 'ಕನ್ನಡ', greeting: 'ನಮಸ್ಕಾರ! ನೀವು ಎಲ್ಲಿಗೆ ಹೋಗಬೇಕು?', ask: 'ನಿಮ್ಮ ಪ್ರಾರಂಭದ ಸ್ಥಳ ಮತ್ತು ಗಮ್ಯಸ್ಥಾನವನ್ನು ಹೇಳಿ.', listening: 'ಕೇಳಿಸಿಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ…', retry: 'ಕ್ಷಮಿಸಿ, ಸ್ಪಷ್ಟವಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.' },
];

const STOP_SUGGESTIONS = ['Majestic', 'City Market', 'Lalbagh', 'Dairy Circle', 'Madiwala', 'Silk Board', 'Electronic City', 'Shivajinagar', 'Ulsoor', 'Indiranagar', 'KR Puram', 'Whitefield', 'Mantri Square', 'Yeshwanthpur', 'Hebbal', 'Manyata Tech Park', 'Jayanagar', 'Banashankari', 'JP Nagar', 'HSR Layout', 'Bellandur', 'MG Road', 'Marathahalli'];

function getSpeechConstructor() {
  const win = window as SpeechWindow;
  return win.SpeechRecognition || win.webkitSpeechRecognition;
}

function speak(text: string, language: Language, enabled: boolean) {
  if (!enabled || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language;
  utterance.rate = 0.94;
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find((item) => item.lang.toLowerCase() === language.toLowerCase())
    || voices.find((item) => item.lang.toLowerCase().startsWith(language.slice(0, 2).toLowerCase()));
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

function normalizePlace(value: string) {
  const cleaned = value.trim().replace(/[.,!?]/g, '').replace(/\s+/g, ' ');
  const aliases: Record<string, string> = {
    'kempegowda bus station': 'Majestic', 'kempegowda bus stand': 'Majestic',
    'kr market': 'City Market', 'k r market': 'City Market', 'silk board junction': 'Silk Board',
    'yeshwantpur': 'Yeshwanthpur', 'ypr': 'Yeshwanthpur',
    'मैजेस्टिक': 'Majestic', 'केम्पेगौड़ा बस स्टेशन': 'Majestic', 'इलेक्ट्रॉनिक सिटी': 'Electronic City',
    'सिल्क बोर्ड': 'Silk Board', 'इंदिरानगर': 'Indiranagar', 'व्हाइटफील्ड': 'Whitefield',
    'ಮೆಜೆಸ್ಟಿಕ್': 'Majestic', 'ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ': 'Majestic', 'ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ': 'Electronic City',
    'ಸಿಲ್ಕ್ ಬೋರ್ಡ್': 'Silk Board', 'ಇಂದಿರಾನಗರ': 'Indiranagar', 'ವೈಟ್‌ಫೀಲ್ಡ್': 'Whitefield',
  };
  return aliases[cleaned.toLowerCase()] || cleaned;
}

function canonicalizeSpeechText(value: string) {
  let result = value;
  const aliases: Record<string, string> = {
    'केम्पेगौड़ा बस स्टेशन': 'Majestic', 'इलेक्ट्रॉनिक सिटी': 'Electronic City', 'मैजेस्टिक': 'Majestic',
    'सिल्क बोर्ड': 'Silk Board', 'इंदिरानगर': 'Indiranagar', 'व्हाइटफील्ड': 'Whitefield',
    'ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ': 'Majestic', 'ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ': 'Electronic City', 'ಮೆಜೆಸ್ಟಿಕ್': 'Majestic',
    'ಸಿಲ್ಕ್ ಬೋರ್ಡ್': 'Silk Board', 'ಇಂದಿರಾನಗರ': 'Indiranagar', 'ವೈಟ್‌ಫೀಲ್ಡ್': 'Whitefield',
  };
  for (const [alias, canonical] of Object.entries(aliases)) result = result.replaceAll(alias, canonical);
  return result;
}

function extractPlaces(transcript: string) {
  const text = canonicalizeSpeechText(transcript.trim());
  const lower = text.toLowerCase();
  const stopPattern = STOP_SUGGESTIONS.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|');
  const matches = [...text.matchAll(new RegExp(`\\b(${stopPattern})\\b`, 'gi'))]
    .map((m) => ({ value: normalizePlace(m[0]), index: m.index ?? 0 }))
    .sort((a, b) => a.index - b.index);
  if (matches.length >= 2) return { origin: matches[0].value, destination: matches[matches.length - 1].value };

  const fromTo = lower.match(/(.+?)\s+(?:to|tak|तक)\s+(.+?)(?:\s+(?:please| jaana hai|jana hai|जाना है))?$/i);
  if (fromTo) return { origin: normalizePlace(fromTo[1]), destination: normalizePlace(fromTo[2]) };
  const hindi = text.match(/(.+?)\s+से\s+(.+?)(?:\s+जाना है|\s+जाना)$/);
  if (hindi) return { origin: normalizePlace(hindi[1]), destination: normalizePlace(hindi[2]) };
  const kannada = text.match(/(.+?)\s+ಇಂದ\s+(.+?)\s+ಗೆ/);
  if (kannada) return { origin: normalizePlace(kannada[1]), destination: normalizePlace(kannada[2]) };
  return null;
}

function getErrorMessage(error: unknown) {
  if (typeof error === 'object' && error && 'message' in error) return String((error as { message: unknown }).message);
  return 'Something went wrong. Please try again.';
}

export default function App() {
  const [language, setLanguage] = useState<Language>('en-IN');
  const [origin, setOrigin] = useState('Majestic');
  const [destination, setDestination] = useState('');
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [selectedRoute, setSelectedRoute] = useState(0);
  const [activeJourney, setActiveJourney] = useState(false);
  const [stopIndex, setStopIndex] = useState(0);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState('Ready when you are');
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [notice, setNotice] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const currentLanguage = useMemo(() => LANGS.find((item) => item.id === language)!, [language]);
  const activeRoute = routes[selectedRoute];
  const currentStop = activeRoute?.stops[Math.min(stopIndex, activeRoute.stops.length - 1)];
  const nextStop = activeRoute?.stops[Math.min(stopIndex + 1, activeRoute.stops.length - 1)];

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    speak(currentLanguage.greeting, language, voiceEnabled);
    // Speak only when the user changes the selected language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  async function findRoute(nextOrigin = origin, nextDestination = destination, isRecovery = false) {
    setError(''); setConfirmText(''); setNotice(''); setLoading(true);
    try {
      const response = await fetch(isRecovery ? '/api/recover' : '/api/plan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isRecovery
          ? { current_stop: nextOrigin, destination: nextDestination }
          : { origin: nextOrigin, destination: nextDestination }),
      });
      const data = await response.json();
      if (!response.ok) {
        const detail = data.detail;
        throw new Error(typeof detail === 'string' ? detail : detail?.message || 'No route found. Try another stop name.');
      }
      const result = data as PlanResponse;
      setOrigin(result.origin); setDestination(result.destination);
      setRoutes(result.routes); setSelectedRoute(0); setStopIndex(0);
      setActiveJourney(false); setRecoveryMode(isRecovery);
      setNotice(result.notice || 'Prototype route found. This is demo guidance, not verified BMTC information.');
      setStatus(isRecovery ? 'Recovery route ready' : 'Route options ready');
      const route = result.routes[0];
      const line = route.transfer_count ? ` with one change at ${route.transfer_stop}` : ' with no changes';
      const spoken = language === 'hi-IN'
        ? `${result.origin} से ${result.destination} तक एक नमूना बस मार्ग मिल गया है। ${route.transfer_count ? `${route.transfer_stop} पर बस बदलनी होगी।` : 'बस बदलने की ज़रूरत नहीं है।'} कुल ${route.stop_count} स्टॉप हैं।`
        : language === 'kn-IN'
          ? `${result.origin} ಇಂದ ${result.destination} ಗೆ ಮಾದರಿ ಬಸ್ ಮಾರ್ಗ ಸಿಕ್ಕಿದೆ. ${route.transfer_count ? `${route.transfer_stop} ನಲ್ಲಿ ಬಸ್ ಬದಲಾಯಿಸಬೇಕು.` : 'ಬಸ್ ಬದಲಾಯಿಸುವ ಅಗತ್ಯವಿಲ್ಲ.'} ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳಿವೆ.`
          : `I found a sample route from ${result.origin} to ${result.destination}${line}. It has ${route.stop_count} stops.`;
      speak(spoken, language, voiceEnabled);
    } catch (err) {
      setError(getErrorMessage(err)); setStatus('Could not find a route');
      speak(getErrorMessage(err), language, voiceEnabled);
    } finally { setLoading(false); }
  }

  function handleTranscript(text: string, confidence = 1) {
    const cleaned = text.trim();
    setTranscript(cleaned);
    if (!cleaned) { setError(currentLanguage.retry); return; }
    const lower = cleaned.toLowerCase();
    if (/(missed my stop|missed the stop|wrong bus|wrong stop|ಮಿಸ್|ತಪ್ಪು ಬಸ್|ಸ್ಟಾಪ್ ಮಿಸ್|स्टॉप छूट|गलत बस)/i.test(lower)) {
      setRecoveryMode(true); setConfirmText('Tell me the stop where you are now. I’ll look for a new route to your destination.');
      speak('No problem. Tell me the stop where you are now, and I will find another route.', language, voiceEnabled);
      return;
    }
    const found = extractPlaces(cleaned);
    if (found) {
      setOrigin(found.origin); setDestination(found.destination);
      if (confidence < 0.55) {
        setConfirmText(`I heard ${found.origin} to ${found.destination}. Is that correct?`);
        speak(`I heard ${found.origin} to ${found.destination}. Is that correct?`, language, voiceEnabled);
      } else {
        findRoute(found.origin, found.destination);
      }
      return;
    }
    const onePlace = STOP_SUGGESTIONS.find((place) => canonicalizeSpeechText(cleaned).toLowerCase().includes(place.toLowerCase()));
    if (onePlace) {
      setDestination(onePlace);
      setConfirmText(`I heard ${onePlace} as your destination. Please choose your starting point, then find your route.`);
      speak(`I heard ${onePlace} as your destination. Please choose your starting point too.`, language, voiceEnabled);
    } else {
      setConfirmText('I could not identify both places. Try saying “Majestic to Electronic City”, or enter the places below.');
      speak('I could not identify both places. Please say your starting point and destination, or enter them below.', language, voiceEnabled);
    }
  }

  function startListening() {
    setError(''); setConfirmText(''); setTranscript('');
    const SpeechRecognition = getSpeechConstructor();
    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser. Open SafarSaathi in the latest Google Chrome, or type your locations below.');
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = language;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        const result = event.results[0]?.[0];
        handleTranscript(result?.transcript || '', result?.confidence ?? 1);
      };
      recognition.onerror = (event) => {
        const messages: Record<string, string> = {
          'not-allowed': 'Microphone permission is blocked. Allow microphone access in your browser settings.',
          'no-speech': currentLanguage.retry,
          'audio-capture': 'No microphone was found. Check your microphone and try again.',
          'network': 'Speech recognition needs a network connection in this browser. You can type your locations instead.',
        };
        setError(messages[event.error] || currentLanguage.retry); setListening(false); setStatus('Voice input unavailable');
      };
      recognition.onend = () => { setListening(false); if (status === 'Listening…') setStatus('Ready when you are'); };
      recognitionRef.current = recognition;
      recognition.start(); setListening(true); setStatus('Listening…');
    } catch {
      setError('Could not start the microphone. Please check browser permission and try again.'); setListening(false);
    }
  }

  function stopListening() { recognitionRef.current?.stop(); setListening(false); setStatus('Ready when you are'); }

  function startJourney() {
    if (!activeRoute) return;
    setActiveJourney(true); setStopIndex(0); setStatus('Journey in progress');
    const message = language === 'hi-IN'
      ? `आपकी यात्रा ${origin} से शुरू होती है। अगला स्टॉप ${activeRoute.stops[1]} है।`
      : language === 'kn-IN'
        ? `ನಿಮ್ಮ ಪ್ರಯಾಣ ${origin} ಇಂದ ಪ್ರಾರಂಭವಾಗುತ್ತದೆ. ಮುಂದಿನ ನಿಲ್ದಾಣ ${activeRoute.stops[1]}.`
        : `Your journey starts at ${origin}. Your next stop is ${activeRoute.stops[1]}.`;
    speak(message, language, voiceEnabled);
  }

  function advanceStop() {
    if (!activeRoute) return;
    const next = Math.min(stopIndex + 1, activeRoute.stops.length - 1);
    setStopIndex(next);
    if (next === activeRoute.stops.length - 1) {
      setActiveJourney(false); setStatus('You have reached your destination');
      const message = language === 'hi-IN' ? `आप ${destination} पहुँच गए हैं। आपकी यात्रा शुभ हो।`
        : language === 'kn-IN' ? `ನೀವು ${destination} ತಲುಪಿದ್ದೀರಿ. ನಿಮ್ಮ ಪ್ರಯಾಣ ಸುಖಕರವಾಗಿರಲಿ.`
          : `You have reached ${destination}. Have a safe journey.`;
      speak(message, language, voiceEnabled);
    } else {
      const message = language === 'hi-IN'
        ? `अगला स्टॉप ${activeRoute.stops[next + 1]} है। आप अभी ${activeRoute.stops[next]} पर हैं।`
        : language === 'kn-IN'
          ? `ಮುಂದಿನ ನಿಲ್ದಾಣ ${activeRoute.stops[next + 1]}. ನೀವು ಈಗ ${activeRoute.stops[next]} ನಲ್ಲಿ ಇದ್ದೀರಿ.`
          : `Next stop: ${activeRoute.stops[next + 1]}. You are currently at ${activeRoute.stops[next]}.`;
      speak(message, language, voiceEnabled);
    }
  }

  function useMissedStopFlow() {
    setRecoveryMode(true); setActiveJourney(false); setConfirmText('Select or enter the stop where you are now, then choose Find recovery route.');
    setOrigin(''); setRoutes([]); setError('');
    speak('That is okay. Tell me where you are now, and I will find a new route.', language, voiceEnabled);
  }

  function chooseRoute(index: number) {
    setSelectedRoute(index); setStopIndex(0); setActiveJourney(false);
    const route = routes[index];
    if (route) speak(`${route.label}. ${route.stop_count} stops and ${route.transfer_count} changes.`, language, voiceEnabled);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="SafarSaathi home">
          <span className="brand-mark"><Bus size={21} strokeWidth={2.3} /></span>
          <span><strong>SafarSaathi</strong><small>Your journey companion</small></span>
        </a>
        <div className="topbar-right"><span className="city-pill"><MapPin size={13} /> Bengaluru pilot</span><span className="demo-pill"><span /> Prototype</span></div>
      </header>

      <main id="top" className="main-layout">
        <section className="intro-column">
          <div className="eyebrow"><Waves size={15} /> TRAVEL, JUST BY SPEAKING</div>
          <h1>Your city.<br /><span>Your language.</span><br />Your journey.</h1>
          <p className="intro-copy">Tell SafarSaathi where you need to go. Get simple bus journey guidance in a language you’re comfortable with.</p>
          <div className="trust-row"><span><ShieldCheck size={16} /> Built for everyday commuters</span><span><Languages size={16} /> 3 languages</span></div>
          <div className="mini-steps">
            <div className="mini-step"><span className="step-number">01</span><div><b>Speak your destination</b><small>No complicated route searches.</small></div></div>
            <div className="mini-step"><span className="step-number">02</span><div><b>Hear your route</b><small>Know where to board and change.</small></div></div>
            <div className="mini-step"><span className="step-number">03</span><div><b>Travel with confidence</b><small>Get reminders and recovery help.</small></div></div>
          </div>
        </section>

        <section className="workspace">
          <div className="workspace-header"><div><p className="section-kicker">LET’S PLAN YOUR TRIP</p><h2>Where are we going?</h2></div><div className="online-indicator"><span /> Ready</div></div>
          <div className="language-row"><span className="field-label"><Languages size={15} /> TALK IN</span><div className="language-switch" role="group" aria-label="Choose language">
            {LANGS.map((item) => <button key={item.id} className={language === item.id ? 'language active' : 'language'} onClick={() => { setLanguage(item.id); setError(''); }} aria-pressed={language === item.id}>{item.native}</button>)}
          </div></div>

          <div className={listening ? 'voice-panel listening' : 'voice-panel'}>
            <div className="voice-orbit"><div className="voice-core"><AudioLines size={25} /></div></div>
            <div className="voice-copy"><strong>{listening ? currentLanguage.listening : 'Talk to SafarSaathi'}</strong><span>{listening ? 'Say your starting point and destination' : 'Try “Majestic to Electronic City”'}</span></div>
            <button className={listening ? 'mic-button active' : 'mic-button'} onClick={listening ? stopListening : startListening} aria-label={listening ? 'Stop listening' : 'Start voice input'}>{listening ? <MicOff size={22} /> : <Mic size={22} />}</button>
          </div>
          <div className="voice-foot"><span className="status-dot" /> {status}<button onClick={() => setVoiceEnabled(!voiceEnabled)} className="sound-toggle">{voiceEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}{voiceEnabled ? 'Voice on' : 'Voice off'}</button></div>

          {transcript && <div className="transcript"><span>YOU SAID</span><p>“{transcript}”</p></div>}
          {confirmText && <div className="notice-box"><CircleHelp size={17} /><span>{confirmText}</span>{confirmText.startsWith('I heard ') && <button onClick={() => findRoute()}>Yes, find route</button>}</div>}
          {error && <div className="error-box"><AlertCircle size={17} /><span>{error}</span></div>}

          <div className="manual-divider"><span /> <small>OR ENTER YOUR JOURNEY</small> <span /></div>
          <div className="journey-fields">
            <label className="location-field"><span className="field-label">STARTING POINT</span><span className="input-wrap"><span className="location-dot start-dot" /><input value={origin} onChange={(e) => setOrigin(e.target.value)} list="stop-list" placeholder="e.g. Majestic" /></span></label>
            <div className="route-connector"><span /></div>
            <label className="location-field"><span className="field-label">DESTINATION</span><span className="input-wrap"><MapPin size={16} className="destination-icon" /><input value={destination} onChange={(e) => setDestination(e.target.value)} list="stop-list" placeholder="Where do you want to go?" /></span></label>
            <datalist id="stop-list">{STOP_SUGGESTIONS.map((stop) => <option key={stop} value={stop} />)}</datalist>
          </div>
          <button className="find-button" disabled={loading || !origin.trim() || !destination.trim()} onClick={() => findRoute(origin, destination, recoveryMode)}>{loading ? 'Finding routes…' : recoveryMode ? 'Find recovery route' : 'Find my bus route'} <ArrowRight size={18} /></button>

          {routes.length > 0 && <div className="results-section">
            <div className="results-heading"><div><p className="section-kicker">YOUR JOURNEY</p><h3>{origin} <ArrowRight size={17} /> {destination}</h3></div><span className="result-count">{routes.length} sample {routes.length === 1 ? 'route' : 'routes'}</span></div>
            <div className="sample-warning"><AlertCircle size={15} /><span>Demo network only — these are not verified BMTC routes or live arrival times.</span></div>
            <div className="route-options">
              {routes.map((route, index) => <button key={route.id} className={selectedRoute === index ? 'route-card selected' : 'route-card'} onClick={() => chooseRoute(index)}>
                <span className="route-radio">{selectedRoute === index && <span />}</span>
                <span className="route-card-main"><strong>{route.label}</strong><small>{route.transfer_count === 0 ? 'No changes' : `Change once at ${route.transfer_stop}`} · {route.stop_count} stops</small></span>
                <span className="route-chip">{route.transfer_count === 0 ? 'Direct' : '1 change'}</span>
              </button>)}
            </div>
            {activeRoute && <div className="journey-detail">
              <div className="journey-detail-head"><div><span className="field-label">STEP-BY-STEP ROUTE</span><strong>{activeRoute.label}</strong></div><span className="demo-tag">SAMPLE</span></div>
              <div className="stop-list">
                {activeRoute.stops.map((stop, index) => <div className={index === stopIndex && activeJourney ? 'stop-row current' : 'stop-row'} key={`${stop}-${index}`}>
                  <span className={index === 0 || index === activeRoute.stops.length - 1 ? 'stop-marker endpoint' : 'stop-marker'}>{index === 0 ? <Navigation size={13} /> : index === activeRoute.stops.length - 1 ? <MapPin size={13} /> : ''}</span>
                  <span className="stop-name">{stop}{index === stopIndex && activeJourney && <small>YOU ARE HERE</small>}</span>
                  {index === 0 && <small className="stop-meta">BOARD</small>}{index === activeRoute.stops.length - 1 && <small className="stop-meta">DESTINATION</small>}
                  {index === activeRoute.stops.length - 1 ? null : <span className="stop-line" />}
                </div>)}
              </div>
              {!activeJourney ? <button className="start-button" onClick={startJourney}><Play size={16} fill="currentColor" /> Start demo journey</button> : <div className="journey-controls"><div className="progress-copy"><span>Journey in progress</span><b>{stopIndex + 1} / {activeRoute.stops.length} stops</b></div><div className="progress-track"><span style={{ width: `${(stopIndex / (activeRoute.stops.length - 1)) * 100}%` }} /></div><button className="start-button" onClick={advanceStop}>{stopIndex === activeRoute.stops.length - 2 ? 'Arrive at destination' : 'Simulate next stop'} <ArrowRight size={16} /></button><button className="missed-button" onClick={useMissedStopFlow}>I missed my stop</button></div>}
            </div>}
          </div>}
          {notice && <p className="data-notice"><ShieldCheck size={14} /> {notice}</p>}
          <div className="help-strip"><span className="help-icon"><CircleHelp size={17} /></span><span><b>Having trouble?</b><small>Try speaking slowly, or enter the stop names manually.</small></span><button onClick={() => { setOrigin(''); setDestination(''); setRoutes([]); setActiveJourney(false); setError(''); setConfirmText(''); setRecoveryMode(false); setTranscript(''); }}>Reset <RotateCcw size={14} /></button></div>
        </section>
      </main>
      <footer className="footer"><span>© 2026 SafarSaathi · Built for the India Runs on Voice hackathon</span><span>Prototype · Not affiliated with BMTC</span></footer>
    </div>
  );
}
