import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  LocateFixed,
  MapPin,
  Navigation,
  PlusCircle,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AttractionCategory,
  AttractionItem,
  Language,
  PlanResponse,
  RouteOption,
  UserLocationPoint,
} from '../types/transit';
import { fetchNearbyAttractions } from '../services/transitApi';
import { formatDisplayTime, getFareSummaryDetails } from '../utils/routeAdapter';

export type ExploreMode = 'destination' | 'near_me';

export type AttractionTripPreview =
  | { status: 'loading'; attraction: AttractionItem }
  | {
      status: 'ready';
      attraction: AttractionItem;
      planResult: PlanResponse;
      originalDestName: string;
      proposedStopName: string;
      stayMinutes: number;
    }
  | {
      status: 'unavailable';
      attraction: AttractionItem;
      reason: string;
    };

interface ExploreNearbyPanelProps {
  language: Language;
  route: RouteOption;
  destinationName: string;
  destinationStopId: string | null;
  userLocation: UserLocationPoint | null;
  highlightedAttractionId?: string | null;
  isSpeaking: boolean;
  activeSpokenAttractionId?: string | null;
  tripPreview: AttractionTripPreview | null;
  onShowOnMap: (attraction: AttractionItem) => void;
  onClearMapHighlight: () => void;
  onHearAttraction: (attraction: AttractionItem, text: string) => void;
  onStopSpeaking: () => void;
  onPreviewAddAttraction: (attraction: AttractionItem) => void;
  onConfirmAddAttraction: () => void;
  onCancelAddAttraction: () => void;
  compact?: boolean;
}

type LangKey = 'en' | 'hi' | 'kn';

function toLangKey(lang: Language): LangKey {
  if (lang === 'hi-IN') return 'hi';
  if (lang === 'kn-IN') return 'kn';
  return 'en';
}

function getCategoryLabel(cat: AttractionCategory, langKey: LangKey): string {
  const labels: Record<AttractionCategory, Record<LangKey, string>> = {
    park: { en: 'Park & Garden', hi: 'पार्क और उद्यान', kn: 'ಉದ್ಯಾನವನ' },
    museum: { en: 'Museum', hi: 'संग्रहालय', kn: 'ವಸ್ತುಸಂಗ್ರಹಾಲಯ' },
    heritage: { en: 'Heritage', hi: 'विरासत स्थल', kn: 'ಪರಂಪರೆ ತಾಣ' },
    science: { en: 'Science', hi: 'विज्ञान केंद्र', kn: 'ವಿಜ್ಞಾನ ಕೇಂದ್ರ' },
    temple: { en: 'Temple & Culture', hi: 'मंदिर और संस्कृति', kn: 'ದೇವಾಲಯ ಮತ್ತು ಸಂಸ್ಕೃತಿ' },
  };
  return labels[cat]?.[langKey] || cat;
}

function formatStraightLineDistance(meters: number, langKey: LangKey): string {
  const distText = meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
  if (langKey === 'hi') return `${distText} सीधी दूरी`;
  if (langKey === 'kn') return `${distText} ನೇರ ದೂರ`;
  return `${distText} straight-line`;
}

