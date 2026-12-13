import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Radio, Share2, Square } from 'lucide-react';
import { ActiveShareSession, ShareDurationMinutes } from '../types/transit';

type ShareJourneyControlProps = {
  activeShare: ActiveShareSession | null;
  shareBusy: boolean;
  shareError?: string;
  onStartShare: (durationMinutes: ShareDurationMinutes) => Promise<ActiveShareSession | null>;
  onStopShare: () => void;
  buildShareHref: (session: ActiveShareSession) => string;
  compact?: boolean;
};

const DURATION_OPTIONS: Array<{ value: ShareDurationMinutes; label: string }> = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 hour' },
  { value: 120, label: '2 hours' },
];

export function formatShareRemainingMinutes(expiresAtUtc?: string): number {
  if (!expiresAtUtc) return 0;
  const ms = Date.parse(expiresAtUtc) - Date.now();
  return Math.max(0, Math.ceil(ms / 60000));
}

export function ShareJourneyControl({
  activeShare,
  shareBusy,
  shareError,
  onStartShare,
  onStopShare,
  buildShareHref,
  compact = false,
}: ShareJourneyControlProps) {
  const [open, setOpen] = useState(false);
  const [duration, setDuration] = useState<ShareDurationMinutes>(30);
  const [copied, setCopied] = useState(false);
  const [remMinutes, setRemMinutes] = useState(() =>
    formatShareRemainingMinutes(activeShare?.expiresAtUtc),
  );

  useEffect(() => {
    if (!activeShare) {
      setRemMinutes(0);
      return;
    }
    setRemMinutes(formatShareRemainingMinutes(activeShare.expiresAtUtc));
    const timer = window.setInterval(() => {
      setRemMinutes(formatShareRemainingMinutes(activeShare.expiresAtUtc));
    }, 15000);
    return () => window.clearInterval(timer);
  }, [activeShare]);

  async function handleWhatsAppClick() {
    const session =
      activeShare && activeShare.durationMinutes === duration
        ? activeShare
        : await onStartShare(duration);
    if (!session) return;
    const href = buildShareHref(session);
    window.open(href, '_blank', 'noopener,noreferrer');
    setOpen(false);
  }

  async function handleCopyLink() {
    const session =
      activeShare && activeShare.durationMinutes === duration
        ? activeShare
        : await onStartShare(duration);
    if (!session) return;
    try {
      await navigator.clipboard?.writeText(session.shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback copy via temporary input if clipboard API is restricted
      const tmp = document.createElement('input');
      tmp.value = session.shareUrl;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      document.body.removeChild(tmp);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  }

  return (
    <div className={`ns-share-wrap${compact ? ' compact' : ''}`}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="ns-share-trigger-btn"
          aria-expanded={open}
        >
          <span className="ns-share-emerald-dot" aria-hidden="true" />
          <Share2 size={14} />
          <span>Share Live Journey</span>
        </button>

        {activeShare && (
          <div className="ns-share-active-pill font-mono-code">
            <Radio size={12} color="#1D6F52" />
            <span>Live sharing · expires in {remMinutes}m</span>
            <button
              type="button"
              onClick={() => {
                onStopShare();
                setOpen(false);
              }}
              className="ns-share-stop-btn"
              title="Stop live sharing"
            >
              <Square size={9} fill="currentColor" />
              <span>Stop Sharing</span>
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="ns-share-popover" role="region" aria-label="Share live journey options">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className="font-mono-code" style={{ fontSize: 10.5, fontWeight: 700, color: '#1C1B18', letterSpacing: '0.04em' }}>
              LINK VALIDITY DURATION
            </span>
            <span className="font-mono-code" style={{ fontSize: 10, color: '#1D6F52', fontWeight: 700 }}>
              AUTO-EXPIRES
            </span>
          </div>

          <div className="ns-share-durations" role="group" aria-label="Choose link expiry duration">
            {DURATION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDuration(opt.value)}
                className={`ns-share-dur-pill${duration === opt.value ? ' active' : ''}`}
                aria-pressed={duration === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {shareError && (
            <p style={{ margin: 0, fontSize: 11.5, color: '#B33F18', fontWeight: 600 }}>
              {shareError}
            </p>
          )}

          <div className="ns-share-actions">
            <button
              type="button"
              disabled={shareBusy}
              onClick={() => void handleWhatsAppClick()}
              className="ns-share-wa-btn"
            >
              <ExternalLink size={14} />
              <span>{shareBusy ? 'Creating link…' : 'Share on WhatsApp'}</span>
            </button>
            <button
              type="button"
              disabled={shareBusy}
              onClick={() => void handleCopyLink()}
              className="ns-share-copy-btn"
            >
              {copied ? <Check size={14} color="#1D6F52" /> : <Copy size={14} />}
              <span>{copied ? 'Copied!' : 'Copy Link'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
