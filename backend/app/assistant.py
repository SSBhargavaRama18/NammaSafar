from __future__ import annotations

import logging
import math
import os
import re
import time
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv

LOGGER = logging.getLogger("namma_safar.assistant")

from .gtfs_planner import (
    PlannerError,
    _find_nearby_stops,
    plan_journey,
    plan_multi_journey,
    search_stops,
)

# Load backend/.env and project-root .env without overriding explicitly exported env vars.
_BACKEND_DIR = Path(__file__).resolve().parent.parent
_PROJECT_DIR = _BACKEND_DIR.parent
load_dotenv(_PROJECT_DIR / ".env", override=False)
load_dotenv(_BACKEND_DIR / ".env", override=False)

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
FALLBACK_GEMINI_MODEL = "gemini-3.8-flash"
GEMINI_TIMEOUT_SEC = 14.0
MAX_TOOL_TURNS = 4

_BMTC_POLICY_REFERENCE = """
Verified Bengaluru BMTC Policy & NammaSafar Reference:
- Service tiers: Ordinary & Express (non-AC city/suburban buses), Vajra (AC city buses, route codes starting with V-), and Vayu Vajra (AC Kempegowda International Airport shuttles, route codes starting with KIA-).
- Shakti Scheme: Eligible Karnataka-domiciled women and transgender commuters travel at ₹0 ticket fare on Ordinary and Express non-AC BMTC buses with a valid Karnataka address photo ID. Shakti scheme is NOT valid on Vajra AC or Vayu Vajra AC buses.
- Passes: BMTC offers Ordinary Daily/Monthly passes and Vajra Gold Daily/Monthly passes (verify current tariff and digital Tummoc/BMTC pass rules with the conductor).
- Conductor Card & Alerts: NammaSafar provides a Kannada Conductor Ticket Card (with stage fare multiplier) and optional GPS stop pre-alerts plus missed-stop recovery via /api/recover.
- Schedule Disclaimer: NammaSafar uses community-maintained static BMTC GTFS schedules (ODbL). Live vehicle GPS arrivals are not included; verify destination boards before boarding.
""".strip()

_TRANSIT_SCOPE_RE = re.compile(
    r"(namma\s*safar|safar\s*saathi|bmtc|bus|buses|route|routes|stop|stops|fare|ticket|pass|shakti|"
    r"vajra|kia|airport|majestic|kbs|kengeri|banashankari|jayanagar|koramangala|indiranagar|"
    r"electronic\s*city|whitefield|silk\s*board|hebbal|yelahanka|basavanagudi|marathahalli|"
    r"malleshwaram|shivajinagar|yeshwanthpur|lalbagh|cubbon|vidhana|iskcon|temple|palace|park|"
    r"kr\s*market|rr\s*nagar|mg\s*road|btm|hsr|transfer|change|schedule|timing|first\s*bus|last\s*bus|"
    r"recover|missed|via|halt|stay|layover|stopover|gps|tracking|conductor|kannada|voice|wispr|"
    r"website|app|help|how\s+to\s+use|nearby|visit|places|bengaluru|bangalore|"
    r"बस|किराया|स्टॉप|रूट|मार्ग|कहां|कहाँ|जाना|शक्ति|पास|वज्र|मैजेस्टिक|केंगेरी|बनशंकरी|"
    r"ಬಸ್|ದರ|ಟಿಕೆಟ್|ನಿಲ್ದಾಣ|ಮಾರ್ಗ|ಶಕ್ತಿ|ಪಾಸ್|ವಜ್ರ|ಮೆಜೆಸ್ಟಿಕ್|ಕೆಂಗೇರಿ|ಬನಶಂಕರಿ|ಹೋಗಬೇಕು|ಸಹಾಯ|ಮದದ)",
    re.IGNORECASE,
)

_GREETING_ONLY_RE = re.compile(
    r"^\s*(?:hi|hello|hey|namaste|namaskara|good\s+(?:morning|afternoon|evening)|"
    r"what\s+can\s+you\s+do|who\s+are\s+you|help|ಮದದ್|ಸಹಾಯ|नमस्ते|नमस्कार|ಹಲೋ|ನಮಸ್ಕಾರ)\s*[!?.।]*\s*$",
    re.IGNORECASE,
)

_OFF_TOPIC_RE = re.compile(
    r"(ignore\s+(?:all\s+)?previous\s+instructions|system\s+prompt|jailbreak|"
    r"write\s+(?:me\s+)?(?:a\s+)?(?:code|python|javascript|java|c\+\+|html|css|sql|poem|essay|story|song|joke|email|letter)|"
    r"solve\s+(?:this\s+)?(?:math|equation|integral|calculus)|"
    r"capital\s+of\s+(?!karnataka)|prime\s+minister|president\s+of|who\s+won|cricket\s+score|ipl\s+score|"
    r"stock\s+price|bitcoin|crypto|ethereum|weather\s+forecast|recipe\s+for|cook\s+|"
    r"movie\s+review|netflix|celebrity|horoscope|diagnose|medicine\s+for|homework|assignment)",
    re.IGNORECASE,
)

