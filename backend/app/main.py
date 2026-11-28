from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.gtfs_common import DEFAULT_DB_PATH
from app.gtfs_geometry import compute_itinerary_geometry
from app.gtfs_planner import (
    PlannerError,
    get_gtfs_health,
    list_locations,
    plan_journey,
    require_db,
    search_stops,
)


class PlanRequest(BaseModel):
    origin: Optional[str] = Field(default=None, max_length=120)
    origin_stop_id: Optional[str] = Field(default=None, max_length=120)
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


class GeometryLegRequest(BaseModel):
    trip_id: Optional[str] = Field(default=None, max_length=120)
    route_id: Optional[str] = Field(default=None, max_length=120)
    board_seq: Optional[int] = Field(default=None, ge=0)
    alight_seq: Optional[int] = Field(default=None, ge=0)
    stop_ids: list[str] = Field(default_factory=list, max_length=350)
    stop_sequences: list[int] = Field(default_factory=list, max_length=350)


class RouteGeometryRequest(BaseModel):
    route_id: Optional[str] = Field(default=None, max_length=240)
    legs: list[GeometryLegRequest] = Field(min_length=1, max_length=5)


def _resolve_db_path(app_instance: FastAPI) -> Path:
    configured = getattr(app_instance.state, "db_path", None)
    if configured:
        return Path(configured)
    env_path = os.environ.get("SAFARSAATHI_GTFS_DB")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def create_app(db_path: Optional[Path] = None) -> FastAPI:
    application = FastAPI(title="SafarSaathi API", version="0.2.0")
    application.state.db_path = db_path
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/api/health")
    def health():
        return get_gtfs_health(_resolve_db_path(application))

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

    @application.post("/api/tts/kn")
    async def tts_kannada(request: KannadaTtsRequest):
        """Kannada-only fallback speech synthesis when browser SpeechSynthesis has no kn-IN voice."""
        allowed_voices = {"kn-IN-SapnaNeural", "kn-IN-GaganNeural"}
        selected_voice = request.voice if request.voice in allowed_voices else "kn-IN-SapnaNeural"
        try:
            import edge_tts

            communicator = edge_tts.Communicate(request.text, selected_voice, rate="-6%")
            chunks: list[bytes] = []
            async for item in communicator.stream():
                if item.get("type") == "audio":
                    chunks.append(item["data"])
            if not chunks:
                raise RuntimeError("Empty audio stream returned.")
            return Response(content=b"".join(chunks), media_type="audio/mpeg")
        except Exception as exc:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "KN_TTS_UNAVAILABLE",
                    "message": (
                        "Kannada voice fallback could not synthesize audio. "
                        "Install the Windows Kannada speech voice or check internet connectivity."
                    ),
                    "reason": str(exc),
                },
            ) from exc

    return application


app = create_app()
