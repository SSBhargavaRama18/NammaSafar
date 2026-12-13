from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import secrets
import sqlite3
from typing import Any, Optional

DEFAULT_RUNTIME_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "runtime.sqlite"
ALLOWED_SHARE_DURATIONS: frozenset[int] = frozenset({15, 30, 60, 120})


def _utc_now(now_utc: Optional[datetime] = None) -> datetime:
    if now_utc is None:
        return datetime.now(timezone.utc)
    if now_utc.tzinfo is None:
        return now_utc.replace(tzinfo=timezone.utc)
    return now_utc.astimezone(timezone.utc)


def _format_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_utc(raw: str) -> datetime:
    normalized = raw.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _open_runtime_db(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS shared_journeys (
            token TEXT PRIMARY KEY,
            created_at_utc TEXT NOT NULL,
            expires_at_utc TEXT NOT NULL,
            duration_minutes INTEGER NOT NULL,
            origin_name TEXT NOT NULL,
            destination_name TEXT NOT NULL,
            via_stops_json TEXT NOT NULL DEFAULT '[]',
            route_summary_json TEXT NOT NULL,
            geometry_json TEXT NOT NULL,
            latest_lat REAL,
            latest_lng REAL,
            arc_distance_m REAL,
            current_stop_name TEXT,
            stops_remaining INTEGER,
            status TEXT NOT NULL DEFAULT 'active'
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_shared_journeys_expires ON shared_journeys(expires_at_utc)"
    )
    return conn


def _prune_expired(conn: sqlite3.Connection, now_dt: datetime) -> None:
    # Keep recently expired rows briefly so callers still see honest 410 expired status,
    # while pruning rows expired more than 24 hours ago.
    cutoff = _format_utc(now_dt - timedelta(hours=24))
    conn.execute("DELETE FROM shared_journeys WHERE expires_at_utc < ?", (cutoff,))


def create_shared_journey(
    db_path: Path,
    *,
    origin_name: str,
    destination_name: str,
    via_stops: Optional[list[dict[str, Any]]],
    route_summary: dict[str, Any],
    geometry: Optional[dict[str, Any]],
    duration_minutes: int,
    now_utc: Optional[datetime] = None,
) -> dict[str, Any]:
    if duration_minutes not in ALLOWED_SHARE_DURATIONS:
        raise ValueError("duration_minutes must be one of 15, 30, 60, or 120.")

    now_dt = _utc_now(now_utc)
    expires_dt = now_dt + timedelta(minutes=duration_minutes)
    token = secrets.token_urlsafe(18)

    created_iso = _format_utc(now_dt)
    expires_iso = _format_utc(expires_dt)

    first_lat: Optional[float] = None
    first_lng: Optional[float] = None
    stops_list = (route_summary or {}).get("stops") or []
    initial_stop = str(stops_list[0]) if stops_list else origin_name
    initial_rem = max(0, len(stops_list) - 1) if stops_list else None

    if geometry and isinstance(geometry.get("legs"), list) and geometry["legs"]:
        coords = geometry["legs"][0].get("coordinates") or []
        if coords and isinstance(coords[0], (list, tuple)) and len(coords[0]) >= 2:
            try:
                first_lat = float(coords[0][0])
                first_lng = float(coords[0][1])
            except (TypeError, ValueError):
                first_lat = None
                first_lng = None

    conn = _open_runtime_db(db_path)
    try:
        _prune_expired(conn, now_dt)
        conn.execute(
            """
            INSERT INTO shared_journeys (
                token, created_at_utc, expires_at_utc, duration_minutes,
                origin_name, destination_name, via_stops_json,
                route_summary_json, geometry_json,
                latest_lat, latest_lng, arc_distance_m,
                current_stop_name, stops_remaining, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                token,
                created_iso,
                expires_iso,
                duration_minutes,
                origin_name,
                destination_name,
                json.dumps(via_stops or [], ensure_ascii=False),
                json.dumps(route_summary or {}, ensure_ascii=False),
                json.dumps(geometry or {}, ensure_ascii=False),
                first_lat,
                first_lng,
                0.0,
                initial_stop,
                initial_rem,
                "active",
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "token": token,
        "created_at_utc": created_iso,
        "expires_at_utc": expires_iso,
        "duration_minutes": duration_minutes,
    }


def update_shared_journey(
    db_path: Path,
    token: str,
    *,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    arc_distance_m: Optional[float] = None,
    current_stop_name: Optional[str] = None,
    stops_remaining: Optional[int] = None,
    status: Optional[str] = None,
    now_utc: Optional[datetime] = None,
) -> tuple[Optional[dict[str, Any]], str]:
    now_dt = _utc_now(now_utc)
    conn = _open_runtime_db(db_path)
    try:
        row = conn.execute(
            "SELECT token, expires_at_utc, status FROM shared_journeys WHERE token = ? LIMIT 1",
            (token,),
        ).fetchone()
        if not row:
            return None, "NOT_FOUND"
        expires_dt = _parse_utc(str(row["expires_at_utc"]))
        if now_dt >= expires_dt:
            return {"expired": True, "token": token, "expires_at_utc": row["expires_at_utc"]}, "EXPIRED"

        next_status = (status or str(row["status"]) or "active").strip() or "active"
        conn.execute(
            """
            UPDATE shared_journeys
            SET latest_lat = COALESCE(?, latest_lat),
                latest_lng = COALESCE(?, latest_lng),
                arc_distance_m = COALESCE(?, arc_distance_m),
                current_stop_name = COALESCE(?, current_stop_name),
                stops_remaining = COALESCE(?, stops_remaining),
                status = ?
            WHERE token = ?
            """,
            (lat, lng, arc_distance_m, current_stop_name, stops_remaining, next_status, token),
        )
        conn.commit()
        rem_sec = max(0, int((expires_dt - now_dt).total_seconds()))
        return {
            "ok": True,
            "expired": False,
            "token": token,
            "status": next_status,
            "remaining_seconds": rem_sec,
            "expires_at_utc": row["expires_at_utc"],
        }, "OK"
    finally:
        conn.close()


def get_shared_journey(
    db_path: Path,
    token: str,
    *,
    now_utc: Optional[datetime] = None,
) -> tuple[Optional[dict[str, Any]], str]:
    now_dt = _utc_now(now_utc)
    conn = _open_runtime_db(db_path)
    try:
        row = conn.execute("SELECT * FROM shared_journeys WHERE token = ? LIMIT 1", (token,)).fetchone()
        if not row:
            return None, "NOT_FOUND"
        expires_dt = _parse_utc(str(row["expires_at_utc"]))
        if now_dt >= expires_dt:
            return {
                "expired": True,
                "token": token,
                "expires_at_utc": row["expires_at_utc"],
            }, "EXPIRED"

        rem_sec = max(0, int((expires_dt - now_dt).total_seconds()))
        return {
            "expired": False,
            "token": str(row["token"]),
            "created_at_utc": str(row["created_at_utc"]),
            "expires_at_utc": str(row["expires_at_utc"]),
            "remaining_seconds": rem_sec,
            "duration_minutes": int(row["duration_minutes"]),
            "origin_name": str(row["origin_name"]),
            "destination_name": str(row["destination_name"]),
            "via_stops": json.loads(str(row["via_stops_json"] or "[]")),
            "route_summary": json.loads(str(row["route_summary_json"] or "{}")),
            "geometry": json.loads(str(row["geometry_json"] or "{}")),
            "latest_lat": row["latest_lat"],
            "latest_lng": row["latest_lng"],
            "arc_distance_m": row["arc_distance_m"],
            "current_stop_name": row["current_stop_name"],
            "stops_remaining": row["stops_remaining"],
            "status": str(row["status"] or "active"),
        }, "OK"
    finally:
        conn.close()
