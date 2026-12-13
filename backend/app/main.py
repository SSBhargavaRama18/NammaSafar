from __future__ import annotations

from collections import OrderedDict
from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
import re
import threading
import zipfile
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, field_validator

from app.assistant import run_gemini_assistant
from app.attractions import find_nearby_attractions
from app.gtfs_common import DEFAULT_DB_PATH, DEFAULT_ZIP_PATH, SOURCE_FEED_URL
from app.gtfs_geometry import compute_itinerary_geometry
from app.gtfs_importer import download_gtfs_zip, import_gtfs_zip
from app.gtfs_planner import (
    PlannerError,
    get_gtfs_health,
    list_locations,
    plan_journey,
    plan_multi_journey,
    require_db,
    search_stops,
)
from app.share_store import (
    ALLOWED_SHARE_DURATIONS,
    DEFAULT_RUNTIME_DB_PATH,
    create_shared_journey,
    get_shared_journey,
    update_shared_journey,
)

LOGGER = logging.getLogger("namma_safar.api")


class PlanRequest(BaseModel):
    origin: Optional[str] = Field(default=None, max_length=120)
    origin_stop_id: Optional[str] = Field(default=None, max_length=120)
    destination: Optional[str] = Field(default=None, max_length=120)
    destination_stop_id: Optional[str] = Field(default=None, max_length=120)
    service_date: Optional[str] = Field(default=None, max_length=20)
    departure_time: Optional[str] = Field(default=None, max_length=20)


class ViaStopRequest(BaseModel):
    stop: Optional[str] = Field(default=None, max_length=120)
    stop_id: Optional[str] = Field(default=None, max_length=120)
    stay_minutes: int = Field(default=30, ge=0, le=720)


class MultiPlanRequest(BaseModel):
    origin: Optional[str] = Field(default=None, max_length=120)
    origin_stop_id: Optional[str] = Field(default=None, max_length=120)
    via_stops: list[ViaStopRequest] = Field(min_length=1, max_length=3)
    destination: Optional[str] = Field(default=None, max_length=120)
    destination_stop_id: Optional[str] = Field(default=None, max_length=120)
    service_date: Optional[str] = Field(default=None, max_length=20)
    departure_time: Optional[str] = Field(default=None, max_length=20)


class RecoveryRequest(BaseModel):
    current_stop: Optional[str] = Field(default=None, max_length=120)
    current_stop_id: Optional[str] = Field(default=None, max_length=120)
    origin: Optional[str] = Field(default=None, max_length=120)
    origin_stop_id: Optional[str] = Field(default=None, max_length=120)
    destination: Optional[str] = Field(default=None, max_length=120)
    destination_stop_id: Optional[str] = Field(default=None, max_length=120)
    service_date: Optional[str] = Field(default=None, max_length=20)
    departure_time: Optional[str] = Field(default=None, max_length=20)


class KannadaTtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    voice: str = Field(default="kn-IN-SapnaNeural", max_length=64)


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    lang: str = Field(default="en-IN", max_length=16)
    voice: Optional[str] = Field(default=None, max_length=64)


class AssistantRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1200)
    lang: str = Field(default="en-IN", max_length=16)
    history: list[dict[str, Any]] = Field(default_factory=list, max_length=20)
    context: Optional[dict[str, Any]] = None


class ShareCreateRequest(BaseModel):
    origin_name: str = Field(min_length=1, max_length=160)
    destination_name: str = Field(min_length=1, max_length=160)
    via_stops: list[dict[str, Any]] = Field(default_factory=list, max_length=3)
    route_summary: dict[str, Any] = Field(default_factory=dict)
    geometry: Optional[dict[str, Any]] = None
    duration_minutes: int = Field(default=30)

    @field_validator("duration_minutes")
    @classmethod
    def _validate_duration(cls, val: int) -> int:
        if val not in ALLOWED_SHARE_DURATIONS:
            raise ValueError("duration_minutes must be 15, 30, 60, or 120.")
        return val


class ShareUpdateRequest(BaseModel):
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    arc_distance_m: Optional[float] = Field(default=None, ge=0)
    current_stop_name: Optional[str] = Field(default=None, max_length=160)
    stops_remaining: Optional[int] = Field(default=None, ge=0, le=500)
    status: Optional[str] = Field(default=None, max_length=32)


