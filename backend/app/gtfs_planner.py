from __future__ import annotations

from bisect import bisect_left
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from difflib import SequenceMatcher
import math
from pathlib import Path
from typing import Any, Optional
from zoneinfo import ZoneInfo

from app.gtfs_common import (
    DEFAULT_DB_PATH,
    DEFAULT_TIMEZONE,
    SOURCE_LICENCE,
    SOURCE_README_URL,
    compact_text,
    expand_query_variants,
    format_inr,
    format_iso_date,
    normalize_text,
    open_sqlite,
    paise_to_rupees_decimal,
    parse_service_date,
)


class PlannerError(Exception):
    """Domain error with HTTP status code and structured detail payload."""

    def __init__(self, status_code: int, code: str, message: str, extra: Optional[dict[str, Any]] = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra or {}

    def to_detail(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"code": self.code, "message": self.message}
        payload.update(self.extra)
        return payload


@dataclass(frozen=True)
class StopRecord:
    stop_id: str
    stop_name: str
    kannada_name: Optional[str]
    stop_code: Optional[str]
    stop_desc: Optional[str]
    platform_code: Optional[str]
    parent_station: Optional[str]
    location_type: str
    stop_lat: Optional[float]
    stop_lon: Optional[float]
    trip_count: int
    route_count: int
    sample_routes: list[str]
    sample_headsigns: list[str]
    duplicate_name_count: int = 1

    def to_dict(self) -> dict[str, Any]:
        return {
            "stop_id": self.stop_id,
            "display_name": self.stop_name,
            "stop_name": self.stop_name,
            "kannada_name": self.kannada_name,
            "stop_code": self.stop_code,
            "stop_desc": self.stop_desc,
            "platform_code": self.platform_code,
            "parent_station": self.parent_station,
            "stop_lat": self.stop_lat,
            "stop_lon": self.stop_lon,
            "trip_count": self.trip_count,
            "route_count": self.route_count,
            "sample_routes": self.sample_routes,
            "sample_headsigns": self.sample_headsigns,
            "duplicate_name_count": self.duplicate_name_count,
        }


def _split_preview(value: Optional[str]) -> list[str]:
    if not value:
        return []
    return [item.strip() for item in value.split(",") if item.strip()]


def _row_to_stop_record(row: Any, duplicate_name_count: int = 1) -> StopRecord:
    return StopRecord(
        stop_id=row["stop_id"],
        stop_name=row["stop_name"],
        kannada_name=row["kannada_name"] or None,
        stop_code=row["stop_code"] or None,
        stop_desc=row["stop_desc"] or None,
        platform_code=row["platform_code"] or None,
        parent_station=row["parent_station"] or None,
        location_type=row["location_type"] or "",
        stop_lat=row["stop_lat"],
        stop_lon=row["stop_lon"],
        trip_count=int(row["trip_count"] or 0),
        route_count=int(row["route_count"] or 0),
        sample_routes=_split_preview(row["sample_routes"]),
        sample_headsigns=_split_preview(row["sample_headsigns"]),
        duplicate_name_count=duplicate_name_count,
    )


def get_gtfs_health(db_path: Path = DEFAULT_DB_PATH) -> dict[str, Any]:
    """Return GTFS readiness, metadata, counts, and attribution without raising when DB is missing."""
    if not db_path.exists():
        return {
            "status": "setup_required",
            "mode": "unconfigured",
            "gtfs_ready": False,
            "message": "BMTC GTFS database has not been imported yet. Run the importer documented in README.md.",
            "data_notice": "GTFS database not found. Import the Bengaluru BMTC feed before planning journeys.",
        }
    try:
        conn = open_sqlite(db_path, read_only=True)
    except Exception as exc:
        return {
            "status": "setup_required",
            "mode": "unconfigured",
            "gtfs_ready": False,
            "message": f"GTFS database could not be opened: {exc}",
            "data_notice": "GTFS database is unavailable. Re-run the importer to rebuild it.",
        }

    try:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        required = {"metadata", "agency", "routes", "stops", "trips", "stop_times"}
        if not required.issubset(tables):
            return {
                "status": "setup_required",
                "mode": "unconfigured",
                "gtfs_ready": False,
                "message": "GTFS database schema is incomplete. Re-run the GTFS importer.",
                "data_notice": "GTFS database is incomplete. Re-run the importer to rebuild it.",
            }

        meta = {row["key"]: row["value"] for row in conn.execute("SELECT key, value FROM metadata")}
        agencies = [dict(row) for row in conn.execute("SELECT agency_id, agency_name, agency_url, agency_timezone, agency_lang FROM agency")]
        attributions = [
            dict(row)
            for row in conn.execute(
                "SELECT attribution_id, organization_name, is_producer, is_operator, is_authority, attribution_url FROM attributions"
            )
        ] if "attributions" in tables else []
        feed_info = [dict(row) for row in conn.execute("SELECT * FROM feed_info")] if "feed_info" in tables else []

        service_start = format_iso_date(meta.get("service_start_date"))
        service_end = format_iso_date(meta.get("service_end_date"))
        fare_ready = False
        fare_attr_count = int(meta.get("fare_attribute_count", 0))
        fare_rule_count = int(meta.get("fare_rule_count", 0))
        if "fare_attributes" in tables and "fare_rules" in tables:
            if fare_attr_count == 0:
                fare_attr_count = int(conn.execute("SELECT COUNT(*) FROM fare_attributes").fetchone()[0])
            if fare_rule_count == 0:
                fare_rule_count = int(conn.execute("SELECT COUNT(*) FROM fare_rules").fetchone()[0])
            fare_ready = fare_attr_count > 0 and fare_rule_count > 0

        return {
            "status": "ok",
            "mode": "gtfs",
            "gtfs_ready": True,
            "fare_ready": fare_ready,
            "agency": agencies[0]["agency_name"] if agencies else "BMTC",
            "agency_timezone": meta.get("agency_timezone", DEFAULT_TIMEZONE),
            "counts": {
                "routes": int(meta.get("route_count", 0)),
                "stops": int(meta.get("stop_count", 0)),
                "boardable_stops": int(meta.get("boardable_stop_count", 0)),
                "trips": int(meta.get("trip_count", 0)),
                "patterns": int(meta.get("pattern_count", 0)),
                "stop_times": int(meta.get("stop_time_count", 0)),
                "fare_attributes": fare_attr_count,
                "fare_rules": fare_rule_count,
            },
            "service_date_range": {
                "start_date": service_start,
                "end_date": service_end,
                "feed_start_date": format_iso_date(meta.get("feed_start_date")),
                "feed_end_date": format_iso_date(meta.get("feed_end_date")),
            },
            "imported_at": meta.get("imported_at"),
            "zip_sha256": meta.get("zip_sha256"),
            "source_url": meta.get("source_url"),
            "source_readme_url": meta.get("source_readme_url", SOURCE_README_URL),
            "licence": meta.get("licence", SOURCE_LICENCE),
            "attributions": attributions,
            "feed_info": feed_info,
            "data_notice": (
                "Community-maintained static BMTC GTFS schedule data (ODbL, via reclaimchennai/India_GTFS & Vonter/bmtc-gtfs). "
                "SafarSaathi is independent and not affiliated with BMTC; schedules do not include live vehicle locations."
            ),
        }
    finally:
        conn.close()


def require_db(db_path: Path = DEFAULT_DB_PATH):
    health = get_gtfs_health(db_path)
    if not health.get("gtfs_ready"):
        raise PlannerError(
            status_code=503,
            code="GTFS_NOT_READY",
            message=health.get("message", "GTFS database is not ready."),
        )
    return open_sqlite(db_path, read_only=True), health


def _attach_duplicate_counts(conn: Any, rows: list[Any]) -> list[StopRecord]:
    if not rows:
        return []
    names = list({r["stop_name"] for r in rows})
    placeholders = ",".join("?" for _ in names)
    counts: dict[str, int] = {}
    for crow in conn.execute(
        f"SELECT stop_name, COUNT(*) AS cnt FROM stops WHERE trip_count > 0 AND location_type != '1' AND stop_name IN ({placeholders}) GROUP BY stop_name",
        names,
    ):
        counts[crow["stop_name"]] = int(crow["cnt"])
    return [_row_to_stop_record(r, duplicate_name_count=counts.get(r["stop_name"], 1)) for r in rows]


def list_locations(conn: Any, limit: int = 25000) -> list[str]:
    """Return sorted distinct boardable stop names for backward-compatible /api/locations."""
    rows = conn.execute(
        """
        SELECT DISTINCT stop_name
        FROM stops
        WHERE trip_count > 0 AND COALESCE(location_type, '') != '1'
        ORDER BY stop_name ASC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()
    return [r[0] for r in rows]


_GENERIC_AREA_TOKENS = frozenset(
    {
        "nagar",
        "nagara",
        "pur",
        "pura",
        "halli",
        "palya",
        "palaya",
        "layout",
        "stage",
        "phase",
        "block",
        "bus",
        "station",
        "stand",
        "stop",
        "road",
    }
)


def _distinctive_tokens(norm_text: str) -> list[str]:
    return [tok for tok in norm_text.split() if tok and tok not in _GENERIC_AREA_TOKENS]


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * radius * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _fuzzy_match_distinctive_stop_norms(
    variants: list[str],
    norm_to_ids: dict[str, list[str]],
    threshold: float = 0.74,
) -> list[str]:
    """Match stop names only when distinctive tokens genuinely align, preventing wrong '*Nagar' swaps."""
    variant_cores: list[tuple[str, list[str]]] = []
    for v in variants:
        dtoks = _distinctive_tokens(v)
        if dtoks:
            variant_cores.append((" ".join(dtoks), dtoks))
    if not variant_cores:
        return []

    stop_cores: dict[str, tuple[str, list[str]]] = {}
    for s_norm in norm_to_ids:
        s_dtoks = _distinctive_tokens(s_norm)
        if s_dtoks:
            stop_cores[s_norm] = (" ".join(s_dtoks), s_dtoks)

    scored: list[tuple[float, str]] = []
    for s_norm, (s_core, s_dtoks) in stop_cores.items():
        best_ratio = 0.0
        for q_core, q_dtoks in variant_cores:
            # Very short abbreviations (e.g. 'rr', 'kr', 'mg') must match as whole tokens, never fuzzy edits.
            if all(len(t) <= 2 for t in q_dtoks):
                if all(qt in s_dtoks for qt in q_dtoks):
                    best_ratio = max(best_ratio, 0.98)
                continue
            full_core_ratio = SequenceMatcher(None, q_core, s_core).ratio()
            # Also check best matching token sequence so "dwaraka" matches "dwaraka nagara" cleanly.
            token_ratios: list[float] = []
            for qt in q_dtoks:
                best_tok = max((SequenceMatcher(None, qt, st).ratio() for st in s_dtoks), default=0.0)
                token_ratios.append(best_tok)
            min_tok_ratio = min(token_ratios) if token_ratios else 0.0
            if min_tok_ratio >= threshold and full_core_ratio >= threshold - 0.12:
                best_ratio = max(best_ratio, (full_core_ratio + min_tok_ratio) / 2.0)
            elif full_core_ratio >= threshold:
                best_ratio = max(best_ratio, full_core_ratio)
        if best_ratio >= threshold:
            scored.append((best_ratio, s_norm))

    scored.sort(key=lambda item: (-item[0], item[1]))
    return [item[1] for item in scored[:12]]


def search_stops(conn: Any, query: str, limit: int = 10) -> list[StopRecord]:
    """Search boardable GTFS stops using aliases, spelling variations, translations, and safe fuzzy fallback."""
    bounded_limit = max(1, min(limit, 25))
    raw = (query or "").strip()
    if not raw:
        rows = conn.execute(
            """
            SELECT * FROM stops
            WHERE trip_count > 0 AND COALESCE(location_type, '') != '1'
            ORDER BY trip_count DESC, stop_name ASC
            LIMIT ?
            """,
            (bounded_limit,),
        ).fetchall()
        return _attach_duplicate_counts(conn, rows)

    variants = expand_query_variants(raw)
    if not variants:
        return []
    compact_variants = [v.replace(" ", "") for v in variants if v.replace(" ", "")]
    primary_variant = variants[0]
    raw_norm = normalize_text(raw)

    # Fetch exact stop_id/stop_code/name/translation candidates plus LIKE matches bounded cleanly.
    like_clauses: list[str] = ["s.stop_id = ?", "s.stop_code = ?"]
    params: list[Any] = [raw, raw]
    for v in variants:
        like_clauses.append("s.stop_name_norm LIKE ?")
        params.append(f"%{v}%")
        like_clauses.append("s.kannada_name_norm LIKE ?")
        params.append(f"%{v}%")
    for cv in compact_variants:
        like_clauses.append("s.stop_name_compact LIKE ?")
        params.append(f"%{cv}%")

    like_clauses.append(
        """
        EXISTS (
            SELECT 1 FROM translations t
            WHERE t.table_name = 'stops'
              AND t.field_name = 'stop_name'
              AND t.record_id = s.stop_id
              AND t.translation_norm LIKE ?
        )
        """
    )
    params.append(f"%{raw_norm}%")

    sql = f"""
        SELECT s.*
        FROM stops s
        WHERE s.trip_count > 0
          AND COALESCE(s.location_type, '') != '1'
          AND ({' OR '.join(like_clauses)})
        ORDER BY s.trip_count DESC, LENGTH(s.stop_name) ASC
        LIMIT 120
    """
    candidates = conn.execute(sql, params).fetchall()

    # Translation lookup for stops matched via translations table.
    cand_ids = [r["stop_id"] for r in candidates]
    translations_by_stop: dict[str, list[str]] = defaultdict(list)
    if cand_ids:
        placeholders = ",".join("?" for _ in cand_ids)
        for trow in conn.execute(
            f"""
            SELECT record_id, translation_norm
            FROM translations
            WHERE table_name = 'stops' AND field_name = 'stop_name' AND record_id IN ({placeholders})
            """,
            cand_ids,
        ):
            translations_by_stop[trow["record_id"]].append(trow["translation_norm"])

    # Safe fuzzy fallback when LIKE produced zero candidates (never matching only on generic "Nagar").
    if not candidates:
        all_rows = conn.execute(
            """
            SELECT stop_id, stop_name_norm, kannada_name_norm
            FROM stops
            WHERE trip_count > 0 AND COALESCE(location_type, '') != '1'
            """
        ).fetchall()
        norm_to_ids: dict[str, list[str]] = defaultdict(list)
        for r in all_rows:
            if r["stop_name_norm"]:
                norm_to_ids[r["stop_name_norm"]].append(r["stop_id"])
            if r["kannada_name_norm"]:
                norm_to_ids[r["kannada_name_norm"]].append(r["stop_id"])
        close_norms = _fuzzy_match_distinctive_stop_norms(variants, norm_to_ids)
        matched_ids: list[str] = []
        for cn in close_norms:
            for sid in norm_to_ids[cn]:
                if sid not in matched_ids:
                    matched_ids.append(sid)
        if matched_ids:
            placeholders = ",".join("?" for _ in matched_ids[:40])
            candidates = conn.execute(
                f"SELECT * FROM stops WHERE stop_id IN ({placeholders}) ORDER BY trip_count DESC",
                matched_ids[:40],
            ).fetchall()

    variant_distinctive = [set(_distinctive_tokens(v)) for v in variants if _distinctive_tokens(v)]

    def score_row(row: Any) -> tuple[int, int, int, int, str, str]:
        sid = row["stop_id"]
        scode = row["stop_code"] or ""
        snorm = row["stop_name_norm"] or ""
        scompact = row["stop_name_compact"] or ""
        knorm = row["kannada_name_norm"] or ""
        t_norms = translations_by_stop.get(sid, [])
        stop_toks = set(snorm.split())

        if sid == raw or (scode and scode == raw):
            tier = 0
        elif snorm == primary_variant or knorm == raw_norm or raw_norm in t_norms:
            tier = 1
        elif snorm in variants or scompact in compact_variants or any(v in t_norms for v in variants):
            tier = 2
        elif any(snorm.startswith(v) or scompact.startswith(cv) for v, cv in zip(variants, compact_variants)):
            tier = 3
        elif any(dt.issubset(stop_toks) for dt in variant_distinctive):
            tier = 3
        elif any(f" {v}" in f" {snorm}" for v in variants):
            tier = 4
        else:
            tier = 5

        distinctive_hits = max(
            (len(dt & stop_toks) for dt in variant_distinctive),
            default=0,
        )
        return (tier, -distinctive_hits, -int(row["trip_count"] or 0), len(row["stop_name"]), row["stop_name"], sid)

    ranked = sorted(candidates, key=score_row)[:bounded_limit]
    return _attach_duplicate_counts(conn, ranked)


def resolve_stop_input(
    conn: Any,
    query: Optional[str],
    stop_id: Optional[str],
    role_label: str,
) -> tuple[Optional[StopRecord], list[StopRecord]]:
    """
    Resolve a stop_id or free-text stop query using shared stop-resolution logic.
    Returns (resolved_stop, ambiguous_candidates).
    """
    if stop_id:
        row = conn.execute("SELECT * FROM stops WHERE stop_id = ?", (stop_id.strip(),)).fetchone()
        if not row:
            raise PlannerError(
                status_code=404,
                code="STOP_NOT_FOUND",
                message=f"Could not find {role_label} stop ID '{stop_id}'.",
            )
        if row["location_type"] == "1" or int(row["trip_count"] or 0) == 0:
            raise PlannerError(
                status_code=400,
                code="UNSERVICED_STOP",
                message=f"'{row['stop_name']}' ({stop_id}) is a station container or has no scheduled bus departures in this feed.",
            )
        return _attach_duplicate_counts(conn, [row])[0], []

    text = (query or "").strip()
    if not text:
        raise PlannerError(status_code=400, code="MISSING_STOP", message=f"Please enter a {role_label} stop.")

    candidates = search_stops(conn, text, limit=15)
    if not candidates:
        raise PlannerError(
            status_code=404,
            code="STOP_NOT_FOUND",
            message=f"I couldn't match '{text}' to a BMTC stop in the imported feed.",
            extra={"role": role_label, "query": text},
        )

    variants = expand_query_variants(text)
    compact_variants = [v.replace(" ", "") for v in variants]
    raw_norm = normalize_text(text)

    # Check translations for exact translation matches among candidates.
    cand_ids = [c.stop_id for c in candidates]
    placeholders = ",".join("?" for _ in cand_ids)
    exact_trans_ids: set[str] = set()
    for trow in conn.execute(
        f"""
        SELECT record_id, translation_norm
        FROM translations
        WHERE table_name = 'stops' AND field_name = 'stop_name' AND record_id IN ({placeholders})
        """,
        cand_ids,
    ):
        if trow["translation_norm"] == raw_norm or trow["translation_norm"] in variants:
            exact_trans_ids.add(trow["record_id"])

    exact_matches = [
        c
        for c in candidates
        if c.stop_id == text
        or (c.stop_code and c.stop_code == text)
        or normalize_text(c.stop_name) in variants
        or compact_text(c.stop_name) in compact_variants
        or (c.kannada_name and normalize_text(c.kannada_name) == raw_norm)
        or c.stop_id in exact_trans_ids
    ]

    if len(exact_matches) == 1:
        return exact_matches[0], []
    if len(exact_matches) > 1:
        return None, exact_matches[:10]

    if len(candidates) == 1:
        return candidates[0], []
    return None, candidates[:10]


def _current_utc_now() -> datetime:
    """Return current UTC datetime (extracted for deterministic clock testing)."""
    return datetime.now(timezone.utc)


def resolve_active_services(conn: Any, requested_date: Optional[str]) -> tuple[str, str, set[str]]:
    """Resolve active GTFS service_ids for requested_date (or current date in agency timezone)."""
    meta = {row["key"]: row["value"] for row in conn.execute("SELECT key, value FROM metadata")}
    agency_tz = meta.get("agency_timezone") or DEFAULT_TIMEZONE
    service_start = meta.get("service_start_date") or ""
    service_end = meta.get("service_end_date") or ""

    if requested_date and requested_date.strip():
        try:
            target_yyyymmdd = parse_service_date(requested_date)
        except ValueError as exc:
            raise PlannerError(status_code=400, code="INVALID_DATE", message=str(exc)) from exc
    else:
        target_yyyymmdd = _current_utc_now().astimezone(ZoneInfo(agency_tz)).strftime("%Y%m%d")

    iso_target = format_iso_date(target_yyyymmdd) or target_yyyymmdd
    iso_start = format_iso_date(service_start)
    iso_end = format_iso_date(service_end)

    if service_start and service_end and (target_yyyymmdd < service_start or target_yyyymmdd > service_end):
        raise PlannerError(
            status_code=404,
            code="DATE_OUT_OF_RANGE",
            message=(
                f"No schedule is available for {iso_target}. "
                f"This GTFS feed covers {iso_start} to {iso_end}."
            ),
            extra={
                "service_date": iso_target,
                "feed_start_date": iso_start,
                "feed_end_date": iso_end,
            },
        )

    weekday_cols = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    weekday_idx = datetime.strptime(target_yyyymmdd, "%Y%m%d").weekday()
    weekday_col = weekday_cols[weekday_idx]

    active_services: set[str] = set()
    for row in conn.execute(
        f"SELECT service_id FROM calendar WHERE start_date <= ? AND end_date >= ? AND {weekday_col} = 1",
        (target_yyyymmdd, target_yyyymmdd),
    ):
        active_services.add(row["service_id"])

    for row in conn.execute(
        "SELECT service_id, exception_type FROM calendar_dates WHERE date = ?",
        (target_yyyymmdd,),
    ):
        if int(row["exception_type"]) == 1:
            active_services.add(row["service_id"])
        elif int(row["exception_type"]) == 2:
            active_services.discard(row["service_id"])

    if not active_services:
        raise PlannerError(
            status_code=404,
            code="NO_ACTIVE_SERVICE",
            message=f"No scheduled bus service operates on {iso_target} in this GTFS feed.",
            extra={
                "service_date": iso_target,
                "feed_start_date": iso_start,
                "feed_end_date": iso_end,
            },
        )

    return target_yyyymmdd, iso_target, active_services


def _load_stop_dict(conn: Any, stop_ids: set[str]) -> dict[str, dict[str, Any]]:
    if not stop_ids:
        return {}
    id_list = list(stop_ids)
    result: dict[str, dict[str, Any]] = {}
    for start in range(0, len(id_list), 500):
        chunk = id_list[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for r in conn.execute(
            f"SELECT stop_id, stop_name, stop_code, stop_lat, stop_lon, zone_id, kannada_name FROM stops WHERE stop_id IN ({placeholders})",
            chunk,
        ):
            result[r["stop_id"]] = {
                "stop_id": r["stop_id"],
                "stop_name": r["stop_name"],
                "stop_code": r["stop_code"] or None,
                "stop_lat": r["stop_lat"],
                "stop_lon": r["stop_lon"],
                "zone_id": r["zone_id"] or "",
                "kannada_name": r["kannada_name"] or None,
            }
    return result


def _load_pattern_sequences(conn: Any, pattern_ids: list[int]) -> dict[int, list[tuple[int, str, int, int]]]:
    if not pattern_ids:
        return {}
    sequences: dict[int, list[tuple[int, str, int, int]]] = defaultdict(list)
    for start in range(0, len(pattern_ids), 500):
        chunk = pattern_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for row in conn.execute(
            f"""
            SELECT pattern_id, stop_sequence, stop_id, pickup_type, drop_off_type
            FROM pattern_stops
            WHERE pattern_id IN ({placeholders})
            ORDER BY pattern_id, stop_sequence
            """,
            chunk,
        ):
            sequences[int(row["pattern_id"])].append(
                (int(row["stop_sequence"]), row["stop_id"], int(row["pickup_type"]), int(row["drop_off_type"]))
            )
    return sequences


def _fetch_leg_trips(
    conn: Any,
    pattern_id: int,
    board_seq: int,
    alight_seq: int,
    active_services: set[str],
) -> list[tuple[str, int, str, int, str]]:
    """Return active trips sorted by departure time at board_seq: (trip_id, dep_sec, dep_time, arr_sec, arr_time)."""
    svc_list = sorted(active_services)
    placeholders = ",".join("?" for _ in svc_list)
    rows = conn.execute(
        f"""
        SELECT
            t.trip_id,
            st_b.departure_sec,
            st_b.departure_time,
            st_a.arrival_sec,
            st_a.arrival_time
        FROM trips t
        JOIN stop_times st_b ON st_b.trip_id = t.trip_id AND st_b.stop_sequence = ?
        JOIN stop_times st_a ON st_a.trip_id = t.trip_id AND st_a.stop_sequence = ?
        WHERE t.pattern_id = ?
          AND t.service_id IN ({placeholders})
          AND st_b.departure_sec IS NOT NULL
          AND st_a.arrival_sec IS NOT NULL
          AND st_b.pickup_type != 1
          AND st_a.drop_off_type != 1
        ORDER BY st_b.departure_sec ASC, t.trip_id ASC
        """,
        [board_seq, alight_seq, pattern_id, *svc_list],
    ).fetchall()
    return [
        (r["trip_id"], int(r["departure_sec"]), r["departure_time"], int(r["arrival_sec"]), r["arrival_time"])
        for r in rows
    ]


def _format_bus_number(route_short: str, route_long: str, route_id: str) -> str:
    return (route_short or "").strip() or (route_long or "").strip() or route_id


def _classify_service_class(route_desc: Optional[str], route_short_name: Optional[str]) -> tuple[str, str]:
    """Identify BMTC/GTFS service tier from route metadata without guessing."""
    desc = (route_desc or "").strip().lower()
    short = (route_short_name or "").strip().upper()
    if "vayu vajra" in desc or short.startswith("KIA"):
        return "vayu_vajra", "Vayu Vajra (AC Airport)"
    if "vajra vistara" in desc:
        return "vajra_vistara", "Vajra Vistara (AC)"
    if "vajra" in desc or short.startswith("V-"):
        return "vajra", "Vajra (AC)"
    if "express vistara" in desc:
        return "express_vistara", "Express Vistara"
    if "divya darshana" in desc:
        return "divya_darshana", "Divya Darshana"
    if "ordinary express" in desc:
        return "ordinary_express", "Ordinary Express"
    if "ordinary" in desc:
        return "ordinary", "Ordinary"
    if "express" in desc or "vistara" in desc:
        return "express", "Express"
    if "ac" in desc.split() or short.startswith("AC-"):
        return "ac", "AC"
    return "unknown", "Standard"


def _is_premium_service_class(service_class: str) -> bool:
    return service_class in {"vayu_vajra", "vajra", "vajra_vistara", "express_vistara", "divya_darshana", "ac", "express"}


def _has_fare_tables(conn: Any) -> bool:
    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    return "fare_attributes" in tables and "fare_rules" in tables


def _fare_id_bound_classes(conn: Any, fare_id: str) -> set[str]:
    rows = conn.execute(
        """
        SELECT DISTINCT r.route_desc, r.route_short_name
        FROM fare_rules fr
        JOIN routes r ON r.route_id = fr.route_id
        WHERE fr.fare_id = ? AND fr.route_id != ''
        LIMIT 50
        """,
        (fare_id,),
    ).fetchall()
    return {_classify_service_class(r["route_desc"], r["route_short_name"])[0] for r in rows}


def _is_generic_rule_allowed(conn: Any, fare_id: str, service_class: str) -> bool:
    """Prevent route-less (route_id='') ordinary fare rules from leaking onto premium/airport/AC routes."""
    bound_classes = _fare_id_bound_classes(conn, fare_id)
    if bound_classes:
        if service_class == "unknown":
            return False
        if _is_premium_service_class(service_class):
            return service_class in bound_classes
        return not all(_is_premium_service_class(c) for c in bound_classes) and (
            service_class in bound_classes or "ordinary" in bound_classes
        )
    # Pure route-less rule with no route-bound usage anywhere: still do not apply to premium/AC/airport routes.
    return not _is_premium_service_class(service_class)


def _match_leg_fare(
    conn: Any,
    route_id: str,
    bus_number: str,
    route_desc: Optional[str],
    leg_stop_ids: list[str],
    stop_info: dict[str, dict[str, Any]],
    leg_index: int,
    fare_tables_available: bool,
) -> dict[str, Any]:
    service_class, service_class_label = _classify_service_class(route_desc, bus_number)
    boarding = stop_info[leg_stop_ids[0]]
    alighting = stop_info[leg_stop_ids[-1]]

    def unavailable(reason: str) -> dict[str, Any]:
        return {
            "leg_index": leg_index,
            "route_id": route_id,
            "bus_number": bus_number,
            "service_class": service_class_label,
            "service_class_key": service_class,
            "boarding_stop": boarding["stop_name"],
            "alighting_stop": alighting["stop_name"],
            "status": "unavailable",
            "amount_paise": None,
            "amount_rupees": None,
            "amount_display": None,
            "currency": "INR",
            "fare_id": None,
            "transfers_allowed": None,
            "transfer_duration": None,
            "source": None,
            "reason": reason,
        }

    if not fare_tables_available:
        return unavailable("GTFS fare tables are not imported; re-run the GTFS importer to load fares.")

    origin_zone = boarding.get("zone_id") or ""
    dest_zone = alighting.get("zone_id") or ""
    traversed_zones = [stop_info[sid].get("zone_id") or "" for sid in leg_stop_ids]

    origin_candidates = [origin_zone, ""] if origin_zone else [""]
    dest_candidates = [dest_zone, ""] if dest_zone else [""]
    o_ph = ",".join("?" for _ in origin_candidates)
    d_ph = ",".join("?" for _ in dest_candidates)

    rows = conn.execute(
        f"""
        SELECT
            fr.fare_id, fr.route_id, fr.origin_id, fr.destination_id, fr.contains_id,
            fa.price_paise, fa.currency_type, fa.transfers, fa.transfer_duration
        FROM fare_rules fr
        JOIN fare_attributes fa ON fa.fare_id = fr.fare_id
        WHERE fr.route_id IN (?, '')
          AND fr.origin_id IN ({o_ph})
          AND fr.destination_id IN ({d_ph})
        """,
        [route_id, *origin_candidates, *dest_candidates],
    ).fetchall()

    if not rows:
        has_route_rules = conn.execute("SELECT 1 FROM fare_rules WHERE route_id = ? LIMIT 1", (route_id,)).fetchone()
        if not has_route_rules:
            return unavailable("Route is not present in GTFS fare_rules.txt and BMTC fare stages are unavailable.")
        return unavailable("No GTFS fare rule matched this boarding and alighting zone pair.")

    grouped: dict[tuple[str, str, str, str], list[Any]] = defaultdict(list)
    for row in rows:
        grouped[(row["fare_id"], row["route_id"], row["origin_id"], row["destination_id"])].append(row)

    matched: list[tuple[tuple[int, int, int, int, int, str], Any, bool]] = []
    for (fare_id, rule_route_id, orig_id, dest_id), group_rows in grouped.items():
        contains_vals = {r["contains_id"] for r in group_rows if r["contains_id"]}
        has_unrestricted = any(not r["contains_id"] for r in group_rows)
        if contains_vals and not has_unrestricted:
            if any(not z for z in traversed_zones) or not set(traversed_zones).issubset(contains_vals):
                continue

        if rule_route_id == "" and not _is_generic_rule_allowed(conn, fare_id, service_class):
            continue

        sample = group_rows[0]
        specificity = (
            1 if rule_route_id == route_id else 0,
            1 if orig_id else 0,
            1 if dest_id else 0,
            1 if (contains_vals and not has_unrestricted) else 0,
            -int(sample["price_paise"]),
            fare_id,
        )
        # Sort by highest specificity, then lowest price_paise, then fare_id.
        sort_key = (-specificity[0], -specificity[1], -specificity[2], -specificity[3], int(sample["price_paise"]), fare_id)
        matched.append((sort_key, sample, rule_route_id == route_id))

    if not matched:
        return unavailable("No eligible GTFS fare rule matched this service class and zones travelled.")

    matched.sort(key=lambda item: item[0])
    chosen = matched[0][1]
    paise = int(chosen["price_paise"])
    rupees_dec = paise_to_rupees_decimal(paise)
    return {
        "leg_index": leg_index,
        "route_id": route_id,
        "bus_number": bus_number,
        "service_class": service_class_label,
        "service_class_key": service_class,
        "boarding_stop": boarding["stop_name"],
        "alighting_stop": alighting["stop_name"],
        "status": "priced",
        "amount_paise": paise,
        "amount_rupees": float(rupees_dec),
        "amount_display": format_inr(paise),
        "currency": chosen["currency_type"] or "INR",
        "fare_id": chosen["fare_id"],
        "transfers_allowed": chosen["transfers"],
        "transfer_duration": chosen["transfer_duration"],
        "source": "GTFS fare_rules",
        "reason": None,
    }


def _find_shared_transfer_fare(
    conn: Any,
    l1: dict[str, Any],
    l2: dict[str, Any],
    leg1_fare: dict[str, Any],
    leg2_fare: dict[str, Any],
    stop_info: dict[str, dict[str, Any]],
    dep1_sec: Optional[int],
    dep2_sec: Optional[int],
) -> Optional[dict[str, Any]]:
    """Check whether GTFS fare_attributes/fare_rules explicitly supports one ticket across both legs."""
    transfer_attrs = conn.execute(
        """
        SELECT fare_id, price_paise, currency_type, transfers, transfer_duration
        FROM fare_attributes
        WHERE transfers IS NULL OR transfers >= 1
        ORDER BY price_paise ASC, fare_id ASC
        """
    ).fetchall()
    if not transfer_attrs:
        return None

    origin_zone = stop_info[l1["stop_ids"][0]].get("zone_id") or ""
    dest_zone = stop_info[l2["stop_ids"][-1]].get("zone_id") or ""
    combined_zones = [stop_info[sid].get("zone_id") or "" for sid in (l1["stop_ids"] + l2["stop_ids"])]
    class1 = leg1_fare["service_class_key"]
    class2 = leg2_fare["service_class_key"]

    origin_candidates = [origin_zone, ""] if origin_zone else [""]
    dest_candidates = [dest_zone, ""] if dest_zone else [""]
    o_ph = ",".join("?" for _ in origin_candidates)
    d_ph = ",".join("?" for _ in dest_candidates)

    candidates: list[tuple[tuple[int, int, int, int, str], Any]] = []
    for fa in transfer_attrs:
        tdur = fa["transfer_duration"]
        if tdur is not None and int(tdur) > 0:
            if dep1_sec is None or dep2_sec is None or dep2_sec < dep1_sec or (dep2_sec - dep1_sec) > int(tdur):
                continue

        fid = fa["fare_id"]
        rows = conn.execute(
            f"""
            SELECT route_id, origin_id, destination_id, contains_id
            FROM fare_rules
            WHERE fare_id = ?
              AND route_id IN (?, ?, '')
              AND origin_id IN ({o_ph})
              AND destination_id IN ({d_ph})
            """,
            [fid, l1["route_id"], l2["route_id"], *origin_candidates, *dest_candidates],
        ).fetchall()
        if not rows:
            continue

        by_route: dict[str, list[Any]] = defaultdict(list)
        for r in rows:
            by_route[r["route_id"]].append(r)

        explicit_both = l1["route_id"] in by_route and l2["route_id"] in by_route
        generic_rows = by_route.get("", [])

        def rules_satisfy_zones(rule_rows: list[Any]) -> tuple[bool, int, int, int]:
            by_od: dict[tuple[str, str], list[Any]] = defaultdict(list)
            for rr in rule_rows:
                by_od[(rr["origin_id"], rr["destination_id"])].append(rr)
            best_score: Optional[tuple[int, int, int]] = None
            for (oid, did), od_rows in by_od.items():
                contains_vals = {x["contains_id"] for x in od_rows if x["contains_id"]}
                has_unrestricted = any(not x["contains_id"] for x in od_rows)
                if contains_vals and not has_unrestricted:
                    if any(not z for z in combined_zones) or not set(combined_zones).issubset(contains_vals):
                        continue
                sc = (1 if oid else 0, 1 if did else 0, 1 if (contains_vals and not has_unrestricted) else 0)
                if best_score is None or sc > best_score:
                    best_score = sc
            if best_score is None:
                return False, 0, 0, 0
            return True, best_score[0], best_score[1], best_score[2]

        if explicit_both:
            ok1, o1, d1, c1 = rules_satisfy_zones(by_route[l1["route_id"]])
            ok2, o2, d2, c2 = rules_satisfy_zones(by_route[l2["route_id"]])
            if ok1 and ok2:
                sort_key = (0, -(min(o1, o2)), -(min(d1, d2)), -(min(c1, c2)), int(fa["price_paise"]), fid)
                candidates.append((sort_key, fa))
                continue

        if generic_rows:
            if class1 != class2 and (_is_premium_service_class(class1) or _is_premium_service_class(class2)):
                continue
            if not _is_generic_rule_allowed(conn, fid, class1) or not _is_generic_rule_allowed(conn, fid, class2):
                continue
            ok_g, og, dg, cg = rules_satisfy_zones(generic_rows)
            if ok_g:
                sort_key = (1, -og, -dg, -cg, int(fa["price_paise"]), fid)
                candidates.append((sort_key, fa))

    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0])
    chosen = candidates[0][1]
    paise = int(chosen["price_paise"])
    return {
        "fare_id": chosen["fare_id"],
        "price_paise": paise,
        "price_rupees": float(paise_to_rupees_decimal(paise)),
        "price_display": format_inr(paise),
        "currency": chosen["currency_type"] or "INR",
        "transfers_allowed": chosen["transfers"],
        "transfer_duration": chosen["transfer_duration"],
    }


def _price_direct_itinerary(leg_fare: dict[str, Any], is_recovery: bool) -> dict[str, Any]:
    if leg_fare["status"] == "priced":
        total_display = leg_fare["amount_display"]
        return {
            "currency": leg_fare["currency"],
            "status": "priced",
            "ticket_model": "single_ticket",
            "total_paise": leg_fare["amount_paise"],
            "total_rupees": leg_fare["amount_rupees"],
            "total_display": total_display,
            "label": (
                f"Estimated remaining fare {total_display}"
                if is_recovery
                else f"Estimated fare {total_display}"
            ),
            "basis": f"GTFS fare rule ({leg_fare['fare_id']}) · {leg_fare['service_class']} · adult single journey",
            "matched_fare_ids": [leg_fare["fare_id"]],
            "source": "GTFS fare_rules",
            "is_recovery_remaining": is_recovery,
            "legs": [leg_fare],
        }
    return {
        "currency": "INR",
        "status": "unavailable",
        "ticket_model": "unavailable",
        "total_paise": None,
        "total_rupees": None,
        "total_display": None,
        "label": "Fare unavailable",
        "basis": leg_fare["reason"] or "No matching GTFS fare rule.",
        "matched_fare_ids": [],
        "source": "GTFS fare_rules",
        "is_recovery_remaining": is_recovery,
        "legs": [leg_fare],
    }


def _price_multi_leg_itinerary(
    leg_fares: list[dict[str, Any]],
    is_recovery: bool,
    single_transfer_basis: Optional[str] = None,
) -> dict[str, Any]:
    """Aggregate per-leg GTFS fares cleanly; never invent or sum an incomplete partial fare."""
    priced_legs = [lf for lf in leg_fares if lf["status"] == "priced"]
    missing_legs = [lf for lf in leg_fares if lf["status"] != "priced"]

    if len(priced_legs) == len(leg_fares) and priced_legs:
        total_paise = sum(int(lf["amount_paise"]) for lf in priced_legs)
        total_display = format_inr(total_paise)
        basis = single_transfer_basis or (
            f"{len(leg_fares)} separate tickets (no multi-leg transfer discount in GTFS fare_attributes)"
        )
        return {
            "currency": priced_legs[0]["currency"],
            "status": "priced",
            "ticket_model": "separate_tickets",
            "total_paise": total_paise,
            "total_rupees": float(paise_to_rupees_decimal(total_paise)),
            "total_display": total_display,
            "label": (
                f"Estimated remaining fare {total_display}"
                if is_recovery
                else f"Estimated fare {total_display}"
            ),
            "basis": basis,
            "matched_fare_ids": [lf["fare_id"] for lf in priced_legs],
            "source": "GTFS fare_rules",
            "is_recovery_remaining": is_recovery,
            "legs": leg_fares,
        }

    if priced_legs and missing_legs:
        priced_desc = ", ".join(f"Bus {lf['bus_number']} ({lf['amount_display']})" for lf in priced_legs)
        missing_desc = ", ".join(f"Bus {lf['bus_number']}" for lf in missing_legs)
        return {
            "currency": priced_legs[0]["currency"],
            "status": "partial",
            "ticket_model": "unavailable",
            "total_paise": None,
            "total_rupees": None,
            "total_display": None,
            "label": "Total fare unavailable",
            "basis": f"{priced_desc} priced, but {missing_desc} has no matching fare rule.",
            "matched_fare_ids": [lf["fare_id"] for lf in priced_legs],
            "source": "GTFS fare_rules",
            "is_recovery_remaining": is_recovery,
            "legs": leg_fares,
        }

    return {
        "currency": "INR",
        "status": "unavailable",
        "ticket_model": "unavailable",
        "total_paise": None,
        "total_rupees": None,
        "total_display": None,
        "label": "Fare unavailable",
        "basis": "No matching GTFS fare rules for any bus leg.",
        "matched_fare_ids": [],
        "source": "GTFS fare_rules",
        "is_recovery_remaining": is_recovery,
        "legs": leg_fares,
    }


def _price_transfer_itinerary(
    conn: Any,
    l1: dict[str, Any],
    l2: dict[str, Any],
    leg1_fare: dict[str, Any],
    leg2_fare: dict[str, Any],
    stop_info: dict[str, dict[str, Any]],
    dep1_sec: Optional[int],
    dep2_sec: Optional[int],
    fare_tables_available: bool,
    is_recovery: bool,
) -> dict[str, Any]:
    if fare_tables_available:
        shared = _find_shared_transfer_fare(conn, l1, l2, leg1_fare, leg2_fare, stop_info, dep1_sec, dep2_sec)
        if shared is not None:
            total_display = shared["price_display"]
            duration_note = (
                f" within {int(shared['transfer_duration']) // 60} min"
                if shared["transfer_duration"] and int(shared["transfer_duration"]) > 0
                else ""
            )
            return {
                "currency": shared["currency"],
                "status": "priced",
                "ticket_model": "single_transfer_ticket",
                "total_paise": shared["price_paise"],
                "total_rupees": shared["price_rupees"],
                "total_display": total_display,
                "label": (
                    f"Estimated remaining fare {total_display}"
                    if is_recovery
                    else f"Estimated fare {total_display}"
                ),
                "basis": (
                    f"One ticket covers both legs (GTFS fare rule {shared['fare_id']}{duration_note})"
                ),
                "matched_fare_ids": [shared["fare_id"]],
                "source": "GTFS fare_rules",
                "is_recovery_remaining": is_recovery,
                "legs": [leg1_fare, leg2_fare],
            }

    return _price_multi_leg_itinerary(
        [leg1_fare, leg2_fare],
        is_recovery=is_recovery,
        single_transfer_basis="Two separate tickets (no transfer discount in GTFS fare_attributes)",
    )


def _build_segment_payload(
    route_id: str,
    bus_number: str,
    route_long_name: str,
    direction_id: str,
    headsign: str,
    leg_stop_ids: list[str],
    stop_info: dict[str, dict[str, Any]],
    sample_dep_time: Optional[str],
    sample_arr_time: Optional[str],
    departures_on_date: int,
) -> dict[str, Any]:
    stop_names = [stop_info[sid]["stop_name"] for sid in leg_stop_ids]
    boarding = stop_info[leg_stop_ids[0]]
    alighting = stop_info[leg_stop_ids[-1]]
    line_name = f"{bus_number} (Towards {headsign})" if headsign else bus_number
    return {
        "line_id": route_id,
        "line_name": line_name,
        "route_short_name": bus_number,
        "route_long_name": route_long_name or None,
        "headsign": headsign or None,
        "direction_id": direction_id or None,
        "boarding_stop": boarding,
        "alighting_stop": alighting,
        "stops": stop_names,
        "stops_kn": [stop_info[sid]["kannada_name"] or stop_info[sid]["stop_name"] for sid in leg_stop_ids],
        "stop_ids": leg_stop_ids,
        "intermediate_stops": stop_names[1:-1],
        "stop_count": len(leg_stop_ids) - 1,
        "sample_departure_time": sample_dep_time,
        "sample_arrival_time": sample_arr_time,
        "departures_on_date": departures_on_date,
    }


def _find_direct_routes(
    conn: Any,
    origin_id: str,
    dest_id: str,
    active_services: set[str],
    iso_date: str,
    is_recovery: bool = False,
) -> list[dict[str, Any]]:
    svc_list = sorted(active_services)
    placeholders = ",".join("?" for _ in svc_list)
    rows = conn.execute(
        f"""
        SELECT DISTINCT
            p.pattern_id, p.route_id, p.direction_id, p.trip_headsign,
            r.route_short_name, r.route_long_name, r.route_desc
        FROM pattern_stops ps1
        JOIN pattern_stops ps2
          ON ps1.pattern_id = ps2.pattern_id
         AND ps1.stop_sequence < ps2.stop_sequence
        JOIN patterns p ON p.pattern_id = ps1.pattern_id
        JOIN routes r ON r.route_id = p.route_id
        WHERE ps1.stop_id = ?
          AND ps1.pickup_type != 1
          AND ps2.stop_id = ?
          AND ps2.drop_off_type != 1
          AND EXISTS (
            SELECT 1 FROM trips t
            WHERE t.pattern_id = p.pattern_id
              AND t.service_id IN ({placeholders})
          )
        """,
        [origin_id, dest_id, *svc_list],
    ).fetchall()
    if not rows:
        return []

    pattern_ids = [int(r["pattern_id"]) for r in rows]
    sequences = _load_pattern_sequences(conn, pattern_ids)

    # Pick shortest valid riding segment per pattern (handles loop trips visiting stops > 1x).
    deduped: dict[tuple[Any, ...], dict[str, Any]] = {}
    all_needed_stop_ids: set[str] = set()

    for r in rows:
        pid = int(r["pattern_id"])
        seq = sequences.get(pid, [])
        origin_indices = [idx for idx, (_, sid, ptype, _) in enumerate(seq) if sid == origin_id and ptype != 1]
        dest_indices = [idx for idx, (_, sid, _, dtype) in enumerate(seq) if sid == dest_id and dtype != 1]

        best_pair: Optional[tuple[int, int]] = None
        for oi in origin_indices:
            for di in dest_indices:
                if oi < di:
                    if best_pair is None or (di - oi) < (best_pair[1] - best_pair[0]):
                        best_pair = (oi, di)
        if best_pair is None:
            continue

        oi, di = best_pair
        board_seq = seq[oi][0]
        alight_seq = seq[di][0]
        leg_trips = _fetch_leg_trips(conn, pid, board_seq, alight_seq, active_services)
        if not leg_trips:
            continue

        leg_stop_ids = [entry[1] for entry in seq[oi : di + 1]]
        all_needed_stop_ids.update(leg_stop_ids)

        bus_number = _format_bus_number(r["route_short_name"], r["route_long_name"], r["route_id"])
        direction_id = r["direction_id"] or ""
        headsign = r["trip_headsign"] or ""
        sig = (bus_number, direction_id, headsign, tuple(leg_stop_ids))

        sample_trip = leg_trips[0]
        existing = deduped.get(sig)
        if existing is None:
            deduped[sig] = {
                "route_id": r["route_id"],
                "bus_number": bus_number,
                "route_long_name": r["route_long_name"] or "",
                "route_desc": r["route_desc"] or "",
                "direction_id": direction_id,
                "headsign": headsign,
                "leg_stop_ids": leg_stop_ids,
                "stop_count": len(leg_stop_ids) - 1,
                "sample_dep_sec": sample_trip[1],
                "sample_dep_time": sample_trip[2],
                "sample_arr_time": sample_trip[4],
                "departures_on_date": len(leg_trips),
            }
        else:
            existing["departures_on_date"] += len(leg_trips)
            if sample_trip[1] < existing["sample_dep_sec"]:
                existing["sample_dep_sec"] = sample_trip[1]
                existing["sample_dep_time"] = sample_trip[2]
                existing["sample_arr_time"] = sample_trip[4]

    if not deduped:
        return []

    stop_info = _load_stop_dict(conn, all_needed_stop_ids)
    ordered = sorted(
        deduped.values(),
        key=lambda item: (
            0,
            item["stop_count"],
            item["bus_number"],
            item["direction_id"],
            item["headsign"],
            tuple(item["leg_stop_ids"]),
        ),
    )[:3]

    fare_tables_available = _has_fare_tables(conn)
    results: list[dict[str, Any]] = []
    for item in ordered:
        seg = _build_segment_payload(
            route_id=item["route_id"],
            bus_number=item["bus_number"],
            route_long_name=item["route_long_name"],
            direction_id=item["direction_id"],
            headsign=item["headsign"],
            leg_stop_ids=item["leg_stop_ids"],
            stop_info=stop_info,
            sample_dep_time=item["sample_dep_time"],
            sample_arr_time=item["sample_arr_time"],
            departures_on_date=item["departures_on_date"],
        )
        leg_fare = _match_leg_fare(
            conn=conn,
            route_id=item["route_id"],
            bus_number=item["bus_number"],
            route_desc=item["route_desc"],
            leg_stop_ids=item["leg_stop_ids"],
            stop_info=stop_info,
            leg_index=0,
            fare_tables_available=fare_tables_available,
        )
        fare = _price_direct_itinerary(leg_fare, is_recovery=is_recovery)
        label = f"Bus {item['bus_number']} · Towards {item['headsign']}" if item["headsign"] else f"Bus {item['bus_number']}"
        results.append(
            {
                "id": f"direct:{item['route_id']}:{item['direction_id']}:{item['stop_count']}",
                "label": label,
                "segments": [seg],
                "stops": seg["stops"],
                "stops_kn": seg["stops_kn"],
                "transfer_count": 0,
                "transfer_stop": None,
                "transfer_stop_kn": None,
                "transfer_stop_id": None,
                "transfer_details": None,
                "stop_count": item["stop_count"],
                "service_date": iso_date,
                "fare": fare,
            }
        )
    return results


def _find_transfer_routes(
    conn: Any,
    origin_id: str,
    dest_id: str,
    active_services: set[str],
    iso_date: str,
    is_recovery: bool = False,
) -> list[dict[str, Any]]:
    svc_list = sorted(active_services)
    placeholders = ",".join("?" for _ in svc_list)

    # Active patterns starting at origin_id (with pickup allowed).
    leg1_meta_rows = conn.execute(
        f"""
        SELECT DISTINCT
            p.pattern_id, p.route_id, p.direction_id, p.trip_headsign,
            r.route_short_name, r.route_long_name, r.route_desc
        FROM pattern_stops ps
        JOIN patterns p ON p.pattern_id = ps.pattern_id
        JOIN routes r ON r.route_id = p.route_id
        WHERE ps.stop_id = ?
          AND ps.pickup_type != 1
          AND EXISTS (
            SELECT 1 FROM trips t
            WHERE t.pattern_id = p.pattern_id
              AND t.service_id IN ({placeholders})
          )
        """,
        [origin_id, *svc_list],
    ).fetchall()
    if not leg1_meta_rows:
        return []

    # Active patterns ending at dest_id (with drop-off allowed).
    leg2_meta_rows = conn.execute(
        f"""
        SELECT DISTINCT
            p.pattern_id, p.route_id, p.direction_id, p.trip_headsign,
            r.route_short_name, r.route_long_name, r.route_desc
        FROM pattern_stops ps
        JOIN patterns p ON p.pattern_id = ps.pattern_id
        JOIN routes r ON r.route_id = p.route_id
        WHERE ps.stop_id = ?
          AND ps.drop_off_type != 1
          AND EXISTS (
            SELECT 1 FROM trips t
            WHERE t.pattern_id = p.pattern_id
              AND t.service_id IN ({placeholders})
          )
        """,
        [dest_id, *svc_list],
    ).fetchall()
    if not leg2_meta_rows:
        return []

    leg1_meta = {int(r["pattern_id"]): r for r in leg1_meta_rows}
    leg2_meta = {int(r["pattern_id"]): r for r in leg2_meta_rows}
    all_pids = list(set(leg1_meta.keys()) | set(leg2_meta.keys()))
    sequences = _load_pattern_sequences(conn, all_pids)

    # Map transfer_arr_stop_id -> shortest leg1 options per (pattern_id, transfer_arr_stop_id).
    # Keep per-stop shortest options (and allow alternate arrival indices on loops if needed).
    leg1_by_stop: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for pid, meta in leg1_meta.items():
        seq = sequences.get(pid, [])
        origin_indices = [idx for idx, (_, sid, ptype, _) in enumerate(seq) if sid == origin_id and ptype != 1]
        if not origin_indices:
            continue
        best_for_stop: dict[str, tuple[int, int, int]] = {}
        for oi in origin_indices:
            for ai in range(oi + 1, len(seq)):
                _, x_sid, _, dtype = seq[ai]
                if dtype == 1 or x_sid == origin_id or x_sid == dest_id:
                    continue
                hops = ai - oi
                prev = best_for_stop.get(x_sid)
                if prev is None or hops < prev[0]:
                    best_for_stop[x_sid] = (hops, oi, ai)
        bus1 = _format_bus_number(meta["route_short_name"], meta["route_long_name"], meta["route_id"])
        for x_sid, (hops, oi, ai) in best_for_stop.items():
            leg1_by_stop[x_sid].append(
                {
                    "pid": pid,
                    "route_id": meta["route_id"],
                    "bus": bus1,
                    "route_long_name": meta["route_long_name"] or "",
                    "route_desc": meta["route_desc"] or "",
                    "dir": meta["direction_id"] or "",
                    "head": meta["trip_headsign"] or "",
                    "oi": oi,
                    "ai": ai,
                    "board_seq": seq[oi][0],
                    "alight_seq": seq[ai][0],
                    "stops": hops,
                    "stop_ids": [entry[1] for entry in seq[oi : ai + 1]],
                }
            )

    # Map transfer_board_stop_id -> shortest leg2 options per (pattern_id, transfer_board_stop_id).
    leg2_by_stop: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for pid, meta in leg2_meta.items():
        seq = sequences.get(pid, [])
        dest_indices = [idx for idx, (_, sid, _, dtype) in enumerate(seq) if sid == dest_id and dtype != 1]
        if not dest_indices:
            continue
        best_for_stop: dict[str, tuple[int, int, int]] = {}
        for di in dest_indices:
            for bi in range(0, di):
                _, x_sid, ptype, _ = seq[bi]
                if ptype == 1 or x_sid == origin_id or x_sid == dest_id:
                    continue
                hops = di - bi
                prev = best_for_stop.get(x_sid)
                if prev is None or hops < prev[0]:
                    best_for_stop[x_sid] = (hops, bi, di)
        bus2 = _format_bus_number(meta["route_short_name"], meta["route_long_name"], meta["route_id"])
        for x_sid, (hops, bi, di) in best_for_stop.items():
            leg2_by_stop[x_sid].append(
                {
                    "pid": pid,
                    "route_id": meta["route_id"],
                    "bus": bus2,
                    "route_long_name": meta["route_long_name"] or "",
                    "route_desc": meta["route_desc"] or "",
                    "dir": meta["direction_id"] or "",
                    "head": meta["trip_headsign"] or "",
                    "bi": bi,
                    "di": di,
                    "board_seq": seq[bi][0],
                    "alight_seq": seq[di][0],
                    "stops": hops,
                    "stop_ids": [entry[1] for entry in seq[bi : di + 1]],
                }
            )

    if not leg1_by_stop or not leg2_by_stop:
        return []

    # Load transfers.txt rules for stops reached on leg 1.
    forbidden_same_stop: set[str] = set()
    same_stop_min_transfer: dict[str, int] = {}
    explicit_transfers: dict[str, list[tuple[str, int]]] = defaultdict(list)

    leg1_stop_ids = list(leg1_by_stop.keys())
    for start in range(0, len(leg1_stop_ids), 500):
        chunk = leg1_stop_ids[start : start + 500]
        ph = ",".join("?" for _ in chunk)
        for trow in conn.execute(
            f"SELECT from_stop_id, to_stop_id, transfer_type, min_transfer_time FROM transfers WHERE from_stop_id IN ({ph})",
            chunk,
        ):
            f_sid = trow["from_stop_id"]
            t_sid = trow["to_stop_id"]
            ttype = int(trow["transfer_type"] or 0)
            mtt = int(trow["min_transfer_time"] or 0)
            if f_sid == t_sid:
                if ttype == 3:
                    forbidden_same_stop.add(f_sid)
                else:
                    same_stop_min_transfer[f_sid] = max(same_stop_min_transfer.get(f_sid, 0), mtt)
            else:
                if ttype != 3 and t_sid in leg2_by_stop:
                    explicit_transfers[f_sid].append((t_sid, mtt))

    # Build candidate (leg1, leg2, min_wait) combinations sorted by total stops travelled.
    candidates: list[tuple[int, str, str, str, str, dict[str, Any], dict[str, Any], int]] = []
    for arr_sid, l1_list in leg1_by_stop.items():
        targets: list[tuple[str, int]] = []
        if arr_sid in leg2_by_stop and arr_sid not in forbidden_same_stop:
            targets.append((arr_sid, same_stop_min_transfer.get(arr_sid, 0)))
        for to_sid, mtt in explicit_transfers.get(arr_sid, []):
            targets.append((to_sid, mtt))
        if not targets:
            continue

        for board_sid, min_wait in targets:
            l2_list = leg2_by_stop.get(board_sid, [])
            for l1 in l1_list:
                for l2 in l2_list:
                    total_stops = l1["stops"] + l2["stops"]
                    candidates.append(
                        (total_stops, l1["bus"], l2["bus"], arr_sid, board_sid, l1, l2, min_wait)
                    )

    if not candidates:
        return []

    candidates.sort(
        key=lambda c: (
            c[0],
            c[1],
            c[2],
            c[3],
            c[4],
            tuple(c[5]["stop_ids"]),
            tuple(c[6]["stop_ids"]),
        )
    )

    leg_trips_cache: dict[tuple[int, int, int], list[tuple[str, int, str, int, str]]] = {}

    def get_trips(leg: dict[str, Any]) -> list[tuple[str, int, str, int, str]]:
        key = (leg["pid"], leg["board_seq"], leg["alight_seq"])
        cached = leg_trips_cache.get(key)
        if cached is None:
            cached = _fetch_leg_trips(conn, leg["pid"], leg["board_seq"], leg["alight_seq"], active_services)
            leg_trips_cache[key] = cached
        return cached

    verified: dict[tuple[Any, ...], dict[str, Any]] = {}
    third_best_stops: Optional[int] = None

    for total_stops, bus1, bus2, arr_sid, board_sid, l1, l2, min_wait in candidates:
        if third_best_stops is not None and total_stops > third_best_stops:
            break

        sig = (
            (l1["bus"], l1["dir"], l1["head"], tuple(l1["stop_ids"])),
            (l2["bus"], l2["dir"], l2["head"], tuple(l2["stop_ids"])),
        )
        if sig in verified:
            continue

        trips1 = get_trips(l1)
        trips2 = get_trips(l2)
        if not trips1 or not trips2:
            continue

        # Earliest leg1 arrival + min_wait <= latest leg2 departure is necessary and sufficient.
        earliest_t1 = min(trips1, key=lambda t: t[3])
        latest_t2 = max(trips2, key=lambda t: t[1])
        if earliest_t1[3] + min_wait > latest_t2[1]:
            continue

        # Find the feasible scheduled connection (trip1, trip2) with minimum transfer wait.
        chosen_pair: Optional[tuple[tuple[str, int, str, int, str], tuple[str, int, str, int, str]]] = None
        best_wait: Optional[int] = None
        for t1 in sorted(trips1, key=lambda t: (t[3], t[1])):
            required_dep = t1[3] + min_wait
            for t2 in trips2:
                if t2[1] >= required_dep and t2[0] != t1[0]:
                    wait_sec = t2[1] - t1[3]
                    if best_wait is None or wait_sec < best_wait:
                        best_wait = wait_sec
                        chosen_pair = (t1, t2)
                    break

        if chosen_pair is None:
            continue

        t1_chosen, t2_chosen = chosen_pair
        verified[sig] = {
            "total_stops": total_stops,
            "l1": l1,
            "l2": l2,
            "t1": t1_chosen,
            "t2": t2_chosen,
            "l1_count": len(trips1),
            "l2_count": len(trips2),
            "arr_sid": arr_sid,
            "board_sid": board_sid,
            "min_wait": min_wait,
        }

        if len(verified) >= 3:
            sorted_stops = sorted(v["total_stops"] for v in verified.values())
            third_best_stops = sorted_stops[2]

    if not verified:
        return []

    ordered = sorted(
        verified.values(),
        key=lambda v: (
            1,
            v["total_stops"],
            v["l1"]["bus"],
            v["l2"]["bus"],
            v["l1"]["head"],
            v["l2"]["head"],
            tuple(v["l1"]["stop_ids"]),
            tuple(v["l2"]["stop_ids"]),
        ),
    )[:3]

    needed_stops: set[str] = set()
    for v in ordered:
        needed_stops.update(v["l1"]["stop_ids"])
        needed_stops.update(v["l2"]["stop_ids"])
    stop_info = _load_stop_dict(conn, needed_stops)

    fare_tables_available = _has_fare_tables(conn)
    results: list[dict[str, Any]] = []
    for v in ordered:
        l1 = v["l1"]
        l2 = v["l2"]
        t1 = v["t1"]
        t2 = v["t2"]

        seg1 = _build_segment_payload(
            route_id=l1["route_id"],
            bus_number=l1["bus"],
            route_long_name=l1["route_long_name"],
            direction_id=l1["dir"],
            headsign=l1["head"],
            leg_stop_ids=l1["stop_ids"],
            stop_info=stop_info,
            sample_dep_time=t1[2],
            sample_arr_time=t1[4],
            departures_on_date=v["l1_count"],
        )
        seg2 = _build_segment_payload(
            route_id=l2["route_id"],
            bus_number=l2["bus"],
            route_long_name=l2["route_long_name"],
            direction_id=l2["dir"],
            headsign=l2["head"],
            leg_stop_ids=l2["stop_ids"],
            stop_info=stop_info,
            sample_dep_time=t2[2],
            sample_arr_time=t2[4],
            departures_on_date=v["l2_count"],
        )

        leg1_fare = _match_leg_fare(
            conn=conn,
            route_id=l1["route_id"],
            bus_number=l1["bus"],
            route_desc=l1["route_desc"],
            leg_stop_ids=l1["stop_ids"],
            stop_info=stop_info,
            leg_index=0,
            fare_tables_available=fare_tables_available,
        )
        leg2_fare = _match_leg_fare(
            conn=conn,
            route_id=l2["route_id"],
            bus_number=l2["bus"],
            route_desc=l2["route_desc"],
            leg_stop_ids=l2["stop_ids"],
            stop_info=stop_info,
            leg_index=1,
            fare_tables_available=fare_tables_available,
        )
        fare = _price_transfer_itinerary(
            conn=conn,
            l1=l1,
            l2=l2,
            leg1_fare=leg1_fare,
            leg2_fare=leg2_fare,
            stop_info=stop_info,
            dep1_sec=t1[1],
            dep2_sec=t2[1],
            fare_tables_available=fare_tables_available,
            is_recovery=is_recovery,
        )

        arr_name = stop_info[v["arr_sid"]]["stop_name"]
        board_name = stop_info[v["board_sid"]]["stop_name"]
        arr_name_kn = stop_info[v["arr_sid"]]["kannada_name"] or arr_name
        board_name_kn = stop_info[v["board_sid"]]["kannada_name"] or board_name
        if v["arr_sid"] == v["board_sid"]:
            merged_stops = seg1["stops"] + seg2["stops"][1:]
            merged_stops_kn = seg1["stops_kn"] + seg2["stops_kn"][1:]
            transfer_label = arr_name
            transfer_label_kn = arr_name_kn
        else:
            merged_stops = seg1["stops"] + seg2["stops"]
            merged_stops_kn = seg1["stops_kn"] + seg2["stops_kn"]
            transfer_label = arr_name if arr_name == board_name else f"{arr_name} -> {board_name}"
            transfer_label_kn = arr_name_kn if arr_name_kn == board_name_kn else f"{arr_name_kn}, {board_name_kn}"

        xfer_obj = {
            "from_stop_id": v["arr_sid"],
            "from_stop_name": arr_name,
            "from_stop_kn": arr_name_kn,
            "to_stop_id": v["board_sid"],
            "to_stop_name": board_name,
            "to_stop_kn": board_name_kn,
            "min_transfer_time": v["min_wait"],
            "same_stop": v["arr_sid"] == v["board_sid"],
        }

        results.append(
            {
                "id": f"transfer:{l1['route_id']}:{v['arr_sid']}:{v['board_sid']}:{l2['route_id']}:{v['total_stops']}",
                "label": f"Bus {l1['bus']} + Bus {l2['bus']}",
                "segments": [seg1, seg2],
                "stops": merged_stops,
                "stops_kn": merged_stops_kn,
                "transfer_count": 1,
                "transfer_stop": transfer_label,
                "transfer_stop_kn": transfer_label_kn,
                "transfer_stop_id": v["arr_sid"],
                "transfer_details": xfer_obj,
                "transfers": [xfer_obj],
                "stop_count": v["total_stops"],
                "service_date": iso_date,
                "fare": fare,
            }
        )
    return results


def _find_two_transfer_routes(
    conn: Any,
    origin_id: str,
    dest_id: str,
    active_services: set[str],
    iso_date: str,
    is_recovery: bool = False,
) -> list[dict[str, Any]]:
    """Find up to 3 feasible 2-transfer (3-leg) GTFS routes when direct and 1-transfer paths are absent."""
    svc_list = sorted(active_services)
    svc_ph = ",".join("?" for _ in svc_list)

    def fetch_touching(stop_id: str, is_pickup: bool) -> list[Any]:
        col = "ps.pickup_type != 1" if is_pickup else "ps.drop_off_type != 1"
        return conn.execute(
            f"""
            SELECT DISTINCT
                p.pattern_id, p.route_id, p.direction_id, p.trip_headsign,
                r.route_short_name, r.route_long_name, r.route_desc
            FROM pattern_stops ps
            JOIN patterns p ON p.pattern_id = ps.pattern_id
            JOIN routes r ON r.route_id = p.route_id
            WHERE ps.stop_id = ?
              AND {col}
              AND EXISTS (
                SELECT 1 FROM trips t
                WHERE t.pattern_id = p.pattern_id
                  AND t.service_id IN ({svc_ph})
              )
            """,
            [stop_id, *svc_list],
        ).fetchall()

    leg1_meta_rows = fetch_touching(origin_id, is_pickup=True)
    if not leg1_meta_rows:
        return []
    leg3_meta_rows = fetch_touching(dest_id, is_pickup=False)
    if not leg3_meta_rows:
        return []

    leg1_meta = {int(r["pattern_id"]): r for r in leg1_meta_rows}
    leg3_meta = {int(r["pattern_id"]): r for r in leg3_meta_rows}
    seqs13 = _load_pattern_sequences(conn, list(set(leg1_meta.keys()) | set(leg3_meta.keys())))

    leg1_by_arr: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for pid, meta in leg1_meta.items():
        seq = seqs13.get(pid, [])
        origin_indices = [idx for idx, (_, sid, ptype, _) in enumerate(seq) if sid == origin_id and ptype != 1]
        if not origin_indices:
            continue
        best_for_stop: dict[str, tuple[int, int, int]] = {}
        for oi in origin_indices:
            for ai in range(oi + 1, len(seq)):
                _, x_sid, _, dtype = seq[ai]
                if dtype == 1 or x_sid == origin_id or x_sid == dest_id:
                    continue
                hops = ai - oi
                prev = best_for_stop.get(x_sid)
                if prev is None or hops < prev[0]:
                    best_for_stop[x_sid] = (hops, oi, ai)
        bus1 = _format_bus_number(meta["route_short_name"], meta["route_long_name"], meta["route_id"])
        for x_sid, (hops, oi, ai) in best_for_stop.items():
            leg1_by_arr[x_sid].append(
                {
                    "pid": pid,
                    "route_id": meta["route_id"],
                    "bus": bus1,
                    "route_long_name": meta["route_long_name"] or "",
                    "route_desc": meta["route_desc"] or "",
                    "dir": meta["direction_id"] or "",
                    "head": meta["trip_headsign"] or "",
                    "board_seq": seq[oi][0],
                    "alight_seq": seq[ai][0],
                    "stops": hops,
                    "stop_ids": [entry[1] for entry in seq[oi : ai + 1]],
                }
            )

    leg3_by_board: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for pid, meta in leg3_meta.items():
        seq = seqs13.get(pid, [])
        dest_indices = [idx for idx, (_, sid, _, dtype) in enumerate(seq) if sid == dest_id and dtype != 1]
        if not dest_indices:
            continue
        best_for_stop: dict[str, tuple[int, int, int]] = {}
        for di in dest_indices:
            for bi in range(0, di):
                _, x_sid, ptype, _ = seq[bi]
                if ptype == 1 or x_sid == origin_id or x_sid == dest_id:
                    continue
                hops = di - bi
                prev = best_for_stop.get(x_sid)
                if prev is None or hops < prev[0]:
                    best_for_stop[x_sid] = (hops, bi, di)
        bus3 = _format_bus_number(meta["route_short_name"], meta["route_long_name"], meta["route_id"])
        for x_sid, (hops, bi, di) in best_for_stop.items():
            leg3_by_board[x_sid].append(
                {
                    "pid": pid,
                    "route_id": meta["route_id"],
                    "bus": bus3,
                    "route_long_name": meta["route_long_name"] or "",
                    "route_desc": meta["route_desc"] or "",
                    "dir": meta["direction_id"] or "",
                    "head": meta["trip_headsign"] or "",
                    "board_seq": seq[bi][0],
                    "alight_seq": seq[di][0],
                    "stops": hops,
                    "stop_ids": [entry[1] for entry in seq[bi : di + 1]],
                }
            )

    if not leg1_by_arr or not leg3_by_board:
        return []

    # Map allowed transfer links at Junction 1 (arr1 -> board2) and Junction 2 (arr2 -> board3).
    forbidden_same: set[str] = set()
    same_min: dict[str, int] = {}
    board2_links: dict[str, list[tuple[str, int]]] = defaultdict(list)
    arr2_links: dict[str, list[tuple[str, int]]] = defaultdict(list)

    arr1_keys = list(leg1_by_arr.keys())
    for start in range(0, len(arr1_keys), 450):
        chunk = arr1_keys[start : start + 450]
        ph = ",".join("?" for _ in chunk)
        for trow in conn.execute(
            f"SELECT from_stop_id, to_stop_id, transfer_type, min_transfer_time FROM transfers WHERE from_stop_id IN ({ph})",
            chunk,
        ):
            f_sid = trow["from_stop_id"]
            t_sid = trow["to_stop_id"]
            ttype = int(trow["transfer_type"] or 0)
            mtt = int(trow["min_transfer_time"] or 0)
            if f_sid == t_sid:
                if ttype == 3:
                    forbidden_same.add(f_sid)
                else:
                    same_min[f_sid] = max(same_min.get(f_sid, 0), mtt)
            elif ttype != 3 and t_sid not in (origin_id, dest_id):
                board2_links[t_sid].append((f_sid, mtt))

    for arr1_sid in arr1_keys:
        if arr1_sid not in forbidden_same:
            board2_links[arr1_sid].append((arr1_sid, same_min.get(arr1_sid, 0)))

    board3_keys = list(leg3_by_board.keys())
    for start in range(0, len(board3_keys), 450):
        chunk = board3_keys[start : start + 450]
        ph = ",".join("?" for _ in chunk)
        for trow in conn.execute(
            f"SELECT from_stop_id, to_stop_id, transfer_type, min_transfer_time FROM transfers WHERE to_stop_id IN ({ph})",
            chunk,
        ):
            f_sid = trow["from_stop_id"]
            t_sid = trow["to_stop_id"]
            ttype = int(trow["transfer_type"] or 0)
            mtt = int(trow["min_transfer_time"] or 0)
            if f_sid == t_sid:
                if ttype == 3:
                    forbidden_same.add(t_sid)
                else:
                    same_min[t_sid] = max(same_min.get(t_sid, 0), mtt)
            elif ttype != 3 and f_sid not in (origin_id, dest_id):
                arr2_links[f_sid].append((t_sid, mtt))

    for b3_sid in board3_keys:
        if b3_sid not in forbidden_same:
            arr2_links[b3_sid].append((b3_sid, same_min.get(b3_sid, 0)))

    b2_stop_list = list(board2_links.keys())
    a2_stop_list = list(arr2_links.keys())
    if not b2_stop_list or not a2_stop_list:
        return []

    # Collect candidate middle patterns touching both board2 and arr2 stops via chunked indexed queries.
    pids_with_b2: set[int] = set()
    for start in range(0, len(b2_stop_list), 450):
        chunk = b2_stop_list[start : start + 450]
        ph = ",".join("?" for _ in chunk)
        for row in conn.execute(
            f"SELECT DISTINCT pattern_id FROM pattern_stops WHERE stop_id IN ({ph}) AND pickup_type != 1",
            chunk,
        ):
            pids_with_b2.add(int(row[0]))

    pids_with_a2: set[int] = set()
    for start in range(0, len(a2_stop_list), 450):
        chunk = a2_stop_list[start : start + 450]
        ph = ",".join("?" for _ in chunk)
        for row in conn.execute(
            f"SELECT DISTINCT pattern_id FROM pattern_stops WHERE stop_id IN ({ph}) AND drop_off_type != 1",
            chunk,
        ):
            pids_with_a2.add(int(row[0]))

    shared_mid_pids = sorted(pids_with_b2 & pids_with_a2)
    if not shared_mid_pids:
        return []

    mid_meta: dict[int, Any] = {}
    for start in range(0, len(shared_mid_pids), 400):
        chunk = shared_mid_pids[start : start + 400]
        mph = ",".join("?" for _ in chunk)
        for row in conn.execute(
            f"""
            SELECT DISTINCT
                p.pattern_id, p.route_id, p.direction_id, p.trip_headsign,
                r.route_short_name, r.route_long_name, r.route_desc
            FROM patterns p
            JOIN routes r ON r.route_id = p.route_id
            WHERE p.pattern_id IN ({mph})
              AND EXISTS (
                SELECT 1 FROM trips t
                WHERE t.pattern_id = p.pattern_id
                  AND t.service_id IN ({svc_ph})
              )
            """,
            [*chunk, *svc_list],
        ):
            mid_meta[int(row["pattern_id"])] = row

    if not mid_meta:
        return []

    mid_seqs = _load_pattern_sequences(conn, list(mid_meta.keys()))
    b2_set = set(b2_stop_list)
    a2_set = set(a2_stop_list)

    # Sort leg1 / leg3 buckets by shortest hops so we keep top options per junction stop cleanly.
    for arr_sid in leg1_by_arr:
        leg1_by_arr[arr_sid].sort(key=lambda x: (x["stops"], x["bus"], tuple(x["stop_ids"])))
    for b3_sid in leg3_by_board:
        leg3_by_board[b3_sid].sort(key=lambda x: (x["stops"], x["bus"], tuple(x["stop_ids"])))

    candidates: list[tuple[int, str, str, str, dict[str, Any], dict[str, Any], dict[str, Any], str, str, int, str, str, int]] = []
    for pid, meta in mid_meta.items():
        seq = mid_seqs.get(pid, [])
        b2_indices = [(idx, sid) for idx, (_, sid, ptype, _) in enumerate(seq) if ptype != 1 and sid in b2_set]
        a2_indices = [(idx, sid) for idx, (_, sid, _, dtype) in enumerate(seq) if dtype != 1 and sid in a2_set]
        if not b2_indices or not a2_indices:
            continue

        # Keep shortest valid (b2 -> a2) segment per stop pair on this middle pattern.
        best_mid_pairs: dict[tuple[str, str], tuple[int, int, int]] = {}
        for bi, b2_sid in b2_indices:
            for ai, a2_sid in a2_indices:
                if bi < ai and b2_sid != a2_sid:
                    hops2 = ai - bi
                    prev = best_mid_pairs.get((b2_sid, a2_sid))
                    if prev is None or hops2 < prev[0]:
                        best_mid_pairs[(b2_sid, a2_sid)] = (hops2, bi, ai)

        bus2 = _format_bus_number(meta["route_short_name"], meta["route_long_name"], meta["route_id"])
        for (b2_sid, a2_sid), (hops2, bi, ai) in best_mid_pairs.items():
            l2 = {
                "pid": pid,
                "route_id": meta["route_id"],
                "bus": bus2,
                "route_long_name": meta["route_long_name"] or "",
                "route_desc": meta["route_desc"] or "",
                "dir": meta["direction_id"] or "",
                "head": meta["trip_headsign"] or "",
                "board_seq": seq[bi][0],
                "alight_seq": seq[ai][0],
                "stops": hops2,
                "stop_ids": [entry[1] for entry in seq[bi : ai + 1]],
            }
            for arr1_sid, min_wait1 in board2_links[b2_sid]:
                l1_opts = leg1_by_arr.get(arr1_sid, [])[:3]
                for b3_sid, min_wait2 in arr2_links[a2_sid]:
                    if arr1_sid == b3_sid:
                        continue
                    l3_opts = leg3_by_board.get(b3_sid, [])[:3]
                    for l1 in l1_opts:
                        if l1["route_id"] == l2["route_id"] and l1["dir"] == l2["dir"]:
                            continue
                        for l3 in l3_opts:
                            if l3["route_id"] == l2["route_id"] and l3["dir"] == l2["dir"]:
                                continue
                            total_stops = l1["stops"] + l2["stops"] + l3["stops"]
                            candidates.append(
                                (
                                    total_stops,
                                    l1["bus"],
                                    l2["bus"],
                                    l3["bus"],
                                    l1,
                                    l2,
                                    l3,
                                    arr1_sid,
                                    b2_sid,
                                    min_wait1,
                                    a2_sid,
                                    b3_sid,
                                    min_wait2,
                                )
                            )

    if not candidates:
        return []

    candidates.sort(
        key=lambda c: (
            c[0],
            c[1],
            c[2],
            c[3],
            c[7],
            c[8],
            c[10],
            c[11],
        )
    )

    leg_trips_cache: dict[tuple[int, int, int], list[tuple[str, int, str, int, str]]] = {}

    def get_trips(leg: dict[str, Any]) -> list[tuple[str, int, str, int, str]]:
        key = (leg["pid"], leg["board_seq"], leg["alight_seq"])
        cached = leg_trips_cache.get(key)
        if cached is None:
            cached = _fetch_leg_trips(conn, leg["pid"], leg["board_seq"], leg["alight_seq"], active_services)
            leg_trips_cache[key] = cached
        return cached

    verified: dict[tuple[Any, ...], dict[str, Any]] = {}
    third_best_stops: Optional[int] = None
    inspected = 0

    for item in candidates:
        total_stops, _b1, _b2, _b3, l1, l2, l3, arr1_sid, b2_sid, min_wait1, a2_sid, b3_sid, min_wait2 = item
        if third_best_stops is not None and total_stops > third_best_stops:
            break
        if inspected >= 350 and verified:
            break

        sig = (
            (l1["bus"], l1["dir"], l1["head"], tuple(l1["stop_ids"])),
            (l2["bus"], l2["dir"], l2["head"], tuple(l2["stop_ids"])),
            (l3["bus"], l3["dir"], l3["head"], tuple(l3["stop_ids"])),
        )
        if sig in verified:
            continue
        inspected += 1

        trips1 = get_trips(l1)
        trips2 = get_trips(l2)
        trips3 = get_trips(l3)
        if not trips1 or not trips2 or not trips3:
            continue

        t2_deps = [t[1] for t in trips2]
        t3_deps = [t[1] for t in trips3]
        best_chain: Optional[tuple[tuple[str, int, str, int, str], tuple[str, int, str, int, str], tuple[str, int, str, int, str]]] = None
        best_total_wait: Optional[int] = None

        for t1 in sorted(trips1, key=lambda t: (t[3], t[1])):
            req_dep2 = t1[3] + min_wait1
            idx2 = bisect_left(t2_deps, req_dep2)
            while idx2 < len(trips2) and trips2[idx2][0] == t1[0]:
                idx2 += 1
            if idx2 >= len(trips2):
                continue
            t2 = trips2[idx2]
            req_dep3 = t2[3] + min_wait2
            idx3 = bisect_left(t3_deps, req_dep3)
            while idx3 < len(trips3) and trips3[idx3][0] == t2[0]:
                idx3 += 1
            if idx3 >= len(trips3):
                continue
            t3 = trips3[idx3]
            total_wait = (t2[1] - t1[3]) + (t3[1] - t2[3])
            if best_total_wait is None or total_wait < best_total_wait:
                best_total_wait = total_wait
                best_chain = (t1, t2, t3)
                if total_wait <= min_wait1 + min_wait2 + 600:
                    break

        if best_chain is None:
            continue

        t1_c, t2_c, t3_c = best_chain
        verified[sig] = {
            "total_stops": total_stops,
            "l1": l1,
            "l2": l2,
            "l3": l3,
            "t1": t1_c,
            "t2": t2_c,
            "t3": t3_c,
            "l1_count": len(trips1),
            "l2_count": len(trips2),
            "l3_count": len(trips3),
            "arr1_sid": arr1_sid,
            "b2_sid": b2_sid,
            "min_wait1": min_wait1,
            "a2_sid": a2_sid,
            "b3_sid": b3_sid,
            "min_wait2": min_wait2,
        }
        if len(verified) >= 3:
            sorted_stops = sorted(v["total_stops"] for v in verified.values())
            third_best_stops = sorted_stops[2]

    if not verified:
        return []

    ordered = sorted(
        verified.values(),
        key=lambda v: (
            2,
            v["total_stops"],
            v["l1"]["bus"],
            v["l2"]["bus"],
            v["l3"]["bus"],
            v["l1"]["head"],
            v["l2"]["head"],
            v["l3"]["head"],
        ),
    )[:3]

    needed_stops: set[str] = set()
    for v in ordered:
        needed_stops.update(v["l1"]["stop_ids"])
        needed_stops.update(v["l2"]["stop_ids"])
        needed_stops.update(v["l3"]["stop_ids"])
    stop_info = _load_stop_dict(conn, needed_stops)
    fare_tables_available = _has_fare_tables(conn)

    results: list[dict[str, Any]] = []
    for v in ordered:
        legs_raw = [
            (v["l1"], v["t1"], v["l1_count"]),
            (v["l2"], v["t2"], v["l2_count"]),
            (v["l3"], v["t3"], v["l3_count"]),
        ]
        segments: list[dict[str, Any]] = []
        leg_fares: list[dict[str, Any]] = []
        for idx, (leg, trip, dep_cnt) in enumerate(legs_raw):
            segments.append(
                _build_segment_payload(
                    route_id=leg["route_id"],
                    bus_number=leg["bus"],
                    route_long_name=leg["route_long_name"],
                    direction_id=leg["dir"],
                    headsign=leg["head"],
                    leg_stop_ids=leg["stop_ids"],
                    stop_info=stop_info,
                    sample_dep_time=trip[2],
                    sample_arr_time=trip[4],
                    departures_on_date=dep_cnt,
                )
            )
            leg_fares.append(
                _match_leg_fare(
                    conn=conn,
                    route_id=leg["route_id"],
                    bus_number=leg["bus"],
                    route_desc=leg["route_desc"],
                    leg_stop_ids=leg["stop_ids"],
                    stop_info=stop_info,
                    leg_index=idx,
                    fare_tables_available=fare_tables_available,
                )
            )

        fare = _price_multi_leg_itinerary(leg_fares, is_recovery=is_recovery)

        def build_xfer(from_sid: str, to_sid: str, min_wait: int) -> tuple[dict[str, Any], str, str]:
            fn = stop_info[from_sid]["stop_name"]
            tn = stop_info[to_sid]["stop_name"]
            fkn = stop_info[from_sid]["kannada_name"] or fn
            tkn = stop_info[to_sid]["kannada_name"] or tn
            lbl = fn if fn == tn else f"{fn} -> {tn}"
            lbl_kn = fkn if fkn == tkn else f"{fkn}, {tkn}"
            detail = {
                "from_stop_id": from_sid,
                "from_stop_name": fn,
                "from_stop_kn": fkn,
                "to_stop_id": to_sid,
                "to_stop_name": tn,
                "to_stop_kn": tkn,
                "min_transfer_time": min_wait,
                "same_stop": from_sid == to_sid,
            }
            return detail, lbl, lbl_kn

        x1_detail, x1_lbl, x1_lbl_kn = build_xfer(v["arr1_sid"], v["b2_sid"], v["min_wait1"])
        x2_detail, x2_lbl, x2_lbl_kn = build_xfer(v["a2_sid"], v["b3_sid"], v["min_wait2"])

        merged_stops = list(segments[0]["stops"])
        merged_stops_kn = list(segments[0]["stops_kn"])
        for seg, xd in ((segments[1], x1_detail), (segments[2], x2_detail)):
            if xd["same_stop"]:
                merged_stops.extend(seg["stops"][1:])
                merged_stops_kn.extend(seg["stops_kn"][1:])
            else:
                merged_stops.extend(seg["stops"])
                merged_stops_kn.extend(seg["stops_kn"])

        l1, l2, l3 = v["l1"], v["l2"], v["l3"]
        results.append(
            {
                "id": f"transfer2:{l1['route_id']}:{v['arr1_sid']}:{l2['route_id']}:{v['a2_sid']}:{l3['route_id']}:{v['total_stops']}",
                "label": f"Bus {l1['bus']} + Bus {l2['bus']} + Bus {l3['bus']}",
                "segments": segments,
                "stops": merged_stops,
                "stops_kn": merged_stops_kn,
                "transfer_count": 2,
                "transfer_stop": f"{x1_lbl} & {x2_lbl}",
                "transfer_stop_kn": f"{x1_lbl_kn}, {x2_lbl_kn}",
                "transfer_stop_id": v["arr1_sid"],
                "transfer_details": x1_detail,
                "transfers": [x1_detail, x2_detail],
                "stop_count": v["total_stops"],
                "service_date": iso_date,
                "fare": fare,
            }
        )
    return results


def _find_nearby_stops(conn: Any, anchor: StopRecord, max_walk_meters: int = 550) -> list[tuple[StopRecord, int, str]]:
    """Return nearby served boardable stops ordered by same-name/station first, then straight-line distance."""
    results: list[tuple[StopRecord, int, str]] = []
    seen_ids = {anchor.stop_id}

    def classify_and_add(rows: list[Any], fallback_rel: str) -> None:
        if not rows:
            return
        recs = _attach_duplicate_counts(conn, rows)
        for rec in recs:
            if rec.stop_id in seen_ids:
                continue
            seen_ids.add(rec.stop_id)
            if (
                anchor.stop_lat is not None
                and anchor.stop_lon is not None
                and rec.stop_lat is not None
                and rec.stop_lon is not None
            ):
                dist = int(round(_haversine_meters(anchor.stop_lat, anchor.stop_lon, rec.stop_lat, rec.stop_lon)))
            else:
                dist = 0 if (anchor.parent_station and rec.parent_station == anchor.parent_station) else max_walk_meters + 1
            if dist > max_walk_meters:
                continue
            if rec.stop_name == anchor.stop_name or (anchor.parent_station and rec.parent_station == anchor.parent_station):
                rel = "opposite_platform"
            else:
                rel = fallback_rel
            results.append((rec, dist, rel))

    # 1. Exact same stop name or same parent station (opposite-side platforms)
    if anchor.parent_station:
        station_rows = conn.execute(
            """
            SELECT * FROM stops
            WHERE trip_count > 0 AND COALESCE(location_type, '') != '1'
              AND stop_id != ?
              AND (parent_station = ? OR stop_name = ?)
            """,
            (anchor.stop_id, anchor.parent_station, anchor.stop_name),
        ).fetchall()
    else:
        station_rows = conn.execute(
            """
            SELECT * FROM stops
            WHERE trip_count > 0 AND COALESCE(location_type, '') != '1'
              AND stop_id != ?
              AND stop_name = ?
            """,
            (anchor.stop_id, anchor.stop_name),
        ).fetchall()
    classify_and_add(station_rows, "opposite_platform")

    # 2. Other served stops in walking bounding box (~550m)
    if anchor.stop_lat is not None and anchor.stop_lon is not None:
        deg_margin = 0.006
        near_rows = conn.execute(
            """
            SELECT * FROM stops
            WHERE trip_count > 0 AND COALESCE(location_type, '') != '1'
              AND stop_id != ?
              AND stop_lat BETWEEN ? AND ?
              AND stop_lon BETWEEN ? AND ?
            ORDER BY trip_count DESC
            LIMIT 40
            """,
            (
                anchor.stop_id,
                anchor.stop_lat - deg_margin,
                anchor.stop_lat + deg_margin,
                anchor.stop_lon - deg_margin,
                anchor.stop_lon + deg_margin,
            ),
        ).fetchall()
        classify_and_add(near_rows, "nearby_stop")

    results.sort(key=lambda item: (0 if item[2] == "opposite_platform" else 1, item[1], -item[0].trip_count, item[0].stop_id))
    return results


def _find_nearby_alternatives(
    conn: Any,
    origin_stop: StopRecord,
    dest_stop: StopRecord,
    active_services: set[str],
    iso_date: str,
    max_transfer_allowed: int,
    is_recovery: bool = False,
) -> list[dict[str, Any]]:
    """Suggest opposite-side platforms or nearby walkable stops that provide a direct or fewer-transfer connection."""
    orig_near = _find_nearby_stops(conn, origin_stop, max_walk_meters=550)
    dest_near = _find_nearby_stops(conn, dest_stop, max_walk_meters=550)
    if not orig_near and not dest_near:
        return []

    # Candidate pairs sorted carefully: opposite platforms first, then single-side nearby stops.
    candidate_pairs: list[tuple[int, int, StopRecord, int, str, StopRecord, int, str]] = []
    seen_pairs: set[tuple[str, str]] = set()

    for d_rec, d_dist, d_rel in dest_near[:4]:
        key = (origin_stop.stop_id, d_rec.stop_id)
        if key not in seen_pairs and d_rec.stop_id != origin_stop.stop_id:
            seen_pairs.add(key)
            candidate_pairs.append(
                (0 if d_rel == "opposite_platform" else 1, d_dist, origin_stop, 0, "exact", d_rec, d_dist, d_rel)
            )

    for o_rec, o_dist, o_rel in orig_near[:4]:
        key = (o_rec.stop_id, dest_stop.stop_id)
        if key not in seen_pairs and o_rec.stop_id != dest_stop.stop_id:
            seen_pairs.add(key)
            candidate_pairs.append(
                (0 if o_rel == "opposite_platform" else 1, o_dist, o_rec, o_dist, o_rel, dest_stop, 0, "exact")
            )

    # Also test paired opposite-side platforms when both stops have opposite platforms within <= 150m.
    for o_rec, o_dist, o_rel in orig_near[:2]:
        if o_rel != "opposite_platform" or o_dist > 150:
            continue
        for d_rec, d_dist, d_rel in dest_near[:2]:
            if d_rel != "opposite_platform" or d_dist > 150 or o_rec.stop_id == d_rec.stop_id:
                continue
            key = (o_rec.stop_id, d_rec.stop_id)
            if key not in seen_pairs:
                seen_pairs.add(key)
                candidate_pairs.append((0, o_dist + d_dist, o_rec, o_dist, o_rel, d_rec, d_dist, d_rel))

    candidate_pairs.sort(key=lambda item: (item[0], item[1]))
    suggestions: list[dict[str, Any]] = []

    for _prio, total_walk, alt_o, o_walk, o_rel, alt_d, d_walk, d_rel in candidate_pairs[:12]:
        alt_routes = _find_direct_routes(
            conn, alt_o.stop_id, alt_d.stop_id, active_services, iso_date, is_recovery=is_recovery
        )
        if not alt_routes and max_transfer_allowed >= 1:
            alt_routes = _find_transfer_routes(
                conn, alt_o.stop_id, alt_d.stop_id, active_services, iso_date, is_recovery=is_recovery
            )
        if not alt_routes and max_transfer_allowed >= 2:
            alt_routes = _find_two_transfer_routes(
                conn, alt_o.stop_id, alt_d.stop_id, active_services, iso_date, is_recovery=is_recovery
            )
        if not alt_routes:
            continue

        best = alt_routes[0]
        if o_rel != "exact" and d_rel != "exact":
            changed_side = "both"
            relation = "opposite_platform"
            note = (
                f"Walk ~{o_walk}m to {alt_o.stop_name} (#{alt_o.stop_code or alt_o.stop_id}) "
                f"and ~{d_walk}m from {alt_d.stop_name} (#{alt_d.stop_code or alt_d.stop_id})"
            )
        elif d_rel != "exact":
            changed_side = "destination"
            relation = d_rel
            prefix = "Opposite-side platform" if d_rel == "opposite_platform" else "Nearby stop"
            note = f"{prefix}: ~{d_walk}m walk from {alt_d.stop_name} (#{alt_d.stop_code or alt_d.stop_id})"
        else:
            changed_side = "origin"
            relation = o_rel
            prefix = "Opposite-side platform" if o_rel == "opposite_platform" else "Nearby stop"
            note = f"{prefix}: ~{o_walk}m walk to {alt_o.stop_name} (#{alt_o.stop_code or alt_o.stop_id})"

        suggestions.append(
            {
                "alt_origin_stop": alt_o.to_dict(),
                "alt_destination_stop": alt_d.to_dict(),
                "origin_walk_meters": o_walk,
                "destination_walk_meters": d_walk,
                "total_walk_meters": total_walk,
                "changed_side": changed_side,
                "relation": relation,
                "best_transfer_count": best["transfer_count"],
                "best_route_label": best["label"],
                "best_stop_count": best["stop_count"],
                "best_fare_display": best.get("fare", {}).get("total_display"),
                "note": note,
            }
        )

    suggestions.sort(
        key=lambda s: (
            s["best_transfer_count"],
            0 if s["relation"] == "opposite_platform" else 1,
            0 if s["changed_side"] != "both" else 1,
            s["total_walk_meters"],
            s["best_stop_count"],
        )
    )
    return suggestions[:4]


def plan_journey(
    conn: Any,
    origin_query: Optional[str],
    destination_query: Optional[str],
    origin_stop_id: Optional[str] = None,
    destination_stop_id: Optional[str] = None,
    service_date: Optional[str] = None,
    is_recovery: bool = False,
) -> dict[str, Any]:
    """Shared deterministic GTFS planner used by both /api/plan and /api/recover."""
    origin_stop, origin_candidates = resolve_stop_input(
        conn, origin_query, origin_stop_id, "current stop" if is_recovery else "starting point"
    )
    dest_stop, dest_candidates = resolve_stop_input(conn, destination_query, destination_stop_id, "destination")

    if origin_candidates or dest_candidates:
        raise PlannerError(
            status_code=409,
            code="AMBIGUOUS_STOP",
            message="Multiple boarding stops match your selection. Please choose the exact stop.",
            extra={
                "origin_query": origin_query,
                "destination_query": destination_query,
                "resolved_origin": origin_stop.to_dict() if origin_stop else None,
                "resolved_destination": dest_stop.to_dict() if dest_stop else None,
                "origin_candidates": [c.to_dict() for c in origin_candidates],
                "destination_candidates": [c.to_dict() for c in dest_candidates],
            },
        )

    assert origin_stop is not None and dest_stop is not None
    if origin_stop.stop_id == dest_stop.stop_id:
        raise PlannerError(
            status_code=400,
            code="SAME_STOP",
            message="Starting point and destination must be different stops.",
        )

    _, iso_date, active_services = resolve_active_services(conn, service_date)

    routes = _find_direct_routes(
        conn, origin_stop.stop_id, dest_stop.stop_id, active_services, iso_date, is_recovery=is_recovery
    )
    if not routes:
        routes = _find_transfer_routes(
            conn, origin_stop.stop_id, dest_stop.stop_id, active_services, iso_date, is_recovery=is_recovery
        )

    nearby_alternatives: list[dict[str, Any]] = []
    if not routes:
        routes = _find_two_transfer_routes(
            conn, origin_stop.stop_id, dest_stop.stop_id, active_services, iso_date, is_recovery=is_recovery
        )
        nearby_alternatives = _find_nearby_alternatives(
            conn,
            origin_stop,
            dest_stop,
            active_services,
            iso_date,
            max_transfer_allowed=1 if routes else 2,
            is_recovery=is_recovery,
        )

    if not routes:
        raise PlannerError(
            status_code=404,
            code="NO_ROUTE_FOUND",
            message=(
                f"No direct, 1-transfer, or 2-transfer scheduled BMTC route was found from "
                f"{origin_stop.stop_name} to {dest_stop.stop_name} on {iso_date}."
            ),
            extra={
                "origin": origin_stop.stop_name,
                "destination": dest_stop.stop_name,
                "origin_stop": origin_stop.to_dict(),
                "destination_stop": dest_stop.to_dict(),
                "service_date": iso_date,
                "nearby_alternatives": nearby_alternatives,
            },
        )

    payload: dict[str, Any] = {
        "origin": origin_stop.stop_name,
        "destination": dest_stop.stop_name,
        "origin_stop": origin_stop.to_dict(),
        "destination_stop": dest_stop.to_dict(),
        "service_date": iso_date,
        "routes": routes,
        "mode": "gtfs",
        "schedule_note": f"Scheduled BMTC service for {iso_date} (Bengaluru time). Live vehicle arrivals are not included.",
        "notice": (
            f"Scheduled BMTC service for {iso_date} from community-maintained GTFS data (ODbL). "
            "Verify route signage before boarding; SafarSaathi is not affiliated with BMTC."
        ),
    }
    if nearby_alternatives:
        payload["nearby_alternatives"] = nearby_alternatives
    return payload
