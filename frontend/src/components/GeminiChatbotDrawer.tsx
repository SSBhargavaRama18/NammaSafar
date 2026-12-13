import { Fragment, MutableRefObject, useEffect, useRef, useState } from 'react';
import { Bot, MapPin, MessageSquare, Mic, MicOff, Minus, Send, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { AssistantChatMessage, AssistantUiAction, LANGS, Language } from '../types/transit';

type GeminiChatbotDrawerProps = {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  messages: AssistantChatMessage[];
  isLoading: boolean;
  speakReplies: boolean;
  onToggleSpeakReplies: () => void;
  isListening: boolean;
  interimTranscript: string;
  voiceError: string;
  voiceLoop: boolean;
  onToggleVoiceLoop: () => void;
  onMicClick: () => void;
  inputRef?: MutableRefObject<HTMLInputElement | null>;
  onSendMessage: (text: string) => void;
  onApplyUiAction: (action: AssistantUiAction) => void;
};

const LAUNCHER_COPY: Record<Language, { title: string; sub: string }> = {
  'en-IN': {
    title: 'Need Help? Ask our AI chatbot',
    sub: 'BMTC routes · fares · Shakti',
  },
  'hi-IN': {
    title: 'मदद चाहिए? हमारे AI चैटबॉट से पूछें',
    sub: 'BMTC रूट · किराया · शक्ति',
  },
  'kn-IN': {
    title: 'ಸಹಾಯ ಬೇಕೇ? ನಮ್ಮ AI ಚಾಟ್‌ಬಾಟ್ ಕೇಳಿ',
    sub: 'BMTC ಮಾರ್ಗ · ದರ · ಶಕ್ತಿ',
  },
};

const PLACEHOLDER_COPY: Record<Language, string> = {
  'en-IN': 'Ask or dictate BMTC buses, fares, Shakti pass…',
  'hi-IN': 'BMTC बस, किराया या पास बोलकर या लिखकर पूछें…',
  'kn-IN': 'BMTC ಬಸ್, ದರ, ಶಕ್ತಿ ಪಾಸ್ ಕೇಳಿ ಅಥವಾ ಮಾತನಾಡಿ…',
};

const VOICE_HINT_COPY: Record<Language, { idle: string; listening: string; loopOn: string; loopOff: string }> = {
  'en-IN': {
    idle: 'Tap mic to speak or use Wispr Flow',
    listening: 'Listening… tap mic to send',
    loopOn: 'Voice chat: On',
    loopOff: 'Voice chat: Off',
  },
  'hi-IN': {
    idle: 'बोलने के लिए माइक दबाएँ या Wispr Flow लिखें',
    listening: 'सुन रहा हूँ… भेजने के लिए रोकें',
    loopOn: 'वॉइस चैट: चालू',
    loopOff: 'वॉइस चैट: बंद',
  },
  'kn-IN': {
    idle: 'ಮಾತನಾಡಲು ಮೈಕ್ ಒತ್ತಿ ಅಥವಾ Wispr Flow ಬಳಸಿ',
    listening: 'ಕೇಳಿಸಿಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ… ಕಳುಹಿಸಲು ನಿಲ್ಲಿಸಿ',
    loopOn: 'ಧ್ವನಿ ಚಾಟ್: ಆನ್',
    loopOff: 'ಧ್ವನಿ ಚಾಟ್: ಆಫ್',
  },
};

const STARTER_PROMPTS: Record<Language, string[]> = {
  'en-IN': [
    'Best bus from Kengeri to Banashankari?',
    'Is Shakti pass valid on Vajra AC?',
    'Places to visit near Lalbagh',
  ],
  'hi-IN': [
    'केंगेरी से बनशंकरी की सबसे अच्छी बस कौन सी है?',
    'क्या शक्ति पास वज्र AC बस में मान्य है?',
    'Lalbagh के पास घूमने की जगहें बताएं',
  ],
  'kn-IN': [
    'ಕೆಂಗೇರಿಯಿಂದ ಬನಶಂಕರಿಗೆ ಉತ್ತಮ ಬಸ್ ಯಾವುದು?',
    'ಶಕ್ತಿ ಪಾಸ್ ವಜ್ರ AC ಬಸ್‌ನಲ್ಲಿ ಮಾನ್ಯವೇ?',
    'Lalbagh ಹತ್ತಿರ ನೋಡುವ ಸ್ಥಳಗಳು ಯಾವುವು?',
  ],
};

function renderHighlightedInline(text: string, keyPrefix: string) {
  // Highlight verified BMTC route/fare snippets in forest-green (#1D6F52).
  const tokenRe = /(\bBMTC\s+[A-Z0-9-]+(?:\s*→\s*[A-Z0-9-]+)*|₹\s?\d+(?:\.\d+)?|\bKIA-[A-Z0-9-]+\b|\bV-[A-Z0-9-]+\b|\b\d{1,3}-[A-Z]{1,3}\b)/g;
  const parts = text.split(tokenRe);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^(?:BMTC\s+|₹\s?\d|KIA-|V-|\d{1,3}-[A-Z]{1,3}$)/.test(part)) {
      return (
        <span key={`${keyPrefix}-${idx}`} className="ns-copilot-hl">
          {part}
        </span>
      );
    }
    return <Fragment key={`${keyPrefix}-${idx}`}>{part}</Fragment>;
  });
}