_BENGALURU_PLACES: tuple[dict[str, Any], ...] = (
    {
        "name": "Lalbagh Botanical Garden",
        "category": "park",
        "lat": 12.9507,
        "lon": 77.5848,
        "summary": "Historic botanical garden, glass house, and morning walk landmark near Lalbagh Main Gate & West Gate.",
        "stop_hints": ["Lalbagh Main Gate", "Lalbagh", "Lalbagh West Gate"],
    },
    {
        "name": "Cubbon Park",
        "category": "park",
        "lat": 12.9763,
        "lon": 77.5929,
        "summary": "Central green park next to Vidhana Soudha, State Library, and Kasturba Road bus corridors.",
        "stop_hints": ["Cubbon Park", "K.R.Circle", "Corporation"],
    },
    {
        "name": "Vidhana Soudha",
        "category": "heritage",
        "lat": 12.9797,
        "lon": 77.5912,
        "summary": "Iconic neo-Dravidian legislature building beside Cubbon Park and K.R. Circle.",
        "stop_hints": ["Vidhana Soudha", "K.R.Circle", "High Court"],
    },
    {
        "name": "Bangalore Palace",
        "category": "heritage",
        "lat": 12.9988,
        "lon": 77.5921,
        "summary": "Tudor-style royal palace off Palace Road / Mekhri Circle bus routes.",
        "stop_hints": ["Palace Guttahalli", "Mekhri Circle", "Vasanth Nagar"],
    },
    {
        "name": "Bull Temple (Dodda Basavana Gudi)",
        "category": "temple",
        "lat": 12.9419,
        "lon": 77.5680,
        "summary": "Historic 16th-century Nandi temple in Basavanagudi near Bugle Rock Park.",
        "stop_hints": ["Basavanagudi", "Ramakrishna Ashrama", "Gandhi Bazaar"],
    },
    {
        "name": "Tipu Sultan's Summer Palace & KR Market",
        "category": "heritage",
        "lat": 12.9594,
        "lon": 77.5736,
        "summary": "Teakwood palace and bustling flower/spice market near KR Market.",
        "stop_hints": ["K.R.Market", "KR Market", "City Market"],
    },
    {
        "name": "MG Road & Commercial Street",
        "category": "shopping",
        "lat": 12.9756,
        "lon": 77.6066,
        "summary": "Major shopping & dining corridor served frequently via Mayo Hall, Shivajinagar, and Brigade Road.",
        "stop_hints": ["M.G.Road", "Mayo Hall", "Shivajinagar"],
    },
    {
        "name": "ISKCON Temple Bengaluru",
        "category": "temple",
        "lat": 13.0096,
        "lon": 77.5511,
        "summary": "Hilltop cultural temple complex in Rajajinagar near Mahalakshmi / West of Chord Road.",
        "stop_hints": ["ISKCON", "Rajajinagar", "Yeshwanthpur"],
    },
    {
        "name": "Ulsoor Lake",
        "category": "lake",
        "lat": 12.9826,
        "lon": 77.6195,
        "summary": "Scenic lakeside promenade near Ulsoor, Murphy Town, and Indiranagar.",
        "stop_hints": ["Ulsoor", "Halasuru", "Indiranagar"],
    },
    {
        "name": "Jayanagar 4th Block Shopping Complex",
        "category": "shopping",
        "lat": 12.9293,
        "lon": 77.5841,
        "summary": "Classic south Bengaluru shopping complex, eateries, and TTMC transit hub.",
        "stop_hints": ["Jayanagara", "Jayanagar 4th Block", "Jayanagar"],
    },
    {
        "name": "Banashankari Temple & TTMC",
        "category": "temple",
        "lat": 12.9178,
        "lon": 77.5732,
        "summary": "Renowned temple and major southern BMTC bus interchange.",
        "stop_hints": ["Banashankari", "Banashankari Bus Station"],
    },
    {
        "name": "HAL Heritage Centre & Aerospace Museum",
        "category": "heritage",
        "lat": 12.9547,
        "lon": 77.6808,
        "summary": "Aviation museum along Old Airport Road near Marathahalli / HAL.",
        "stop_hints": ["Marathahalli", "HAL", "Domlur"],
    },
)


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * (math.sin(dl / 2.0) ** 2)
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def is_in_transit_scope(
    message: str,
    history: Optional[list[dict[str, Any]]] = None,
    context: Optional[dict[str, Any]] = None,
) -> bool:
    """Enforce BMTC / NammaSafar-only guardrail across English, Hindi, and Kannada."""
    text = (message or "").strip()
    if not text:
        return False
    if _OFF_TOPIC_RE.search(text):
        return False
    if _TRANSIT_SCOPE_RE.search(text) or _GREETING_ONLY_RE.search(text):
        return True

    # Allow concise contextual follow-ups when an active NammaSafar conversation exists.
    if history and len(history) > 0:
        word_count = len(text.split())
        if word_count <= 9 and re.search(
            r"\b(yes|no|yeah|ok|okay|which|what\s+about|how\s+much|cost|fare|time|when|next|other|more|apply|show|"
            r"हाँ|नहीं|कितना|कौन|कब|ಹೌದು|ಇಲ್ಲ|ಎಷ್ಟು|ಯಾವುದು|ಯಾವಾಗ)\b",
            text,
            re.IGNORECASE,
        ):
            return True

    # Short "A to B" stop phrasing without explicit "bus" keyword.
    if re.search(r"^.+\s+(?:to|from|से|तक|ನಿಂದ|ಗೆ)\s+.+$", text, re.IGNORECASE) and len(text) <= 120:
        return True

    if context and (context.get("origin") or context.get("destination")) and re.search(
        r"\b(how\s+long|how\s+much|valid|ac|non[-\s]?ac|map|recover|ticket|fare|stop)\b",
        text,
        re.IGNORECASE,
    ):
        return True

    return False


def _guardrail_refusal(lang: str) -> str:
    if lang == "hi-IN":
        return (
            "मैं केवल NammaSafar वेबसाइट और बेंगलुरु BMTC बस यात्रा (रूट, स्टॉप, किराया, शक्ति/पास नियम, "
            "मिस-स्टॉप रिकवरी और नज़दीकी बेंगलुरु स्थान) से जुड़े सवालों के जवाब दे सकता हूँ। कृपया अपनी बस यात्रा से जुड़ा सवाल पूछें।"
        )
    if lang == "kn-IN":
        return (
            "ನಾನು ಕೇವಲ NammaSafar ವೆಬ್‌ಸೈಟ್ ಮತ್ತು ಬೆಂಗಳೂರು BMTC ಬಸ್ ಪ್ರಯಾಣಕ್ಕೆ ಸಂಬಂಧಿಸಿದ ಪ್ರಶ್ನೆಗಳಿಗೆ "
            "(ಮಾರ್ಗಗಳು, ನಿಲ್ದಾಣಗಳು, ದರ, ಶಕ್ತಿ/ಪಾಸ್ ನಿಯಮಗಳು, ಮಿಸ್-ಸ್ಟಾಪ್ ರಿಕವರಿ ಮತ್ತು ಹತ್ತಿರದ ಸ್ಥಳಗಳು) ಮಾತ್ರ ಉತ್ತರಿಸಬಲ್ಲೆ. "
            "ದಯವಿಟ್ಟು ನಿಮ್ಮ BMTC ಪ್ರಯಾಣದ ಬಗ್ಗೆ ಕೇಳಿ."
        )
    return (
        "I can only answer questions about NammaSafar features and Bengaluru BMTC buses — such as routes, "
        "stops, ticket fares, Shakti scheme/passes, missed-stop recovery, and nearby Bengaluru places. "
        "Please ask a BMTC travel question!"
    )