function getExploreStrings(langKey: LangKey) {
  if (langKey === 'hi') {
    return {
      toggleBtn: 'मंज़िल के पास घूमने की जगहें देखें',
      nearDestTab: 'मंज़िल के पास',
      nearMeTab: 'मेरे पास अभी',
      exploringArea: 'आस-पास की जगहें:',
      exploringNearMe: 'आपकी मौजूदा लोकेशन के पास (2 किमी सीधी दूरी)',
      loading: 'आस-पास की सत्यापित जगहें खोजी जा रही हैं…',
      empty: 'इस स्थान के 2 किमी सीधी दूरी के दायरे में कोई सत्यापित दर्शनीय स्थल नहीं मिला।',
      gpsUnavailable: 'लोकेशन उपलब्ध नहीं है या अनुमति अस्वीकृत है। आप मंज़िल के पास के परिणाम देख सकते हैं।',
      showDestBtn: 'मंज़िल के पास देखें',
      showOnMap: 'मैप पर दिखाएँ',
      showingOnMap: 'मैप पर दिख रहा है',
      returnToJourney: 'यात्रा पर लौटें',
      hearPlace: 'इस जगह के बारे में सुनें',
      stopAudio: 'आवाज़ रोकें',
      addToTrip: 'मेरी यात्रा में जोड़ें',
      previewTitle: 'संशोधित मल्टी-स्टॉप यात्रा पूर्वावलोकन',
      proposedStop: 'प्रस्तावित उतरने का स्टॉप:',
      cancel: 'रद्द करें',
      confirm: 'पुष्टि करें और जोड़ें',
      checkingRoute: 'अतिरिक्त बस मार्ग खोजा जा रहा है…',
    };
  }
  if (langKey === 'kn') {
    return {
      toggleBtn: 'ಗಮ್ಯಸ್ಥಾನದ ಹತ್ತಿರ ನೋಡಬಹುದಾದ ಸ್ಥಳಗಳು',
      nearDestTab: 'ಗಮ್ಯಸ್ಥಾನದ ಹತ್ತಿರ',
      nearMeTab: 'ಈಗ ನನ್ನ ಹತ್ತಿರ',
      exploringArea: 'ಹತ್ತಿರದ ಸ್ಥಳಗಳು:',
      exploringNearMe: 'ನಿಮ್ಮ ಪ್ರಸ್ತುತ ಸ್ಥಳದ ಹತ್ತಿರ (2 ಕಿ.ಮೀ ನೇರ ದೂರ)',
      loading: 'ಹತ್ತಿರದ ದೃಢೀಕೃತ ಸ್ಥಳಗಳನ್ನು ಹುಡುಕಲಾಗುತ್ತಿದೆ…',
      empty: 'ಈ ಸ್ಥಳದ 2 ಕಿ.ಮೀ ನೇರ ದೂರದೊಳಗೆ ಯಾವುದೇ ದೃಢೀಕೃತ ಪ್ರೇಕ್ಷಣೀಯ ಸ್ಥಳಗಳು ಕಂಡುಬಂದಿಲ್ಲ.',
      gpsUnavailable: 'ಸ್ಥಳದ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ ಅಥವಾ ಲಭ್ಯವಿಲ್ಲ. ಗಮ್ಯಸ್ಥಾನದ ಹತ್ತಿರದ ಸ್ಥಳಗಳನ್ನು ನೋಡಬಹುದು.',
      showDestBtn: 'ಗಮ್ಯಸ್ಥಾನದ ಹತ್ತಿರ ತೋರಿಸಿ',
      showOnMap: 'ನಕ್ಷೆಯಲ್ಲಿ ತೋರಿಸಿ',
      showingOnMap: 'ನಕ್ಷೆಯಲ್ಲಿ ತೋರಿಸಲಾಗಿದೆ',
      returnToJourney: 'ಪ್ರಯಾಣಕ್ಕೆ ಹಿಂತಿರುಗಿ',
      hearPlace: 'ಈ ಸ್ಥಳದ ಬಗ್ಗೆ ಕೇಳಿ',
      stopAudio: 'ಧ್ವನಿ ನಿಲ್ಲಿಸಿ',
      addToTrip: 'ನನ್ನ ಪ್ರಯಾಣಕ್ಕೆ ಸೇರಿಸಿ',
      previewTitle: 'ಪರಿಷ್ಕೃತ ಮಲ್ಟಿ-ಸ್ಟಾಪ್ ಪ್ರಯಾಣ ಮುನ್ನೋಟ',
      proposedStop: 'ಸೂಚಿಸಲಾದ ಇಳಿಯುವ ನಿಲ್ದಾಣ:',
      cancel: 'ರದ್ದುಮಾಡಿ',
      confirm: 'ದೃಢೀಕರಿಸಿ ಸೇರಿಸಿ',
      checkingRoute: 'ಮುಂದಿನ ಬಸ್ ಮಾರ್ಗವನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…',
    };
  }
  return {
    toggleBtn: 'Explore near my destination',
    nearDestTab: 'Near destination',
    nearMeTab: 'Near me now',
    exploringArea: 'Exploring near:',
    exploringNearMe: 'Exploring near your current location (within 2 km straight-line)',
    loading: 'Finding verified places nearby…',
    empty: 'No verified attractions found within 2 km straight-line of this area.',
    gpsUnavailable: 'Location unavailable or permission denied. Showing destination-based options instead.',
    showDestBtn: 'Show near destination',
    showOnMap: 'Show on map',
    showingOnMap: 'Shown on map',
    returnToJourney: 'Back to journey',
    hearPlace: 'Hear about this place',
    stopAudio: 'Stop voice',
    addToTrip: 'Add to my trip',
    previewTitle: 'Revised Multi-Stop Trip Preview',
    proposedStop: 'Proposed alighting stop:',
    cancel: 'Cancel',
    confirm: 'Confirm & Add',
    checkingRoute: 'Checking feasible onward bus leg…',
  };
}