INDIAN_TTS_VOICES: dict[str, tuple[str, frozenset[str]]] = {
    "en-IN": (
        "en-IN-NeerjaNeural",
        frozenset({"en-IN-NeerjaNeural", "en-IN-NeerjaExpressiveNeural", "en-IN-PrabhatNeural"}),
    ),
    "hi-IN": (
        "hi-IN-SwaraNeural",
        frozenset({"hi-IN-SwaraNeural", "hi-IN-MadhurNeural"}),
    ),
    "kn-IN": (
        "kn-IN-SapnaNeural",
        frozenset({"kn-IN-SapnaNeural", "kn-IN-GaganNeural"}),
    ),
}

_TTS_CACHE_MAX = 128

_EN_MONTHS: tuple[str, ...] = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)
_HI_MONTHS: tuple[str, ...] = (
    "जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून",
    "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर",
)
_KN_MONTHS: tuple[str, ...] = (
    "ಜನವರಿ", "ಫೆಬ್ರವರಿ", "ಮಾರ್ಚ್", "ಏಪ್ರಿಲ್", "ಮೇ", "ಜೂನ್",
    "ಜುಲೈ", "ಆಗಸ್ಟ್", "ಸೆಪ್ಟೆಂಬರ್", "ಅಕ್ಟೋಬರ್", "ನವೆಂಬರ್", "ಡಿಸೆಂಬರ್",
)

_HI_LETTERS: dict[str, str] = {
    "A": "ए", "B": "बी", "C": "सी", "D": "डी", "E": "ई", "F": "एफ", "G": "जी", "H": "एच", "I": "आई",
    "J": "जे", "K": "के", "L": "एल", "M": "एम", "N": "एन", "O": "ओ", "P": "पी", "Q": "क्यू", "R": "आर",
    "S": "एस", "T": "टी", "U": "यू", "V": "वी", "W": "डब्ल्यू", "X": "एक्स", "Y": "वाई", "Z": "ज़ेड",
}
_KN_LETTERS: dict[str, str] = {
    "A": "ಎ", "B": "ಬಿ", "C": "ಸಿ", "D": "ಡಿ", "E": "ಈ", "F": "ಎಫ್", "G": "ಜಿ", "H": "ಎಚ್", "I": "ಐ",
    "J": "ಜೆ", "K": "ಕೆ", "L": "ಎಲ್", "M": "ಎಂ", "N": "ಎನ್", "O": "ಓ", "P": "ಪಿ", "Q": "ಕ್ಯೂ", "R": "ಆರ್",
    "S": "ಎಸ್", "T": "ಟಿ", "U": "ಯು", "V": "ವಿ", "W": "ಡಬ್ಲ್ಯೂ", "X": "ಎಕ್ಸ್", "Y": "ವೈ", "Z": "ಝೆಡ್",
}

_EN_TTS_PRONUNCIATION_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bNammaSafar\b", re.IGNORECASE), "Namma Safar"),
    (re.compile(r"\bSafarSaathi\b", re.IGNORECASE), "Safar Saathi"),
    (re.compile(r"\bBMTC\b", re.IGNORECASE), "B M T C"),
    (re.compile(r"\bKBS\b", re.IGNORECASE), "K B S"),
    (re.compile(r"\bBTM\b", re.IGNORECASE), "B T M"),
    (re.compile(r"\bHSR\b", re.IGNORECASE), "H S R"),
    (re.compile(r"\bKR\s+Market\b", re.IGNORECASE), "K R Market"),
    (re.compile(r"\bKR\s+Puram\b", re.IGNORECASE), "K R Puram"),
    (re.compile(r"\bRR\s+Nagar\b", re.IGNORECASE), "R R Nagar"),
    (re.compile(r"\bKempegowda\b", re.IGNORECASE), "Kempegowda"),
    (re.compile(r"\bYelahanka\b", re.IGNORECASE), "Yelahanka"),
    (re.compile(r"\bKengeri\b", re.IGNORECASE), "Kengeri"),
    (re.compile(r"\bBanashankari\b", re.IGNORECASE), "Banashankari"),
    (re.compile(r"₹\s*(\d+(?:\.\d+)?)"), r"\1 rupees"),
    (re.compile(r"\b(\d+)\s*m\b"), r"\1 minutes"),
    (re.compile(r"\b(\d+)-([A-Za-z])\b"), r"\1 \2"),
)