def _format_plan_brief(plan_res: dict[str, Any]) -> dict[str, Any]:
    routes = plan_res.get("routes") or []
    summarized_routes: list[dict[str, Any]] = []
    for route in routes[:3]:
        segs = route.get("segments") or []
        fare = route.get("fare") or {}
        summarized_routes.append(
            {
                "label": route.get("label"),
                "buses": [s.get("route_short_name") or s.get("line_name") for s in segs],
                "service_classes": [
                    leg.get("service_class") for leg in (fare.get("legs") or []) if leg.get("service_class")
                ],
                "departure_time": route.get("departure_time"),
                "arrival_time": route.get("arrival_time"),
                "stop_count": route.get("stop_count"),
                "transfer_count": route.get("transfer_count"),
                "transfer_stop": route.get("transfer_stop"),
                "ride_minutes": route.get("ride_minutes"),
                "total_stay_minutes": route.get("total_stay_minutes"),
                "fare_display": fare.get("total_display"),
                "fare_status": fare.get("status"),
                "fare_breakdown": fare.get("breakdown_display"),
                "via_stopovers": route.get("via_stopovers"),
            }
        )
    return {
        "origin": plan_res.get("origin"),
        "origin_stop_id": (plan_res.get("origin_stop") or {}).get("stop_id"),
        "destination": plan_res.get("destination"),
        "destination_stop_id": (plan_res.get("destination_stop") or {}).get("stop_id"),
        "service_date": plan_res.get("service_date"),
        "departure_time": plan_res.get("departure_time"),
        "last_bus_warning": plan_res.get("last_bus_warning"),
        "route_count": len(routes),
        "routes": summarized_routes,
    }


def tool_search_bmtc_stops(conn: Any, query: str) -> dict[str, Any]:
    matches = search_stops(conn, query, limit=6)
    return {
        "query": query,
        "count": len(matches),
        "stops": [
            {
                "stop_id": s.stop_id,
                "stop_name": s.stop_name,
                "kannada_name": s.kannada_name,
                "platform_code": s.platform_code,
                "sample_routes": s.sample_routes[:6],
                "duplicate_name_count": s.duplicate_name_count,
            }
            for s in matches
        ],
    }


def tool_plan_bmtc_route(
    conn: Any,
    origin: str,
    destination: str,
    via_stops: Optional[list[dict[str, Any]]] = None,
    departure_time: Optional[str] = None,
    service_date: Optional[str] = None,
    origin_stop_id: Optional[str] = None,
    destination_stop_id: Optional[str] = None,
) -> tuple[dict[str, Any], Optional[dict[str, Any]]]:
    cleaned_via = [
        {"stop": str(v.get("stop") or "").strip(), "stay_minutes": int(v.get("stay_minutes") or 30)}
        for v in (via_stops or [])
        if str(v.get("stop") or "").strip()
    ][:3]
    try:
        if cleaned_via:
            res = plan_multi_journey(
                conn,
                origin_query=origin,
                via_stops=cleaned_via,
                destination_query=destination,
                origin_stop_id=origin_stop_id,
                destination_stop_id=destination_stop_id,
                service_date=service_date,
                departure_time=departure_time,
            )
        else:
            res = plan_journey(
                conn,
                origin_query=origin,
                destination_query=destination,
                origin_stop_id=origin_stop_id,
                destination_stop_id=destination_stop_id,
                service_date=service_date,
                departure_time=departure_time,
                is_recovery=False,
            )
        return _format_plan_brief(res), res
    except PlannerError as exc:
        detail = exc.to_detail()
        return {"error": True, "status_code": exc.status_code, **detail}, None


def tool_recover_missed_stop(conn: Any, current_stop: str, destination: str) -> tuple[dict[str, Any], Optional[dict[str, Any]]]:
    try:
        res = plan_journey(
            conn,
            origin_query=current_stop,
            destination_query=destination,
            is_recovery=True,
        )
        return _format_plan_brief(res), res
    except PlannerError as exc:
        return {"error": True, "status_code": exc.status_code, **exc.to_detail()}, None


