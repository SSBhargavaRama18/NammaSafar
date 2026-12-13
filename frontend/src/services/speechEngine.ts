import {
  AmbiguousDetail,
  Language,
  NearbyAlternative,
  PlanResponse,
  RouteFare,
  RouteOption,
  ShareDurationMinutes,
  SpeechRecognitionResultLike,
  SpeechWindow,
} from '../types/transit';

export const ROUTE_LOAD_FALLBACK_ERROR = 'Couldn’t load your route. Please try again.';

export class PlannerApiError extends Error {
  status: number;
  code?: string;
  nearbyAlternatives?: NearbyAlternative[];
  detail?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PlannerApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    const alts = detail?.nearby_alternatives;
    if (Array.isArray(alts)) {
      this.nearbyAlternatives = alts as NearbyAlternative[];
    }
  }
}

export function getSpeechConstructor() {
  if (typeof window === 'undefined') return undefined;
  const win = window as SpeechWindow;
  return win.SpeechRecognition || win.webkitSpeechRecognition;
}

export function getPreferredNeuralVoice(language: Language): { lang: Language; voice: string } {
  if (language === 'hi-IN') {
    return { lang: 'hi-IN', voice: 'hi-IN-SwaraNeural' };
  }
  if (language === 'kn-IN') {
    return { lang: 'kn-IN', voice: 'kn-IN-SapnaNeural' };
  }
  return { lang: 'en-IN', voice: 'en-IN-NeerjaNeural' };
}

export function findBrowserVoice(
  voices: SpeechSynthesisVoice[],
  language: Language,
): SpeechSynthesisVoice | undefined {
  const naturalIndianRe = /(natural|online|google|neerja|prabhat|swara|madhur|sapna|gagan|heera|ravi|india)/i;
  const targetLower = language.toLowerCase();
  if (language === 'kn-IN') {
    const knExactNat = voices.find(
      (item) => item.lang.toLowerCase() === 'kn-in' && naturalIndianRe.test(item.name),
    );
    if (knExactNat) return knExactNat;
    const exactKn = voices.find((item) => item.lang.toLowerCase() === 'kn-in');
    if (exactKn) return exactKn;
    const prefixKn = voices.find((item) => item.lang.toLowerCase().startsWith('kn'));
    if (prefixKn) return prefixKn;
    return voices.find((item) => /kannada|ಕನ್ನಡ/i.test(item.name));
  }
  if (language === 'hi-IN') {
    const hiExactNat = voices.find(
      (item) => item.lang.toLowerCase() === 'hi-in' && naturalIndianRe.test(item.name),
    );
    if (hiExactNat) return hiExactNat;
    const exactHi = voices.find((item) => item.lang.toLowerCase() === 'hi-in');
    if (exactHi) return exactHi;
    const prefixHi = voices.find((item) => item.lang.toLowerCase().startsWith('hi'));
    if (prefixHi) return prefixHi;
    return voices.find((item) => /hindi|हिन्दी/i.test(item.name));
  }
  // en-IN: strictly prioritize Indian English / natural Indian voices before ever falling back.
  return (
    voices.find((item) => item.lang.toLowerCase() === targetLower && naturalIndianRe.test(item.name)) ||
    voices.find((item) => item.lang.toLowerCase() === targetLower) ||
    voices.find((item) => /india|neerja|prabhat|ravi|heera/i.test(item.name) && item.lang.toLowerCase().startsWith('en')) ||
    voices.find((item) => item.lang.toLowerCase() === 'en-gb') ||
    voices.find((item) => item.lang.toLowerCase().startsWith('en'))
  );
}

const KN_LETTER_PHONETICS: Record<string, string> = {
  A: 'ಎ', B: 'ಬಿ', C: 'ಸಿ', D: 'ಡಿ', E: 'ಈ', F: 'ಎಫ್', G: 'ಜಿ', H: 'ಎಚ್', I: 'ಐ',
  J: 'ಜೆ', K: 'ಕೆ', L: 'ಎಲ್', M: 'ಎಂ', N: 'ಎನ್', O: 'ಓ', P: 'ಪಿ', Q: 'ಕ್ಯೂ', R: 'ಆರ್',
  S: 'ಎಸ್', T: 'ಟಿ', U: 'ಯು', V: 'ವಿ', W: 'ಡಬ್ಲ್ಯೂ', X: 'ಎಕ್ಸ್', Y: 'ವೈ', Z: 'ಝೆಡ್',
};

const KN_MONTHS = [
  'ಜನವರಿ', 'ಫೆಬ್ರವರಿ', 'ಮಾರ್ಚ್', 'ಏಪ್ರಿಲ್', 'ಮೇ', 'ಜೂನ್',
  'ಜುಲೈ', 'ಆಗಸ್ಟ್', 'ಸೆಪ್ಟೆಂಬರ್', 'ಅಕ್ಟೋಬರ್', 'ನವೆಂಬರ್', 'ಡಿಸೆಂಬರ್',
];

export function cleanKannadaStopForSpeech(knName?: string | null, enName?: string | null): string {
  const raw = (knName || enName || '').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
  if (!raw) return '';
  // Convert "(ಮೆಜೆಸ್ಟಿಕ್/ಕೆಬಿಎಸ್)" -> ", ಮೆಜೆಸ್ಟಿಕ್" so TTS does not read punctuation or acronyms awkwardly.
  const withoutParens = raw.replace(/\(([^)]+)\)/g, (_m, inner: string) => {
    const firstPart = inner.split('/')[0]?.trim();
    if (!firstPart || /^[A-Z0-9\s-]{2,6}$/.test(firstPart)) return '';
    return `, ${firstPart}`;
  });
  return withoutParens.replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
}

export function formatBusNumberForKannadaSpeech(busNumber: string): string {
  const trimmed = busNumber.trim();
  if (!trimmed) return '';
  // Drop trailing depot-to-depot codes like "KBS-HNK" after the main route number.
  const primary = trimmed.split(/\s+/)[0] || trimmed;
  const parts = primary
    .split(/(-|\d+)/)
    .map((p) => p.trim())
    .filter((p) => p && p !== '-');
  const spokenParts: string[] = [];
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      spokenParts.push(part);
    } else if (/^nice$/i.test(part)) {
      spokenParts.push('ನೈಸ್');
    } else if (/^[A-Za-z]+$/.test(part)) {
      for (const ch of part.toUpperCase()) {
        spokenParts.push(KN_LETTER_PHONETICS[ch] || ch);
      }
    } else {
      spokenParts.push(part);
    }
  }
  return spokenParts.join(' ');
}

export function formatDateForKannadaSpeech(isoDate?: string | null): string {
  if (!isoDate) return '';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = KN_MONTHS[monthIdx];
  return monthName ? `${day} ${monthName} ${year}` : isoDate;
}