_HI_TTS_TRANSLIT_RULES: tuple[tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(rf"\b{re.escape(src)}\b", re.IGNORECASE), dst)
    for src, dst in (
        ("Kempegowda Bus Station", "केम्पेगौड़ा बस स्टेशन"),
        ("Central Silk Board", "सेंट्रल सिल्क बोर्ड"),
        ("Electronic City", "इलेक्ट्रॉनिक सिटी"),
        ("NammaSafar", "नम्मा सफ़र"),
        ("SafarSaathi", "सफ़र साथी"),
        ("Metro Station", "मेट्रो स्टेशन"),
        ("Bus Station", "बस स्टेशन"),
        ("Bus Stand", "बस स्टैंड"),
        ("Silk Board", "सिल्क बोर्ड"),
        ("KR Market", "के आर मार्केट"),
        ("KR Puram", "के आर पुरम"),
        ("RR Nagar", "आर आर नगर"),
        ("Banashankari", "बनशंकरी"),
        ("Basavanagudi", "बसवनगुडी"),
        ("Malleshwaram", "मल्लेश्वरम"),
        ("Marathahalli", "मराठहल्ली"),
        ("Yeshwanthpur", "यशवंतपुर"),
        ("Bommanahalli", "बोम्मनहल्ली"),
        ("Channasandra", "चन्नासंद्रा"),
        ("Uttarahalli", "उत्तरहल्ली"),
        ("Shivajinagar", "शिवाजीनगर"),
        ("Shantinagar", "शांतिनगर"),
        ("Koramangala", "कोरमंगला"),
        ("Indiranagara", "इंदिरानगर"),
        ("Indiranagar", "इंदिरानगर"),
        ("Vijayanagar", "विजयनगर"),
        ("Rajajinagar", "राजाजीनगर"),
        ("Jayanagara", "जयनगर"),
        ("Jayanagar", "जयनगर"),
        ("Whitefield", "व्हाइटफील्ड"),
        ("Kempegowda", "केम्पेगौड़ा"),
        ("Yelahanka", "येलहंका"),
        ("Bellandur", "बेलंदूर"),
        ("Majestic", "मैजेस्टिक"),
        ("Madiwala", "मडीवाला"),
        ("Kengeri", "केंगेरी"),
        ("Hebbala", "हेब्बल"),
        ("Hebbal", "हेब्बल"),
        ("Recover", "रिकवर"),
        ("Terminal", "टर्मिनल"),
        ("Hospital", "हॉस्पिटल"),
        ("Towards", "की ओर"),
        ("BMTC", "बी एम टी सी"),
        ("KBS", "के बी एस"),
        ("BTM", "बी टी एम"),
        ("HSR", "एच एस आर"),
        ("Vajra", "वज्र"),
        ("Layout", "लेआउट"),
        ("Circle", "सर्कल"),
        ("Depot", "डिपो"),
        ("Phase", "फेज़"),
        ("Stage", "स्टेज"),
        ("Cross", "क्रॉस"),
        ("Gate", "गेट"),
        ("Road", "रोड"),
        ("Bus", "बस"),
        ("Stop", "स्टॉप"),
    )
)