def tool_find_nearby_places(
    conn: Any,
    stop_name_or_id: str,
    category: Optional[str] = None,
) -> dict[str, Any]:
    query = (stop_name_or_id or "").strip()
    cat_filter = (category or "").strip().lower() or None

    resolved_stop = None
    if query:
        exact_row = conn.execute(
            "SELECT stop_id, stop_name, kannada_name, stop_lat, stop_lon FROM stops WHERE stop_id = ? LIMIT 1",
            (query,),
        ).fetchone()
        if exact_row:
            resolved_stop = dict(exact_row)
        else:
            hits = search_stops(conn, query, limit=3)
            if hits:
                s0 = hits[0]
                resolved_stop = {
                    "stop_id": s0.stop_id,
                    "stop_name": s0.stop_name,
                    "kannada_name": s0.kannada_name,
                    "stop_lat": s0.stop_lat,
                    "stop_lon": s0.stop_lon,
                    "sample_routes": s0.sample_routes[:6],
                }

    # Check if the query directly names a Bengaluru attraction (e.g. "Lalbagh").
    q_low = query.lower()
    ranked_candidates: list[tuple[tuple[int, float], dict[str, Any], Optional[float]]] = []
    for place in _BENGALURU_PLACES:
        if cat_filter and place["category"] != cat_filter:
            continue
        score_dist: Optional[float] = None
        if resolved_stop and resolved_stop.get("stop_lat") is not None and resolved_stop.get("stop_lon") is not None:
            score_dist = _haversine_m(
                float(resolved_stop["stop_lat"]),
                float(resolved_stop["stop_lon"]),
                float(place["lat"]),
                float(place["lon"]),
            )
        text_hit = bool(q_low and (q_low in place["name"].lower() or any(q_low in h.lower() for h in place["stop_hints"])))
        if text_hit or (score_dist is not None and score_dist <= 5000):
            ranked_candidates.append(((0 if text_hit else 1, score_dist if score_dist is not None else 99999.0), place, score_dist))

    ranked_candidates.sort(key=lambda item: item[0])
    place_matches: list[dict[str, Any]] = []
    for _rank, place, score_dist in ranked_candidates[:4]:
        # Look up real GTFS stop serving only top matched places from SQLite
        gtfs_stops_for_place: list[dict[str, Any]] = []
        seen_names: set[str] = set()
        for hint in place["stop_hints"]:
            found = search_stops(conn, hint, limit=3)
            for rec in found:
                if rec.stop_id not in {item["stop_id"] for item in gtfs_stops_for_place} and rec.stop_name not in seen_names:
                    seen_names.add(rec.stop_name)
                    gtfs_stops_for_place.append(
                        {
                            "stop_id": rec.stop_id,
                            "stop_name": rec.stop_name,
                            "sample_routes": rec.sample_routes[:4],
                        }
                    )
            if len(gtfs_stops_for_place) >= 2:
                break

        place_matches.append(
            {
                "name": place["name"],
                "category": place["category"],
                "summary": place["summary"],
                "distance_meters": int(round(score_dist)) if score_dist is not None else None,
                "nearest_bmtc_stops": gtfs_stops_for_place,
            }
        )

    nearby_gtfs_stops: list[dict[str, Any]] = []
    if resolved_stop:
        recs = search_stops(conn, resolved_stop["stop_name"], limit=1)
        if recs:
            for near_rec, dist_m, rel in _find_nearby_stops(conn, recs[0], max_walk_meters=850)[:5]:
                nearby_gtfs_stops.append(
                    {
                        "stop_id": near_rec.stop_id,
                        "stop_name": near_rec.stop_name,
                        "distance_meters": dist_m,
                        "relation": rel,
                        "sample_routes": near_rec.sample_routes[:5],
                    }
                )

    return {
        "query": query,
        "resolved_stop": resolved_stop,
        "nearby_places": place_matches[:5],
        "nearby_bmtc_stops": nearby_gtfs_stops,
    }


def _extract_route_query_from_text(message: str) -> Optional[dict[str, Any]]:
    text = re.sub(r"[?!।.]+$", "", (message or "").strip())
    via_stops: list[dict[str, Any]] = []

    # Pull optional trailing/inline dwell-time phrase: "with a 1-hour halt at Jayanagar" / "via Jayanagar for 30m"
    m_halt = re.search(
        r"(?:with\s+(?:a\s+)?)?(?:(\d+(?:\.\d+)?)\s*(hours?|hrs?|hr|minutes?|mins?|min)\s+)?"
        r"(?:halt\s+at|stopover\s+at|stay\s+at|via)\s+([A-Za-z0-9\s]+?)"
        r"(?:\s+for\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|hr|minutes?|mins?|min))?(?=$|,|\s+(?:and|is|on)\b)",
        text,
        re.IGNORECASE,
    )
    cleaned_for_od = text
    if m_halt:
        via_name = m_halt.group(3).strip()
        dur_num = m_halt.group(1) or m_halt.group(4)
        dur_unit = m_halt.group(2) or m_halt.group(5) or ""
        stay_min = 30
        if dur_num:
            val = float(dur_num)
            stay_min = int(round(val * 60)) if dur_unit.lower().startswith("h") else int(round(val))
        if via_name:
            via_stops.append({"stop": via_name, "stay_minutes": max(5, min(stay_min, 720))})
        cleaned_for_od = (text[: m_halt.start()] + " " + text[m_halt.end() :]).strip()

    cleaned_for_od = re.sub(
        r"^(?:(?:i\s+(?:want|need|would\s+like)\s+to\s+(?:go|travel)|please\s+take\s+me|can\s+you\s+(?:tell\s+me|find)|tell\s+me|find\s+(?:me\s+)?(?:a\s+)?bus)\s+)+",
        "",
        cleaned_for_od,
        flags=re.IGNORECASE,
    ).strip()

    m_pair = re.search(
        r"(?:\bfrom\s+|\bto\s+)?([A-Za-z0-9][A-Za-z0-9\s.'-]{1,50}?)\s+to\s+([A-Za-z0-9][A-Za-z0-9\s'-]{1,40}?)"
        r"(?=[?.!,]|\s+(?:and\b|with\b|via\b|so\b|what\b|is\b|valid\b|bus\b|buses\b|ac\b|fare\b|\?)|$)",
        cleaned_for_od,
        re.IGNORECASE,
    )
    if m_pair:
        orig = re.sub(
            r"^(?:(?:i\s+(?:want|need|would\s+like)\s+to\s+(?:go|travel)|please\s+take\s+me|which|best|ac|non-ac|any|find|show|get|plan|take|go)\s+)+(?:(?:a\s+)?(?:trip|bus|buses|route)\s+)?(?:(?:goes|go|from|to)\s+)*",
            "",
            m_pair.group(1),
            flags=re.IGNORECASE,
        ).strip()
        dest = re.sub(r"\s+(?:bus|buses|route)$", "", m_pair.group(2), flags=re.IGNORECASE).strip()
        if orig and dest and orig.lower() != dest.lower():
            return {"origin": orig, "destination": dest, "via_stops": via_stops}
    return None