function cleanSpokenSegment(value: string) {
  return value
    .trim()
    .replace(/^[.,!?।]+|[.,!?।]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ASR_STOP_TYPO_PHRASES: Array<[RegExp, string]> = [
  [/\belectronicity\b|\belectronicty\b|\belectronic\s*cty\b/gi, 'Electronic City'],
  [/\bbasanangudi\b|\bbasavangudi\b|\bbasvanagudi\b|\bbasavanaguddi\b/gi, 'Basavanagudi'],
  [/\bindranagara?\b/gi, 'Indiranagar'],
  [/\bkoramangla\b|\bkormangala\b|\bkormangla\b/gi, 'Koramangala'],
  [/\bbanashankri\b|\bbanshankari\b|\bbanasankari\b/gi, 'Banashankari'],
  [/\bjaynagar\b/gi, 'Jayanagar'],
  [/\bkengery\b|\bkingery\b/gi, 'Kengeri'],
  [/\bwhitfield\b|\bwhitefeld\b/gi, 'Whitefield'],
  [/\bmarathalli\b|\bmarathali\b/gi, 'Marathahalli'],
  [/\bmaleshwaram\b|\bmalleswaram\b/gi, 'Malleshwaram'],
  [/\byelhanka\b/gi, 'Yelahanka'],
  [/\byeshwantpur\b|\byeshwanthpur\b/gi, 'Yeshwanthpur'],
  [/\bmadivala\b/gi, 'Madiwala'],
  [/\bbellandur\b|\bbellendur\b/gi, 'Bellandur'],
];

export function normalizeSpokenPlaceName(raw: string): string {
  let text = cleanSpokenSegment(raw);
  if (!text) return '';
  let hadTypoReplacement = false;
  for (const [pattern, replacement] of ASR_STOP_TYPO_PHRASES) {
    if (pattern.test(text)) {
      pattern.lastIndex = 0;
      text = text.replace(pattern, replacement);
      hadTypoReplacement = true;
    }
  }
  text = cleanSpokenSegment(text);
  // Title-case all-lowercase Latin place phrases (e.g. "kengeri" -> "Kengeri") while preserving acronyms / Indic scripts.
  if ((hadTypoReplacement || !/[A-Z]/.test(text)) && /[a-z]/.test(text)) {
    text = text.replace(/\b([a-z])([a-z]*)/g, (_m, first: string, rest: string) => first.toUpperCase() + rest);
  }
  return text;
}

function stripLeadingOriginIntent(value: string) {
  let cur = value.trim();
  for (;;) {
    const next = cur
      .replace(
        /^(?:hey|hi|hello|please|can\s+you(?:\s+please)?|could\s+you(?:\s+please)?|tell\s+me|can\s+you\s+tell\s+me|how\s+(?:do\s+i|can\s+i|to)\s+(?:go|get|travel|reach)|i(?:'d|\s+would)?\s+(?:like|want|need)\s+to\s+(?:go|travel|get|reach)|i\s+have\s+to\s+go|want\s+to\s+go|need\s+to\s+go|please\s+take\s+me|take\s+me|find(?:\s+me)?\s+(?:a\s+)?bus(?:\s+route)?|show(?:\s+me)?\s+(?:a\s+)?(?:bus|route)|bus\s+route|need\s+(?:a\s+)?bus|go|bus\s+from|starting\s+from|from|मैं|मुझे|मुझे\s+तो|मैं\s+तो|कृपया|बताइए|ನಾನು|ನನಗೆ|ನಾವು|ದಯವಿಟ್ಟು)\s+/iu,
        '',
      )
      .trim();
    if (next === cur) break;
    cur = next;
  }
  // Indian-English phrasing: "I want to go to <Origin> to <Dest>" -> strip leading "to " before origin if another "to" exists.
  if (/^to\s+.+?\s+(?:to|towards|till|until)\s+/iu.test(cur)) {
    cur = cur.replace(/^to\s+/iu, '').trim();
  }
  return cur;
}

function stripTrailingIntentSuffix(value: string): string {
  let cur = cleanSpokenSegment(value);
  for (;;) {
    const next = cur
      .replace(
        /(?:\s+(?:please|thanks|thank\s+you|bus\s+route|find\s+bus|route|bus|के\s+लिए\s+(?:बस|bus)|के\s+लिए|(?:बस|bus)\s+(?:बताइए|बताओ)|जाना\s+चाहता\s+हूँ|जाना\s+चाहता\s+हूं|जाना\s+चाहती\s+हूँ|जाना\s+चाहती\s+हूं|जाना\s+चाहते\s+हैं|जाना\s+है|जाना|पहुँचना\s+है|पहुंचना\s+है|चलना\s+है|तक|बस|jaana\s+hai|jana\s+hai|tak|ಹೋಗಬೇಕು|ಹೋಗ್ಬೇಕು|ಹೋಗ್ತೀನಿ|ಹೋಗುತ್ತೇನೆ|ಹೋಗೋಣ|ತಲುಪಬೇಕು|ಬಸ್\s+ಬೇಕು|ಬಸ್\s+ಯಾವುದು|ಬಸ್))+$/iu,
        '',
      )
      .trim();
    if (next === cur) break;
    cur = cleanSpokenSegment(next);
  }
  return cur;
}

function stripTrailingHindiIntent(value: string): string {
  return stripTrailingIntentSuffix(value);
}

export type ParsedTranscriptViaStop = {
  stop: string;
  stayMinutes: number;
};

export type ParsedTranscriptPlaces = {
  origin: string;
  destination: string;
  viaStops?: ParsedTranscriptViaStop[];
};

function parseStayDurationMinutes(raw: string): { cleanedStop: string; stayMinutes: number } {
  let text = cleanSpokenSegment(raw);
  let stayMinutes = 30;

  // English durations: "for 1 hour", "1.5 hrs", "45 minutes", "half an hour"
  const halfEn = text.match(/\b(?:for\s+)?half\s+(?:an\s+)?hour\b/i);
  if (halfEn) {
    stayMinutes = 30;
    text = text.replace(halfEn[0], ' ');
  } else {
    const enDur = text.match(/\b(?:for\s+|stay\s+|wait\s+)?(\d+(?:\.\d+)?)\s*(hours?|hrs?|hr|minutes?|mins?|min)\b/i);
    if (enDur) {
      const val = Number(enDur[1]);
      const unit = enDur[2].toLowerCase();
      if (!Number.isNaN(val) && val > 0) {
        stayMinutes = unit.startsWith('h') ? Math.round(val * 60) : Math.round(val);
      }
      text = text.replace(enDur[0], ' ');
    }
  }

  // Hindi durations: "1 घंटा", "2 घंटे", "आधा घंटा", "30 मिनट"
  const halfHi = text.match(/(?:आधा|आधे)\s*घंट[ाे]/u);
  if (halfHi) {
    stayMinutes = 30;
    text = text.replace(halfHi[0], ' ');
  } else {
    const hiDur = text.match(/(\d+(?:\.\d+)?)\s*(घंटे|घंटा|घंटों|मिनट)/u);
    if (hiDur) {
      const val = Number(hiDur[1]);
      if (!Number.isNaN(val) && val > 0) {
        stayMinutes = hiDur[2].startsWith('घंट') ? Math.round(val * 60) : Math.round(val);
      }
      text = text.replace(hiDur[0], ' ');
    }
  }

  // Kannada durations: "1 ಗಂಟೆ", "30 ನಿಮಿಷ", "ಅರ್ಧ ಗಂಟೆ"
  const halfKn = text.match(/ಅರ್ಧ\s*ಗಂಟೆ/u);
  if (halfKn) {
    stayMinutes = 30;
    text = text.replace(halfKn[0], ' ');
  } else {
    const knDur = text.match(/(\d+(?:\.\d+)?)\s*(ಗಂಟೆಗಳ|ಗಂಟೆ|ನಿಮಿಷಗಳ|ನಿಮಿಷ)/u);
    if (knDur) {
      const val = Number(knDur[1]);
      if (!Number.isNaN(val) && val > 0) {
        stayMinutes = knDur[2].startsWith('ಗಂಟೆ') ? Math.round(val * 60) : Math.round(val);
      }
      text = text.replace(knDur[0], ' ');
    }
  }

  const cleanedStop = cleanSpokenSegment(
    cleanSpokenSegment(text)
      .replace(/(?:\s+(?:रुकना\s*है|ठहरना\s*है|रुक\s*कर|रुककर|ठहरकर|होकर|में|पर|के\s+लिए|तक|को|से|rukna\s+hai|hona\s+hai))+$/iu, '')
      .replace(/(?:\s*(?:ನಿಲ್ಲಬೇಕು|ನಿಲ್ಲಬೇಕಾಗಿದೆ|ನಿಂತು|ಮೂಲಕ)|\u200c?(?:ದಲ್ಲಿ|ಯಲ್ಲಿ|ಇನಲ್ಲಿ|ನಲ್ಲಿ|ಲ್ಲಿ|ಗೆ|ಕ್ಕೆ))+$/u, '')
      .replace(/\s+(?:for|at|in)$/i, ''),
  );

  return {
    cleanedStop: normalizeSpokenPlaceName(cleanedStop),
    stayMinutes: Math.max(5, Math.min(720, stayMinutes)),
  };
}

const EN_VIA_SEP_PATTERN =
  '(?:(?:in\\s+between(?:\\s+(?:i|we|you)\\s+(?:have\\s+to|want\\s+to|need\\s+to|must|should|will|would\\s+like\\s+to|need))?|(?:on|along)\\s+the\\s+way)\\s*(?:halt(?:ing)?\\s+at|stop(?:ping)?\\s+(?:at|by)|drop\\s+by|visit|via)?|via|vihar|viya|vaia|vyah|vaya|halt(?:ing)?\\s+at|stop(?:ping)?\\s+(?:at|by)|drop\\s+by|stay(?:ing)?\\s+at|break\\s+at|with\\s+(?:a\\s+)?(?:stop|halt|stopover)\\s+at)';

function splitViaChunks(rawVia: string): ParsedTranscriptViaStop[] {
  const cleanedRaw = rawVia
    .replace(/^(?:(?:i|we)\s+(?:have\s+to|want\s+to|need\s+to|will)\s+)?(?:halt(?:ing)?\s+at|stop(?:ping)?\s+(?:at|by)|drop\s+by|stay(?:ing)?\s+at|visit)\s+/iu, '')
    .replace(/^(?:बीच\s*में|रास्ते\s*में|beech\s*mein|beech\s*me)\s+/iu, '')
    .replace(/^(?:ಮಧ್ಯದಲ್ಲಿ|ಮಧ್ಯೆ|ದಾರಿಯಲ್ಲಿ|madhyadalli)\s+/iu, '');
  const parts = cleanedRaw
    .split(/\s*(?:,|;|\bthen\b|\band\b|\bvia\b|\bvihar\b|\bviya\b|\bvaia\b|\bvyah\b|\bvaya\b|\bhalt(?:\s+at)?\b|\bstop(?:\s+at)?\b|\bdrop\s+by\b|और|फिर|वाया|होकर|ಮತ್ತು|ನಂತರ|ಮೂಲಕ)\s*/iu)
    .map((p) => cleanSpokenSegment(p))
    .filter(Boolean)
    .slice(0, 3);
  const out: ParsedTranscriptViaStop[] = [];
  for (const part of parts) {
    const parsed = parseStayDurationMinutes(part);
    if (parsed.cleanedStop) {
      out.push({ stop: parsed.cleanedStop, stayMinutes: parsed.stayMinutes });
    }
  }
  return out;
}

function stripKannadaDative(raw: string): string {
  return cleanSpokenSegment(
    cleanSpokenSegment(raw)
      .replace(/\s+(?:ಗೆ|ಕ್ಕೆ|ಇಗೆ|ವರೆಗೆ|ತನಕ)$/u, '')
      .replace(/(?:\u200c?(?:ಗೆ|ಕ್ಕೆ|ವರೆಗೆ|ತನಕ))$/u, ''),
  );
}

export function extractViaStopPhrase(transcript: string): ParsedTranscriptViaStop[] {
  const cleaned = cleanSpokenSegment(transcript)
    .replace(/^(?:(?:add|insert|include|set)\s+(?:a\s+)?(?:via\s+stop|stopover|halt|stop)(?:\s+(?:at|in|to))?\s*)/i, '')
    .replace(new RegExp(`^(?:${EN_VIA_SEP_PATTERN})\\s+`, 'i'), '')
    .replace(/^(?:(?:वाया|रुककर|होकर)\s+)/u, '')
    .replace(/^(?:(?:ಮೂಲಕ|ನಿಂತು)\s+)/u, '')
    .replace(/\s+(?:होकर|रुककर|रुक\s*कर|ठहरकर|ಮೂಲಕ|ನಿಂತು|please)$/iu, '')
    .trim();
  if (!cleaned) return [];
  return splitViaChunks(cleaned);
}

export function isStandaloneViaCommand(transcript: string): boolean {
  const cleaned = cleanSpokenSegment(transcript);
  if (!cleaned) return false;
  return (
    /^(?:add\s+(?:a\s+)?(?:via\s+stop|stopover|halt)|via\b|vihar\b|halt\s+at\b|stop\s+at\b|वाया\b)/iu.test(cleaned) ||
    /(?:होकर|रुककर|ಮೂಲಕ|ನಿಂತು)$/u.test(cleaned)
  );
}

export function extractPlacesFromTranscript(transcript: string): ParsedTranscriptPlaces | null {
  const cleaned = cleanSpokenSegment(transcript);
  if (!cleaned) return null;

  const finalizePlaces = (
    rawOrigin: string,
    rawDestination: string,
    viaStops?: ParsedTranscriptViaStop[],
  ): ParsedTranscriptPlaces | null => {
    const origin = normalizeSpokenPlaceName(rawOrigin);
    const destination = normalizeSpokenPlaceName(rawDestination);
    if (!origin || !destination) return null;
    if (viaStops && viaStops.length > 0) {
      return {
        origin,
        destination,
        viaStops: viaStops.slice(0, 3).map((v) => ({
          stop: normalizeSpokenPlaceName(v.stop),
          stayMinutes: v.stayMinutes,
        })).filter((v) => Boolean(v.stop)),
      };
    }
    return { origin, destination };
  };

  // Hindi / Hinglish in spoken order, supporting optional via/dwell:
  // e.g. "केन्गेरी से जयनगर में 1 घंटा रुककर बनशंकरी जाना है" or "बनशंकरी से केन्गेरी जाना है और बीच में जयनगर रुकना है"
  const hiCleaned = cleaned
    .replace(/^(?:(?:मुझे|मैं|हमें|हमको|कृपया|प्लीज़|क्या\s+आप\s+बता\s+सकते\s+हैं|बताइए|mujhe|main|mein|humein|please)\s+)+/iu, '')
    .trim();
  const hiMatch = hiCleaned.match(/^(.+?)\s+(?:से|se)\s+(.+)$/iu);
  if (hiMatch) {
    const origin = cleanSpokenSegment(hiMatch[1]);
    let rest = cleanSpokenSegment(hiMatch[2]);
    // Pattern 0: trailing clause like "... और बीच में जयनगर रुकना है" / "... aur beech mein jayanagar rukna hai"
    const hiBetweenTrailing = rest.match(
      /^(.+?)(?:,?\s*(?:और|फिर|aur|phir)?\s*(?:बीच\s*में|रास्ते\s*में|beech\s*mein|beech\s*me|raaste\s*mein))\s+(.+?)\s*(?:रुकना\s*है|रुक\s*कर|रुककर|ठहरना\s*है|ठहरकर|होकर|rukna\s+hai|hona\s+hai)?$/iu,
    );
    if (origin && hiBetweenTrailing) {
      const destination = stripTrailingHindiIntent(hiBetweenTrailing[1]);
      const viaStops = splitViaChunks(hiBetweenTrailing[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    rest = stripTrailingHindiIntent(rest);
    // Pattern 1: "<via + optional stay> होकर/रुककर/hokar/rukkar <dest>" (supports multiple chained होकर hops)
    const hiInlineVia = rest.match(/^(.+?)\s+(?:होकर|रुककर|रुक\s*कर|ठहरकर|hokar|ho\s+kar|rukkar|ruk\s+kar|thaharkar)\s+(.+)$/iu);
    if (origin && hiInlineVia) {
      const viaStops = splitViaChunks(hiInlineVia[1]);
      const destination = stripTrailingHindiIntent(hiInlineVia[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    // Pattern 2: "<dest>, <via + optional stay> होकर/रुककर" or comma-separated 3rd-5th stops at end
    const hiTrailingVia = rest.match(/^(.+?)(?:,|\s+via|\s+vihar|\s+वाया)\s*(.+?)\s*(?:होकर|रुककर|रुक\s*कर|hokar|rukkar)?$/iu);
    if (origin && hiTrailingVia && /(?:,|होकर|रुककर|रुक\s*कर|hokar|rukkar|via|vihar|वाया)/iu.test(rest)) {
      const destination = stripTrailingHindiIntent(hiTrailingVia[1]);
      const viaStops = splitViaChunks(hiTrailingVia[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    if (origin && rest) return finalizePlaces(origin, rest);
  }

  // English / mixed script in spoken order: "(from / to) X to|towards|till Y (and in between halt at / via / halt / stop at Z [for ...])"
  const preparedEn = stripTrailingIntentSuffix(stripLeadingOriginIntent(cleaned));

  // Pattern A: "X via|vihar|halt|stop at|in between ... Z [for 1 hour] to Y"
  const enViaBeforeTo = preparedEn.match(
    new RegExp(`^(.+?)\\s+${EN_VIA_SEP_PATTERN}\\s+(.+?)\\s+(?:to|towards|till|until)\\s+(.+)$`, 'iu'),
  );
  if (
    enViaBeforeTo &&
    !/\s+(?:to|towards|till|until)\s+/i.test(enViaBeforeTo[1]) &&
    !/\b(?:have|want|need|got|going|used|supposed|like)$/i.test(enViaBeforeTo[2].trim())
  ) {
    const origin = cleanSpokenSegment(stripLeadingOriginIntent(enViaBeforeTo[1]));
    const viaStops = splitViaChunks(enViaBeforeTo[2]);
    const destination = stripTrailingHindiIntent(cleanSpokenSegment(enViaBeforeTo[3]));
    if (origin && destination && viaStops.length > 0) {
      return finalizePlaces(origin, destination, viaStops);
    }
  }

  // Pattern B: "X to Y [and in between I have to halt at Z / via Z / halt at Z]" (or comma/then 3rd-5th location at end)
  const enMatch = preparedEn.match(
    /^(.+?)\s+(?:to|towards|till|until|tak|तक)\s+(.+?)$/iu,
  );
  if (enMatch) {
    const origin = cleanSpokenSegment(stripLeadingOriginIntent(enMatch[1]));
    const rhs = stripTrailingIntentSuffix(cleanSpokenSegment(enMatch[2]));
    const rhsVia = rhs.match(
      new RegExp(`^(.+?)(?:\\s*,\\s*(?:and|then)?\\s*|\\s+(?:and|then)\\s+|\\s+)${EN_VIA_SEP_PATTERN}\\s+(.+)$`, 'iu'),
    );
    if (origin && rhsVia) {
      const destination = stripTrailingIntentSuffix(cleanSpokenSegment(rhsVia[1]));
      const viaStops = splitViaChunks(rhsVia[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }

    // Pattern B2: Chained 3-5 locations with "to": "A to V1 to D" or "A to V1 to V2 to V3 to D"
    const chainedToParts = rhs.split(/\s+(?:to|towards|till|until)\s+/iu).map((p) => cleanSpokenSegment(p)).filter(Boolean);
    if (origin && chainedToParts.length >= 2) {
      const destination = chainedToParts[chainedToParts.length - 1];
      const viaStops = chainedToParts.slice(0, -1).slice(0, 3).map((part) => {
        const parsed = parseStayDurationMinutes(part);
        return { stop: parsed.cleanedStop || part, stayMinutes: parsed.stayMinutes };
      }).filter((v) => Boolean(v.stop));
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }

    // Pattern B3: 3rd to 5th location appended at the end with comma / "then" (e.g. "A to D, V1, V2")
    const trailingParts = rhs.split(/\s*(?:,|;|\bthen\b)\s*/iu).map((p) => cleanSpokenSegment(p)).filter(Boolean);
    if (origin && trailingParts.length >= 2) {
      const destination = trailingParts[0];
      const viaStops = trailingParts.slice(1, 4).map((part) => {
        const parsed = parseStayDurationMinutes(part);
        return { stop: parsed.cleanedStop || part, stayMinutes: parsed.stayMinutes };
      }).filter((v) => Boolean(v.stop));
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }

    if (origin && rhs) return finalizePlaces(origin, rhs);
  }

  // Kannada in spoken order: supports attached suffixes ("ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ") and optional mid/end via ("ಮೂಲಕ", "ನಿಂತು", "ಮಧ್ಯದಲ್ಲಿ ... ನಿಲ್ಲಬೇಕು").
  const knCleaned = cleaned.replace(/^(?:(?:ನಾನು|ನನಗೆ|ನಾವು|ದಯವಿಟ್ಟು|ದಯಮಾಡಿ)\s+)+/u, '').trim();
  const knNoVerb = knCleaned
    .replace(/(?:\s+(?:ಹೋಗಬೇಕು|ಹೋಗ್ಬೇಕು|ಹೋಗ್ತೀನಿ|ಹೋಗುತ್ತೇನೆ|ಹೋಗೋಣ|ತಲುಪಬೇಕು|ಬಸ್ ಬೇಕು|ಬಸ್ ಯಾವುದು|ಬಸ್|ಕಡೆಗೆ))+$/u, '')
    .trim();
  const knMatch = knNoVerb.match(/^(.+?)(?:\u200c?(?:ಯಿಂದ|ನಿಂದ|ದಿಂದ)|\s+(?:ಇಂದ|ನಿಂದ))\s+(.+?)$/u);
  if (knMatch) {
    const origin = cleanSpokenSegment(knMatch[1]);
    const restKn = cleanSpokenSegment(knMatch[2]);
    const knBetweenTrailing = restKn.match(
      /^(.+?)(?:,?\s*(?:ಮತ್ತು|ನಂತರ|mattu|nantara)?\s*(?:ಮಧ್ಯದಲ್ಲಿ|ಮಧ್ಯೆ|ದಾರಿಯಲ್ಲಿ|madhyadalli|madhye))\s+(.+?)\s*(?:ನಿಲ್ಲಬೇಕು|ನಿಲ್ಲಬೇಕಾಗಿದೆ|ನಿಂತು|ಮೂಲಕ|nillabeku|nintu)?$/iu,
    );
    if (origin && knBetweenTrailing) {
      const destination = stripKannadaDative(stripTrailingIntentSuffix(knBetweenTrailing[1]));
      const viaStops = splitViaChunks(knBetweenTrailing[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    const knInlineVia = restKn.match(/^(.+?)(?:\u200c?|\s+)(?:ಮೂಲಕ|ನಿಂತು)\s+(.+)$/u);
    if (origin && knInlineVia) {
      const viaStops = splitViaChunks(knInlineVia[1]);
      const destination = stripKannadaDative(knInlineVia[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    const knTrailingParts = restKn.split(/\s*(?:,|;|\bನಂತರ\b)\s*/u).map((p) => cleanSpokenSegment(p)).filter(Boolean);
    if (origin && knTrailingParts.length >= 2) {
      const destination = stripKannadaDative(knTrailingParts[0]);
      const viaStops = splitViaChunks(knTrailingParts.slice(1).join(', '));
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    const destination = stripKannadaDative(restKn);
    if (origin && destination) return finalizePlaces(origin, destination);
  }

  // Kanglish (Romanized Kannada): e.g. "Nanage Majestic inda Banashankari ge hogabeku"
  const kanglishCleaned = cleaned
    .replace(/^(?:(?:nanage|nanu|naanu|naavu|dayavittu|please)\s+)+/iu, '')
    .replace(/(?:\s+(?:hogabeku|hogbeku|hogtini|hoguttene|hogona|talupabeku|bus\s+beku|bus\s+yavudu|bus))+$/iu, '')
    .trim();
  const kanglishMatch = kanglishCleaned.match(/^(.+?)\s+(?:inda|yinda|ninda)\s+(.+?)$/iu);
  if (kanglishMatch) {
    const origin = cleanSpokenSegment(kanglishMatch[1]);
    const restKang = cleanSpokenSegment(kanglishMatch[2]);
    const stripKanglishDative = (val: string) =>
      cleanSpokenSegment(val.replace(/\s+(?:ge|kke|ige|varege|tanaka)$/iu, ''));
    const kangTrailing = restKang.match(
      /^(.+?)(?:,?\s*(?:mattu|nantara|and)?\s*(?:madhyadalli|madhye))\s+(.+?)(?:\s+(?:nillabeku|nintu))?$/iu,
    );
    if (origin && kangTrailing) {
      const part1HasDative = /(?:\s+(?:ge|kke|ige|varege|tanaka))$/iu.test(kangTrailing[1].trim());
      const part2HasDative = /(?:\s+(?:ge|kke|ige|varege|tanaka))$/iu.test(kangTrailing[2].trim());
      const useFirstAsVia = !part1HasDative && part2HasDative;
      const destination = stripKanglishDative(useFirstAsVia ? kangTrailing[2] : kangTrailing[1]);
      const viaStops = splitViaChunks(useFirstAsVia ? kangTrailing[1] : kangTrailing[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    const kangInline = restKang.match(/^(.+?)\s+(?:moolaka|mulaka|nintu|via)\s+(.+)$/iu);
    if (origin && kangInline) {
      const viaStops = splitViaChunks(kangInline[1]);
      const destination = stripKanglishDative(kangInline[2]);
      if (destination && viaStops.length > 0) {
        return finalizePlaces(origin, destination, viaStops);
      }
    }
    const destination = stripKanglishDative(restKang);
    if (origin && destination) return finalizePlaces(origin, destination);
  }

  return null;
}

export function looksLikeRouteSentence(transcript: string): boolean {
  const cleaned = cleanSpokenSegment(transcript);
  if (!cleaned) return false;
  if (looksLikeComplexAssistantQuestion(cleaned)) return false;
  const parsed = extractPlacesFromTranscript(cleaned);
  if (!parsed) return false;
  if (parsed.origin.toLowerCase() === parsed.destination.toLowerCase()) return false;
  return parsed.origin.length >= 2 && parsed.destination.length >= 2;
}

export function looksLikeComplexAssistantQuestion(transcript: string): boolean {
  const cleaned = cleanSpokenSegment(transcript);
  if (!cleaned) return false;
  const policyOrPlaceRe =
    /(?:\b(?:is\s+shakti|shakti\s+(?:scheme|pass|valid)|vajra\b|vayu\s+vajra|kia[-\s]?bus|\bac\s+bus|day\s+pass|monthly\s+pass|places\s+(?:to\s+visit\s+)?near|nearby\s+places|tourist|first\s+bus|last\s+bus|fare\s+between|how\s+much\s+(?:is|does|for)|can\s+i\s+use|valid\s+on|which\s+(?:bus|ac\s+bus)|what\s+buses|with\s+(?:a\s+)?\d+(?:\.\d+)?[\s-]*(?:hr|hrs|hour|hours|min|mins|minute|minutes)\s+halt)\b|शक्ति|वज्र|किराया\s+कितना|पास\s+मान्य|घूमने\s+की\s+जगह|ಶಕ್ತಿ|ವಜ್ರ|ದರ\s+ಎಷ್ಟು|ಪಾಸ್\s+ಮಾನ್ಯ|ನೋಡುವ\s+ಸ್ಥಳ)/iu;
  if (policyOrPlaceRe.test(cleaned)) return true;

  const hasQuestionCue =
    /[?？]$/.test(transcript.trim()) ||
    /^(?:why|what|which|when|how|can\s+i|is\s+there|is\s+|are\s+|do\s+i|does\s+|explain|compare|recommend|suggest|tell\s+me\s+about)\b/iu.test(
      cleaned,
    );
  if (hasQuestionCue && !extractPlacesFromTranscript(cleaned)) {
    return true;
  }
  return false;
}

export function extractSingleDestinationPhrase(transcript: string): string {
  const cleaned = cleanSpokenSegment(transcript)
    .replace(/^(?:i\s+want\s+to\s+go\s+to|i\s+need\s+to\s+go\s+to|take\s+me\s+to|go\s+to|bus\s+to|towards|to)\s+/i, '')
    .replace(/^(?:(?:मुझे|मैं|हमें|कृपया|ನಾನು|ನನಗೆ|ದಯವಿಟ್ಟು)\s+)+/u, '');
  const withoutHi = stripTrailingHindiIntent(cleaned);
  const withKnDative = withoutHi
    .replace(/\s+(?:ಗೆ|ಕ್ಕೆ|ಇಗೆ|ವರೆಗೆ|ತನಕ)$/u, '')
    .replace(/(?:\u200c?(?:ಕ್ಕೆ|ವರೆಗೆ|ತನಕ))$/u, '');
  if (/(?:ಹೋಗಬೇಕು|ಹೋಗ್ಬೇಕು|ಬಸ್)/u.test(transcript)) {
    return normalizeSpokenPlaceName(withKnDative.replace(/(?:\u200c?ಗೆ)$/u, ''));
  }
  return normalizeSpokenPlaceName(withKnDative);
}

export function extractRecoveryStopPhrase(transcript: string): string {
  return normalizeSpokenPlaceName(
    cleanSpokenSegment(transcript)
      .replace(/^(?:(?:i am at|i'm at|currently at|at|मैं|मुझे|अभी|अब|ನಾನು|ನನಗೆ|ಈಗ)\s+)+/iu, '')
      .replace(/\s+(?:पर हूँ|पर हूं|में हूँ|में हूं|स्टॉप पर हूँ|स्टॉप पर हूं|हूँ|हूं|ನಲ್ಲಿ ಇದ್ದೇನೆ|ಅಲ್ಲಿ ಇದ್ದೇನೆ|ಇದ್ದೇನೆ)$/u, '')
      .replace(/(?:\u200c?(?:ನಲ್ಲಿ|ಲ್ಲಿ))$/u, ''),
  );
}

const HINDI_CONFUSABLE_NAGAR_RE = /(द्वारका\s*नगर|द्वारिका\s*नगर|dwarka\s*nagar|dwaraka\s*nagara|मनसा\s*नगर|मानसा\s*नगर|mansa\s*nagar|manasa\s*nagara)/i;
const RR_NAGAR_ALT_RE =
  /(आर\.?\s*आर\.?\s*नगर|आरआर\s*नगर|आर\s*आर\b|आरआर\b|राजराजेश्वरी|राजा\s*राजेश्वरी|\br\.?\s*r\.?\s*nagara?\b|\brr\s*nagara?\b|r\.?\s*r\.?\s*नगर|rr\s*नगर|आर\.?\s*आर\.?\s*nagar)/i;

export type HindiConfusableAnalysis = {
  field: 'origin' | 'destination' | 'single';
  heardPhrase: string;
  rrQuery: string;
  hasRrAlternative: boolean;
  competingPhrases: string[];
};

function normalizeAlternativePhraseCompare(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[.।,!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPhraseForField(
  transcript: string,
  field: 'origin' | 'destination' | 'single',
  recoveryMode: boolean,
): string {
  const pair = extractPlacesFromTranscript(transcript);
  if (pair) {
    return field === 'origin' ? pair.origin : pair.destination;
  }
  return recoveryMode ? extractRecoveryStopPhrase(transcript) : extractSingleDestinationPhrase(transcript);
}

export function analyzeHindiConfusableSpeech(
  primaryTranscript: string,
  confidence: number,
  alternatives: SpeechRecognitionResultLike[] | undefined,
  parsedPlaces: { origin: string; destination: string } | null,
  singlePhrase: string,
  recoveryMode: boolean,
): HindiConfusableAnalysis | null {
  const alts = alternatives || [];
  const hasRrAlternative = alts.some((alt, idx) => idx > 0 && RR_NAGAR_ALT_RE.test(alt.transcript || ''));

  const targetField: 'origin' | 'destination' | 'single' = parsedPlaces
    ? HINDI_CONFUSABLE_NAGAR_RE.test(parsedPlaces.origin)
      ? 'origin'
      : 'destination'
    : recoveryMode
      ? 'origin'
      : 'single';

  const primaryPhrase = parsedPlaces
    ? targetField === 'origin'
      ? parsedPlaces.origin
      : parsedPlaces.destination
    : cleanSpokenSegment(singlePhrase || primaryTranscript);

  const primaryNorm = normalizeAlternativePhraseCompare(primaryPhrase);
  const competing: string[] = [];
  const seenComp = new Set<string>([primaryNorm]);

  for (let i = 1; i < alts.length; i += 1) {
    const rawAlt = cleanSpokenSegment(alts[i]?.transcript || '');
    if (!rawAlt) continue;
    const extracted = extractPhraseForField(rawAlt, targetField, recoveryMode);
    const cand = cleanSpokenSegment(extracted || rawAlt);
    const norm = normalizeAlternativePhraseCompare(cand);
    if (!cand || seenComp.has(norm)) continue;
    seenComp.add(norm);
    competing.push(cand);
  }

  const hasCompetingAlternatives = competing.length > 0;
  // Preserve genuine high-confidence Dwarka Nagar / Mansa Nagar requests when no competing alternatives exist.
  if (!hasRrAlternative && !hasCompetingAlternatives && confidence >= 0.85) {
    return null;
  }

  if (parsedPlaces) {
    if (HINDI_CONFUSABLE_NAGAR_RE.test(parsedPlaces.destination)) {
      const rrChoice = competing.find((c) => RR_NAGAR_ALT_RE.test(c)) || 'आर आर नगर';
      return {
        field: 'destination',
        heardPhrase: parsedPlaces.destination,
        rrQuery: rrChoice,
        hasRrAlternative,
        competingPhrases: competing,
      };
    }
    if (HINDI_CONFUSABLE_NAGAR_RE.test(parsedPlaces.origin)) {
      const rrChoice = competing.find((c) => RR_NAGAR_ALT_RE.test(c)) || 'आर आर नगर';
      return {
        field: 'origin',
        heardPhrase: parsedPlaces.origin,
        rrQuery: rrChoice,
        hasRrAlternative,
        competingPhrases: competing,
      };
    }
  }

  if (HINDI_CONFUSABLE_NAGAR_RE.test(singlePhrase || primaryTranscript)) {
    const rrChoice = competing.find((c) => RR_NAGAR_ALT_RE.test(c)) || 'आर आर नगर';
    return {
      field: recoveryMode ? 'origin' : 'single',
      heardPhrase: singlePhrase || primaryTranscript,
      rrQuery: rrChoice,
      hasRrAlternative,
      competingPhrases: competing,
    };
  }

  // General Hindi competing-alternatives case (e.g. "आर आर नगर" vs "आरा नगर" / "द्वारका नगर" in alternatives).
  if (hasCompetingAlternatives && primaryPhrase) {
    const altRr = competing.find((c) => RR_NAGAR_ALT_RE.test(c));
    return {
      field: targetField,
      heardPhrase: primaryPhrase,
      rrQuery: altRr || competing[0],
      hasRrAlternative: Boolean(altRr) || RR_NAGAR_ALT_RE.test(primaryPhrase),
      competingPhrases: competing,
    };
  }

  return null;
}

export type ParsedRouteApiOutcome =
  | { kind: 'ok'; result: PlanResponse }
  | { kind: 'ambiguous'; detail: AmbiguousDetail };

export function parseRouteApiPayload(status: number, ok: boolean, bodyText: string): ParsedRouteApiOutcome {
  let data: unknown = null;
  if (bodyText.trim()) {
    try {
      data = JSON.parse(bodyText);
    } catch {
      throw new Error(ROUTE_LOAD_FALLBACK_ERROR);
    }
  }

  if (!data || typeof data !== 'object') {
    throw new Error(ROUTE_LOAD_FALLBACK_ERROR);
  }

  const record = data as Record<string, unknown>;
  const detail = record.detail;

  if (
    status === 409 &&
    detail &&
    typeof detail === 'object' &&
    (detail as { code?: unknown }).code === 'AMBIGUOUS_STOP'
  ) {
    return { kind: 'ambiguous', detail: detail as AmbiguousDetail };
  }

  if (!ok) {
    if (typeof detail === 'string' && detail.trim()) {
      throw new PlannerApiError(detail, status);
    }
    if (detail && typeof detail === 'object' && 'message' in detail) {
      const detailRec = detail as Record<string, unknown>;
      const msg = String(detailRec.message || '').trim();
      const code = typeof detailRec.code === 'string' ? detailRec.code : undefined;
      if (msg) throw new PlannerApiError(msg, status, code, detailRec);
    }
    if ('message' in record) {
      const msg = String(record.message || '').trim();
      if (msg) throw new PlannerApiError(msg, status);
    }
    throw new PlannerApiError(ROUTE_LOAD_FALLBACK_ERROR, status);
  }

  if (!Array.isArray(record.routes)) {
    throw new Error(ROUTE_LOAD_FALLBACK_ERROR);
  }
  return { kind: 'ok', result: data as PlanResponse };
}

export function formatKannadaRupeesForSpeech(fare: RouteFare): string {
  if (fare.total_paise != null) {
    const rupees = Math.floor(fare.total_paise / 100);
    const paise = fare.total_paise % 100;
    return paise > 0 ? `${rupees} ರೂಪಾಯಿ ${paise} ಪೈಸೆ` : `${rupees} ರೂಪಾಯಿ`;
  }
  return (fare.total_display || '').replace('₹', '') + ' ರೂಪಾಯಿ';
}

export function formatSpokenFare(fare: RouteFare | undefined, language: Language, isRecovery: boolean): string {
  const remaining = isRecovery || Boolean(fare?.is_recovery_remaining);
  if (fare?.status === 'priced' && fare.total_display) {
    if (language === 'hi-IN') {
      return remaining
        ? `आगे की यात्रा का अनुमानित किराया ${fare.total_display} है।`
        : `अनुमानित किराया ${fare.total_display} है।`;
    }
    if (language === 'kn-IN') {
      const amountText = formatKannadaRupeesForSpeech(fare);
      return remaining
        ? `ಮುಂದಿನ ಪ್ರಯಾಣದ ಅಂದಾಜು ದರ ${amountText}.`
        : `ಅಂದಾಜು ದರ ${amountText}.`;
    }
    return remaining
      ? `Estimated remaining fare is ${fare.total_display}.`
      : `Estimated fare is ${fare.total_display}.`;
  }
  if (fare?.status === 'partial' && fare.legs?.length) {
    if (language === 'hi-IN') {
      const parts = fare.legs.map((leg) =>
        leg.status === 'priced' && leg.amount_display
          ? `बस ${leg.bus_number} ${leg.amount_display}`
          : `बस ${leg.bus_number} का किराया अज्ञात`,
      );
      return `${parts.join(', ')}, कुल किराया उपलब्ध नहीं है।`;
    }
    if (language === 'kn-IN') {
      const parts = fare.legs.map((leg) => {
        const bKn = formatBusNumberForKannadaSpeech(leg.bus_number);
        if (leg.status === 'priced' && leg.amount_paise != null) {
          const rs = Math.floor(leg.amount_paise / 100);
          return `ಬಸ್ ${bKn} ದರ ${rs} ರೂಪಾಯಿ`;
        }
        return `ಬಸ್ ${bKn} ದರ ಲಭ್ಯವಿಲ್ಲ`;
      });
      return `${parts.join(', ')}, ಒಟ್ಟು ದರ ಲಭ್ಯವಿಲ್ಲ.`;
    }
    const parts = fare.legs.map((leg) =>
      leg.status === 'priced' && leg.amount_display
        ? `Bus ${leg.bus_number} ${leg.amount_display}`
        : `Bus ${leg.bus_number} fare unknown`,
    );
    return `${parts.join(', ')}, total unavailable.`;
  }
  if (language === 'hi-IN') return 'किराया उपलब्ध नहीं है।';
  if (language === 'kn-IN') return 'ದರದ ಮಾಹಿತಿ ಲಭ್ಯವಿಲ್ಲ.';
  return 'Fare information is unavailable.';
}

export function buildRouteSummarySpeech(
  result: PlanResponse,
  language: Language,
  isRecovery: boolean,
  routeIndex = 0,
): string {
  const route = result.routes[routeIndex] || result.routes[0];
  if (!route) return '';
  const legs = route.segments;
  const datePart = result.service_date ? ` for ${result.service_date}` : '';
  const fareSentence = formatSpokenFare(route.fare, language, isRecovery);

  if (route.is_multi_stop && route.via_stopovers && route.via_stopovers.length > 0) {
    const viaNames = route.via_stopovers.map((v) => `${v.stop_name} (${v.stay_minutes}m)`).join(', ');
    if (language === 'kn-IN') {
      const originKn = cleanKannadaStopForSpeech(result.origin_stop?.kannada_name, result.origin);
      const destKn = cleanKannadaStopForSpeech(result.destination_stop?.kannada_name, result.destination);
      const viaKn = route.via_stopovers
        .map((v) => `${cleanKannadaStopForSpeech(v.stop_name_kn, v.stop_name)} (${v.stay_minutes} ನಿಮಿಷ)`)
        .join(', ');
      return `${originKn} ನಿಂದ ${viaKn} ಮೂಲಕ ${destKn} ಗೆ ಬಹು-ನಿಲ್ದಾಣದ ಮಾರ್ಗ. ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳು. ${fareSentence}`;
    }
    if (language === 'hi-IN') {
      return `${result.origin} से ${viaNames} होकर ${result.destination} तक मल्टी-स्टॉप मार्ग तैयार है। कुल ${route.stop_count} स्टॉप हैं। ${fareSentence}`;
    }
    return `Multi-stop BMTC journey${datePart}: ${result.origin} to ${result.destination} via ${viaNames}. Total ${route.stop_count} stops. ${fareSentence}`;
  }

  if (language === 'kn-IN') {
    const originKn = cleanKannadaStopForSpeech(result.origin_stop?.kannada_name, result.origin);
    const destKn = cleanKannadaStopForSpeech(result.destination_stop?.kannada_name, result.destination);
    const knDate = formatDateForKannadaSpeech(result.service_date);
    const datePrefix = knDate ? `${knDate} ರಂದು, ` : '';
    if (route.transfer_count === 0) {
      const seg = legs[0];
      const busKn = formatBusNumberForKannadaSpeech(seg.route_short_name || seg.line_name);
      return `${datePrefix}${originKn} ನಿಂದ ${destKn} ಗೆ ಬಸ್ ${busKn} ಸಿಗುತ್ತದೆ. ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳಿವೆ. ${fareSentence}`;
    }
    if (route.transfer_count >= 2 && legs.length >= 3) {
      const bus1Kn = formatBusNumberForKannadaSpeech(legs[0]?.route_short_name || legs[0]?.line_name || '');
      const bus2Kn = formatBusNumberForKannadaSpeech(legs[1]?.route_short_name || legs[1]?.line_name || '');
      const bus3Kn = formatBusNumberForKannadaSpeech(legs[2]?.route_short_name || legs[2]?.line_name || '');
      const x1Kn = cleanKannadaStopForSpeech(
        route.transfers?.[0]?.from_stop_kn,
        route.transfers?.[0]?.from_stop_name || route.transfer_stop,
      );
      const x2Kn = cleanKannadaStopForSpeech(
        route.transfers?.[1]?.from_stop_kn,
        route.transfers?.[1]?.from_stop_name || route.transfer_stop,
      );
      return `${datePrefix}${originKn} ನಿಂದ ಬಸ್ ${bus1Kn} ಹತ್ತಿ, ${x1Kn} ನಲ್ಲಿ ಬಸ್ ${bus2Kn} ಗೆ ಬದಲಾಯಿಸಿ, ನಂತರ ${x2Kn} ನಲ್ಲಿ ಬಸ್ ${bus3Kn} ಹತ್ತಿ ${destKn} ತಲುಪಿ. ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳಿವೆ. ${fareSentence}`;
    }
    const bus1Kn = formatBusNumberForKannadaSpeech(legs[0]?.route_short_name || legs[0]?.line_name || '');
    const bus2Kn = formatBusNumberForKannadaSpeech(legs[1]?.route_short_name || legs[1]?.line_name || '');
    const xferKn = cleanKannadaStopForSpeech(route.transfer_stop_kn, route.transfer_stop);
    return `${datePrefix}${originKn} ನಿಂದ ಬಸ್ ${bus1Kn} ಹತ್ತಿ, ${xferKn} ನಲ್ಲಿ ಬಸ್ ${bus2Kn} ಗೆ ಬದಲಾಯಿಸಿ ${destKn} ತಲುಪಿ. ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳಿವೆ. ${fareSentence}`;
  }

  if (route.transfer_count === 0) {
    const seg = legs[0];
    const bus = seg.route_short_name || seg.line_name;
    const dirText = seg.headsign ? ` towards ${seg.headsign}` : '';
    if (language === 'hi-IN') {
      return `${result.service_date || ''} के लिए ${result.origin} से ${result.destination} तक बस ${bus}${seg.headsign ? `, ${seg.headsign} की ओर` : ''} मिली है। कुल ${route.stop_count} स्टॉप हैं। ${fareSentence}`;
    }
    return `Scheduled BMTC service${datePart}: take bus ${bus}${dirText} from ${result.origin} to ${result.destination}. It has ${route.stop_count} stops. ${fareSentence}`;
  }

  if (route.transfer_count >= 2 && legs.length >= 3) {
    const bus1 = legs[0]?.route_short_name || legs[0]?.line_name || '';
    const bus2 = legs[1]?.route_short_name || legs[1]?.line_name || '';
    const bus3 = legs[2]?.route_short_name || legs[2]?.line_name || '';
    const x1 = route.transfers?.[0]?.from_stop_name || route.transfer_stop || '';
    const x2 = route.transfers?.[1]?.from_stop_name || '';
    if (language === 'hi-IN') {
      return `${result.service_date || ''} के लिए ${result.origin} से बस ${bus1} लें, ${x1} पर बस ${bus2} बदलें, फिर ${x2} पर बस ${bus3} से ${result.destination} जाएँ। कुल ${route.stop_count} स्टॉप हैं। ${fareSentence}`;
    }
    return `Scheduled BMTC service${datePart}: take bus ${bus1} from ${result.origin}, change at ${x1} to bus ${bus2}, then change at ${x2} to bus ${bus3} for ${result.destination}. Total ${route.stop_count} stops. ${fareSentence}`;
  }

  const bus1 = legs[0]?.route_short_name || legs[0]?.line_name || '';
  const bus2 = legs[1]?.route_short_name || legs[1]?.line_name || '';
  if (language === 'hi-IN') {
    return `${result.service_date || ''} के लिए ${result.origin} से बस ${bus1} लें, ${route.transfer_stop} पर उतरकर बस ${bus2} से ${result.destination} जाएँ। कुल ${route.stop_count} स्टॉप हैं। ${fareSentence}`;
  }
  return `Scheduled BMTC service${datePart}: take bus ${bus1} from ${result.origin}, change at ${route.transfer_stop} to bus ${bus2} for ${result.destination}. Total ${route.stop_count} stops. ${fareSentence}`;
}

export function buildRouteChoiceSpeech(route: RouteOption, language: Language, isRecovery: boolean): string {
  const fareSentence = formatSpokenFare(route.fare, language, isRecovery);
  if (language === 'kn-IN') {
    if (route.transfer_count === 0) {
      const busKn = formatBusNumberForKannadaSpeech(route.segments[0]?.route_short_name || route.label);
      return `ಬಸ್ ${busKn} ಆಯ್ಕೆಯಾಗಿದೆ. ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳು, ಬದಲಾವಣೆ ಇಲ್ಲ. ${fareSentence}`;
    }
    if (route.transfer_count >= 2 && route.segments.length >= 3) {
      const bus1Kn = formatBusNumberForKannadaSpeech(route.segments[0]?.route_short_name || '');
      const bus2Kn = formatBusNumberForKannadaSpeech(route.segments[1]?.route_short_name || '');
      const bus3Kn = formatBusNumberForKannadaSpeech(route.segments[2]?.route_short_name || '');
      const x1Kn = cleanKannadaStopForSpeech(route.transfers?.[0]?.from_stop_kn, route.transfers?.[0]?.from_stop_name);
      const x2Kn = cleanKannadaStopForSpeech(route.transfers?.[1]?.from_stop_kn, route.transfers?.[1]?.from_stop_name);
      return `ಬಸ್ ${bus1Kn}, ಬಸ್ ${bus2Kn} ಮತ್ತು ಬಸ್ ${bus3Kn} ಆಯ್ಕೆಯಾಗಿದೆ. ${x1Kn} ಮತ್ತು ${x2Kn} ನಲ್ಲಿ 2 ಬದಲಾವಣೆಗಳು, ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳು. ${fareSentence}`;
    }
    const bus1Kn = formatBusNumberForKannadaSpeech(route.segments[0]?.route_short_name || '');
    const bus2Kn = formatBusNumberForKannadaSpeech(route.segments[1]?.route_short_name || '');
    const xferKn = cleanKannadaStopForSpeech(route.transfer_stop_kn, route.transfer_stop);
    return `ಬಸ್ ${bus1Kn} ಮತ್ತು ಬಸ್ ${bus2Kn} ಆಯ್ಕೆಯಾಗಿದೆ. ${xferKn} ನಲ್ಲಿ 1 ಬದಲಾವಣೆ, ಒಟ್ಟು ${route.stop_count} ನಿಲ್ದಾಣಗಳು. ${fareSentence}`;
  }
  if (language === 'hi-IN') {
    return `${route.label}। ${route.stop_count} स्टॉप और ${route.transfer_count} बदलाव। ${fareSentence}`;
  }
  return `${route.label}. ${route.stop_count} stops and ${route.transfer_count} ${route.transfer_count === 1 ? 'change' : 'changes'}. ${fareSentence}`;
}

export function buildGpsStopAlertSpeech(
  eventType: 'stage1' | 'stage2' | 'approach_200m' | 'arrived' | 'overshoot' | 'off_route',
  stopName: string,
  stopNameKn: string | null | undefined,
  language: Language,
  stopsRemaining?: number,
  isTransferOrStopover = false,
): string {
  const stopKn = cleanKannadaStopForSpeech(stopNameKn, stopName);
  if (eventType === 'approach_200m') {
    if (language === 'hi-IN') {
      return `ध्यान दें: आप अपनी मंज़िल ${stopName} के लगभग 200 मीटर पास आ गए हैं। कृपया उतरने के लिए तैयार रहें।`;
    }
    if (language === 'kn-IN') {
      return `ಗಮನಿಸಿ: ನಿಮ್ಮ ಗಮ್ಯಸ್ಥಾನ ${stopKn} ಇನ್ನು ಸುಮಾರು 200 ಮೀಟರ್ ದೂರದಲ್ಲಿದೆ. ದಯವಿಟ್ಟು ಇಳಿಯಲು ಸಿದ್ಧರಾಗಿ.`;
    }
    return `Approaching destination ${stopName}, about 200 meters away. Please get ready to alight.`;
  }
  if (eventType === 'stage1') {
    const rem = stopsRemaining ?? 2;
    if (language === 'hi-IN') {
      return isTransferOrStopover
        ? `ध्यान दें: आपका बदलाव स्टॉप ${stopName} लगभग ${rem} स्टॉप दूर है। उतरने की तैयारी करें।`
        : `ध्यान दें: आपकी मंज़िल ${stopName} लगभग ${rem} स्टॉप दूर है। उतरने की तैयारी करें।`;
    }
    if (language === 'kn-IN') {
      return isTransferOrStopover
        ? `ಗಮನಿಸಿ: ನಿಮ್ಮ ಬದಲಾವಣೆ ನಿಲ್ದಾಣ ${stopKn} ಇನ್ನು ${rem} ನಿಲ್ದಾಣಗಳ ದೂರದಲ್ಲಿದೆ. ಇಳಿಯಲು ಸಿದ್ಧರಾಗಿ.`
        : `ಗಮನಿಸಿ: ನಿಮ್ಮ ಗಮ್ಯಸ್ಥಾನ ${stopKn} ಇನ್ನು ${rem} ನಿಲ್ದಾಣಗಳ ದೂರದಲ್ಲಿದೆ. ಇಳಿಯಲು ಸಿದ್ಧರಾಗಿ.`;
    }
    return isTransferOrStopover
      ? `Heads up: your transfer stop ${stopName} is about ${rem} stops away. Get ready to alight.`
      : `Heads up: your destination ${stopName} is about ${rem} stops away. Get ready to alight.`;
  }

  if (eventType === 'stage2') {
    if (language === 'hi-IN') {
      return `अगला स्टॉप आपका है: ${stopName}। कृपया उतरने के लिए दरवाज़े के पास जाएँ।`;
    }
    if (language === 'kn-IN') {
      return `ಮುಂದಿನ ನಿಲ್ದಾಣ ನಿಮ್ಮದು: ${stopKn}. ದಯವಿಟ್ಟು ಇಳಿಯಲು ಬಾಗಿಲಿನ ಹತ್ತಿರ ಬನ್ನಿ.`;
    }
    return `Next stop is yours: ${stopName}. Please move towards the exit to alight.`;
  }

  if (eventType === 'arrived') {
    if (language === 'hi-IN') {
      return `आप ${stopName} पहुँच गए हैं। आपकी यात्रा शुभ हो।`;
    }
    if (language === 'kn-IN') {
      return `ನೀವು ${stopKn} ತಲುಪಿದ್ದೀರಿ. ನಿಮ್ಮ ಪ್ರಯಾಣ ಸುಖಕರವಾಗಿರಲಿ.`;
    }
    return `You have arrived at ${stopName}. Have a safe journey.`;
  }

  if (eventType === 'off_route') {
    if (language === 'hi-IN') {
      return `लगता है आप तय बस मार्ग से दूर हैं। नया मार्ग देखने के लिए 'Recover' कहें या टैप करें।`;
    }
    if (language === 'kn-IN') {
      return `ನೀವು ಬಸ್ ಮಾರ್ಗದಿಂದ ದೂರ ಹೋಗಿರುವಂತೆ ಕಾಣುತ್ತಿದೆ. ಹೊಸ ಮಾರ್ಗಕ್ಕೆ 'Recover' ಹೇಳಿ ಅಥವಾ ಟ್ಯಾಪ್ ಮಾಡಿ.`;
    }
    return `It looks like you are off the bus route near ${stopName}. Say 'Recover' or tap to reroute.`;
  }

  // overshoot
  if (language === 'hi-IN') {
    return `लगता है आप ${stopName} से आगे निकल गए हैं। नया मार्ग पाने के लिए 'Recover' कहें या टैप करें।`;
  }
  if (language === 'kn-IN') {
    return `ನೀವು ${stopKn} ನಿಲ್ದಾಣವನ್ನು ದಾಟಿರುವಂತೆ ಕಾಣುತ್ತಿದೆ. ಹೊಸ ಮಾರ್ಗಕ್ಕಾಗಿ 'Recover' ಹೇಳಿ ಅಥವಾ ಟ್ಯಾಪ್ ಮಾಡಿ.`;
  }
  return `It looks like you passed ${stopName}. Say 'Recover' or tap to reroute.`;
}

export function buildConductorKannadaSpeech(
  alightStopKn?: string | null,
  alightStopEn?: string | null,
  ticketCount = 1,
  isShaktiOrPass = false,
): string {
  const stopSpoken = cleanKannadaStopForSpeech(alightStopKn, alightStopEn) || alightStopEn || 'ಮುಂದಿನ ನಿಲ್ದಾಣ';
  const count = Math.max(1, Math.min(6, Math.round(ticketCount || 1)));
  if (isShaktiOrPass) {
    return `ಶಕ್ತಿ ಪಾಸ್. ${stopSpoken} ಬಂದಾಗ ದಯವಿಟ್ಟು ತಿಳಿಸಿ.`;
  }
  return `${count} ${stopSpoken} ಟಿಕೆಟ್ ಕೊಡಿ. ${stopSpoken} ಬಂದಾಗ ದಯವಿಟ್ಟು ತಿಳಿಸಿ.`;
}

export type WeightedWordBoundary = {
  index: number;
  word: string;
  charStart: number;
  charEnd: number;
  startFraction: number;
  endFraction: number;
};

export function buildWeightedWordBoundaries(text: string): WeightedWordBoundary[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];

  const tokens: Array<{ word: string; charStart: number; charEnd: number; weight: number }> = [];
  const tokenRe = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    const word = match[0];
    const coreLen = word.replace(/[.,!?।,:;·\-()]+/g, '').length;
    const hasMajorPause = /[.,!?।]$/.test(word) ? 1.5 : 0;
    const weight = Math.max(1, coreLen + hasMajorPause);
    tokens.push({
      word,
      charStart: match.index,
      charEnd: match.index + word.length,
      weight,
    });
  }

  const totalWeight = tokens.reduce((acc, item) => acc + item.weight, 0) || 1;
  let cum = 0;
  return tokens.map((item, index) => {
    const startFraction = cum / totalWeight;
    cum += item.weight;
    const endFraction = index === tokens.length - 1 ? 1 : cum / totalWeight;
    return {
      index,
      word: item.word,
      charStart: item.charStart,
      charEnd: item.charEnd,
      startFraction,
      endFraction,
    };
  });
}

export function getWordIndexForProgress(boundaries: WeightedWordBoundary[], progress: number): number {
  if (boundaries.length === 0) return -1;
  if (!Number.isFinite(progress) || progress < 0) return -1;
  if (progress >= 1) return boundaries.length - 1;
  for (let i = 0; i < boundaries.length; i += 1) {
    if (progress < boundaries[i].endFraction) {
      return i;
    }
  }
  return boundaries.length - 1;
}

export function getWordIndexForCharOffset(boundaries: WeightedWordBoundary[], charIndex: number): number {
  if (boundaries.length === 0) return -1;
  if (!Number.isFinite(charIndex) || charIndex <= 0) return 0;
  for (let i = 0; i < boundaries.length; i += 1) {
    if (charIndex < boundaries[i].charEnd) {
      return i;
    }
  }
  return boundaries.length - 1;
}

export function formatShareDurationLabel(durationMinutes: ShareDurationMinutes): string {
  if (durationMinutes === 60) return '1 hour';
  if (durationMinutes === 120) return '2 hours';
  return `${durationMinutes} min`;
}

export function buildWhatsAppShareUrl(params: {
  originName: string;
  destinationName: string;
  busLabel: string;
  durationMinutes: ShareDurationMinutes;
  shareUrl: string;
}): string {
  const durLabel = formatShareDurationLabel(params.durationMinutes);
  const busPart = params.busLabel ? ` (${params.busLabel})` : '';
  const message =
    `Track my live NammaSafar BMTC bus journey: ${params.originName} → ${params.destinationName}${busPart}.\n` +
    `Valid for ${durLabel}: ${params.shareUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