function renderHighlightedAssistantText(text: string) {
  // Render Markdown **bold** spans cleanly alongside route/fare green highlights.
  const boldParts = text.split(/(\*\*[^*]+\*\*)/g);
  return boldParts.map((segment, bIdx) => {
    if (!segment) return null;
    if (segment.startsWith('**') && segment.endsWith('**') && segment.length > 4) {
      const inner = segment.slice(2, -2);
      return <strong key={`b-${bIdx}`}>{renderHighlightedInline(inner, `b-${bIdx}`)}</strong>;
    }
    return <Fragment key={`p-${bIdx}`}>{renderHighlightedInline(segment, `p-${bIdx}`)}</Fragment>;
  });
}

export function GeminiChatbotDrawer({
  isOpen,
  onOpen,
  onClose,
  language,
  onChangeLanguage,
  messages,
  isLoading,
  speakReplies,
  onToggleSpeakReplies,
  isListening,
  interimTranscript,
  voiceError,
  voiceLoop,
  onToggleVoiceLoop,
  onMicClick,
  inputRef: externalInputRef,
  onSendMessage,
  onApplyUiAction,
}: GeminiChatbotDrawerProps) {
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);

  function setMergedInputRef(el: HTMLInputElement | null) {
    localInputRef.current = el;
    if (externalInputRef) {
      externalInputRef.current = el;
    }
  }

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [isOpen, messages, isLoading]);

  useEffect(() => {
    if (isOpen) {
      const timer = window.setTimeout(() => localInputRef.current?.focus(), 140);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  const launcher = LAUNCHER_COPY[language];
  const voiceCopy = VOICE_HINT_COPY[language];
  const starters = STARTER_PROMPTS[language];

  function handleSubmit(e?: { preventDefault?: () => void }) {
    e?.preventDefault?.();
    if (isListening) {
      onMicClick();
      return;
    }
    const cleaned = draft.trim();
    if (!cleaned || isLoading) return;
    setDraft('');
    onSendMessage(cleaned);
  }

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          className="ns-copilot-launcher"
          onClick={onOpen}
          aria-label={launcher.title}
        >
          <span className="ns-copilot-launcher-badge" aria-hidden="true">
            <MessageSquare size={17} />
            <span className="ns-copilot-launcher-dot" />
          </span>
          <span className="ns-copilot-launcher-text">
            <span className="ns-copilot-launcher-title">{launcher.title}</span>
            <span className="ns-copilot-launcher-sub">{launcher.sub}</span>
          </span>
        </button>
      )}

      <aside
        className={`ns-copilot-popup${isOpen ? ' open' : ''}`}
        role="dialog"
        aria-label="NammaSafar AI Transit Co-Pilot"
        aria-hidden={!isOpen}
      >
        <div className="ns-copilot-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 9,
                background: '#D96B43',
                color: '#FFFFFF',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Bot size={16} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div
                className="font-mono-code"
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  letterSpacing: '0.07em',
                  color: '#2DD4BF',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                AI TRANSIT CO-PILOT · BMTC GTFS
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#FFFFFF' }}>
                NammaSafar Assistant
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            <div
              role="group"
              aria-label="Co-pilot reply language"
              style={{
                display: 'inline-flex',
                borderRadius: 7,
                background: 'rgba(255,255,255,0.08)',
                padding: 2,
                gap: 2,
              }}
            >
              {LANGS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => onChangeLanguage(l.id)}
                  className="font-mono-code"
                  style={{
                    border: 0,
                    borderRadius: 5,
                    padding: '3px 6px',
                    fontSize: 9.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: language === l.id ? '#D96B43' : 'transparent',
                    color: language === l.id ? '#FFFFFF' : 'rgba(250,247,240,0.72)',
                  }}
                >
                  {l.shortTag}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onToggleSpeakReplies}
              aria-label={speakReplies ? 'Mute AI voice replies' : 'Speak AI replies aloud'}
              title={speakReplies ? 'Speak replies: On' : 'Speak replies: Off'}
              style={{
                border: '1px solid rgba(255,255,255,0.16)',
                borderRadius: 8,
                width: 28,
                height: 28,
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
                background: speakReplies ? 'rgba(45, 212, 191, 0.16)' : 'rgba(255,255,255,0.06)',
                color: speakReplies ? '#2DD4BF' : 'rgba(250,247,240,0.6)',
              }}
            >
              {speakReplies ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Minimize AI chatbot"
              style={{
                border: '1px solid rgba(255,255,255,0.16)',
                borderRadius: 8,
                width: 28,
                height: 28,
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
                background: 'rgba(255,255,255,0.06)',
                color: '#FAF7F0',
              }}
            >
              <Minus size={14} />
            </button>
          </div>
        </div>

        <div className="ns-copilot-messages">
          {messages.length === 0 && (
            <div className="ns-copilot-msg assistant">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <Sparkles size={13} color="#D96B43" />
                <strong style={{ fontSize: 12, color: '#1C1B18' }}>
                  {language === 'hi-IN'
                    ? 'BMTC यात्रा सह-पायलट'
                    : language === 'kn-IN'
                      ? 'BMTC ಪ್ರಯಾಣ ಸಹಾಯಕ'
                      : 'BMTC Journey Co-Pilot'}
                </strong>
              </div>
              <span style={{ color: '#4A5056' }}>
                {language === 'hi-IN'
                  ? 'बेंगलुरु BMTC बस रूट, किराया, शक्ति/पास नियम या नज़दीकी बेंगलुरु स्टॉप पूछें। बोलने के लिए माइक बटन भी उपलब्ध है।'
                  : language === 'kn-IN'
                    ? 'ಬೆಂಗಳೂರು BMTC ಬಸ್ ಮಾರ್ಗಗಳು, ದರ, ಶಕ್ತಿ/ಪಾಸ್ ನಿಯಮಗಳು ಅಥವಾ ಹತ್ತಿರದ ಸ್ಥಳಗಳ ಬಗ್ಗೆ ಕೇಳಿ. ಮಾತನಾಡಲು ಮೈಕ್ ಬಟನ್ ಬಳಸಿ.'
                    : 'Ask about Bengaluru BMTC routes, fares, Shakti/pass rules, missed-stop recovery, or nearby places — type or tap the mic for voice conversation.'}
              </span>
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`ns-copilot-msg ${msg.role}`}>
              {msg.role === 'assistant' ? (
                <>
                  <div>{renderHighlightedAssistantText(msg.text)}</div>
                  {msg.ui_action && msg.ui_action.type !== 'NONE' && msg.ui_action.payload && (
                    <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => onApplyUiAction(msg.ui_action!)}
                        className="font-mono-code"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          border: 0,
                          borderRadius: 8,
                          background: '#1D6F52',
                          color: '#FFFFFF',
                          padding: '6px 10px',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <MapPin size={12} />
                        {language === 'hi-IN'
                          ? 'मैप पर दिखाएँ'
                          : language === 'kn-IN'
                            ? 'ನಕ್ಷೆಯಲ್ಲಿ ತೋರಿಸಿ'
                            : 'Show on Map'}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                msg.text
              )}
            </div>
          ))}

          {isLoading && (
            <div className="ns-copilot-typing" aria-label="Searching BMTC GTFS schedule">
              <span />
              <span />
              <span />
            </div>
          )}
          <div ref={endRef} />
        </div>

        {messages.length <= 1 && (
          <div className="ns-copilot-starters">
            {starters.map((promptText) => (
              <button
                key={promptText}
                type="button"
                className="ns-copilot-chip"
                disabled={isLoading || isListening}
                onClick={() => onSendMessage(promptText)}
              >
                {promptText}
              </button>
            ))}
          </div>
        )}

        <div className="ns-copilot-voice-bar">
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: isListening ? '#D96B43' : voiceError ? '#B33F18' : '#787F87',
              fontWeight: isListening || voiceError ? 600 : 500,
            }}
          >
            {isListening ? voiceCopy.listening : voiceError || voiceCopy.idle}
          </span>
          <button
            type="button"
            onClick={onToggleVoiceLoop}
            className={`ns-copilot-voice-pill${voiceLoop ? ' active' : ''}`}
            aria-pressed={voiceLoop}
            title="Hands-free continuous voice conversation: auto-listen after AI reply finishes"
          >
            <Mic size={10} />
            <span>{voiceLoop ? voiceCopy.loopOn : voiceCopy.loopOff}</span>
          </button>
        </div>

        <form className="ns-copilot-input-bar" onSubmit={handleSubmit}>
          <input
            ref={setMergedInputRef}
            type="text"
            value={isListening ? interimTranscript : draft}
            readOnly={isListening}
            disabled={isLoading}
            onChange={(e) => {
              if (!isListening) setDraft(e.target.value);
            }}
            placeholder={isListening ? voiceCopy.listening : PLACEHOLDER_COPY[language]}
            aria-label={PLACEHOLDER_COPY[language]}
            style={{
              flex: 1,
              minWidth: 0,
              border: isListening ? '1px solid #D96B43' : '1px solid #E5DEC9',
              borderRadius: 10,
              background: isListening ? 'rgba(217, 107, 67, 0.06)' : '#FAF7F0',
              color: '#1C1B18',
              padding: '8px 11px',
              fontSize: 12.5,
              outline: 'none',
            }}
          />
          <button
            type="button"
            disabled={isLoading}
            onClick={onMicClick}
            className={`ns-copilot-mic-btn${isListening ? ' listening' : ''}`}
            aria-label={isListening ? 'Stop voice prompt' : 'Speak prompt to AI chatbot'}
            title={isListening ? 'Stop and send voice prompt' : 'Speak prompt in active language'}
          >
            {isListening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
          <button
            type="submit"
            disabled={isLoading || (!isListening && !draft.trim())}
            aria-label="Send message"
            style={{
              border: 0,
              borderRadius: 10,
              width: 36,
              height: 36,
              display: 'grid',
              placeItems: 'center',
              background: (isListening || draft.trim()) && !isLoading ? '#D96B43' : '#D8D3C8',
              color: '#FFFFFF',
              cursor: (isListening || draft.trim()) && !isLoading ? 'pointer' : 'not-allowed',
              flexShrink: 0,
            }}
          >
            <Send size={15} />
          </button>
        </form>
      </aside>
    </>
  );
}