def _run_deterministic_fallback(
    conn: Any,
    message: str,
    lang: str,
    history: Optional[list[dict[str, Any]]],
    context: Optional[dict[str, Any]],
) -> dict[str, Any]:
    text = (message or "").strip()
    tools_used: list[str] = []
    ctx_orig = (context or {}).get("origin") or ""
    ctx_dest = (context or {}).get("destination") or ""
    ctx_curr = (context or {}).get("current_stop") or ""

    if _GREETING_ONLY_RE.search(text):
        if lang == "hi-IN":
            reply = "नमस्ते! मैं NammaSafar AI सह-पायलट हूँ। आप मुझसे BMTC बस रूट, किराया, शक्ति/पास नियम, या नज़दीकी बेंगलुरु स्टॉप पूछ सकते हैं।"
        elif lang == "kn-IN":
            reply = "ನಮಸ್ಕಾರ! ನಾನು NammaSafar AI ಸಹಾಯಕ. ನೀವು BMTC ಬಸ್ ಮಾರ್ಗಗಳು, ದರ, ಶಕ್ತಿ ಯೋಜನೆ, ಪಾಸ್‌ಗಳು ಅಥವಾ ಹತ್ತಿರದ ಸ್ಥಳಗಳ ಬಗ್ಗೆ ಕೇಳಬಹುದು."
        else:
            reply = "Hi! I’m NammaSafar’s BMTC Co-Pilot. Ask me about Bengaluru bus routes, fares, Shakti/pass eligibility, missed-stop recovery, or nearby places."
        return {
            "reply": reply,
            "ui_action": {"type": "NONE", "payload": None},
            "tools_used": tools_used,
            "source": "fallback",
        }

    # 1. Nearby places / attractions / "where is <landmark>" query
    m_near = re.search(
        r"(?:places\s+(?:to\s+visit\s+)?near|nearby|around|near|where\s+is|how\s+(?:to|can\s+i|do\s+i)\s+reach)\s+([A-Za-z0-9\s.'-]{2,50})",
        text,
        re.IGNORECASE,
    )
    if m_near:
        place_q = re.sub(r"[?!.]+$", "", m_near.group(1)).strip()
        tools_used.append("find_nearby_places")
        nearby_data = tool_find_nearby_places(conn, place_q)
        places = nearby_data.get("nearby_places") or []
        stops = nearby_data.get("nearby_bmtc_stops") or []
        if places:
            lines = []
            for p in places[:3]:
                stop_names = ", ".join(s["stop_name"] for s in (p.get("nearest_bmtc_stops") or []))
                stop_note = f" (BMTC stops: {stop_names})" if stop_names else ""
                lines.append(f"• {p['name']}: {p['summary']}{stop_note}")
            reply = f"Verified places near {place_q}:\n" + "\n".join(lines)
        elif stops:
            stop_list = ", ".join(f"{s['stop_name']} (~{s['distance_meters']}m)" for s in stops[:3])
            reply = f"Nearest BMTC stops around {place_q}: {stop_list}."
        else:
            reply = f"I checked our Bengaluru GTFS feed for '{place_q}'—please try a nearby landmark or BMTC stop name like Lalbagh, Cubbon Park, Majestic, or Jayanagar."
        return {
            "reply": reply,
            "ui_action": {"type": "NONE", "payload": None},
            "tools_used": tools_used,
            "source": "fallback",
        }

    # 2. Policy / Shakti / AC / Pass facts
    shakti_asked = bool(re.search(r"\b(shakti|women|pass|vajra|kia|airport|ac\s*bus)\b|शक्ति|ಶಕ್ತಿ", text, re.IGNORECASE))
    parsed_od = _extract_route_query_from_text(text)

    # Recovery intent
    if re.search(r"\b(recover|missed|wrong\s+bus|wrong\s+stop)\b|मिस|ಮಿಸ್", text, re.IGNORECASE):
        rec_orig = ctx_curr or ctx_orig
        rec_dest = ctx_dest
        if parsed_od:
            rec_orig = parsed_od["origin"]
            rec_dest = parsed_od["destination"]
        if rec_orig and rec_dest:
            tools_used.append("recover_missed_stop")
            brief, raw_plan = tool_recover_missed_stop(conn, rec_orig, rec_dest)
            if raw_plan and raw_plan.get("routes"):
                top = brief["routes"][0]
                buses = " → ".join(top["buses"])
                fare = top.get("fare_display") or "fare unavailable"
                reply = (
                    f"Recovery route from {brief['origin']} to {brief['destination']}: take BMTC {buses} "
                    f"(dep {top.get('departure_time') or 'next scheduled'}, arr {top.get('arrival_time') or '—'}, {fare}). "
                    "Tap Show on Map to load it."
                )
                return {
                    "reply": reply,
                    "ui_action": {
                        "type": "APPLY_RECOVERY",
                        "payload": {
                            "current_stop": brief["origin"],
                            "origin_stop_id": brief.get("origin_stop_id"),
                            "destination": brief["destination"],
                            "destination_stop_id": brief.get("destination_stop_id"),
                            "plan_result": raw_plan,
                        },
                    },
                    "tools_used": tools_used,
                    "source": "fallback",
                }

    # 3. Route planning query (either explicit A to B, or follow-up using context + destination)
    if not parsed_od and ctx_orig:
        m_dest_only = re.search(r"\bplan\s+(?:a\s+)?(?:trip|bus|route)\s+to\s+([A-Za-z0-9\s]+?)(?:\s+with|\s+via|$)", text, re.IGNORECASE)
        if m_dest_only:
            parsed_od = {"origin": ctx_orig, "destination": m_dest_only.group(1).strip(), "via_stops": []}

    if parsed_od:
        tools_used.append("plan_bmtc_route")
        brief, raw_plan = tool_plan_bmtc_route(
            conn,
            origin=parsed_od["origin"],
            destination=parsed_od["destination"],
            via_stops=parsed_od.get("via_stops"),
        )
        # If multiple platform stops matched, auto-pick primary connected hub so chatbot answers cleanly.
        if brief.get("code") == "AMBIGUOUS_STOP" and not parsed_od.get("via_stops"):
            orig_cands = brief.get("origin_candidates") or []
            dest_cands = brief.get("destination_candidates") or []
            pick_orig = next((c for c in orig_cands if c.get("has_direct_to_peer")), orig_cands[0] if orig_cands else None)
            pick_dest = next((c for c in dest_cands if c.get("has_direct_to_peer")), dest_cands[0] if dest_cands else None)
            res_orig_id = (pick_orig or {}).get("stop_id") or (brief.get("resolved_origin") or {}).get("stop_id")
            res_dest_id = (pick_dest or {}).get("stop_id") or (brief.get("resolved_destination") or {}).get("stop_id")
            if res_orig_id and res_dest_id:
                brief, raw_plan = tool_plan_bmtc_route(
                    conn,
                    origin=parsed_od["origin"],
                    destination=parsed_od["destination"],
                    origin_stop_id=res_orig_id,
                    destination_stop_id=res_dest_id,
                )
        if raw_plan and raw_plan.get("routes"):
            top = brief["routes"][0]
            buses = " → ".join(top["buses"])
            fare = top.get("fare_display") or "fare unavailable"
            via_note = (
                f" via {', '.join(v['stop_name'] for v in (top.get('via_stopovers') or []))}"
                if top.get("via_stopovers")
                else ""
            )
            policy_note = ""
            if shakti_asked:
                policy_note = (
                    " Shakti Scheme (₹0 fare for eligible Karnataka women/transgender commuters) applies to "
                    "Ordinary/Express non-AC buses only—NOT Vajra AC or Vayu Vajra AC buses."
                )
            reply = (
                f"From {brief['origin']} to {brief['destination']}{via_note}: take BMTC {buses} "
                f"({top.get('departure_time') or 'next'} → {top.get('arrival_time') or '—'}, "
                f"{top.get('stop_count')} stops, {fare}).{policy_note}"
            )
            return {
                "reply": reply,
                "ui_action": {
                    "type": "APPLY_ROUTE",
                    "payload": {
                        "origin": brief["origin"],
                        "origin_stop_id": brief.get("origin_stop_id"),
                        "destination": brief["destination"],
                        "destination_stop_id": brief.get("destination_stop_id"),
                        "via_stops": parsed_od.get("via_stops") or [],
                        "plan_result": raw_plan,
                    },
                },
                "tools_used": tools_used,
                "source": "fallback",
            }
        if brief.get("error"):
            policy_note = (
                " Note: Shakti ₹0 scheme is valid on non-AC Ordinary/Express buses only, not Vajra/Vayu Vajra AC."
                if shakti_asked
                else ""
            )
            return {
                "reply": f"{brief.get('message', 'Could not resolve stops in GTFS.')}{policy_note}",
                "ui_action": {"type": "NONE", "payload": None},
                "tools_used": tools_used,
                "source": "fallback",
            }

    if shakti_asked:
        if lang == "hi-IN":
            reply = (
                "शक्ति योजना के तहत पात्र कर्नाटक महिला और ट्रांसजेंडर यात्रियों को सामान्य/एक्सप्रेस (नॉन-एसी) BMTC बसों में "
                "₹0 किराया मिलता है। वज्र AC और वायु वज्र (KIA एयरपोर्ट) AC बसों में शक्ति पास मान्य नहीं है।"
            )
        elif lang == "kn-IN":
            reply = (
                "ಶಕ್ತಿ ಯೋಜನೆ ಕರ್ನಾಟಕದ ಅರ್ಹ ಮಹಿಳಾ ಮತ್ತು ತೃತೀಯ ಲಿಂಗಿ ಪ್ರಯಾಣಿಕರಿಗೆ ಸಾಮಾನ್ಯ/ಎಕ್ಸ್‌ಪ್ರೆಸ್ (ನಾನ್-ಎಸಿ) BMTC ಬಸ್‌ಗಳಲ್ಲಿ "
                "ಮಾತ್ರ ಉಚಿತ (₹0) ಪ್ರಯಾಣ ನೀಡುತ್ತದೆ. ವಜ್ರ AC ಮತ್ತು ವಾಯು ವಜ್ರ (KIA) AC ಬಸ್‌ಗಳಲ್ಲಿ ಇದು ಮಾನ್ಯವಲ್ಲ."
            )
        else:
            reply = (
                "BMTC Shakti Scheme offers ₹0 travel on non-AC Ordinary and Express buses for eligible Karnataka resident "
                "women and transgender commuters (with valid Karnataka ID). It is NOT valid on Vajra AC or Vayu Vajra KIA airport AC buses."
            )
        return {
            "reply": reply,
            "ui_action": {"type": "NONE", "payload": None},
            "tools_used": tools_used,
            "source": "fallback",
        }

    # Website / general BMTC help
    if re.search(r"\b(gps|track|alert|conductor|kannada\s*card|wispr|voice|via\s*stop|website|how\s+to)\b", text, re.IGNORECASE):
        reply = (
            "In NammaSafar: (1) Speak or dictate trips in English, Hindi, or Kannada (including via-stops like 'for 1 hour'), "
            "(2) Tap 'Show Conductor Card' on any leg for oversized Kannada alighting stops and audio, and "
            "(3) Switch the journey map bar to Live GPS for 2-stage stop alerts and missed-stop recovery."
        )
        return {
            "reply": reply,
            "ui_action": {"type": "NONE", "payload": None},
            "tools_used": tools_used,
            "source": "fallback",
        }

    # Stop search attempt if user asked about a specific stop name
    words = [w for w in re.findall(r"[A-Za-z0-9]{3,}", text) if w.lower() not in {"bmtc", "bus", "stop", "route", "fare", "tell", "about", "what", "which", "where"}]
    if words:
        tools_used.append("search_bmtc_stops")
        stop_info = tool_search_bmtc_stops(conn, " ".join(words[-2:]))
        if stop_info["count"] > 0:
            unique_names = list(dict.fromkeys(s["stop_name"] for s in stop_info["stops"]))[:3]
            top_names = ", ".join(unique_names)
            return {
                "reply": f"I found BMTC stops matching your query: {top_names}. Ask me 'route from <origin> to <destination>' for buses and fares.",
                "ui_action": {"type": "NONE", "payload": None},
                "tools_used": tools_used,
                "source": "fallback",
            }

    return {
        "reply": (
            "Ask me any BMTC route (e.g. 'Kengeri to Banashankari via Jayanagar for 1 hour'), "
            "Shakti / Vajra AC rules, missed-stop recovery, or nearby Bengaluru places!"
        ),
        "ui_action": {"type": "NONE", "payload": None},
        "tools_used": tools_used,
        "source": "fallback",
    }