_KN_TTS_TRANSLIT_RULES: tuple[tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(rf"\b{re.escape(src)}\b", re.IGNORECASE), dst)
    for src, dst in (
        ("Kempegowda Bus Station", "ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ"),
        ("Central Silk Board", "ಸೆಂಟ್ರಲ್ ಸಿಲ್ಕ್ ಬೋರ್ಡ್"),
        ("Electronic City", "ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ"),
        ("NammaSafar", "ನಮ್ಮ ಸಫರ್"),
        ("SafarSaathi", "ಸಫರ್ ಸಾಥಿ"),
        ("Metro Station", "ಮೆಟ್ರೋ ನಿಲ್ದಾಣ"),
        ("Bus Station", "ಬಸ್ ನಿಲ್ದಾಣ"),
        ("Bus Stand", "ಬಸ್ ಸ್ಟ್ಯಾಂಡ್"),
        ("Silk Board", "ಸಿಲ್ಕ್ ಬೋರ್ಡ್"),
        ("KR Market", "ಕೆ ಆರ್ ಮಾರ್ಕೆಟ್"),
        ("KR Puram", "ಕೆ ಆರ್ ಪುರಂ"),
        ("RR Nagar", "ಆರ್ ಆರ್ ನಗರ"),
        ("Banashankari", "ಬನಶಂಕರಿ"),
        ("Basavanagudi", "ಬಸವನಗುಡಿ"),
        ("Malleshwaram", "ಮಲ್ಲೇಶ್ವರಂ"),
        ("Marathahalli", "ಮಾರತಹಳ್ಳಿ"),
        ("Yeshwanthpur", "ಯಶವಂತಪುರ"),
        ("Bommanahalli", "ಬೊಮ್ಮನಹಳ್ಳಿ"),
        ("Channasandra", "ಚನ್ನಸಂದ್ರ"),
        ("Uttarahalli", "ಉತ್ತರಹಳ್ಳಿ"),
        ("Shivajinagar", "ಶಿವಾಜಿನಗರ"),
        ("Shantinagar", "ಶಾಂತಿನಗರ"),
        ("Koramangala", "ಕೋರಮಂಗಲ"),
        ("Indiranagara", "ಇಂದಿರಾನಗರ"),
        ("Indiranagar", "ಇಂದಿರಾನಗರ"),
        ("Vijayanagar", "ವಿಜಯನಗರ"),
        ("Rajajinagar", "ರಾಜಾಜಿನಗರ"),
        ("Jayanagara", "ಜಯನಗರ"),
        ("Jayanagar", "ಜಯನಗರ"),
        ("Whitefield", "ವೈಟ್‌ಫೀಲ್ಡ್"),
        ("Kempegowda", "ಕೆಂಪೇಗೌಡ"),
        ("Yelahanka", "ಯಲಹಂಕ"),
        ("Bellandur", "ಬೆಳ್ಳಂದೂರು"),
        ("Majestic", "ಮೆಜೆಸ್ಟಿಕ್"),
        ("Madiwala", "ಮಡಿವಾಳ"),
        ("Kengeri", "ಕೆಂಗೇರಿ"),
        ("Hebbala", "ಹೆಬ್ಬಾಳ"),
        ("Hebbal", "ಹೆಬ್ಬಾಳ"),
        ("Recover", "ರಿಕವರ್"),
        ("Hospital", "ಆಸ್ಪತ್ರೆ"),
        ("BMTC", "ಬಿ ಎಂ ಟಿ ಸಿ"),
        ("KBS", "ಕೆ ಬಿ ಎಸ್"),
        ("BTM", "ಬಿ ಟಿ ಎಂ"),
        ("HSR", "ಎಚ್ ಎಸ್ ಆರ್"),
        ("Layout", "ಲೇಔಟ್"),
        ("Circle", "ಸರ್ಕಲ್"),
        ("Depot", "ಡಿಪೋ"),
        ("Phase", "ಫೇಸ್"),
        ("Stage", "ಸ್ಟೇಜ್"),
        ("Cross", "ಕ್ರಾಸ್"),
        ("Gate", "ಗೇಟ್"),
        ("Road", "ರೋಡ್"),
    )
)


def _format_iso_dates_for_speech(text: str, lang: str) -> str:
    months = _HI_MONTHS if lang == "hi-IN" else _KN_MONTHS if lang == "kn-IN" else _EN_MONTHS

    def _repl(match: re.Match[str]) -> str:
        year, month_s, day_s = match.group(1), match.group(2), match.group(3)
        month_idx = int(month_s) - 1
        day_num = int(day_s)
        if 0 <= month_idx < 12:
            return f"{day_num} {months[month_idx]} {year}"
        return match.group(0)

    return re.sub(r"\b(20\d{2})-(\d{2})-(\d{2})\b", _repl, text)


