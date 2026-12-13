import { AlertTriangle, BellRing, Bus, CheckCircle2, MapPin, Navigation } from 'lucide-react';
import { Language } from '../types/transit';

type DestinationApproachModalProps = {
  isOpen: boolean;
  language: Language;
  destinationName: string;
  destinationNameKn?: string | null;
  busLabel: string;
  distanceMeters: number;
  onAcknowledge: () => void;
  onRecover: () => void;
};

const COPY: Record<
  Language,
  {
    badge: string;
    subtitle: string;
    ackBtn: string;
    recoverBtn: string;
  }
> = {
  'en-IN': {
    badge: 'APPROACHING DESTINATION · ~200M AWAY',
    subtitle: 'Please prepare to alight at the upcoming BMTC stop.',
    ackBtn: 'Got It · Ready to Alight',
    recoverBtn: 'Missed Stop? Recover',
  },
  'hi-IN': {
    badge: 'मंज़िल पास आ गई है · ~200m दूर',
    subtitle: 'कृपया आने वाले BMTC स्टॉप पर उतरने की तैयारी करें।',
    ackBtn: 'समझ गया · उतरने के लिए तैयार',
    recoverBtn: 'स्टॉप छूट गया? नया मार्ग खोजें',
  },
  'kn-IN': {
    badge: 'ಗಮ್ಯಸ್ಥಾನ ಹತ್ತಿರದಲ್ಲಿದೆ · ~200m ದೂರ',
    subtitle: 'ಮುಂದಿನ BMTC ನಿಲ್ದಾಣದಲ್ಲಿ ಇಳಿಯಲು ದಯವಿಟ್ಟು ಸಿದ್ಧರಾಗಿ.',
    ackBtn: 'ಸರಿ · ಇಳಿಯಲು ಸಿದ್ಧ',
    recoverBtn: 'ನಿಲ್ದಾಣ ತಪ್ಪಿದೆಯೇ? ಮರುಮಾರ್ಗ ಪಡೆಯಿರಿ',
  },
};

export function DestinationApproachModal({
  isOpen,
  language,
  destinationName,
  destinationNameKn,
  busLabel,
  distanceMeters,
  onAcknowledge,
  onRecover,
}: DestinationApproachModalProps) {
  if (!isOpen) return null;
  const copy = COPY[language];

  return (
    <div
      className="modal-backdrop ns-approach-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label="Approaching destination stop"
    >
      <div className="ns-approach-modal">
        <div className="ns-approach-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="ns-approach-bell">
              <BellRing size={19} />
            </span>
            <div style={{ minWidth: 0 }}>
              <span className="ns-approach-pill font-mono-code">
                {copy.badge.replace('200M', `${Math.max(10, Math.round(distanceMeters))}M`)}
              </span>
              <div className="font-mono-code" style={{ fontSize: 10.5, color: 'rgba(250,247,240,0.72)', marginTop: 3, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Bus size={11} color="#2DD4BF" />
                <span>{busLabel}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="ns-approach-body">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <MapPin size={20} color="#D96B43" style={{ flexShrink: 0, marginTop: 3 }} />
            <div style={{ minWidth: 0 }}>
              {destinationNameKn && (
                <div className="font-display mobile-wrap-text" style={{ fontSize: 22, fontWeight: 700, color: '#1C1B18', lineHeight: 1.25 }}>
                  {destinationNameKn}
                </div>
              )}
              <div
                className="font-display mobile-wrap-text"
                style={{
                  fontSize: destinationNameKn ? 15 : 21,
                  fontWeight: 700,
                  color: destinationNameKn ? '#4A5056' : '#1C1B18',
                  marginTop: destinationNameKn ? 2 : 0,
                  lineHeight: 1.3,
                }}
              >
                {destinationName}
              </div>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 13, color: '#4A5056', lineHeight: 1.5 }}>
            {copy.subtitle}
          </p>

          <div className="ns-approach-actions">
            <button
              type="button"
              onClick={onAcknowledge}
              className="ns-approach-primary"
            >
              <CheckCircle2 size={16} />
              <span>{copy.ackBtn}</span>
            </button>
            <button
              type="button"
              onClick={onRecover}
              className="ns-approach-secondary"
            >
              <AlertTriangle size={14} color="#B45309" />
              <span>{copy.recoverBtn}</span>
            </button>
          </div>
          <div className="font-mono-code" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10, color: '#787F87' }}>
            <Navigation size={11} color="#1D6F52" />
            <span>NammaSafar GPS Destination Alert</span>
          </div>
        </div>
      </div>
    </div>
  );
}