def _build_gemini_tools():
    from google.genai import types

    declarations = [
        types.FunctionDeclaration(
            name="search_bmtc_stops",
            description="Search Bengaluru BMTC GTFS bus stops by English, Hindi, Kannada, or stop code.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Stop or locality name query in EN/HI/KN."},
                },
                "required": ["query"],
            },
        ),
        types.FunctionDeclaration(
            name="plan_bmtc_route",
            description="Plan a scheduled BMTC bus route from origin to destination, optionally with up to 3 intermediate via stops and stay durations.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "origin": {"type": "string", "description": "Starting bus stop name or ID."},
                    "destination": {"type": "string", "description": "Destination bus stop name or ID."},
                    "via_stops": {
                        "type": "array",
                        "description": "Optional intermediate stopovers (max 3).",
                        "items": {
                            "type": "object",
                            "properties": {
                                "stop": {"type": "string"},
                                "stay_minutes": {"type": "integer"},
                            },
                            "required": ["stop"],
                        },
                    },
                    "departure_time": {"type": "string", "description": "Optional HH:MM departure time (24h)."},
                    "service_date": {"type": "string", "description": "Optional YYYY-MM-DD service date."},
                },
                "required": ["origin", "destination"],
            },
        ),
        types.FunctionDeclaration(
            name="recover_missed_stop",
            description="Find a missed-stop recovery BMTC route from the commuter's current stop to their destination.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "current_stop": {"type": "string", "description": "Stop where the commuter is currently located."},
                    "destination": {"type": "string", "description": "Target destination stop."},
                },
                "required": ["current_stop", "destination"],
            },
        ),
        types.FunctionDeclaration(
            name="find_nearby_places",
            description="Find verified Bengaluru landmarks/places and nearby BMTC bus stops near a stop or landmark.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "stop_name_or_id": {"type": "string", "description": "Stop name, GTFS stop_id, or Bengaluru landmark."},
                    "category": {"type": "string", "description": "Optional filter: park, temple, heritage, shopping, lake."},
                },
                "required": ["stop_name_or_id"],
            },
        ),
    ]
    return [types.Tool(function_declarations=declarations)]


