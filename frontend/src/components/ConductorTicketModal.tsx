import React, { useEffect, useRef, useState } from 'react';
import { Bus, Minus, Plus, ShieldCheck, Ticket, Volume2, VolumeX, X } from 'lucide-react';
import { buildConductorKannadaSpeech, findBrowserVoice } from '../services/speechEngine';
import { synthesizeKannadaTtsBlob } from '../services/transitApi';
import { FareLeg, RouteSegment } from '../types/transit';

export interface ConductorTicketContext {
  segment: RouteSegment;
  legFare?: FareLeg;
  legIndex: number;
  isTransferCovered?: boolean;
}

interface ConductorTicketModalProps {
  isOpen: boolean;
  context: ConductorTicketContext | null;
  onClose: () => void;
}

export const ConductorTicketModal: React.FC<ConductorTicketModalProps> = ({
  isOpen,
  context,
  onClose,
}) => {
  const [ticketCount, setTicketCount] = useState(1);
  const [isShaktiPass, setIsShaktiPass] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioNote, setAudioNote] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  function stopConductorAudio() {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsLoadingAudio(false);
    setIsPlayingAudio(false);
  }

  useEffect(() => {
    if (!isOpen) {
      stopConductorAudio();
      setAudioNote('');
      return undefined;
    }
    setTicketCount(1);
    setIsShaktiPass(false);
    setAudioNote('');
    const raf = window.requestAnimationFrame(() => closeBtnRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      stopConductorAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, context?.segment?.line_id, context?.legIndex]);

  if (!isOpen || !context) return null;

  const { segment, legFare, isTransferCovered } = context;
  const busNumber = segment.route_short_name || segment.line_name;
  const boardEn = segment.boarding_stop?.stop_name || segment.stops[0] || '';
  const boardKn = segment.boarding_stop?.kannada_name || segment.stops_kn?.[0] || '';
  const alightEn =
    segment.alighting_stop?.stop_name || segment.stops[segment.stops.length - 1] || '';
  const alightKn =
    segment.alighting_stop?.kannada_name ||
    segment.stops_kn?.[segment.stops.length - 1] ||
    '';
  const primaryStopTitle = alightKn && alightKn !== alightEn ? alightKn : alightEn;
  const hasSeparateKannada = Boolean(alightKn && alightKn !== alightEn);

  const unitPaise =
    !isTransferCovered && legFare?.status === 'priced' && legFare.amount_paise != null
      ? legFare.amount_paise
      : null;
  const unitRupeesText = unitPaise != null
    ? `₹${Number.isInteger(unitPaise / 100) ? unitPaise / 100 : (unitPaise / 100).toFixed(2)}`
    : null;
  const totalPaise = unitPaise != null ? unitPaise * ticketCount : null;
  const totalRupeesText = totalPaise != null
    ? `₹${Number.isInteger(totalPaise / 100) ? totalPaise / 100 : (totalPaise / 100).toFixed(2)}`
    : null;

  const spokenKannadaLine = buildConductorKannadaSpeech(
    alightKn || null,
    alightEn,
    ticketCount,
    isShaktiPass,
  );

  async function handleSpeakKannada() {
    if (isPlayingAudio || isLoadingAudio) {
      stopConductorAudio();
      return;
    }

    stopConductorAudio();
    setAudioNote('');
    setIsLoadingAudio(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const blob = await synthesizeKannadaTtsBlob(spokenKannadaLine, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onplaying = () => {
        setIsLoadingAudio(false);
        setIsPlayingAudio(true);
      };
      audio.onended = () => {
        setIsPlayingAudio(false);
        setIsLoadingAudio(false);
      };
      audio.onerror = () => {
        setIsPlayingAudio(false);
        setIsLoadingAudio(false);
        setAudioNote('Could not play Kannada audio. Show this card directly to the conductor.');
      };
      await audio.play();
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setIsLoadingAudio(false);
      // Graceful fallback to local browser Kannada voice if available.
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const knVoice = findBrowserVoice(window.speechSynthesis.getVoices(), 'kn-IN');
        if (knVoice) {
          try {
            const utt = new SpeechSynthesisUtterance(spokenKannadaLine);
            utt.lang = knVoice.lang || 'kn-IN';
            utt.voice = knVoice;
            utt.onstart = () => setIsPlayingAudio(true);
            utt.onend = () => setIsPlayingAudio(false);
            utt.onerror = () => {
              setIsPlayingAudio(false);
              setAudioNote('Kannada voice audio unavailable offline. Show this high-contrast card to the conductor.');
            };
            window.speechSynthesis.speak(utt);
            return;
          } catch {
            // Fall through to inline card guidance.
          }
        }
      }
      setAudioNote('Kannada audio unavailable offline. Show this high-contrast card directly to the conductor.');
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Conductor-ready Kannada ticket card"
      data-testid="conductor-ticket-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{
          maxWidth: 520,
          padding: 0,
          overflow: 'hidden',
          border: '2px solid #14171A',
        }}
      >
        {/* High-contrast Obsidian Header */}
        <div
          style={{
            background: '#14171A',
            color: '#FFFFFF',
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: '#E05A2B',
                color: '#FFFFFF',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Ticket size={19} />
            </span>
            <div>
              <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#2DD4BF', letterSpacing: '0.06em' }}>
                CONDUCTOR TICKET CARD · ಕಂಡಕ್ಟರ್ ಕಾರ್ಡ್
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
                <span className="bus-badge-pill" style={{ padding: '3px 9px', fontSize: 12 }}>
                  <Bus size={13} />
                  <span>{busNumber}</span>
                </span>
                <span className="font-mono-code" style={{ fontSize: 11, color: 'rgba(255,255,255,0.78)' }}>
                  From {boardEn}
                </span>
              </div>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close conductor card"
            style={{
              border: '1px solid rgba(255,255,255,0.22)',
              background: 'rgba(255,255,255,0.08)',
              color: '#FFFFFF',
              borderRadius: 10,
              width: 34,
              height: 34,
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* High-Contrast Alight Stop Display */}
        <div style={{ padding: '20px 20px 18px', display: 'flex', flexDirection: 'column', gap: 16, background: '#FFFFFF' }}>
          <div
            style={{
              borderRadius: 16,
              border: '2px solid #14171A',
              background: '#FAF8F4',
              padding: '18px 16px',
              textAlign: 'center',
            }}
          >
            <div className="font-mono-code" style={{ fontSize: 10.5, fontWeight: 700, color: '#E05A2B', letterSpacing: '0.08em' }}>
              ALIGHT STOP · ಇಳಿಯುವ ನಿಲ್ದಾಣ
            </div>
            <div
              className="font-display"
              style={{
                marginTop: 8,
                fontSize: 30,
                lineHeight: 1.2,
                fontWeight: 700,
                color: '#111315',
                wordBreak: 'break-word',
              }}
            >
              {primaryStopTitle}
            </div>
            {hasSeparateKannada && (
              <div style={{ marginTop: 6, fontSize: 16, fontWeight: 600, color: '#4A5056' }}>
                {alightEn}
              </div>
            )}
            <div
              className="font-mono-code"
              style={{
                marginTop: 10,
                paddingTop: 10,
                borderTop: '1px dashed #D8D3C8',
                fontSize: 11.5,
                color: '#4A5056',
              }}
            >
              Boarded at: <strong style={{ color: '#111315' }}>{boardEn}</strong>
              {boardKn && boardKn !== boardEn ? ` (${boardKn})` : ''}
            </div>
          </div>

          {/* Ticket Count Stepper + Live Fare Calculation */}
          <div
            style={{
              borderRadius: 14,
              border: '1px solid #E6E2D8',
              background: '#F7F5F0',
              padding: '14px 15px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#4A5056' }}>
                  TICKETS · ಟಿಕೆಟ್‌ಗಳು
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#111315', marginTop: 2 }}>
                  {isShaktiPass
                    ? 'Shakti / BMTC Pass'
                    : unitRupeesText && totalRupeesText
                      ? `${unitRupeesText} × ${ticketCount} = ${totalRupeesText}`
                      : isTransferCovered
                        ? 'Covered by transfer ticket'
                        : 'Stage fare unavailable'}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setTicketCount((c) => Math.max(1, c - 1))}
                  disabled={ticketCount <= 1 || isShaktiPass}
                  aria-label="Decrease ticket count"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    border: '1px solid #D8D3C8',
                    background: '#FFFFFF',
                    color: '#111315',
                    display: 'grid',
                    placeItems: 'center',
                    cursor: ticketCount <= 1 || isShaktiPass ? 'not-allowed' : 'pointer',
                    opacity: ticketCount <= 1 || isShaktiPass ? 0.45 : 1,
                  }}
                >
                  <Minus size={16} />
                </button>
                <span
                  className="font-mono-code"
                  data-testid="conductor-ticket-count"
                  style={{ minWidth: 28, textAlign: 'center', fontSize: 18, fontWeight: 700, color: '#111315' }}
                >
                  {ticketCount}
                </span>
                <button
                  type="button"
                  onClick={() => setTicketCount((c) => Math.min(6, c + 1))}
                  disabled={ticketCount >= 6 || isShaktiPass}
                  aria-label="Increase ticket count"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    border: '1px solid #D8D3C8',
                    background: '#FFFFFF',
                    color: '#111315',
                    display: 'grid',
                    placeItems: 'center',
                    cursor: ticketCount >= 6 || isShaktiPass ? 'not-allowed' : 'pointer',
                    opacity: ticketCount >= 6 || isShaktiPass ? 0.45 : 1,
                  }}
                >
                  <Plus size={16} />
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <button
                type="button"
                onClick={() => setIsShaktiPass((v) => !v)}
                aria-pressed={isShaktiPass}
                className="font-mono-code"
                style={{
                  borderRadius: 999,
                  border: isShaktiPass ? '1.5px solid #0F766E' : '1px solid #D8D3C8',
                  background: isShaktiPass ? '#F0FDFA' : '#FFFFFF',
                  color: isShaktiPass ? '#0F766E' : '#4A5056',
                  padding: '5px 11px',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <ShieldCheck size={13} />
                <span>{isShaktiPass ? 'Shakti / Pass Active' : 'Using Shakti / Pass?'}</span>
              </button>

              {legFare?.source && !isShaktiPass && (
                <span className="font-mono-code" style={{ fontSize: 10, color: '#787F87' }}>
                  {legFare.source}
                </span>
              )}
            </div>
          </div>

          {/* Spoken Kannada Phrase Preview + One-Tap Audio CTA */}
          <div
            style={{
              borderRadius: 12,
              border: '1px solid rgba(15, 118, 110, 0.28)',
              background: '#F0FDFA',
              padding: '11px 13px',
              fontSize: 13.5,
              fontWeight: 600,
              color: '#111315',
              lineHeight: 1.45,
            }}
          >
            “{spokenKannadaLine}”
          </div>

          {audioNote && (
            <div className="notice-banner" style={{ marginTop: 0 }}>
              <VolumeX size={15} style={{ flexShrink: 0 }} />
              <span>{audioNote}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleSpeakKannada()}
            className="cta-terracotta"
            style={{
              width: '100%',
              padding: '13px 16px',
              fontSize: 14,
              background: isPlayingAudio ? '#14171A' : '#E05A2B',
              boxShadow: isPlayingAudio ? '0 0 0 2px #2DD4BF' : undefined,
            }}
          >
            <Volume2 size={17} />
            <span>
              {isLoadingAudio
                ? 'Loading Kannada voice…'
                : isPlayingAudio
                  ? 'Stop Kannada Audio'
                  : 'Speak in Kannada (ಕನ್ನಡ)'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