export const ExploreNearbyPanel: React.FC<ExploreNearbyPanelProps> = ({
  language,
  route,
  destinationName,
  destinationStopId,
  userLocation,
  highlightedAttractionId,
  isSpeaking,
  activeSpokenAttractionId,
  tripPreview,
  onShowOnMap,
  onClearMapHighlight,
  onHearAttraction,
  onStopSpeaking,
  onPreviewAddAttraction,
  onConfirmAddAttraction,
  onCancelAddAttraction,
  compact = false,
}) => {
  const langKey = toLangKey(language);
  const str = useMemo(() => getExploreStrings(langKey), [langKey]);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ExploreMode>('destination');
  const [attractions, setAttractions] = useState<AttractionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [gpsNotice, setGpsNotice] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const fetchSeqRef = useRef(0);
  const activeModeRef = useRef<ExploreMode>('destination');

  const lastSegment = route.segments[route.segments.length - 1];
  const finalStop = lastSegment?.alighting_stop;
  const finalDestName =
    finalStop?.stop_name ||
    route.stops[route.stops.length - 1] ||
    destinationName;
  const finalDestStopId = finalStop?.stop_id || destinationStopId;
  const finalDestLat = finalStop?.stop_lat ?? null;
  const finalDestLon = finalStop?.stop_lon ?? null;

  // Keep panel collapsed initially whenever route selection changes.
  useEffect(() => {
    abortRef.current?.abort();
    fetchSeqRef.current += 1;
    setOpen(false);
    setMode('destination');
    activeModeRef.current = 'destination';
    setAttractions([]);
    setFetchError('');
    setGpsNotice('');
  }, [route.id]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      fetchSeqRef.current += 1;
    };
  }, []);

  async function loadDestinationAttractions() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++fetchSeqRef.current;

    setLoading(true);
    setFetchError('');
    setGpsNotice('');
    try {
      const res = await fetchNearbyAttractions({
        lat: finalDestLat,
        lon: finalDestLon,
        stopId: finalDestStopId,
        radiusM: 2000,
        limit: 3,
        signal: controller.signal,
      });
      if (controller.signal.aborted || reqSeq !== fetchSeqRef.current || activeModeRef.current !== 'destination') {
        return;
      }
      setAttractions(res.attractions || []);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || reqSeq !== fetchSeqRef.current) return;
      setAttractions([]);
      setFetchError('Could not load nearby attractions right now.');
    } finally {
      if (reqSeq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function loadNearCoords(lat: number, lon: number, targetMode: ExploreMode) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++fetchSeqRef.current;

    setLoading(true);
    setFetchError('');
    try {
      const res = await fetchNearbyAttractions({
        lat,
        lon,
        radiusM: 2000,
        limit: 3,
        signal: controller.signal,
      });
      if (controller.signal.aborted || reqSeq !== fetchSeqRef.current || activeModeRef.current !== targetMode) {
        return;
      }
      setAttractions(res.attractions || []);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || reqSeq !== fetchSeqRef.current) return;
      setAttractions([]);
      setFetchError('Could not load nearby attractions right now.');
    } finally {
      if (reqSeq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  function handleSelectMode(nextMode: ExploreMode) {
    setMode(nextMode);
    activeModeRef.current = nextMode;
    setFetchError('');
    if (nextMode === 'destination') {
      setGpsNotice('');
      void loadDestinationAttractions();
      return;
    }

    setGpsNotice('');
    if (userLocation) {
      void loadNearCoords(userLocation.lat, userLocation.lng, 'near_me');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice(str.gpsUnavailable);
      setAttractions([]);
      return;
    }

    abortRef.current?.abort();
    const reqSeq = ++fetchSeqRef.current;
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (reqSeq !== fetchSeqRef.current || activeModeRef.current !== 'near_me') return;
        void loadNearCoords(pos.coords.latitude, pos.coords.longitude, 'near_me');
      },
      () => {
        if (reqSeq !== fetchSeqRef.current || activeModeRef.current !== 'near_me') return;
        setLoading(false);
        setGpsNotice(str.gpsUnavailable);
        setAttractions([]);
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 15000 },
    );
  }

  function handleToggleOpen() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen && attractions.length === 0 && !loading) {
      activeModeRef.current = 'destination';
      setMode('destination');
      void loadDestinationAttractions();
    }
  }

  return (
    <div className={compact ? 'ns-explore-wrap compact' : 'ns-explore-wrap'} data-testid="explore-nearby-section">
      <div className="ns-explore-bar">
        <button
          type="button"
          data-testid="explore-nearby-toggle"
          aria-expanded={open}
          onClick={handleToggleOpen}
          className="ns-explore-toggle-btn"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <Compass size={15} color="#0F766E" style={{ flexShrink: 0 }} />
            <span className="mobile-wrap-text">{str.toggleBtn}</span>
          </span>
          {open ? <ChevronUp size={16} style={{ flexShrink: 0 }} /> : <ChevronDown size={16} style={{ flexShrink: 0 }} />}
        </button>

        {highlightedAttractionId && (
          <button
            type="button"
            data-testid="explore-return-journey-btn"
            onClick={onClearMapHighlight}
            className="ns-explore-return-btn font-mono-code"
          >
            <Navigation size={12} />
            <span>{str.returnToJourney}</span>
          </button>
        )}
      </div>

      {open && (
        <div className="ns-explore-drawer" data-testid="explore-nearby-drawer">
          {/* Mode Switcher + Exploring Area Banner */}
          <div className="ns-explore-head">
            <div style={{ minWidth: 0 }}>
              <div className="font-mono-code" style={{ fontSize: 10, fontWeight: 700, color: '#0F766E' }}>
                {mode === 'destination' ? str.exploringArea : str.exploringNearMe}
              </div>
              {mode === 'destination' && (
                <div className="mobile-wrap-text" style={{ fontSize: 13.5, fontWeight: 700, color: '#111315', marginTop: 2 }}>
                  {finalDestName}
                </div>
              )}
            </div>

            <div className="lang-pill-switch" role="group" aria-label="Explore area mode">
              <button
                type="button"
                data-testid="explore-mode-destination"
                onClick={() => handleSelectMode('destination')}
                className={mode === 'destination' ? 'lang-pill-btn active' : 'lang-pill-btn'}
                aria-pressed={mode === 'destination'}
              >
                {str.nearDestTab}
              </button>
              <button
                type="button"
                data-testid="explore-mode-nearme"
                onClick={() => handleSelectMode('near_me')}
                className={mode === 'near_me' ? 'lang-pill-btn active' : 'lang-pill-btn'}
                aria-pressed={mode === 'near_me'}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <LocateFixed size={11} />
                <span>{str.nearMeTab}</span>
              </button>
            </div>
          </div>

          {gpsNotice && (
            <div className="notice-banner" data-testid="explore-gps-notice">
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span className="mobile-wrap-text" style={{ flex: 1 }}>{gpsNotice}</span>
              <button
                type="button"
                onClick={() => handleSelectMode('destination')}
                className="notice-action-btn"
              >
                {str.showDestBtn}
              </button>
            </div>
          )}

          {fetchError && (
            <div className="error-banner">
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span className="mobile-wrap-text">{fetchError}</span>
            </div>
          )}

          {loading ? (
            <div className="font-mono-code ns-explore-empty" data-testid="explore-loading">
              {str.loading}
            </div>
          ) : attractions.length === 0 ? (
            !gpsNotice && (
              <div className="ns-explore-empty" data-testid="explore-empty-state">
                {str.empty}
              </div>
            )
          ) : (
            <div className="ns-explore-cards">
              {attractions.map((item) => {
                const isHighlighted = highlightedAttractionId === item.id;
                const isSpeakingThis = isSpeaking && activeSpokenAttractionId === item.id;
                const localizedName = item.name[langKey] || item.name.en;
                const localizedEntrance = item.entrance_label[langKey] || item.entrance_label.en;
                const localizedDesc = item.description[langKey] || item.description.en;

                return (
                  <article
                    key={item.id}
                    data-testid={`explore-card-${item.id}`}
                    className={isHighlighted ? 'ns-explore-card highlighted' : 'ns-explore-card'}
                  >
                    <div className="ns-explore-card-top">
                      <span className="font-mono-code ns-explore-cat-pill">
                        {getCategoryLabel(item.category, langKey)}
                      </span>
                      <span className="font-mono-code ns-explore-dist-pill">
                        {formatStraightLineDistance(item.distance_m, langKey)}
                      </span>
                    </div>

                    <h4 className="font-display mobile-wrap-text" style={{ margin: '4px 0 0', fontSize: 15, fontWeight: 700, color: '#111315' }}>
                      {localizedName}
                    </h4>

                    <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10.5, color: '#0F766E', fontWeight: 600 }}>
                      <MapPin size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                      {localizedEntrance}
                    </div>

                    <p className="mobile-wrap-text" style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.45, color: '#4A5056' }}>
                      {localizedDesc}
                    </p>

                    <div className="ns-explore-card-actions">
                      <button
                        type="button"
                        data-testid={`explore-show-map-${item.id}`}
                        onClick={() => (isHighlighted ? onClearMapHighlight() : onShowOnMap(item))}
                        className={isHighlighted ? 'ns-explore-action-btn active' : 'ns-explore-action-btn'}
                      >
                        <MapPin size={13} />
                        <span>{isHighlighted ? str.showingOnMap : str.showOnMap}</span>
                      </button>

                      <button
                        type="button"
                        data-testid={`explore-hear-${item.id}`}
                        onClick={() => (isSpeakingThis ? onStopSpeaking() : onHearAttraction(item, `${localizedName}. ${localizedDesc}`))}
                        className="ns-explore-action-btn"
                      >
                        {isSpeakingThis ? <VolumeX size={13} color="#E05A2B" /> : <Volume2 size={13} color="#0F766E" />}
                        <span>{isSpeakingThis ? str.stopAudio : str.hearPlace}</span>
                      </button>

                      <button
                        type="button"
                        data-testid={`explore-add-trip-${item.id}`}
                        onClick={() => onPreviewAddAttraction(item)}
                        className="ns-explore-action-btn primary"
                      >
                        <PlusCircle size={13} />
                        <span>{str.addToTrip}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Multi-Stop Trip Preview & Confirmation Box */}
          {tripPreview && (
            <div className="ns-explore-preview-box" data-testid="explore-trip-preview">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="font-mono-code" style={{ fontSize: 10.5, fontWeight: 700, color: '#5B21B6' }}>
                  {str.previewTitle}
                </span>
                <button
                  type="button"
                  onClick={onCancelAddAttraction}
                  aria-label="Close trip preview"
                  style={{ border: 0, background: 'transparent', padding: 2, cursor: 'pointer', color: '#4A5056' }}
                >
                  <X size={15} />
                </button>
              </div>

              {tripPreview.status === 'loading' && (
                <div className="font-mono-code" style={{ fontSize: 11.5, color: '#4A5056' }}>
                  {str.checkingRoute}
                </div>
              )}

              {tripPreview.status === 'unavailable' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="error-banner" style={{ margin: 0 }}>
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span className="mobile-wrap-text">{tripPreview.reason}</span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => onShowOnMap(tripPreview.attraction)}
                      className="ns-explore-action-btn"
                    >
                      <MapPin size={13} />
                      <span>{str.showOnMap}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="explore-preview-cancel"
                      onClick={onCancelAddAttraction}
                      className="ns-explore-action-btn"
                    >
                      {str.cancel}
                    </button>
                  </div>
                </div>
              )}

              {tripPreview.status === 'ready' && (() => {
                const best = tripPreview.planResult.routes[0];
                const fareInfo = getFareSummaryDetails(best?.fare, false);
                const attName = tripPreview.attraction.name[langKey] || tripPreview.attraction.name.en;
                const entName = tripPreview.attraction.entrance_label[langKey] || tripPreview.attraction.entrance_label.en;
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="mobile-wrap-text" style={{ fontSize: 12.5, color: '#111315' }}>
                      <strong>{tripPreview.planResult.origin}</strong> →{' '}
                      <strong>{tripPreview.originalDestName}</strong> ({tripPreview.stayMinutes}m visit) →{' '}
                      <strong style={{ color: '#5B21B6' }}>{tripPreview.proposedStopName}</strong>
                    </div>

                    {best && (
                      <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 11, color: '#4A5056', background: '#FFFFFF', borderRadius: 8, padding: '7px 9px', border: '1px solid #E6E2D8' }}>
                        <div><strong>{best.label}</strong></div>
                        <div style={{ marginTop: 2 }}>
                          {best.departure_time ? formatDisplayTime(best.departure_time) : ''} →{' '}
                          {best.arrival_time ? formatDisplayTime(best.arrival_time) : ''} · {fareInfo.headline}
                        </div>
                      </div>
                    )}

                    <div className="font-mono-code mobile-wrap-text" style={{ fontSize: 10.5, color: '#92400E', background: '#FFFBEB', borderRadius: 8, padding: '6px 9px', border: '1px solid rgba(217,119,6,0.35)' }}>
                      {str.proposedStop} <strong>{tripPreview.proposedStopName}</strong> ·{' '}
                      {formatStraightLineDistance(tripPreview.attraction.stop_distance_m, langKey)} to {attName} ({entName}). Verify pedestrian crossing on the ground.
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        data-testid="explore-preview-cancel"
                        onClick={onCancelAddAttraction}
                        className="ns-explore-action-btn"
                        style={{ flex: '1 1 100px', justifyContent: 'center' }}
                      >
                        {str.cancel}
                      </button>
                      <button
                        type="button"
                        data-testid="explore-preview-confirm"
                        onClick={onConfirmAddAttraction}
                        className="cta-terracotta"
                        style={{ flex: '1 1 150px', padding: '9px 12px', fontSize: 12.5 }}
                      >
                        <CheckCircle2 size={14} />
                        <span>{str.confirm}</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