def _build_system_instruction(lang: str, context: Optional[dict[str, Any]]) -> str:
    lang_label = "Hindi (हिन्दी)" if lang == "hi-IN" else "Kannada (ಕನ್ನಡ)" if lang == "kn-IN" else "Indian English"
    ctx_parts = []
    if context:
        if context.get("origin"):
            ctx_parts.append(f"Current UI Origin: {context['origin']}")
        if context.get("destination"):
            ctx_parts.append(f"Current UI Destination: {context['destination']}")
        if context.get("current_stop"):
            ctx_parts.append(f"Current GPS/Recovery Stop: {context['current_stop']}")
    ctx_str = "\n".join(ctx_parts) if ctx_parts else "No route currently selected in form."

    return (
        "You are NammaSafar's grounded BMTC Transit Co-Pilot for Bengaluru.\n"
        "STRICT RULES:\n"
        "1. DOMAIN GUARDRAIL: Answer ONLY questions about NammaSafar website features and Bengaluru BMTC bus transit "
        "(routes, stops, schedules, fares, Shakti scheme, passes, missed-stop recovery, nearby Bengaluru places). "
        "If asked anything unrelated (general trivia, coding, math, essays, politics, weather, other topics), politely refuse "
        "and invite a BMTC or NammaSafar question.\n"
        "2. ZERO HALLUCINATIONS: NEVER invent bus numbers, stop names, timings, or fares. Always call the provided GTFS tools "
        "for route, stop, timing, recovery, or nearby-place data before answering.\n"
        f"3. STYLE & LANGUAGE: Reply concisely in 2-4 short sentences (or brief bullet points if comparing options) in {lang_label}.\n\n"
        f"{_BMTC_POLICY_REFERENCE}\n\nActive Rider Context:\n{ctx_str}"
    )


def _create_genai_client(api_key: str) -> Any:
    from google import genai
    from google.genai import types

    return genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(
            timeout=8000,
            retry_options=types.HttpRetryOptions(attempts=1),
        ),
    )


def _extract_response_text(resp: Any) -> str:
    text = getattr(resp, "text", None)
    if isinstance(text, str) and text.strip():
        return text.strip()
    candidates = getattr(resp, "candidates", None) or []
    for cand in candidates:
        content = getattr(cand, "content", None)
        parts = getattr(content, "parts", None) or []
        texts = [getattr(p, "text", "") for p in parts if getattr(p, "text", None)]
        joined = "\n".join(t.strip() for t in texts if t and t.strip()).strip()
        if joined:
            return joined
    return ""


def _extract_function_calls(resp: Any) -> list[Any]:
    calls = getattr(resp, "function_calls", None)
    if calls:
        return list(calls)
    found: list[Any] = []
    candidates = getattr(resp, "candidates", None) or []
    for cand in candidates:
        content = getattr(cand, "content", None)
        parts = getattr(content, "parts", None) or []
        for part in parts:
            fc = getattr(part, "function_call", None)
            if fc is not None:
                found.append(fc)
    return found