def normalize_tts_text_for_lang(text: str, lang: str) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    cleaned = cleaned.replace("·", ", ")
    if lang == "hi-IN":
        cleaned = _format_iso_dates_for_speech(cleaned, lang)
        cleaned = cleaned.replace("->", " से ").replace("→", " से ")
        cleaned = re.sub(r"₹\s*(\d+(?:\.\d+)?)", r"\1 रुपये", cleaned)
        cleaned = re.sub(r"\b(\d+)\s*m\b", r"\1 मिनट", cleaned)
        cleaned = re.sub(r"\(([^)/]+)/([^)]+)\)", r", \1, \2", cleaned)
        for pattern, repl in _HI_TTS_TRANSLIT_RULES:
            cleaned = pattern.sub(repl, cleaned)
        cleaned = re.sub(
            r"\b(\d+)-([A-Za-z])\b",
            lambda m: f"{m.group(1)} {_HI_LETTERS.get(m.group(2).upper(), m.group(2))}",
            cleaned,
        )
    elif lang == "kn-IN":
        cleaned = _format_iso_dates_for_speech(cleaned, lang)
        cleaned = cleaned.replace("->", " ಗೆ ").replace("→", " ಗೆ ")
        cleaned = re.sub(r"₹\s*(\d+(?:\.\d+)?)", r"\1 ರೂಪಾಯಿ", cleaned)
        cleaned = re.sub(r"\b(\d+)\s*m\b", r"\1 ನಿಮಿಷ", cleaned)
        cleaned = re.sub(r"\(([A-Za-z][^)/]*)/([A-Za-z][^)]*)\)", r", \1, \2", cleaned)
        for pattern, repl in _KN_TTS_TRANSLIT_RULES:
            cleaned = pattern.sub(repl, cleaned)
        cleaned = re.sub(
            r"\b(\d+)-([A-Za-z])\b",
            lambda m: f"{m.group(1)} {_KN_LETTERS.get(m.group(2).upper(), m.group(2))}",
            cleaned,
        )
    elif lang == "en-IN":
        cleaned = _format_iso_dates_for_speech(cleaned, lang)
        cleaned = cleaned.replace("->", " to ").replace("→", " to ")
        for pattern, repl in _EN_TTS_PRONUNCIATION_RULES:
            cleaned = pattern.sub(repl, cleaned)
        cleaned = re.sub(r"\(([^)/]+)/([^)]+)\)", r", \1, \2", cleaned)
    cleaned = re.sub(r"\s+,", ",", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


class GeometryLegRequest(BaseModel):
    trip_id: Optional[str] = Field(default=None, max_length=120)
    route_id: Optional[str] = Field(default=None, max_length=120)
    board_seq: Optional[int] = Field(default=None, ge=0)
    alight_seq: Optional[int] = Field(default=None, ge=0)
    stop_ids: list[str] = Field(default_factory=list, max_length=350)
    stop_sequences: list[int] = Field(default_factory=list, max_length=350)


class RouteGeometryRequest(BaseModel):
    route_id: Optional[str] = Field(default=None, max_length=240)
    legs: list[GeometryLegRequest] = Field(min_length=1, max_length=12)


def _resolve_db_path(app_instance: FastAPI) -> Path:
    configured = getattr(app_instance.state, "db_path", None)
    if configured:
        return Path(configured)
    env_path = os.environ.get("SAFARSAATHI_GTFS_DB")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def _resolve_zip_path(db_path: Path) -> Path:
    env_zip = os.environ.get("SAFARSAATHI_GTFS_ZIP")
    if env_zip:
        return Path(env_zip)
    if db_path != DEFAULT_DB_PATH:
        return db_path.parent / "bus.zip"
    return DEFAULT_ZIP_PATH


def _resolve_runtime_db_path(app_instance: FastAPI) -> Path:
    configured = getattr(app_instance.state, "runtime_db_path", None)
    if configured:
        return Path(configured)
    env_path = os.environ.get("SAFARSAATHI_RUNTIME_DB")
    if env_path:
        return Path(env_path)
    gtfs_configured = getattr(app_instance.state, "db_path", None)
    if gtfs_configured and Path(gtfs_configured) != DEFAULT_DB_PATH:
        return Path(gtfs_configured).parent / "runtime.sqlite"
    return DEFAULT_RUNTIME_DB_PATH


def _default_attractions_radius_m() -> int:
    raw = os.environ.get("SAFARSAATHI_ATTRACTIONS_RADIUS_M", "2000").strip()
    try:
        val = int(raw)
    except ValueError:
        return 2000
    return max(100, min(5000, val))


def _parse_cors_origins() -> list[str]:
    raw = os.environ.get("CORS_ALLOWED_ORIGINS", "")
    parsed = [item.strip() for item in raw.split(",") if item.strip()]
    if parsed:
        return parsed
    return [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


def _cleanup_stale_bootstrap_files(db_path: Path, zip_path: Path) -> None:
    """Remove leftover temp/part files from interrupted imports so ephemeral disks do not fill up."""
    for folder, prefix in ((db_path.parent, f"{db_path.name}.tmp."), (zip_path.parent, f"{zip_path.name}.part.")):
        if not folder.exists():
            continue
        for stale in folder.glob(f"{prefix}*"):
            try:
                stale.unlink(missing_ok=True)
            except OSError:
                pass


def _run_background_gtfs_bootstrap(app_instance: FastAPI) -> None:
    bootstrap: dict[str, Any] = app_instance.state.gtfs_bootstrap
    db_path = _resolve_db_path(app_instance)
    zip_path = _resolve_zip_path(db_path)
    feed_url = os.environ.get("SAFARSAATHI_GTFS_URL", SOURCE_FEED_URL).strip() or SOURCE_FEED_URL

    try:
        _cleanup_stale_bootstrap_files(db_path, zip_path)
        downloaded_from: Optional[str] = None
        if zip_path.exists() and not zipfile.is_zipfile(zip_path):
            LOGGER.warning("Removing corrupted GTFS archive at %s before re-downloading", zip_path)
            zip_path.unlink(missing_ok=True)
        if not zip_path.exists():
            bootstrap["stage"] = "downloading"
            LOGGER.info("Downloading BMTC GTFS feed to %s", zip_path)
            downloaded_from = download_gtfs_zip(zip_path, url=feed_url)

        bootstrap["stage"] = "importing"
        LOGGER.info("Importing GTFS archive %s into %s", zip_path, db_path)
        import_gtfs_zip(
            zip_path=zip_path,
            db_path=db_path,
            source_url=feed_url,
            downloaded_from=downloaded_from,
        )
        bootstrap["state"] = "ready"
        bootstrap["stage"] = None
        bootstrap["error"] = None
        LOGGER.info("GTFS bootstrap complete: %s", db_path)
    except Exception as exc:
        bootstrap["state"] = "error"
        bootstrap["stage"] = None
        bootstrap["error"] = str(exc)
        LOGGER.warning("GTFS auto-bootstrap failed cleanly: %s", exc)


def create_app(db_path: Optional[Path] = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        auto_import = os.environ.get("SAFARSAATHI_AUTO_IMPORT_GTFS", "").strip().lower() in {"1", "true", "yes"}
        if db_path is None and auto_import:
            target_db = _resolve_db_path(app_instance)
            if not target_db.exists() and app_instance.state.gtfs_bootstrap["state"] == "idle":
                app_instance.state.gtfs_bootstrap["state"] = "importing"
                thread = threading.Thread(
                    target=_run_background_gtfs_bootstrap,
                    args=(app_instance,),
                    name="gtfs-bootstrap",
                    daemon=True,
                )
                thread.start()
        yield

    application = FastAPI(title="SafarSaathi API", version="0.2.0", lifespan=lifespan)
    application.state.db_path = db_path
    application.state.gtfs_bootstrap = {"state": "idle", "stage": None, "error": None}
    tts_cache: OrderedDict[tuple[str, str], bytes] = OrderedDict()
    application.add_middleware(
        CORSMiddleware,
        allow_origins=_parse_cors_origins(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/api/health")
    def health():
        payload = get_gtfs_health(_resolve_db_path(application))
        if not payload.get("gtfs_ready"):
            bootstrap = getattr(application.state, "gtfs_bootstrap", {})
            if bootstrap.get("state") == "importing":
                stage = bootstrap.get("stage") or "importing"
                payload["status"] = "importing"
                status_msg = (
                    "Downloading BMTC GTFS schedule feed for first run... The app will be ready shortly."
                    if stage == "downloading"
                    else "Importing BMTC GTFS schedule database into SQLite... Routes will enable automatically in a moment."
                )
                payload["message"] = status_msg
                payload["data_notice"] = status_msg
            elif bootstrap.get("state") == "error" and bootstrap.get("error"):
                err_msg = f"{payload.get('message', '')} Auto-bootstrap error: {bootstrap['error']}".strip()
                payload["message"] = err_msg
                payload["data_notice"] = err_msg
        return payload

    @application.get("/api/stops/search")
    def stops_search(
        q: str = Query(default="", max_length=120),
        limit: int = Query(default=10, ge=1, le=25),
    ):
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            matches = search_stops(conn, q, limit=limit)
            return {
                "query": q,
                "count": len(matches),
                "stops": [s.to_dict() for s in matches],
                "mode": "gtfs",
            }
        finally:
            conn.close()

    @application.get("/api/locations")
    def locations():
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            items = list_locations(conn)
            return {"locations": items, "count": len(items), "mode": "gtfs"}
        finally:
            conn.close()

    @application.post("/api/plan")
    def plan(request: PlanRequest):
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            return plan_journey(
                conn,
                origin_query=request.origin,
                destination_query=request.destination,
                origin_stop_id=request.origin_stop_id,
                destination_stop_id=request.destination_stop_id,
                service_date=request.service_date,
                departure_time=request.departure_time,
                is_recovery=False,
            )
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        finally:
            conn.close()

    @application.post("/api/plan-multi")
    def plan_multi(request: MultiPlanRequest):
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            return plan_multi_journey(
                conn,
                origin_query=request.origin,
                via_stops=[v.model_dump() for v in request.via_stops],
                destination_query=request.destination,
                origin_stop_id=request.origin_stop_id,
                destination_stop_id=request.destination_stop_id,
                service_date=request.service_date,
                departure_time=request.departure_time,
            )
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        finally:
            conn.close()

    @application.post("/api/recover")
    def recover(request: RecoveryRequest):
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            result = plan_journey(
                conn,
                origin_query=request.current_stop or request.origin,
                destination_query=request.destination,
                origin_stop_id=request.current_stop_id or request.origin_stop_id,
                destination_stop_id=request.destination_stop_id,
                service_date=request.service_date,
                departure_time=request.departure_time,
                is_recovery=True,
            )
            result["current_stop"] = result["origin"]
            result["current_stop_detail"] = result["origin_stop"]
            return result
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        finally:
            conn.close()

    @application.post("/api/route-geometry")
    def route_geometry(request: RouteGeometryRequest):
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            return compute_itinerary_geometry(
                conn,
                legs=[leg.model_dump() for leg in request.legs],
                route_id=request.route_id,
            )
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        finally:
            conn.close()

    @application.get("/api/attractions/nearby")
    def nearby_attractions(
        lat: Optional[float] = Query(default=None, ge=-90, le=90),
        lon: Optional[float] = Query(default=None, ge=-180, le=180),
        stop_id: Optional[str] = Query(default=None, max_length=120),
        radius_m: Optional[int] = Query(default=None, ge=100, le=5000),
        limit: int = Query(default=3, ge=1, le=5),
    ):
        effective_radius = radius_m if radius_m is not None else _default_attractions_radius_m()
        resolved_lat = lat
        resolved_lon = lon
        resolved_stop_name: Optional[str] = None

        if (resolved_lat is None or resolved_lon is None) and stop_id:
            try:
                conn, _ = require_db(_resolve_db_path(application))
            except PlannerError as exc:
                raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
            try:
                row = conn.execute(
                    "SELECT stop_name, stop_lat, stop_lon FROM stops WHERE stop_id = ? LIMIT 1",
                    (stop_id.strip(),),
                ).fetchone()
            finally:
                conn.close()
            if row and row["stop_lat"] is not None and row["stop_lon"] is not None:
                resolved_lat = float(row["stop_lat"])
                resolved_lon = float(row["stop_lon"])
                resolved_stop_name = str(row["stop_name"] or "")

        if resolved_lat is None or resolved_lon is None:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "MISSING_COORDINATES",
                    "message": "Provide lat/lon or a GTFS stop_id with coordinates.",
                },
            )

        items = find_nearby_attractions(
            lat=resolved_lat,
            lon=resolved_lon,
            radius_m=effective_radius,
            limit=limit,
        )
        return {
            "center": {
                "lat": resolved_lat,
                "lon": resolved_lon,
                "stop_id": stop_id,
                "stop_name": resolved_stop_name,
            },
            "radius_m": effective_radius,
            "distance_type": "straight-line",
            "count": len(items),
            "attractions": items,
        }

    async def _synthesize_edge_tts(tts_text: str, selected_voice: str, rate: str, error_code: str, error_msg: str) -> Response:
        cache_key = (selected_voice, f"{rate}:{tts_text}")
        cached = tts_cache.get(cache_key)
        if cached is not None:
            tts_cache.move_to_end(cache_key)
            return Response(content=cached, media_type="audio/mpeg")
        last_exc: Optional[Exception] = None
        for _attempt in range(2):
            try:
                import edge_tts

                communicator = edge_tts.Communicate(tts_text, selected_voice, rate=rate)
                chunks: list[bytes] = []
                async for item in communicator.stream():
                    if item.get("type") == "audio":
                        chunks.append(item["data"])
                if not chunks:
                    raise RuntimeError("Empty audio stream returned.")
                audio_bytes = b"".join(chunks)
                tts_cache[cache_key] = audio_bytes
                tts_cache.move_to_end(cache_key)
                while len(tts_cache) > _TTS_CACHE_MAX:
                    tts_cache.popitem(last=False)
                return Response(content=audio_bytes, media_type="audio/mpeg")
            except Exception as exc:
                last_exc = exc
        raise HTTPException(
            status_code=503,
            detail={
                "code": error_code,
                "message": error_msg,
                "reason": str(last_exc or "TTS synthesis failed"),
            },
        ) from last_exc

    @application.post("/api/tts")
    async def tts_unified(request: TtsRequest):
        """Synthesize natural Indian-accent neural speech across en-IN, hi-IN, and kn-IN."""
        lang = request.lang.strip()
        if lang not in INDIAN_TTS_VOICES:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "UNSUPPORTED_TTS_LANG",
                    "message": f"Unsupported TTS language '{request.lang}'. Allowed: en-IN, hi-IN, kn-IN.",
                },
            )
        default_voice, allowed_voices = INDIAN_TTS_VOICES[lang]
        if lang == "kn-IN":
            env_kn = os.environ.get("DEFAULT_KN_TTS_VOICE", default_voice).strip()
            if env_kn in allowed_voices:
                default_voice = env_kn
        if request.voice is not None and request.voice.strip():
            req_voice = request.voice.strip()
            if req_voice not in allowed_voices:
                raise HTTPException(
                    status_code=400,
                    detail={
                        "code": "INVALID_TTS_VOICE",
                        "message": f"Voice '{req_voice}' is not allowed for {lang}.",
                        "allowed_voices": sorted(allowed_voices),
                    },
                )
            selected_voice = req_voice
        else:
            selected_voice = default_voice

        normalized_text = normalize_tts_text_for_lang(request.text, lang)
        return await _synthesize_edge_tts(
            normalized_text,
            selected_voice,
            rate="-5%",
            error_code="TTS_UNAVAILABLE",
            error_msg="Indian neural speech synthesis is temporarily unavailable.",
        )

    @application.post("/api/tts/kn")
    async def tts_kannada(request: KannadaTtsRequest):
        """Kannada-only backward-compatible TTS alias."""
        _, allowed_voices = INDIAN_TTS_VOICES["kn-IN"]
        default_voice = os.environ.get("DEFAULT_KN_TTS_VOICE", "kn-IN-SapnaNeural").strip()
        if default_voice not in allowed_voices:
            default_voice = "kn-IN-SapnaNeural"
        selected_voice = request.voice if request.voice in allowed_voices else default_voice
        normalized_text = normalize_tts_text_for_lang(request.text, "kn-IN")
        return await _synthesize_edge_tts(
            normalized_text,
            selected_voice,
            rate="-6%",
            error_code="KN_TTS_UNAVAILABLE",
            error_msg=(
                "Kannada voice fallback could not synthesize audio. "
                "Install the Windows Kannada speech voice or check internet connectivity."
            ),
        )

    @application.post("/api/assistant")
    def assistant(request: AssistantRequest):
        """Grounded Tier-2 Gemini BMTC Co-Pilot with GTFS tool calls and deterministic fallback."""
        try:
            conn, _ = require_db(_resolve_db_path(application))
        except PlannerError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.to_detail()) from exc
        try:
            return run_gemini_assistant(
                conn,
                message=request.message,
                lang=request.lang,
                history=request.history,
                context=request.context,
            )
        finally:
            conn.close()

    @application.post("/api/share/create")
    def share_create(request: ShareCreateRequest):
        """Create an expiring live-journey share session stored in runtime.sqlite (never touches bmtc.sqlite)."""
        return create_shared_journey(
            _resolve_runtime_db_path(application),
            origin_name=request.origin_name,
            destination_name=request.destination_name,
            via_stops=request.via_stops,
            route_summary=request.route_summary,
            geometry=request.geometry,
            duration_minutes=request.duration_minutes,
        )

    @application.post("/api/share/{token}/update")
    def share_update(token: str, request: ShareUpdateRequest):
        """Update live coordinates / stop progress on an active non-expired shared journey."""
        payload, status_tag = update_shared_journey(
            _resolve_runtime_db_path(application),
            token,
            lat=request.lat,
            lng=request.lng,
            arc_distance_m=request.arc_distance_m,
            current_stop_name=request.current_stop_name,
            stops_remaining=request.stops_remaining,
            status=request.status,
        )
        if status_tag == "NOT_FOUND":
            raise HTTPException(
                status_code=404,
                detail={"code": "SHARE_NOT_FOUND", "message": "Shared journey not found."},
            )
        if status_tag == "EXPIRED":
            return JSONResponse(status_code=410, content={"expired": True, **(payload or {})})
        return payload

    @application.get("/api/share/{token}")
    def share_get(token: str):
        """Public read-only view of an active shared journey, or 410 {expired: true} once expired."""
        payload, status_tag = get_shared_journey(_resolve_runtime_db_path(application), token)
        if status_tag == "NOT_FOUND":
            raise HTTPException(
                status_code=404,
                detail={"code": "SHARE_NOT_FOUND", "message": "Shared journey link does not exist."},
            )
        if status_tag == "EXPIRED":
            return JSONResponse(status_code=410, content={"expired": True, **(payload or {})})
        return payload

    return application


app = create_app()