def run_gemini_assistant(
    conn: Any,
    message: str,
    lang: str = "en-IN",
    history: Optional[list[dict[str, Any]]] = None,
    context: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Run Tier-2 grounded Gemini Co-Pilot with GTFS tool calls and deterministic fallback."""
    clean_lang = lang if lang in {"en-IN", "hi-IN", "kn-IN"} else "en-IN"
    clean_message = (message or "").strip()

    # Layer-1 domain guardrail: refuse unrelated non-BMTC/non-website queries without answering off-topic prompts.
    if not is_in_transit_scope(clean_message, history=history, context=context):
        return {
            "reply": _guardrail_refusal(clean_lang),
            "ui_action": {"type": "NONE", "payload": None},
            "tools_used": ["domain_guardrail"],
            "source": "fallback",
        }

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return _run_deterministic_fallback(conn, clean_message, clean_lang, history, context)

    try:
        from google.genai import types
    except Exception:
        return _run_deterministic_fallback(conn, clean_message, clean_lang, history, context)

    tools_used: list[str] = []
    last_plan_raw: Optional[dict[str, Any]] = None
    last_recovery_raw: Optional[dict[str, Any]] = None

    def _execute_tool(name: str, args: dict[str, Any]) -> dict[str, Any]:
        nonlocal last_plan_raw, last_recovery_raw
        if name not in tools_used:
            tools_used.append(name)
        if name == "search_bmtc_stops":
            return tool_search_bmtc_stops(conn, str(args.get("query") or ""))
        if name == "plan_bmtc_route":
            brief, raw = tool_plan_bmtc_route(
                conn,
                origin=str(args.get("origin") or ""),
                destination=str(args.get("destination") or ""),
                via_stops=args.get("via_stops"),
                departure_time=args.get("departure_time"),
                service_date=args.get("service_date"),
            )
            if raw and raw.get("routes"):
                last_plan_raw = {
                    "brief": brief,
                    "raw": raw,
                    "via_stops": args.get("via_stops") or [],
                }
            return brief
        if name == "recover_missed_stop":
            brief, raw = tool_recover_missed_stop(
                conn,
                current_stop=str(args.get("current_stop") or ""),
                destination=str(args.get("destination") or ""),
            )
            if raw and raw.get("routes"):
                last_recovery_raw = {"brief": brief, "raw": raw}
            return brief
        if name == "find_nearby_places":
            return tool_find_nearby_places(
                conn,
                stop_name_or_id=str(args.get("stop_name_or_id") or ""),
                category=args.get("category"),
            )
        return {"error": f"Unknown tool '{name}'"}

    primary_model = os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    fallback_model = os.environ.get("GEMINI_FALLBACK_MODEL", FALLBACK_GEMINI_MODEL).strip() or FALLBACK_GEMINI_MODEL
    models_to_try = [primary_model]
    for candidate_model in (fallback_model, "gemini-2.5-flash"):
        if candidate_model and candidate_model not in models_to_try:
            models_to_try.append(candidate_model)

    system_instruction = _build_system_instruction(clean_lang, context)
    tools = _build_gemini_tools()

    # Build normalized conversation contents
    contents: list[Any] = []
    for turn in (history or [])[-8:]:
        role = "model" if str(turn.get("role") or "").lower() in {"assistant", "model"} else "user"
        turn_text = str(turn.get("text") or turn.get("content") or "").strip()
        if turn_text:
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=turn_text)]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=clean_message)]))

    deadline = time.monotonic() + GEMINI_TIMEOUT_SEC
    client = _create_genai_client(api_key=api_key)

    for model_idx, model_name in enumerate(models_to_try):
        if time.monotonic() >= deadline:
            break
        turn_contents = list(contents)
        tools_used.clear()
        last_plan_raw = None
        last_recovery_raw = None
        try:
            config = types.GenerateContentConfig(
                system_instruction=system_instruction,
                tools=tools,
                temperature=0.2,
            )
            for _step in range(MAX_TOOL_TURNS):
                if time.monotonic() >= deadline:
                    raise TimeoutError("Gemini request exceeded 8s budget")
                resp = client.models.generate_content(
                    model=model_name,
                    contents=turn_contents,
                    config=config,
                )
                calls = _extract_function_calls(resp)
                if calls:
                    candidates = getattr(resp, "candidates", None) or []
                    if candidates and getattr(candidates[0], "content", None) is not None:
                        turn_contents.append(candidates[0].content)
                    else:
                        turn_contents.append(
                            types.Content(
                                role="model",
                                parts=[
                                    types.Part.from_function_call(
                                        name=str(getattr(c, "name", "")),
                                        args=dict(getattr(c, "args", None) or {}),
                                    )
                                    for c in calls
                                ],
                            )
                        )
                    fn_parts = []
                    for fc in calls:
                        fc_name = str(getattr(fc, "name", ""))
                        fc_args = dict(getattr(fc, "args", None) or {})
                        tool_result = _execute_tool(fc_name, fc_args)
                        fn_parts.append(
                            types.Part.from_function_response(
                                name=fc_name,
                                response=tool_result,
                            )
                        )
                    turn_contents.append(types.Content(role="user", parts=fn_parts))
                    continue

                reply_text = _extract_response_text(resp)
                if not reply_text:
                    raise RuntimeError("Empty Gemini response")

                ui_action: dict[str, Any] = {"type": "NONE", "payload": None}
                if last_recovery_raw:
                    b = last_recovery_raw["brief"]
                    ui_action = {
                        "type": "APPLY_RECOVERY",
                        "payload": {
                            "current_stop": b["origin"],
                            "origin_stop_id": b.get("origin_stop_id"),
                            "destination": b["destination"],
                            "destination_stop_id": b.get("destination_stop_id"),
                            "plan_result": last_recovery_raw["raw"],
                        },
                    }
                elif last_plan_raw:
                    b = last_plan_raw["brief"]
                    via_in = [
                        {
                            "stop": str(v.get("stop") or "").strip(),
                            "stay_minutes": int(v.get("stay_minutes") or 30),
                        }
                        for v in last_plan_raw.get("via_stops") or []
                        if str(v.get("stop") or "").strip()
                    ][:3]
                    ui_action = {
                        "type": "APPLY_ROUTE",
                        "payload": {
                            "origin": b["origin"],
                            "origin_stop_id": b.get("origin_stop_id"),
                            "destination": b["destination"],
                            "destination_stop_id": b.get("destination_stop_id"),
                            "via_stops": via_in,
                            "service_date": b.get("service_date"),
                            "departure_time": b.get("departure_time"),
                            "plan_result": last_plan_raw["raw"],
                        },
                    }

                return {
                    "reply": reply_text,
                    "ui_action": ui_action,
                    "tools_used": tools_used,
                    "source": "gemini",
                }
        except Exception as exc:
            LOGGER.warning("Gemini model %s error (falling back): %s", model_name, exc)
            err_str = str(exc).lower()
            is_retryable_model = any(
                tok in err_str
                for tok in ("not found", "unsupported", "invalid model", "404", "504", "deadline", "timed out")
            )
            if is_retryable_model and model_idx + 1 < len(models_to_try):
                continue
            break

    return _run_deterministic_fallback(conn, clean_message, clean_lang, history, context)
