from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional
from unittest.mock import patch
from urllib.parse import urlencode

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.gtfs_importer import GTFSImportError, import_gtfs_zip
from app.main import create_app


def _write_gtfs_zip(zip_path: Path, files: dict[str, str]) -> None:
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content.lstrip("\n"))


async def _asgi_request(
    app: Any,
    method: str,
    path: str,
    query: Optional[dict[str, Any]] = None,
    json_body: Optional[dict[str, Any]] = None,
) -> tuple[int, dict[str, Any]]:
    query_string = urlencode(query or {}).encode("utf-8")
    body_bytes = json.dumps(json_body).encode("utf-8") if json_body is not None else b""
    headers = [(b"host", b"testserver")]
    if json_body is not None:
        headers.append((b"content-type", b"application/json"))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("utf-8"),
        "query_string": query_string,
        "headers": headers,
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
    }

    sent_body = False
    response_status = 500
    response_headers: dict[str, str] = {}
    chunks: list[bytes] = []

    async def receive() -> dict[str, Any]:
        nonlocal sent_body
        if not sent_body:
            sent_body = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        nonlocal response_status
        if message["type"] == "http.response.start":
            response_status = int(message["status"])
            response_headers.update(
                {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in message.get("headers", [])}
            )
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))

    await app(scope, receive, send)
    raw_bytes = b"".join(chunks)
    raw_text = raw_bytes.decode("utf-8", errors="replace")
    try:
        parsed = json.loads(raw_text) if raw_text else {}
    except json.JSONDecodeError:
        parsed = {"raw_bytes": raw_bytes, "content_type": response_headers.get("content-type", "")}
    return response_status, parsed


def call_api(
    app: Any,
    method: str,
    path: str,
    query: Optional[dict[str, Any]] = None,
    json_body: Optional[dict[str, Any]] = None,
) -> tuple[int, dict[str, Any]]:
    return asyncio.run(_asgi_request(app, method, path, query=query, json_body=json_body))


def _base_fixture_files() -> dict[str, str]:
    return {
        "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
        "feed_info.txt": """
feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version
TestPublisher,https://example.org,en,20261101,20261130,test-1
""",
        "attributions.txt": """
attribution_id,organization_name,is_producer,is_operator,is_authority,attribution_url
bmtc,BMTC,0,1,1,https://mybmtc.karnataka.gov.in/english
""",
        "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station,platform_code
S1,1001,Alpha Hub,12.9700,77.5700,,,
S2,1002,Beta Point,12.9600,77.5800,,,
S3,1003,Gamma Gate,12.9500,77.5900,,,
J_NORTH,2001,Junction,12.9400,77.6000,,,N1
J_SOUTH,2002,Junction,12.9405,77.6005,,,S2
X_OK,3001,Interchange Hub,12.9300,77.6100,,,
X_TIGHT,3002,Tight Hub,12.9310,77.6110,,,
TWIN_A,3003,Twin Plaza,12.9320,77.6120,,,
TWIN_B,3004,Twin Plaza,12.9325,77.6125,,,
WALK_A,3005,Walk Bay A,12.9330,77.6130,,,
WALK_B,3006,Walk Bay B,12.9335,77.6135,,,
DEST_X,4001,Delta End,12.9200,77.6200,,,
DEST_WALK,4002,Epsilon End,12.9100,77.6300,,,
DEST_TWIN,4003,Twin Dest,12.9150,77.6350,,,
NO_BOARD,5001,Dropoff Only Stop,12.9000,77.6400,,,
NO_ALIGHT,5002,Pickup Only Stop,12.9050,77.6450,,,
DEST_PD,5003,PD End,12.9080,77.6480,,,
LOOP_A,6001,Loop Center,12.8900,77.6500,,,
LOOP_B,6002,Loop Mid,12.8910,77.6510,,,
LOOP_C,6003,Loop End,12.8920,77.6520,,,
ISOLATED,7001,Lonely Stop,12.8800,77.6600,,,
UNUSED_PARENT,,Unused Station,12.9700,77.5700,1,,
""",
        "translations.txt": """
table_name,field_name,record_id,language,translation
stops,stop_name,S1,kn,ಆಲ್ಫಾ ಹಬ್
stops,stop_name,S3,kn,ಗಾಮಾ ಗೇಟ್
""",
        "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_type
R_101,BMTC,101,Alpha to Gamma,3
R_102,BMTC,102,Junction to Delta,3
R_201,BMTC,201,Interchange Feeder,3
R_202,BMTC,202,Delta Express,3
R_301,BMTC,301,Walk Leg 1,3
R_302,BMTC,302,Walk Leg 2,3
R_401,BMTC,401,Twin Leg 1,3
R_402,BMTC,402,Twin Leg 2,3
R_PD,BMTC,505,Pickup Dropoff Line,3
R_LOOP,BMTC,606,Circular Loop,3
R_ISO,BMTC,707,Isolated Line,3
""",
        "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WKDAY,1,1,1,1,1,1,0,20261101,20261130
""",
        "transfers.txt": """
from_stop_id,to_stop_id,transfer_type,min_transfer_time
X_OK,X_OK,2,180
X_TIGHT,X_TIGHT,2,300
WALK_A,WALK_B,2,120
""",
        "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R_101,WKDAY,T101_F1,Gamma Gate,0
R_101,WKDAY,T101_F2,Gamma Gate,0
R_101,WKDAY,T101_R1,Alpha Hub,1
R_102,WKDAY,T102_J1,Delta End,0
R_ISO,WKDAY,T102_J2,Lonely Stop,1
R_201,WKDAY,T201_1,Interchange Hub,0
R_202,WKDAY,T202_OK,Delta End,0
R_202,WKDAY,T202_LATE,Delta End,0
R_201,WKDAY,T201_TIGHT,Tight Hub,0
R_202,WKDAY,T202_TIGHT,Delta End,0
R_301,WKDAY,T301_1,Walk Bay A,0
R_302,WKDAY,T302_1,Epsilon End,0
R_401,WKDAY,T401_1,Twin Plaza,0
R_402,WKDAY,T402_1,Twin Dest,0
R_PD,WKDAY,TPD_1,PD End,0
R_LOOP,WKDAY,TLOOP_1,Loop End,0
R_ISO,WKDAY,TISO_1,Lonely Stop,0
""",
        "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T101_F1,08:00:00,08:00:00,S1,1,0,0
T101_F1,08:10:00,08:10:00,S2,2,0,0
T101_F1,08:20:00,08:20:00,S3,3,0,0
T101_F2,09:00:00,09:00:00,S1,1,0,0
T101_F2,09:10:00,09:10:00,S2,2,0,0
T101_F2,09:20:00,09:20:00,S3,3,0,0
T101_R1,10:00:00,10:00:00,S3,1,0,0
T101_R1,10:10:00,10:10:00,S2,2,0,0
T101_R1,10:20:00,10:20:00,S1,3,0,0
T102_J1,11:00:00,11:00:00,J_NORTH,1,0,0
T102_J1,11:15:00,11:15:00,DEST_X,2,0,0
T102_J2,11:30:00,11:30:00,J_SOUTH,1,0,0
T102_J2,11:40:00,11:40:00,ISOLATED,2,0,0
T201_1,10:00:00,10:00:00,S1,1,0,0
T201_1,10:10:00,10:10:00,X_OK,2,0,0
T202_OK,10:15:00,10:15:00,X_OK,1,0,0
T202_OK,10:30:00,10:30:00,DEST_X,2,0,0
T202_LATE,24:30:00,24:30:00,S2,1,0,0
T202_LATE,25:00:00,25:00:00,DEST_X,2,0,0
T201_TIGHT,12:00:00,12:00:00,S2,1,0,0
T201_TIGHT,12:10:00,12:10:00,X_TIGHT,2,0,0
T202_TIGHT,12:12:00,12:12:00,X_TIGHT,1,0,0
T202_TIGHT,12:25:00,12:25:00,LOOP_C,2,0,0
T301_1,13:00:00,13:00:00,S1,1,0,0
T301_1,13:10:00,13:10:00,WALK_A,2,0,0
T302_1,13:15:00,13:15:00,WALK_B,1,0,0
T302_1,13:30:00,13:30:00,DEST_WALK,2,0,0
T401_1,14:00:00,14:00:00,S1,1,0,0
T401_1,14:10:00,14:10:00,TWIN_A,2,0,0
T402_1,14:20:00,14:20:00,TWIN_B,1,0,0
T402_1,14:35:00,14:35:00,DEST_TWIN,2,0,0
TPD_1,15:00:00,15:00:00,NO_BOARD,1,1,0
TPD_1,15:10:00,15:10:00,NO_ALIGHT,2,0,1
TPD_1,15:20:00,15:20:00,DEST_PD,3,0,0
TLOOP_1,16:00:00,16:00:00,LOOP_A,1,0,0
TLOOP_1,16:10:00,16:10:00,LOOP_B,2,0,0
TLOOP_1,16:20:00,16:20:00,LOOP_A,3,0,0
TLOOP_1,16:30:00,16:30:00,LOOP_C,4,0,0
TISO_1,17:00:00,17:00:00,ISOLATED,1,0,0
""",
    }


class GTFSIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.zip_path = self.root / "fixture.zip"
        self.db_path = self.root / "fixture.sqlite"

    def tearDown(self) -> None:
        self.tempdir.cleanup()

    def test_missing_database_returns_setup_required_and_503(self) -> None:
        app = create_app(self.root / "does_not_exist.sqlite")
        status, health = call_api(app, "GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertFalse(health["gtfs_ready"])
        self.assertEqual(health["status"], "setup_required")

        for method, path, body in [
            ("GET", "/api/stops/search", None),
            ("GET", "/api/locations", None),
            ("POST", "/api/plan", {"origin": "Alpha Hub", "destination": "Gamma Gate"}),
            ("POST", "/api/recover", {"current_stop": "Beta Point", "destination": "Gamma Gate"}),
        ]:
            code, payload = call_api(app, method, path, query={"q": "Alpha"} if "search" in path else None, json_body=body)
            self.assertEqual(code, 503)
            self.assertEqual(payload["detail"]["code"], "GTFS_NOT_READY")

    def test_calendar_only_direct_reverse_dedup_loop_pickup_dropoff_and_24h(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path, downloaded_from="local:fixture.zip")
        app = create_app(self.db_path)

        # Health & counts
        status, health = call_api(app, "GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(health["gtfs_ready"])
        self.assertEqual(health["counts"]["routes"], 11)
        self.assertEqual(health["counts"]["stops"], 22)

        # Direct forward journey (also verifies deduplication across 08:00 and 09:00 departures)
        status, plan = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "Alpha Hub", "destination": "Gamma Gate", "service_date": "2026-11-18"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(len(plan["routes"]), 1)
        route = plan["routes"][0]
        self.assertEqual(route["transfer_count"], 0)
        self.assertEqual(route["stop_count"], 2)
        self.assertEqual(route["stops"], ["Alpha Hub", "Beta Point", "Gamma Gate"])
        self.assertEqual(route["segments"][0]["route_short_name"], "101")
        self.assertEqual(route["segments"][0]["headsign"], "Gamma Gate")
        self.assertEqual(route["segments"][0]["direction_id"], "0")
        self.assertEqual(route["segments"][0]["departures_on_date"], 2)

        # Reverse direction uses actual return trip (direction_id=1)
        status, rev = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "Gamma Gate", "destination": "Alpha Hub", "service_date": "2026-11-18"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(rev["routes"][0]["segments"][0]["direction_id"], "1")
        self.assertEqual(rev["routes"][0]["segments"][0]["headsign"], "Alpha Hub")
        self.assertEqual(rev["routes"][0]["stops"], ["Gamma Gate", "Beta Point", "Alpha Hub"])

        # Translations lookup (Kannada stop name -> Alpha Hub / Gamma Gate)
        status, kn_search = call_api(app, "GET", "/api/stops/search", query={"q": "ಆಲ್ಫಾ ಹಬ್"})
        self.assertEqual(status, 200)
        self.assertEqual(kn_search["stops"][0]["stop_id"], "S1")
        status, kn_plan = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "ಆಲ್ಫಾ ಹಬ್", "destination": "ಗಾಮಾ ಗೇಟ್", "service_date": "2026-11-18"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(kn_plan["origin_stop"]["stop_id"], "S1")

        # Loop trip chooses shorter 2nd occurrence (LOOP_A seq=3 -> LOOP_C seq=4 = 1 stop)
        status, loop_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "LOOP_A", "destination_stop_id": "LOOP_C", "service_date": "2026-11-18"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(loop_res["routes"][0]["stop_count"], 1)
        self.assertEqual(loop_res["routes"][0]["stops"], ["Loop Center", "Loop End"])

        # Pickup/drop-off restrictions enforced
        st_no_board, _ = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "NO_BOARD", "destination_stop_id": "DEST_PD", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_no_board, 404)
        st_no_alight, _ = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "NO_BOARD", "destination_stop_id": "NO_ALIGHT", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_no_alight, 404)
        st_valid_pd, pd_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "NO_ALIGHT", "destination_stop_id": "DEST_PD", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_valid_pd, 200)
        self.assertEqual(pd_res["routes"][0]["stop_count"], 1)

        # GTFS times >= 24:00:00 work cleanly
        st_24h, res_24h = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S2", "destination_stop_id": "DEST_X", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_24h, 200)
        self.assertEqual(res_24h["routes"][0]["segments"][0]["sample_departure_time"], "24:30:00")
        self.assertEqual(res_24h["routes"][0]["segments"][0]["sample_arrival_time"], "25:00:00")

        # Out-of-range date vs valid date with no service (Sunday) vs valid date with no route
        st_oor, oor_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": "2025-01-01"},
        )
        self.assertEqual(st_oor, 404)
        self.assertEqual(oor_err["detail"]["code"], "DATE_OUT_OF_RANGE")

        st_sun, sun_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": "2026-11-22"},
        )
        self.assertEqual(st_sun, 404)
        self.assertEqual(sun_err["detail"]["code"], "NO_ACTIVE_SERVICE")

        st_noroute, noroute_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "ISOLATED", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_noroute, 404)
        self.assertEqual(noroute_err["detail"]["code"], "NO_ROUTE_FOUND")

    def test_duplicate_stop_names_ambiguity_and_stop_id_selection(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        status, search = call_api(app, "GET", "/api/stops/search", query={"q": "Junction"})
        self.assertEqual(status, 200)
        ids = {s["stop_id"] for s in search["stops"]}
        self.assertEqual(ids, {"J_NORTH", "J_SOUTH"})
        self.assertTrue(all(s["duplicate_name_count"] == 2 for s in search["stops"]))

        # Ambiguous name without stop_id triggers 409 AMBIGUOUS_STOP
        st_ambig, ambig = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "Junction", "destination": "Delta End", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_ambig, 409)
        self.assertEqual(ambig["detail"]["code"], "AMBIGUOUS_STOP")
        self.assertEqual(len(ambig["detail"]["origin_candidates"]), 2)
        self.assertEqual(ambig["detail"]["resolved_destination"]["stop_id"], "DEST_X")

        # Choosing exact stop_id J_NORTH finds Bus 102; J_SOUTH has no route to Delta End
        st_ok, plan_ok = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "Junction", "origin_stop_id": "J_NORTH", "destination_stop_id": "DEST_X", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_ok, 200)
        self.assertEqual(plan_ok["routes"][0]["segments"][0]["route_short_name"], "102")

        st_none, _ = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "J_SOUTH", "destination_stop_id": "DEST_X", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_none, 404)

    def test_transfers_feasible_impossible_explicit_and_name_only_blocked(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # Feasible same-stop transfer (arr 10:10 + 180s <= dep 10:15 via X_OK)
        st_xfer, xfer = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "DEST_X", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_xfer, 200)
        matching_ok = [r for r in xfer["routes"] if r["transfer_stop"] == "Interchange Hub"]
        self.assertTrue(matching_ok)
        r = matching_ok[0]
        self.assertEqual(r["transfer_count"], 1)
        self.assertEqual(r["stop_count"], 2)
        self.assertEqual([s["route_short_name"] for s in r["segments"]], ["201", "202"])

        # Impossible transfer: X_TIGHT has min_transfer_time=300s, arr 12:10 vs dep 12:12 (only 120s)
        st_imp, imp_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S2", "destination_stop_id": "LOOP_C", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_imp, 404)
        self.assertEqual(imp_err["detail"]["code"], "NO_ROUTE_FOUND")

        # Matching display names alone ("Twin Plaza" TWIN_A vs TWIN_B) without transfers.txt must NOT transfer
        st_twin, twin_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "DEST_TWIN", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_twin, 404)
        self.assertEqual(twin_err["detail"]["code"], "NO_ROUTE_FOUND")

        # Explicit transfers.txt link (WALK_A -> WALK_B, min_transfer_time=120s, 13:10 -> 13:15) succeeds
        st_walk, walk_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "DEST_WALK", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_walk, 200)
        self.assertEqual(walk_res["routes"][0]["transfer_count"], 1)
        self.assertEqual(walk_res["routes"][0]["transfer_details"]["from_stop_id"], "WALK_A")
        self.assertEqual(walk_res["routes"][0]["transfer_details"]["to_stop_id"], "WALK_B")

    def test_calendar_dates_additions_removals_and_recovery(self) -> None:
        files = _base_fixture_files()
        files["calendar_dates.txt"] = """
service_id,date,exception_type
WKDAY,20261118,2
WKDAY,20261122,1
"""
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # Removal on Wednesday 2026-11-18 -> no active service
        st_rem, rem_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_rem, 404)
        self.assertEqual(rem_err["detail"]["code"], "NO_ACTIVE_SERVICE")

        # Addition on Sunday 2026-11-22 -> service runs & recovery from S2 -> S3 succeeds
        st_rec, rec = call_api(
            app,
            "POST",
            "/api/recover",
            json_body={"current_stop": "Beta Point", "destination": "Gamma Gate", "service_date": "2026-11-22"},
        )
        self.assertEqual(st_rec, 200)
        self.assertEqual(rec["current_stop"], "Beta Point")
        self.assertEqual(rec["routes"][0]["stop_count"], 1)
        self.assertEqual(rec["routes"][0]["stops"], ["Beta Point", "Gamma Gate"])

    def test_failed_reimport_preserves_previous_working_database(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # Verify initial DB works
        st_before, health_before = call_api(app, "GET", "/api/health")
        self.assertEqual(st_before, 200)
        old_sha = health_before["zip_sha256"]

        # 1. Corrupt ZIP failure
        bad_zip = self.root / "bad.zip"
        bad_zip.write_text("not a valid zip", encoding="utf-8")
        with self.assertRaises(GTFSImportError):
            import_gtfs_zip(bad_zip, self.db_path)

        # 2. Simulated failure mid-import after loading tables
        def fail_midway(_conn: Any) -> None:
            raise RuntimeError("Simulated crash during re-import")

        with self.assertRaises(GTFSImportError):
            import_gtfs_zip(self.zip_path, self.db_path, post_load_hook=fail_midway)

        # Ensure no temp DB files leaked and old DB is completely intact
        leftover_tmps = [p for p in self.root.iterdir() if ".tmp." in p.name]
        self.assertEqual(leftover_tmps, [])

        st_after, health_after = call_api(app, "GET", "/api/health")
        self.assertEqual(st_after, 200)
        self.assertTrue(health_after["gtfs_ready"])
        self.assertEqual(health_after["zip_sha256"], old_sha)

        st_plan, plan_after = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_plan, 200)
        self.assertEqual(plan_after["routes"][0]["segments"][0]["route_short_name"], "101")

    def test_omitted_and_blank_service_date_use_agency_timezone_today(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # 2026-11-17 20:00:00 UTC is 2026-11-18 01:30:00+05:30 in Asia/Kolkata.
        fixed_utc = datetime(2026, 11, 17, 20, 0, 0, tzinfo=timezone.utc)
        with patch("app.gtfs_planner._current_utc_now", return_value=fixed_utc):
            for body in (
                {"origin_stop_id": "S1", "destination_stop_id": "S3"},
                {"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": ""},
                {"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": "   "},
            ):
                status, plan = call_api(app, "POST", "/api/plan", json_body=body)
                self.assertEqual(status, 200)
                self.assertEqual(plan["service_date"], "2026-11-18")
                self.assertEqual(plan["routes"][0]["segments"][0]["route_short_name"], "101")

            for body in (
                {"current_stop_id": "S2", "destination_stop_id": "S3"},
                {"current_stop_id": "S2", "destination_stop_id": "S3", "service_date": ""},
            ):
                status, rec = call_api(app, "POST", "/api/recover", json_body=body)
                self.assertEqual(status, 200)
                self.assertEqual(rec["service_date"], "2026-11-18")
                self.assertEqual(rec["routes"][0]["stops"], ["Beta Point", "Gamma Gate"])

        # Explicit invalid date validation remains intact.
        st_bad, bad_err = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "S1", "destination_stop_id": "S3", "service_date": "not-a-date"},
        )
        self.assertEqual(st_bad, 400)
        self.assertEqual(bad_err["detail"]["code"], "INVALID_DATE")

    def test_fares_direct_separate_transfer_supported_transfer_class_mismatch_and_missing(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
A,101,Origin Stop,12.97,77.57,ZA
A_PLAT,102,Origin Platform,12.9701,77.5701,ZA
B,103,Mid Stop,12.96,77.58,ZB
C,104,End Stop,12.95,77.59,ZC
X1,105,Transfer Stop,12.94,77.60,ZX1
D1,106,Far Stop,12.93,77.61,ZD1
X2,107,Quick Hub,12.92,77.62,ZX2
D2,108,Quick End,12.91,77.63,ZD2
X3,109,Slow Hub,12.90,77.64,ZX3
D3,110,Slow End,12.89,77.65,ZD3
X4,111,Partial Hub,12.88,77.66,ZX4
D4,112,Missing End,12.87,77.67,ZD4
CA,113,Contains Start,12.86,77.68,ZCA
CB,114,Contains Mid,12.85,77.69,ZCB
CC,115,Contains End,12.84,77.70,ZCC
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_desc,route_type
R_DIR,BMTC,101,Origin to End,Mobile ticketing; Ordinary,3
R_KIA,BMTC,KIA-1,Origin to End Airport,Mobile ticketing; Vayu Vajra,3
R_SEP1,BMTC,201,Origin to X1,Mobile ticketing; Ordinary,3
R_SEP2,BMTC,202,X1 to D1,Mobile ticketing; Ordinary,3
R_XOK1,BMTC,301,Origin to X2,Mobile ticketing; Ordinary,3
R_XOK2,BMTC,302,X2 to D2,Mobile ticketing; Ordinary,3
R_XEXP1,BMTC,401,Origin to X3,Mobile ticketing; Ordinary,3
R_XEXP2,BMTC,402,X3 to D3,Mobile ticketing; Ordinary,3
R_PART1,BMTC,501,Origin to X4,Mobile ticketing; Ordinary,3
R_PART2,BMTC,502,X4 to D4,Ordinary,3
R_CONT,BMTC,601,Contains Route,Mobile ticketing; Ordinary,3
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
ALL,1,1,1,1,1,1,1,20261101,20261130
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R_DIR,ALL,TD_1,End Stop,0
R_KIA,ALL,TK_1,End Stop Airport,0
R_SEP1,ALL,TS_1,Transfer Stop,0
R_SEP2,ALL,TS_2,Far Stop,0
R_XOK1,ALL,TXO_1,Quick Hub,0
R_XOK2,ALL,TXO_2,Quick End,0
R_XEXP1,ALL,TXE_1,Slow Hub,0
R_XEXP2,ALL,TXE_2,Slow End,0
R_PART1,ALL,TP_1,Partial Hub,0
R_PART2,ALL,TP_2,Missing End,0
R_CONT,ALL,TC_FAIL,Contains End,0
R_CONT,ALL,TC_OK,Contains End,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence
TD_1,08:00:00,08:00:00,A_PLAT,1
TD_1,08:10:00,08:10:00,B,2
TD_1,08:20:00,08:20:00,C,3
TK_1,08:05:00,08:05:00,A,1
TK_1,08:25:00,08:25:00,C,2
TS_1,09:00:00,09:00:00,A,1
TS_1,09:10:00,09:10:00,X1,2
TS_2,09:15:00,09:15:00,X1,1
TS_2,09:30:00,09:30:00,D1,2
TXO_1,10:00:00,10:00:00,A,1
TXO_1,10:10:00,10:10:00,X2,2
TXO_2,10:15:00,10:15:00,X2,1
TXO_2,10:25:00,10:25:00,D2,2
TXE_1,11:00:00,11:00:00,A,1
TXE_1,11:10:00,11:10:00,X3,2
TXE_2,12:00:00,12:00:00,X3,1
TXE_2,12:15:00,12:15:00,D3,2
TP_1,13:00:00,13:00:00,A,1
TP_1,13:10:00,13:10:00,X4,2
TP_2,13:15:00,13:15:00,X4,1
TP_2,13:30:00,13:30:00,D4,2
TC_FAIL,14:00:00,14:00:00,CA,1
TC_FAIL,14:10:00,14:10:00,X1,2
TC_FAIL,14:20:00,14:20:00,CC,3
TC_OK,15:00:00,15:00:00,CA,1
TC_OK,15:10:00,15:10:00,CB,2
TC_OK,15:20:00,15:20:00,CC,3
""",
            "fare_attributes.txt": """
fare_id,price,currency_type,payment_method,transfers,transfer_duration,agency_id
F_DIR,40.00,INR,0,0,0,BMTC
F_REC,12.50,INR,0,0,0,BMTC
F_ORD18,18.00,INR,0,0,0,BMTC
F_ORD35,35.00,INR,0,0,0,BMTC
F_XFER,25.00,INR,0,1,1800,BMTC
F_CONT_OK,22.00,INR,0,0,0,BMTC
""",
            "fare_rules.txt": """
fare_id,route_id,origin_id,destination_id,contains_id
F_DIR,R_DIR,ZA,ZC,
F_DIR,,ZA,ZC,
F_REC,R_DIR,ZB,ZC,
F_ORD18,R_SEP1,ZA,ZX1,
F_ORD35,R_SEP2,ZX1,ZD1,
F_ORD18,R_XOK1,ZA,ZX2,
F_ORD35,R_XOK2,ZX2,ZD2,
F_XFER,R_XOK1,ZA,ZD2,
F_XFER,R_XOK2,ZA,ZD2,
F_ORD18,R_XEXP1,ZA,ZX3,
F_ORD35,R_XEXP2,ZX3,ZD3,
F_XFER,R_XEXP1,ZA,ZD3,
F_XFER,R_XEXP2,ZA,ZD3,
F_ORD18,R_PART1,ZA,ZX4,
F_CONT_OK,R_CONT,,,ZCA
F_CONT_OK,R_CONT,,,ZCB
F_CONT_OK,R_CONT,,,ZCC
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # 1. Direct fare via stop.zone_id (A_PLAT -> ZA, C -> ZC) + service-class mismatch (R_KIA must NOT get F_DIR!)
        st, res = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "A_PLAT", "destination_stop_id": "C", "service_date": "2026-11-18"})
        self.assertEqual(st, 200)
        self.assertEqual(res["routes"][0]["fare"]["status"], "priced")
        self.assertEqual(res["routes"][0]["fare"]["total_paise"], 4000)
        self.assertEqual(res["routes"][0]["fare"]["total_display"], "₹40")
        self.assertFalse(res["routes"][0]["fare"]["is_recovery_remaining"])

        # A -> C has both R_DIR (₹40) and R_KIA (Vayu Vajra with no fare_rule).
        # R_KIA must report unavailable rather than inheriting the generic F_DIR ordinary rule.
        st_ac, res_ac = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "A", "destination_stop_id": "C", "service_date": "2026-11-18"})
        self.assertEqual(st_ac, 200)
        by_bus = {r["segments"][0]["route_short_name"]: r["fare"] for r in res_ac["routes"]}
        self.assertEqual(by_bus["KIA-1"]["status"], "unavailable")
        self.assertIsNone(by_bus["KIA-1"]["total_paise"])
        self.assertEqual(by_bus["KIA-1"]["label"], "Fare unavailable")

        # contains_id zone traversal: CA->CB->CC stays inside {ZCA, ZCB, ZCC} (₹22); CA->X1->CC visits ZX1 so unavailable!
        st_cont, res_cont = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "CA", "destination_stop_id": "CC", "service_date": "2026-11-18"})
        self.assertEqual(st_cont, 200)
        cont_by_stops = {tuple(r["stops"]): r["fare"] for r in res_cont["routes"]}
        self.assertEqual(cont_by_stops[("Contains Start", "Contains Mid", "Contains End")]["total_paise"], 2200)
        self.assertEqual(cont_by_stops[("Contains Start", "Transfer Stop", "Contains End")]["status"], "unavailable")

        # 2. Recovery remaining fare (B -> C = ₹12.50, decimal paise preserved)
        st_rec, rec = call_api(app, "POST", "/api/recover", json_body={"current_stop_id": "B", "destination_stop_id": "C", "service_date": "2026-11-18"})
        self.assertEqual(st_rec, 200)
        self.assertEqual(rec["routes"][0]["fare"]["total_paise"], 1250)
        self.assertEqual(rec["routes"][0]["fare"]["total_display"], "₹12.50")
        self.assertTrue(rec["routes"][0]["fare"]["is_recovery_remaining"])
        self.assertEqual(rec["routes"][0]["fare"]["label"], "Estimated remaining fare ₹12.50")

        # 3. Two separately priced buses (transfers=0 -> ₹18 + ₹35 = ₹53)
        st_sep, sep = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "A", "destination_stop_id": "D1", "service_date": "2026-11-18"})
        self.assertEqual(st_sep, 200)
        f_sep = sep["routes"][0]["fare"]
        self.assertEqual(f_sep["status"], "priced")
        self.assertEqual(f_sep["ticket_model"], "separate_tickets")
        self.assertEqual(f_sep["total_paise"], 5300)
        self.assertEqual(f_sep["total_display"], "₹53")
        self.assertEqual([l["amount_paise"] for l in f_sep["legs"]], [1800, 3500])

        # 4. Supported transfer fare within 30-min transfer_duration (10:00 -> 10:15 => ₹25)
        st_xok, xok = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "A", "destination_stop_id": "D2", "service_date": "2026-11-18"})
        self.assertEqual(st_xok, 200)
        f_xok = xok["routes"][0]["fare"]
        self.assertEqual(f_xok["status"], "priced")
        self.assertEqual(f_xok["ticket_model"], "single_transfer_ticket")
        self.assertEqual(f_xok["total_paise"], 2500)
        self.assertEqual(f_xok["total_display"], "₹25")
        self.assertEqual(f_xok["matched_fare_ids"], ["F_XFER"])

        # Transfer exceeding transfer_duration (11:00 -> 12:00 = 60 min > 30 min) falls back to separate tickets
        st_xexp, xexp = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "A", "destination_stop_id": "D3", "service_date": "2026-11-18"})
        self.assertEqual(st_xexp, 200)
        f_xexp = xexp["routes"][0]["fare"]
        self.assertEqual(f_xexp["ticket_model"], "separate_tickets")
        self.assertEqual(f_xexp["total_paise"], 5300)

        # 5. Missing leg fare on transfer -> partial status, priced leg kept, total unavailable (never partial sum or ₹0)
        st_part, part = call_api(app, "POST", "/api/plan", json_body={"origin_stop_id": "A", "destination_stop_id": "D4", "service_date": "2026-11-18"})
        self.assertEqual(st_part, 200)
        f_part = part["routes"][0]["fare"]
        self.assertEqual(f_part["status"], "partial")
        self.assertIsNone(f_part["total_paise"])
        self.assertEqual(f_part["label"], "Total fare unavailable")
        self.assertEqual(f_part["legs"][0]["amount_paise"], 1800)
        self.assertEqual(f_part["legs"][1]["status"], "unavailable")
        self.assertIsNone(f_part["legs"][1]["amount_paise"])

    def test_indic_stop_resolution_stops_kn_and_kn_tts(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
MAJ1,1001,Kempegowda Bus Station(Majestic/KBS),12.977,77.572,Z1
SLK1,1002,Central Silk Board,12.917,77.623,Z2
ELC1,1003,Electronic City,12.845,77.660,Z3
KRM1,1004,Koramangala,12.935,77.624,Z4
KNG1,1005,Kengeri,12.907,77.485,Z5
BNS1,1006,Banashankari Bus Station,12.925,77.546,Z6
""",
            "translations.txt": """
table_name,field_name,record_id,language,translation
stops,stop_name,MAJ1,kn,ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ (ಮೆಜೆಸ್ಟಿಕ್/ಕೆಬಿಎಸ್)
stops,stop_name,SLK1,kn,ಸೆಂಟ್ರಲ್ ಸಿಲ್ಕ್ ಬೋರ್ಡ್
stops,stop_name,ELC1,kn,ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ
stops,stop_name,KRM1,kn,ಕೋರಮಂಗಲ
stops,stop_name,BNS1,kn,ಬನಶಂಕರಿ ಬಸ್ ನಿಲ್ದಾಣ
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_desc,route_type
R353,BMTC,353-E,KBS to Electronic City,Mobile ticketing; Ordinary,3
R500,BMTC,500-K,Electronic City to Koramangala,Ordinary,3
R201,BMTC,201,Koramangala to Kengeri,Ordinary,3
R210,BMTC,210,Banashankari to Kengeri,Ordinary,3
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261130
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R353,WK,T353_1,Electronic City,0
R500,WK,T500_1,Koramangala,0
R201,WK,T201_1,Kengeri,0
R210,WK,T210_1,Kengeri,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T353_1,09:00:00,09:00:00,MAJ1,1,0,0
T353_1,09:25:00,09:25:00,SLK1,2,0,0
T353_1,09:50:00,09:50:00,ELC1,3,0,0
T500_1,10:00:00,10:00:00,ELC1,1,0,0
T500_1,10:15:00,10:15:00,SLK1,2,0,0
T500_1,10:30:00,10:30:00,KRM1,3,0,0
T201_1,10:40:00,10:40:00,KRM1,1,0,0
T201_1,11:20:00,11:20:00,KNG1,2,0,0
T210_1,11:00:00,11:00:00,BNS1,1,0,0
T210_1,11:25:00,11:25:00,KNG1,2,0,0
""",
            "fare_attributes.txt": """
fare_id,price,currency_type,payment_method,transfers,agency_id
F353,40.00,INR,0,0,BMTC
""",
            "fare_rules.txt": """
fare_id,route_id,origin_id,destination_id,contains_id
F353,R353,Z1,Z3,
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # Out-of-demo Indic queries including transliteration without aliases/translations (Kengeri)
        # and vowel-length mismatch (ಕೊರಮಂಗಲ vs ಕೋರಮಂಗಲ) + attached Kannada suffix.
        for query, expected_id in (
            ("बनाशंकरी", "BNS1"),
            ("केंगेरी", "KNG1"),
            ("ಕೆಂಗೇರಿ", "KNG1"),
            ("ಕೊರಮಂಗಲ", "KRM1"),
            ("ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ", "MAJ1"),
            ("Majestic", "MAJ1"),
        ):
            st, res = call_api(app, "GET", "/api/stops/search", query={"q": query, "limit": 5})
            self.assertEqual(st, 200, query)
            self.assertGreaterEqual(len(res["stops"]), 1, f"No hit for {query}")
            self.assertEqual(res["stops"][0]["stop_id"], expected_id, f"Wrong top hit for {query}: {res['stops']}")

        # Direct route includes stops_kn + fare
        st_dir, dir_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "मैजेस्टिक", "destination": "इलेक्ट्रॉनिक सिटी", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_dir, 200)
        self.assertEqual(
            dir_res["routes"][0]["stops_kn"],
            ["ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ (ಮೆಜೆಸ್ಟಿಕ್/ಕೆಬಿಎಸ್)", "ಸೆಂಟ್ರಲ್ ಸಿಲ್ಕ್ ಬೋರ್ಡ್", "ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ"],
        )
        self.assertEqual(dir_res["routes"][0]["fare"]["total_display"], "₹40")

        # Transfer route includes stops_kn + transfer_stop_kn
        st_tr, tr_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ", "destination": "ಕೇಂಗೇರಿ", "service_date": "2026-11-18"},
        )
        self.assertEqual(st_tr, 200)
        self.assertEqual(tr_res["routes"][0]["transfer_count"], 1)
        self.assertEqual(tr_res["routes"][0]["transfer_stop"], "Koramangala")
        self.assertEqual(tr_res["routes"][0]["transfer_stop_kn"], "ಕೋರಮಂಗಲ")
        self.assertEqual(tr_res["routes"][0]["stops_kn"][-1], "Kengeri")

        # Missed-stop recovery in Hindi and Kannada
        for cur_query in ("सिल्क बोर्ड", "ಸಿಲ್ಕ್ ಬೋರ್ಡ್"):
            st_rec, rec_res = call_api(
                app,
                "POST",
                "/api/recover",
                json_body={"current_stop": cur_query, "destination": "Electronic City", "service_date": "2026-11-18"},
            )
            self.assertEqual(st_rec, 200, cur_query)
            self.assertEqual(rec_res["current_stop"], "Central Silk Board")
            self.assertEqual(rec_res["routes"][0]["stops"], ["Central Silk Board", "Electronic City"])
            self.assertEqual(rec_res["routes"][0]["stops_kn"], ["ಸೆಂಟ್ರಲ್ ಸಿಲ್ಕ್ ಬೋರ್ಡ್", "ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ"])

        # /api/tts/kn returns audio/mpeg bytes using edge_tts.Communicate and 503 on error
        recorded_calls: list[tuple[str, str, str]] = []

        class _FakeCommunicate:
            def __init__(self, text: str, voice: str, rate: str = "+0%") -> None:
                recorded_calls.append((text, voice, rate))

            async def stream(self):
                yield {"type": "audio", "data": b"ID3FAKE_MP3_BYTES"}

        class _FakeEdgeTts:
            Communicate = _FakeCommunicate

        with patch.dict(sys.modules, {"edge_tts": _FakeEdgeTts}):
            st_tts, tts_res = call_api(app, "POST", "/api/tts/kn", json_body={"text": "ಬಸ್ 353 ಈ ಸಿಕ್ಕಿದೆ."})
            self.assertEqual(st_tts, 200)
            self.assertIn("audio/mpeg", tts_res["content_type"])
            self.assertEqual(tts_res["raw_bytes"], b"ID3FAKE_MP3_BYTES")
            self.assertEqual(recorded_calls[-1], ("ಬಸ್ 353 ಈ ಸಿಕ್ಕಿದೆ.", "kn-IN-SapnaNeural", "-6%"))

            st_tts2, _ = call_api(
                app,
                "POST",
                "/api/tts/kn",
                json_body={"text": "ನಮಸ್ಕಾರ", "voice": "kn-IN-GaganNeural"},
            )
            self.assertEqual(st_tts2, 200)
            self.assertEqual(recorded_calls[-1], ("ನಮಸ್ಕಾರ", "kn-IN-GaganNeural", "-6%"))

        class _BrokenCommunicate:
            def __init__(self, text: str, voice: str, rate: str = "+0%") -> None:
                pass

            async def stream(self):
                raise RuntimeError("offline")
                yield {}

        class _BrokenEdgeTts:
            Communicate = _BrokenCommunicate

        with patch.dict(sys.modules, {"edge_tts": _BrokenEdgeTts}):
            st_err, err_res = call_api(app, "POST", "/api/tts/kn", json_body={"text": "ನಮಸ್ಕಾರ"})
            self.assertEqual(st_err, 503)
            self.assertEqual(err_res["detail"]["code"], "KN_TTS_UNAVAILABLE")

    def test_hindi_rr_nagar_variants_and_dwarka_mansa_separation(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
RR1,30544,RR Nagara Petrol Bunk,12.93281,77.51614,Z1
RR2,32720,RR Nagara Petrol Bunk,12.93275,77.51626,Z1
RRG1,31189,Rajarajeshwari Gate,12.9295,77.5178,Z1
DWK1,27952,Dwaraka Nagara,12.9401,77.5412,Z2
MNS1,29975,Manasa Nagara,12.9502,77.5105,Z3
SRT1,30111,Sarathi Nagara,12.9110,77.5501,Z4
""",
            "translations.txt": """
table_name,field_name,record_id,language,translation
stops,stop_name,RR1,kn,ಆರ್ ನಗರ ಪೆಟ್ರೋಲ್ ಬಂಕ್
stops,stop_name,RR2,kn,ಆರ್ ನಗರ ಪೆಟ್ರೋಲ್ ಬಂಕ್
stops,stop_name,RRG1,kn,ರಾಜರಾಜೇಶ್ವರಿ ಗೇಟ್
stops,stop_name,DWK1,kn,ದ್ವಾರಕ ನಗರ
stops,stop_name,MNS1,kn,ಮಾನಸ ನಗರ
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_desc,route_type
R225B,BMTC,225-B,RR Nagara to KR Market,Ordinary,3
R225C,BMTC,225-C,RR Nagara to BEML 5th Stage,Ordinary,3
RDWK,BMTC,201-D,Dwaraka Nagara Loop,Ordinary,3
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261130
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R225B,WK,T1,KR Market,0
R225C,WK,T2,BEML Layout 5th Stage,1
RDWK,WK,T3,Manasa Nagara,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T1,08:00:00,08:00:00,RR1,1,0,0
T1,08:10:00,08:10:00,RRG1,2,0,0
T2,08:20:00,08:20:00,RR2,1,0,0
T2,08:40:00,08:40:00,SRT1,2,0,0
T3,09:00:00,09:00:00,DWK1,1,0,0
T3,09:20:00,09:20:00,MNS1,2,0,0
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        for q in ("RR Nagar", "R R Nagar", "आर आर नगर", "आर.आर. नगर", "आरआर नगर"):
            st, res = call_api(app, "GET", "/api/stops/search", query={"q": q, "limit": 5})
            self.assertEqual(st, 200, q)
            ids = [s["stop_id"] for s in res["stops"]]
            self.assertEqual(ids[:2], ["RR1", "RR2"], f"Wrong hits for {q}: {ids}")
            self.assertNotIn("DWK1", ids)
            self.assertNotIn("MNS1", ids)
            self.assertNotIn("SRT1", ids)

        st_rj, res_rj = call_api(app, "GET", "/api/stops/search", query={"q": "राजराजेश्वरी नगर", "limit": 5})
        self.assertEqual(st_rj, 200)
        rj_ids = [s["stop_id"] for s in res_rj["stops"]]
        self.assertIn("RR1", rj_ids)
        self.assertIn("RRG1", rj_ids)
        self.assertNotIn("DWK1", rj_ids)
        self.assertNotIn("MNS1", rj_ids)

        # Genuine Dwaraka / Manasa Nagara searches still resolve cleanly
        for q, expected_id in (("Dwarka Nagar", "DWK1"), ("द्वारका नगर", "DWK1"), ("Mansa Nagar", "MNS1"), ("मनसा नगर", "MNS1")):
            st_g, res_g = call_api(app, "GET", "/api/stops/search", query={"q": q, "limit": 5})
            self.assertEqual(st_g, 200, q)
            self.assertEqual(res_g["stops"][0]["stop_id"], expected_id, q)

        # Unknown X Nagar must NOT fall back to Dwaraka/Manasa/Sarathi Nagara
        st_unk, res_unk = call_api(app, "GET", "/api/stops/search", query={"q": "झुमरीतिलैया नगर", "limit": 5})
        self.assertEqual(st_unk, 200)
        self.assertEqual(res_unk["stops"], [])

        # Planning to "आर आर नगर" triggers informative 409 picker with stop_code, sample_routes, headsigns
        st_ambig, ambig = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "RRG1", "destination": "आर आर नगर", "service_date": "2026-11-28"},
        )
        self.assertEqual(st_ambig, 409)
        self.assertEqual(ambig["detail"]["code"], "AMBIGUOUS_STOP")
        cands = ambig["detail"]["destination_candidates"]
        self.assertEqual([c["stop_id"] for c in cands[:2]], ["RR1", "RR2"])
        self.assertEqual(cands[0]["stop_code"], "30544")
        self.assertIn("225-B", cands[0]["sample_routes"])
        self.assertIn("KR Market", cands[0]["sample_headsigns"])

    def test_two_transfer_routing_three_leg_fares_and_nearby_platforms(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
IND_N,28488,Indiranagara,13.02772,77.49370,Z1
IND_S,36041,Indiranagara,13.02768,77.49380,Z1
HUB1,10001,Majestic Hub,12.97700,77.57200,Z2
HUB2,10002,Pattanagere Hub,12.92500,77.50000,Z3
RR_N,30544,RR Nagara Petrol Bunk,12.93281,77.51614,Z4
RR_S,32720,RR Nagara Petrol Bunk,12.93275,77.51626,Z4
RR_PARTIAL,39999,RR Partial End,12.93500,77.51900,Z5
ISO_DEAD,40001,Isolated Stop,12.90000,77.40000,Z6
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_desc,route_type
B1,BMTC,263-L,Indiranagara to Majestic,Ordinary,3
B2,BMTC,225-C,Majestic to Pattanagere,Ordinary,3
B3,BMTC,225-B,Pattanagere to RR Petrol Bunk,Ordinary,3
B_OPPOSITE,BMTC,515-B,Indiranagara Opp to RR Opp,Ordinary,3
B_NOFARE,BMTC,999-X,No Fare Rule Connector,Ordinary,3
B_ISO,BMTC,888-Z,Isolated Feeder,Ordinary,3
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261130
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
B1,WK,TB1,Majestic Hub,0
B2,WK,TB2,Pattanagere Hub,0
B3,WK,TB3,RR Petrol Bunk,0
B_OPPOSITE,WK,TOP,BEML Stage,0
B_NOFARE,WK,TNF,Partial End,0
B_ISO,WK,TISO,Iso Loop,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
TB1,08:00:00,08:00:00,IND_N,1,0,0
TB1,08:30:00,08:30:00,HUB1,2,0,0
TB2,08:40:00,08:40:00,HUB1,1,0,0
TB2,09:10:00,09:10:00,HUB2,2,0,0
TB3,09:20:00,09:20:00,HUB2,1,0,0
TB3,09:30:00,09:30:00,RR_N,2,0,0
TOP,08:15:00,08:15:00,IND_S,1,0,0
TOP,09:05:00,09:05:00,RR_S,2,0,0
TNF,09:20:00,09:20:00,HUB2,1,0,0
TNF,09:35:00,09:35:00,RR_PARTIAL,2,0,0
TISO,10:00:00,10:00:00,ISO_DEAD,1,0,0
TISO,10:15:00,10:15:00,IND_S,2,0,0
""",
            "fare_attributes.txt": """
fare_id,price,currency_type,payment_method,transfers,agency_id
F_B1,28.00,INR,0,0,BMTC
F_B2,45.00,INR,0,0,BMTC
F_B3,18.00,INR,0,0,BMTC
F_OP,35.00,INR,0,0,BMTC
""",
            "fare_rules.txt": """
fare_id,route_id,origin_id,destination_id,contains_id
F_B1,B1,Z1,Z2,
F_B2,B2,Z2,Z3,
F_B3,B3,Z3,Z4,
F_OP,B_OPPOSITE,Z1,Z4,
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # 1. Exact IND_N -> RR_N requires 2 transfers (3 legs), total priced ₹91 across 3 separate tickets,
        # and returns opposite-platform Direct alternative IND_S -> RR_S!
        st, res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "IND_N", "destination_stop_id": "RR_N", "service_date": "2026-11-28"},
        )
        self.assertEqual(st, 200)
        self.assertEqual(len(res["routes"]), 1)
        rt = res["routes"][0]
        self.assertEqual(rt["transfer_count"], 2)
        self.assertEqual([s["route_short_name"] for s in rt["segments"]], ["263-L", "225-C", "225-B"])
        self.assertEqual(len(rt["transfers"]), 2)
        self.assertEqual(rt["transfers"][0]["from_stop_id"], "HUB1")
        self.assertEqual(rt["transfers"][1]["from_stop_id"], "HUB2")
        self.assertEqual(rt["fare"]["status"], "priced")
        self.assertEqual(rt["fare"]["total_paise"], 9100)
        self.assertEqual(rt["fare"]["total_display"], "₹91")
        self.assertEqual(len(rt["fare"]["legs"]), 3)

        alts = res.get("nearby_alternatives", [])
        self.assertTrue(any(a["best_transfer_count"] == 0 and a["alt_origin_stop"]["stop_id"] == "IND_S" and a["alt_destination_stop"]["stop_id"] == "RR_S" for a in alts))

        # 2. Missing fare on Leg 3 -> partial status, never sums partial ₹73 as total!
        st_p, res_p = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "IND_N", "destination_stop_id": "RR_PARTIAL", "service_date": "2026-11-28"},
        )
        self.assertEqual(st_p, 200)
        rt_p = res_p["routes"][0]
        self.assertEqual(rt_p["transfer_count"], 2)
        self.assertEqual(rt_p["fare"]["status"], "partial")
        self.assertIsNone(rt_p["fare"]["total_paise"])
        self.assertEqual(rt_p["fare"]["label"], "Total fare unavailable")

        # 3. Disconnected pair returns 404 NO_ROUTE_FOUND with nearby_alternatives attached (using B_ISO nearby Indiranagara Opp)
        st_404, res_404 = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "ISO_DEAD", "destination_stop_id": "RR_N", "service_date": "2026-11-28"},
        )
        self.assertEqual(st_404, 404)
        self.assertEqual(res_404["detail"]["code"], "NO_ROUTE_FOUND")
        self.assertIn("nearby_alternatives", res_404["detail"])

        # Reverse IND_N -> ISO_DEAD is unconnected and tests clean 404 structure
        st_404b, res_404b = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "IND_N", "destination_stop_id": "ISO_DEAD", "service_date": "2026-11-28"},
        )
        self.assertEqual(st_404b, 404)
        self.assertEqual(res_404b["detail"]["code"], "NO_ROUTE_FOUND")

        # 4. Recovery on 2-transfer itinerary and longer (>600 char) Kannada TTS acceptance
        st_rec, res_rec = call_api(
            app,
            "POST",
            "/api/recover",
            json_body={"current_stop_id": "IND_N", "destination_stop_id": "RR_N", "service_date": "2026-11-28"},
        )
        self.assertEqual(st_rec, 200)
        self.assertEqual(res_rec["routes"][0]["fare"]["label"], "Estimated remaining fare ₹91")

    def test_arrival_time_beats_fewer_stops_and_departure_time_filtering(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
O1,1001,Origin Hub,12.910,77.480,Z1
M1,1002,Mid Stop A,12.920,77.490,Z2
M2,1003,Mid Stop B,12.925,77.495,Z2
M3,1004,Mid Stop C,12.930,77.500,Z2
M4,1008,Mid Stop D,12.942,77.516,Z3
H_FAST,1005,Fast Junction,12.935,77.510,Z3
H_SLOW,1006,Slow Junction,12.940,77.515,Z3
D1,1007,Target Bunk,12.950,77.520,Z4
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_type,route_desc
R_SLOW_DIR,BMTC,900-SLOW,Slow Fewer-Stop Direct,3,Ordinary
R_L1_FAST,BMTC,401-KC,Fast Leg 1 More Stops,3,Ordinary
R_L2_FAST,BMTC,401-R,Fast Leg 2 Earlier Arrival,3,Ordinary
R_L1_ALT,BMTC,401-N,Slow Evening Transfer,3,Ordinary
R_L2_LATE,BMTC,401-LATE,Late Leg 2 Fewer Stops,3,Ordinary
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261231
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R_SLOW_DIR,WK,T_SD_1,Target Bunk,0
R_L1_FAST,WK,T_F1_1,Fast Junction,0
R_L2_FAST,WK,T_F2_1,Target Bunk,0
R_L2_FAST,WK,T_F2_LATE,Target Bunk,0
R_L1_ALT,WK,T_A1_1,Slow Junction,0
R_L2_LATE,WK,T_L2_1,Target Bunk,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T_SD_1,14:00:00,14:00:00,O1,1,0,0
T_SD_1,14:40:00,14:40:00,D1,2,0,0
T_F1_1,11:28:00,11:28:00,O1,1,0,0
T_F1_1,11:32:00,11:32:00,M1,2,0,0
T_F1_1,11:36:00,11:36:00,M2,3,0,0
T_F1_1,11:40:00,11:40:00,M3,4,0,0
T_F1_1,11:45:00,11:45:00,H_FAST,5,0,0
T_F2_1,11:55:00,11:55:00,H_FAST,1,0,0
T_F2_1,12:00:00,12:00:00,M4,2,0,0
T_F2_1,12:08:00,12:08:00,D1,3,0,0
T_F2_LATE,24:30:00,24:30:00,H_FAST,1,0,0
T_F2_LATE,24:45:00,24:45:00,D1,2,0,0
T_A1_1,11:28:00,11:28:00,O1,1,0,0
T_A1_1,11:42:00,11:42:00,H_SLOW,2,0,0
T_L2_1,17:45:00,17:45:00,H_SLOW,1,0,0
T_L2_1,18:00:00,18:00:00,D1,2,0,0
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # Route with MORE stops (6 stops, 1-transfer, arrives 12:08) MUST beat BOTH fewer-stop 14:40 direct AND 18:00 transfer.
        st, res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin_stop_id": "O1",
                "destination_stop_id": "D1",
                "service_date": "2026-11-30",
                "departure_time": "11:28",
            },
        )
        self.assertEqual(st, 200)
        self.assertEqual(res["departure_time"], "11:28")
        top = res["routes"][0]
        self.assertEqual([s["route_short_name"] for s in top["segments"]], ["401-KC", "401-R"])
        self.assertEqual(top["stop_count"], 6)
        self.assertEqual(top["arrival_time"], "12:08:00")
        self.assertEqual(top["ride_minutes"], 30)
        self.assertEqual(top["transfer_wait_minutes"], 10)
        self.assertEqual(top["scheduled_duration_minutes"], 40)
        self.assertEqual(top["pre_board_wait_minutes"], 0)
        self.assertIn("Bus 401-KC", top["segments"][0]["trip_frequency_label"])
        self.assertEqual(res["routes"][1]["segments"][0]["route_short_name"], "900-SLOW")

        # Recovery departing at or after 14:15 catches late after-midnight 24:30 trip.
        st_rec, res_rec = call_api(
            app,
            "POST",
            "/api/recover",
            json_body={
                "current_stop_id": "H_FAST",
                "destination_stop_id": "D1",
                "service_date": "2026-11-30",
                "departure_time": "14:15",
            },
        )
        self.assertEqual(st_rec, 200)
        self.assertEqual(res_rec["routes"][0]["departure_time"], "24:30:00")
        self.assertEqual(res_rec["routes"][0]["arrival_time"], "24:45:00")

    def test_duplicate_stop_direct_hint_and_verified_nearby_walking(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
KP_A,28995,Kengeri Police station,12.9175,77.4840,Z1
KP_B,30802,Kengeri Police station,12.9181,77.4843,Z1
MID_LOOP,40001,Doddabele Loop,12.9050,77.4750,Z2
RR_PB,32720,RR Nagara Petrol Bunk,12.9270,77.5150,Z3
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_type,route_desc
R_LOOP,BMTC,MF-46,Kengeri Loop Feeder,3,Ordinary
R_DIRECT,BMTC,227-T,BEML5-RRG-CKT,3,Ordinary
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
ALL,1,1,1,1,1,1,1,20261101,20261231
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R_LOOP,ALL,T_LOOP,Kengeri,0
R_DIRECT,ALL,T_227,BEML Layout 5th Stage,1
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T_LOOP,11:05:00,11:05:00,KP_A,1,0,0
T_LOOP,11:18:00,11:18:00,MID_LOOP,2,0,0
T_LOOP,11:44:00,11:44:00,KP_B,3,0,0
T_227,11:23:59,11:23:59,KP_B,1,0,0
T_227,11:38:47,11:38:47,RR_PB,2,0,0
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # Ambiguous search surfaces KP_B (#30802) first with direct 227-T hint.
        st_amb, amb = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin": "Kengeri Police station",
                "destination_stop_id": "RR_PB",
                "service_date": "2026-11-28",
                "departure_time": "11:00",
            },
        )
        self.assertEqual(st_amb, 409)
        cands = amb["detail"]["origin_candidates"]
        self.assertEqual(cands[0]["stop_id"], "KP_B")
        self.assertTrue(cands[0]["has_direct_to_peer"])
        self.assertIn("227-T", cands[0]["platform_hint"])

        # Picking KP_A (#28995) at 11:00 has no direct route, suggests verified walk (~77m -> ~2 min) to catch 227-T at 11:23:59.
        st_walk, walk_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin_stop_id": "KP_A",
                "destination_stop_id": "RR_PB",
                "service_date": "2026-11-28",
                "departure_time": "11:00",
            },
        )
        self.assertEqual(st_walk, 404)
        alts = walk_res["detail"]["nearby_alternatives"]
        self.assertEqual(alts[0]["alt_origin_stop"]["stop_id"], "KP_B")
        self.assertTrue(alts[0]["walk_verified"])
        self.assertIn("227-T", alts[0]["best_route_label"])

        # At 11:23:30 (11:23 + <1 min left to walk 77m), 227-T at 11:23:59 is NOT catchable after walking!
        st_late, late_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin_stop_id": "KP_A",
                "destination_stop_id": "RR_PB",
                "service_date": "2026-11-28",
                "departure_time": "11:23:30",
            },
        )
        self.assertEqual(st_late, 404)
        self.assertEqual(late_res["detail"]["nearby_alternatives"], [])

    def test_hindi_mixed_script_rr_variants_and_single_side_resolution(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
BSK1,21001,Banashankari Bus Station,12.925,77.546,Z1
RR_PB,32720,RR Nagara Petrol Bunk,12.927,77.515,Z2
RJ_GATE,32721,Rajarajeshwari Gate,12.922,77.516,Z2
DWK1,50001,Dwaraka Nagara,12.931,77.521,Z3
MNS1,50002,Manasa Nagara,12.932,77.522,Z3
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_type
R1,BMTC,210,BSK to RR,3
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261231
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R1,WK,T1,RR Nagara Petrol Bunk,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T1,10:00:00,10:00:00,BSK1,1,0,0
T1,10:12:00,10:12:00,RJ_GATE,2,0,0
T1,10:20:00,10:20:00,RR_PB,3,0,0
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        for q in ("आर.आर. नगर", "R R नगर", "आर आर Nagar", "RRनगर"):
            st, res = call_api(app, "GET", "/api/stops/search", query={"q": q})
            self.assertEqual(st, 200)
            ids = [s["stop_id"] for s in res["stops"]]
            self.assertIn("RR_PB", ids, msg=f"Missing RR_PB for {q}")
            self.assertNotIn("DWK1", ids)
            self.assertNotIn("MNS1", ids)

        st_rj, res_rj = call_api(app, "GET", "/api/stops/search", query={"q": "राजा राजेश्वरी नगर"})
        self.assertEqual(st_rj, 200)
        self.assertIn("RJ_GATE", [s["stop_id"] for s in res_rj["stops"]])

        st_bsk, res_bsk = call_api(app, "GET", "/api/stops/search", query={"q": "वनशंकरी"})
        self.assertEqual(st_bsk, 200)
        self.assertEqual(res_bsk["stops"][0]["stop_id"], "BSK1")

        # Partial STOP_NOT_FOUND preserves resolved origin stop metadata for UI retention.
        st_404, err_404 = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "वनशंकरी", "destination": "अजनबी जगह एक्सवाईजेड", "service_date": "2026-11-28"},
        )
        self.assertEqual(st_404, 404)
        self.assertEqual(err_404["detail"]["code"], "STOP_NOT_FOUND")
        self.assertEqual(err_404["detail"]["resolved_origin"]["stop_id"], "BSK1")

    def test_platform_reverse_variant_and_bmtc_stage_tariff_recovery(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id,parent_station
BSK_FWD,21001,Banashankari Bus Station,12.9250,77.5460,Z_BSK_F,STN_BSK
BSK_REV,21002,Banashankari Bus Station,12.9253,77.5463,Z_BSK_R,STN_BSK
KGR_FWD,22001,Kengeri Bus Stop,12.9050,77.4850,Z_KGR_F,STN_KGR
KGR_REV,22002,Kengeri Bus Stop,12.9053,77.4852,Z_KGR_R,STN_KGR
END_MID,23001,Mid Stage Stop,12.9150,77.5150,Z_MID,
END_FAR,24001,Outer Stage Stop,12.9600,77.5900,Z_FAR,
""",
            "translations.txt": """
table_name,field_name,record_id,language,translation
stops,stop_name,BSK_REV,kn,ಬನಶಂಕರಿ
stops,stop_name,KGR_REV,kn,ಕೆಂಗೇರಿ
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_type,route_desc
R_375D,BMTC,375-D,BEML5-BSK,3,Mobile ticketing; Ordinary
R_MF_UNPRICED,BMTC,MF-14VJ,BSK Feeder,3,Ordinary
R_V_UNPRICED,BMTC,V-500X,Vajra Unpriced,3,Vajra
R_API_UNK,BMTC,MF-18T,API Only Route,3,From BMTC's own route data (Namma BMTC app)
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261231
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R_375D,WK,T375_REV,Banashankari,1
R_MF_UNPRICED,WK,TMF_ORD,Mid Stage Stop,0
R_V_UNPRICED,WK,TV_AC,Mid Stage Stop,0
R_API_UNK,WK,TAPI_1,Outer Stage Stop,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T375_REV,09:00:00,09:00:00,KGR_REV,1,0,0
T375_REV,09:30:00,09:30:00,BSK_REV,2,0,0
TMF_ORD,10:00:00,10:00:00,BSK_FWD,1,0,0
TMF_ORD,10:15:00,10:15:00,END_MID,2,0,0
TV_AC,10:00:00,10:00:00,BSK_FWD,1,0,0
TV_AC,10:12:00,10:12:00,END_MID,2,0,0
TAPI_1,10:25:00,10:25:00,END_MID,1,0,0
TAPI_1,10:50:00,10:50:00,END_FAR,2,0,0
""",
            "fare_attributes.txt": """
fare_id,price,currency_type,payment_method,transfers,agency_id
F10,10.00,INR,0,0,BMTC
F18,18.00,INR,0,0,BMTC
F20,20.00,INR,0,0,BMTC
F25,25.00,INR,0,0,BMTC
F30,30.00,INR,0,0,BMTC
""",
            "fare_rules.txt": """
fare_id,route_id,origin_id,destination_id,contains_id
F25,R_375D,Z_BSK_F,Z_KGR_F,
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # 1. Reverse trip using opposite platforms recovers exact ₹25 GTFS rule.
        st1, r1 = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "KGR_REV", "destination_stop_id": "BSK_REV", "service_date": "2026-11-28"},
        )
        self.assertEqual(st1, 200)
        self.assertEqual(r1["routes"][0]["fare"]["status"], "priced")
        self.assertEqual(r1["routes"][0]["fare"]["total_display"], "₹25")

        # Canonical EN vs KN produce identical fare when exact stops are resolved.
        st_kn, r_kn = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin": "ಕೆಂಗೇರಿ",
                "destination": "ಬನಶಂಕರಿ",
                "destination_stop_id": "BSK_REV",
                "service_date": "2026-11-28",
            },
        )
        self.assertEqual(st_kn, 200)
        self.assertEqual(r_kn["routes"][0]["fare"]["total_display"], r1["routes"][0]["fare"]["total_display"])

        # 2. Unpriced Ordinary vs Vajra use documented BMTC tariff tables distinctly (never Ordinary fare on AC).
        st2, r2 = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "BSK_FWD", "destination_stop_id": "END_MID", "service_date": "2026-11-28"},
        )
        self.assertEqual(st2, 200)
        by_bus = {rt["segments"][0]["route_short_name"]: rt["fare"] for rt in r2["routes"]}
        self.assertEqual(by_bus["MF-14VJ"]["status"], "priced")
        self.assertTrue(by_bus["MF-14VJ"]["is_estimate"])
        self.assertIn("BMTC Ordinary 2-km stage tariff", by_bus["MF-14VJ"]["source"])
        self.assertEqual(by_bus["V-500X"]["status"], "priced")
        self.assertTrue(by_bus["V-500X"]["is_estimate"])
        self.assertIn("BMTC Vajra (AC) 2-km stage tariff", by_bus["V-500X"]["source"])
        self.assertGreater(by_bus["V-500X"]["total_paise"], by_bus["MF-14VJ"]["total_paise"])

        # 3. Transfer mixing priced Leg 1 + unknown-class BMTC-API Leg 2 stays partial & names missing leg cleanly.
        st3, r3 = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin_stop_id": "BSK_FWD", "destination_stop_id": "END_FAR", "service_date": "2026-11-28"},
        )
        self.assertEqual(st3, 200)
        f3 = r3["routes"][0]["fare"]
        self.assertEqual(f3["status"], "partial")
        self.assertEqual(f3["label"], "Total fare unavailable")
        self.assertIn("Bus MF-18T fare unknown", f3["breakdown_display"])
        self.assertIn("Total unavailable", f3["breakdown_display"])

    def test_shape_import_loop_slicing_order_matching_and_fallback(self) -> None:
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
LP_HUB,6001,Loop Center,12.9000,77.5000,Z1
LP_NORTH,6002,Loop North,12.9100,77.5000,Z2
LP_EAST,6003,Loop East,12.9000,77.5100,Z3
LP_END,6004,Loop Terminal,12.8900,77.5000,Z4
WALK_X,6005,Walk Transfer Bay,12.8915,77.5015,Z5
FINAL_Z,6006,Final Destination,12.8800,77.5020,Z6
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_type,route_desc
R_DIST_LOOP,BMTC,MF-46D,Loop With Dist,3,Ordinary
R_NODIST_LOOP,BMTC,MF-46N,Loop Missing Dist,3,Ordinary
R_NEXT_BUS,BMTC,227-X,Transfer Connecting Line,3,Ordinary
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261231
""",
            "transfers.txt": """
from_stop_id,to_stop_id,transfer_type,min_transfer_time
LP_END,WALK_X,2,120
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id,shape_id
R_DIST_LOOP,WK,T_DIST,Loop Terminal,0,SH_DIST
R_NODIST_LOOP,WK,T_NODIST,Loop Terminal,0,SH_NODIST
R_NEXT_BUS,WK,T_NEXT,Final Destination,0,
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type,shape_dist_traveled
T_DIST,09:00:00,09:00:00,LP_HUB,1,0,0,0.0
T_DIST,09:05:00,09:05:00,LP_NORTH,2,0,0,1112.0
T_DIST,09:10:00,09:10:00,LP_EAST,3,0,0,2685.0
T_DIST,09:15:00,09:15:00,LP_HUB,4,0,0,3797.0
T_DIST,09:20:00,09:20:00,LP_END,5,0,0,4909.0
T_NODIST,10:00:00,10:00:00,LP_HUB,1,0,0,
T_NODIST,10:05:00,10:05:00,LP_NORTH,2,0,0,
T_NODIST,10:10:00,10:10:00,LP_EAST,3,0,0,
T_NODIST,10:15:00,10:15:00,LP_HUB,4,0,0,
T_NODIST,10:20:00,10:20:00,LP_END,5,0,0,
T_NEXT,10:30:00,10:30:00,WALK_X,1,0,0,
T_NEXT,10:40:00,10:40:00,FINAL_Z,2,0,0,
""",
            "shapes.txt": """
shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled
SH_DIST,12.9000,77.5000,0,0.0
SH_DIST,12.9050,77.5000,1,556.0
SH_DIST,12.9100,77.5000,2,1112.0
SH_DIST,12.9050,77.5050,3,1898.0
SH_DIST,12.9000,77.5100,4,2685.0
SH_DIST,12.9000,77.5050,5,3241.0
SH_DIST,12.9000,77.5000,6,3797.0
SH_DIST,12.8950,77.5000,7,4353.0
SH_DIST,12.8900,77.5000,8,4909.0
SH_NODIST,12.9000,77.5000,0,
SH_NODIST,12.9050,77.5000,1,
SH_NODIST,12.9100,77.5000,2,
SH_NODIST,12.9050,77.5050,3,
SH_NODIST,12.9000,77.5100,4,
SH_NODIST,12.9000,77.5050,5,
SH_NODIST,12.9000,77.5000,6,
SH_NODIST,12.8950,77.5000,7,
SH_NODIST,12.8900,77.5000,8,
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        st_h, health = call_api(app, "GET", "/api/health")
        self.assertEqual(st_h, 200)
        self.assertTrue(health["shape_ready"])
        self.assertEqual(health["counts"]["shapes"], 2)
        self.assertEqual(health["counts"]["shape_points"], 18)

        # Planned route on loop from second visit LP_HUB (seq=4) -> LP_END (seq=5) selects only boarded portion.
        st_p, plan_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin_stop_id": "LP_HUB",
                "destination_stop_id": "LP_END",
                "service_date": "2026-11-28",
                "departure_time": "08:55",
            },
        )
        self.assertEqual(st_p, 200)
        dist_route = next(r for r in plan_res["routes"] if r["segments"][0]["trip_id"] == "T_DIST")
        nodist_route = next(r for r in plan_res["routes"] if r["segments"][0]["trip_id"] == "T_NODIST")
        self.assertEqual(dist_route["segments"][0]["board_seq"], 4)
        self.assertEqual(dist_route["segments"][0]["alight_seq"], 5)
        self.assertEqual(nodist_route["segments"][0]["board_seq"], 4)
        self.assertEqual(nodist_route["segments"][0]["alight_seq"], 5)

        # 1. Valid shape_dist_traveled slices strictly the southern tail (lat <= 12.9000, never northern 12.9100 loop).
        st_g1, geo1 = call_api(app, "POST", "/api/route-geometry", json_body={"legs": [dist_route["segments"][0]]})
        self.assertEqual(st_g1, 200)
        leg1 = geo1["legs"][0]
        self.assertEqual(leg1["geometry_source"], "shape_dist_traveled")
        self.assertFalse(leg1["is_approximate"])
        self.assertTrue(all(pt[0] <= 12.9001 for pt in leg1["coordinates"]))
        self.assertEqual(len(leg1["stops"]), 2)
        self.assertGreater(leg1["total_distance_m"], 900.0)

        # 2. Missing shape_dist_traveled forward-matches the full loop monotonically so seq=4..5 stays strictly south too!
        st_g2, geo2 = call_api(app, "POST", "/api/route-geometry", json_body={"legs": [nodist_route["segments"][0]]})
        self.assertEqual(st_g2, 200)
        leg2 = geo2["legs"][0]
        self.assertEqual(leg2["geometry_source"], "shape_order_matched")
        self.assertFalse(leg2["is_approximate"])
        self.assertTrue(all(pt[0] <= 12.9001 for pt in leg2["coordinates"]))
        self.assertLess(leg2["total_distance_m"], 1500.0)

        # 3. Missing shape_id leg falls back to clearly-labeled approximate stop_fallback alongside walking transfer leg.
        st_xfer, xfer_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={
                "origin_stop_id": "LP_EAST",
                "destination_stop_id": "FINAL_Z",
                "service_date": "2026-11-28",
                "departure_time": "09:55",
            },
        )
        self.assertEqual(st_xfer, 200)
        xroute = next(r for r in xfer_res["routes"] if r["segments"][0]["trip_id"] == "T_NODIST")
        st_gx, geox = call_api(app, "POST", "/api/route-geometry", json_body={"legs": xroute["segments"]})
        self.assertEqual(st_gx, 200)
        self.assertEqual(geox["legs"][0]["geometry_source"], "shape_order_matched")
        self.assertEqual(geox["legs"][1]["geometry_source"], "stop_fallback")
        self.assertTrue(geox["legs"][1]["is_approximate"])
        self.assertTrue(geox["has_approximate_leg"])

    def test_plan_multi_chaining_ambiguity_and_last_bus_warning(self) -> None:
        files = _base_fixture_files()
        files["stops.txt"] = """
stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station,platform_code
M_ORG,101,Kengeri Hub,12.9000,77.4800,,,
M_VIA1_A,102,Jayanagara,12.9250,77.5800,,,P1
M_VIA1_B,103,Jayanagara,12.9255,77.5805,,,P2
M_VIA2,104,Silk Board,12.9170,77.6230,,,
M_DEST,105,Banashankari,12.9150,77.5730,,,
"""
        files["translations.txt"] = """
table_name,field_name,record_id,language,translation
stops,stop_name,M_ORG,kn,ಕೆಂಗೇರಿ
stops,stop_name,M_VIA1_A,kn,ಜಯನಗರ
stops,stop_name,M_DEST,kn,ಬನಶಂಕರಿ
"""
        files["routes.txt"] = """
route_id,agency_id,route_short_name,route_long_name,route_type
R_M1,BMTC,401K,Kengeri to Jayanagara,3
R_M2,BMTC,215,Jayanagara to Silk Board,3
R_M3,BMTC,500D,Silk Board to Banashankari,3
"""
        files["trips.txt"] = """
route_id,service_id,trip_id,trip_headsign,direction_id
R_M1,WKDAY,TM1_1,Jayanagara,0
R_M1,WKDAY,TM1_B,Jayanagara,1
R_M2,WKDAY,TM2_EARLY,Silk Board,0
R_M2,WKDAY,TM2_LATE,Silk Board,0
R_M3,WKDAY,TM3_OK,Banashankari,0
R_M3,WKDAY,TM3_LAST,Banashankari,0
"""
        files["stop_times.txt"] = """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
TM1_1,10:00:00,10:00:00,M_ORG,1,0,0
TM1_1,10:25:00,10:25:00,M_VIA1_A,2,0,0
TM1_B,09:00:00,09:00:00,M_VIA1_B,1,0,0
TM1_B,09:20:00,09:20:00,M_ORG,2,0,0
TM2_EARLY,11:30:00,11:30:00,M_VIA1_A,1,0,0
TM2_EARLY,12:00:00,12:00:00,M_VIA2,2,0,0
TM2_LATE,20:00:00,20:00:00,M_VIA1_A,1,0,0
TM2_LATE,20:30:00,20:30:00,M_VIA2,2,0,0
TM3_OK,13:00:00,13:00:00,M_VIA2,1,0,0
TM3_OK,13:20:00,13:20:00,M_DEST,2,0,0
TM3_LAST,21:30:00,21:30:00,M_VIA2,1,0,0
TM3_LAST,21:55:00,21:55:00,M_DEST,2,0,0
"""
        files["fare_attributes.txt"] = """
fare_id,price,currency_type,payment_method,transfers
F15,15.00,INR,0,0
F20,20.00,INR,0,0
F25,25.00,INR,0,0
"""
        files["fare_rules.txt"] = """
fare_id,route_id,origin_id,destination_id,contains_id
F15,R_M1,,,
F20,R_M2,,,
F25,R_M3,,,
"""
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        # 1. Ambiguous via stop returns 409 with structured via_candidates & resolved endpoints.
        st_amb, amb = call_api(
            app,
            "POST",
            "/api/plan-multi",
            json_body={
                "origin": "Kengeri Hub",
                "via_stops": [{"stop": "Jayanagara", "stay_minutes": 60}],
                "destination": "Banashankari",
                "service_date": "2026-11-28",
                "departure_time": "09:50",
            },
        )
        self.assertEqual(st_amb, 409)
        detail = amb["detail"]
        self.assertEqual(detail["code"], "AMBIGUOUS_STOP")
        self.assertEqual(detail["resolved_origin"]["stop_id"], "M_ORG")
        self.assertEqual(detail["resolved_destination"]["stop_id"], "M_DEST")
        self.assertEqual(len(detail["via_candidates"]), 1)
        self.assertEqual(detail["via_candidates"][0]["via_index"], 0)
        self.assertEqual({c["stop_id"] for c in detail["via_candidates"][0]["candidates"]}, {"M_VIA1_A", "M_VIA1_B"})

        # 2. Resolved multi-stop chaining across 2 via stops with dwell times (10:00 -> 10:25 + 60m -> 11:30 -> 12:00 + 45m -> 13:00 -> 13:20).
        st_ok, ok_res = call_api(
            app,
            "POST",
            "/api/plan-multi",
            json_body={
                "origin_stop_id": "M_ORG",
                "via_stops": [
                    {"stop_id": "M_VIA1_A", "stay_minutes": 60},
                    {"stop_id": "M_VIA2", "stay_minutes": 45},
                ],
                "destination_stop_id": "M_DEST",
                "service_date": "2026-11-28",
                "departure_time": "09:50",
            },
        )
        self.assertEqual(st_ok, 200)
        self.assertIsNone(ok_res.get("last_bus_warning"))
        route = ok_res["routes"][0]
        self.assertTrue(route["is_multi_stop"])
        self.assertEqual(route["total_stay_minutes"], 105)
        self.assertEqual(route["ride_minutes"], 75)  # 25 + 30 + 20
        self.assertEqual(route["scheduled_duration_minutes"], 200)  # 10:00 -> 13:20
        self.assertEqual(len(route["via_stopovers"]), 2)
        self.assertEqual(route["via_stopovers"][0]["stop_name"], "Jayanagara")
        self.assertEqual(route["via_stopovers"][0]["stay_minutes"], 60)
        self.assertEqual(route["via_stopovers"][1]["stop_name"], "Silk Board")
        self.assertEqual(route["fare"]["total_paise"], 6000)  # 15 + 20 + 25 = Rs 60
        self.assertEqual(route["fare"]["total_display"], "₹60")

        # 3. Late-night last-bus warning (200 OK with last_bus_warning when stay lands on final 21:30 trip).
        st_late, late_res = call_api(
            app,
            "POST",
            "/api/plan-multi",
            json_body={
                "origin_stop_id": "M_ORG",
                "via_stops": [
                    {"stop_id": "M_VIA1_A", "stay_minutes": 560},  # 10:25 + 560m = 19:45 -> 20:00..20:30
                    {"stop_id": "M_VIA2", "stay_minutes": 45},     # 20:30 + 45m = 21:15 -> 21:30 (last bus!)
                ],
                "destination_stop_id": "M_DEST",
                "service_date": "2026-11-28",
                "departure_time": "09:50",
            },
        )
        self.assertEqual(st_late, 200)
        self.assertIsNotNone(late_res.get("last_bus_warning"))
        self.assertEqual(late_res["last_bus_warning"]["code"], "LAST_BUS_OF_DAY")
        self.assertEqual(late_res["last_bus_warning"]["last_departure_time"], "21:30")
        self.assertTrue(bool(late_res["last_bus_warning"]["latest_safe_leave_by"]))

        # 4. Stay pushes leg past last bus (10:25 + 660m = 21:25, last bus M_VIA1_A -> M_VIA2 is 20:00) -> 404 with last_bus_warning.
        st_past, past_res = call_api(
            app,
            "POST",
            "/api/plan-multi",
            json_body={
                "origin_stop_id": "M_ORG",
                "via_stops": [{"stop_id": "M_VIA1_A", "stay_minutes": 660}],
                "destination_stop_id": "M_VIA2",
                "service_date": "2026-11-28",
                "departure_time": "09:50",
            },
        )
        self.assertEqual(st_past, 404)
        past_warn = past_res["detail"]["last_bus_warning"]
        self.assertEqual(past_warn["code"], "PAST_LAST_BUS")
        self.assertEqual(past_warn["last_departure_time"], "20:00")
        self.assertEqual(past_warn["stop_name"], "Jayanagara")
        self.assertTrue(bool(past_warn["latest_safe_leave_by"]))

        # 5. Enforcing max 3 via_stops rejects 4 via stops with 422.
        st_max, _ = call_api(
            app,
            "POST",
            "/api/plan-multi",
            json_body={
                "origin_stop_id": "M_ORG",
                "via_stops": [
                    {"stop_id": "M_VIA1_A", "stay_minutes": 15},
                    {"stop_id": "M_VIA2", "stay_minutes": 15},
                    {"stop_id": "M_VIA1_A", "stay_minutes": 15},
                    {"stop_id": "M_VIA2", "stay_minutes": 15},
                ],
                "destination_stop_id": "M_DEST",
                "service_date": "2026-11-28",
                "departure_time": "09:50",
            },
        )
        self.assertEqual(st_max, 422)

    def test_asr_phonetic_typo_query_expansion(self) -> None:
        from app.gtfs_common import expand_query_variants

        self.assertIn("basavanagudi", expand_query_variants("basanangudi"))
        self.assertIn("indiranagara", expand_query_variants("indranagar"))
        self.assertIn("koramangala", expand_query_variants("koramangla"))
        self.assertIn("banashankari", expand_query_variants("banashankri"))
        self.assertIn("electronic city", expand_query_variants("electronicity"))

    def test_attractions_nearby_lookup_and_filtering(self) -> None:
        from app.attractions import load_attractions

        catalog = load_attractions()
        self.assertGreaterEqual(len(catalog), 10)
        self.assertLessEqual(len(catalog), 15)
        for item in catalog:
            for lang in ("en", "hi", "kn"):
                self.assertTrue(item["name"][lang].strip())
                self.assertTrue(item["description"][lang].strip())
                self.assertTrue(item["entrance_label"][lang].strip())
            self.assertTrue(item["nearest_stop_id"].strip())
            self.assertTrue(item["source_url"].startswith("http"))

        app = create_app(db_path=self.db_path)

        # 1. Near Cubbon Park / Vidhana Soudha (12.9764, 77.5929) -> sorted, max 3, <= 2000m.
        st_ok, data_ok = call_api(
            app,
            "GET",
            "/api/attractions/nearby",
            query={"lat": 12.9764, "lon": 77.5929, "radius_m": 2000, "limit": 3},
        )
        self.assertEqual(st_ok, 200)
        self.assertEqual(data_ok["distance_type"], "straight-line")
        self.assertEqual(data_ok["radius_m"], 2000)
        self.assertGreaterEqual(len(data_ok["attractions"]), 1)
        self.assertLessEqual(len(data_ok["attractions"]), 3)
        dists = [row["distance_m"] for row in data_ok["attractions"]]
        self.assertEqual(dists, sorted(dists))
        self.assertTrue(all(d <= 2000 for d in dists))
        self.assertEqual(data_ok["attractions"][0]["id"], "cubbon-park-queens-gate")

        # 2. Outer area with no curated attractions inside 2 km -> honest empty list.
        st_empty, data_empty = call_api(
            app,
            "GET",
            "/api/attractions/nearby",
            query={"lat": 12.7500, "lon": 77.4500, "radius_m": 2000, "limit": 3},
        )
        self.assertEqual(st_empty, 200)
        self.assertEqual(data_empty["attractions"], [])

        # 3. stop_id lookup resolves coordinates from SQLite and unknown stop_id returns 404.
        zip_path = Path(self.db_path).parent / "attractions_stop.zip"
        _write_gtfs_zip(
            zip_path,
            {
                "agency.txt": "agency_id,agency_name,agency_url,agency_timezone\nBMTC,BMTC,https://mybmtc.karnataka.gov.in,Asia/Kolkata\n",
                "stops.txt": "stop_id,stop_name,stop_lat,stop_lon,zone_id\nVIDHANA_STOP,Vidhana Soudha,12.9794,77.5912,Z1\n",
                "routes.txt": "route_id,agency_id,route_short_name,route_long_name,route_type\nR1,BMTC,1,Loop,3\n",
                "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,1,1,20260101,20261231\n",
                "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id\nR1,WK,T1,Vidhana Soudha,0\n",
                "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\nT1,08:00:00,08:00:00,VIDHANA_STOP,1,0,0\n",
            },
        )
        import_gtfs_zip(zip_path=zip_path, db_path=self.db_path)

        st_stop, data_stop = call_api(
            app,
            "GET",
            "/api/attractions/nearby",
            query={"stop_id": "VIDHANA_STOP", "radius_m": 2000, "limit": 3},
        )
        self.assertEqual(st_stop, 200)
        self.assertEqual(data_stop["center"]["stop_name"], "Vidhana Soudha")
        self.assertGreaterEqual(len(data_stop["attractions"]), 1)

        st_missing, _ = call_api(
            app,
            "GET",
            "/api/attractions/nearby",
            query={"stop_id": "NON_EXISTENT_STOP_999"},
        )
        self.assertEqual(st_missing, 422)

    def test_unified_indian_tts_voices_and_cache(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        recorded_calls: list[tuple[str, str, str]] = []

        class _FakeCommunicate:
            def __init__(self, text: str, voice: str, rate: str = "+0%") -> None:
                recorded_calls.append((text, voice, rate))

            async def stream(self):
                yield {"type": "audio", "data": b"ID3INDIAN_NEURAL_MP3"}

        class _FakeEdgeTts:
            Communicate = _FakeCommunicate

        with patch.dict(sys.modules, {"edge_tts": _FakeEdgeTts}):
            # en-IN default neural voice + BMTC/Kempegowda/Rupee pronunciation normalization
            st_en, res_en = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "Take BMTC from Kempegowda for ₹40.", "lang": "en-IN"},
            )
            self.assertEqual(st_en, 200)
            self.assertIn("audio/mpeg", res_en["content_type"])
            self.assertEqual(res_en["raw_bytes"], b"ID3INDIAN_NEURAL_MP3")
            self.assertEqual(
                recorded_calls[-1],
                ("Take B M T C from Kempegowda for 40 rupees.", "en-IN-NeerjaNeural", "-5%"),
            )

            # LRU cache hit: repeated identical payload must not invoke edge_tts again
            call_count_before = len(recorded_calls)
            st_en_cached, res_en_cached = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "Take BMTC from Kempegowda for ₹40.", "lang": "en-IN"},
            )
            self.assertEqual(st_en_cached, 200)
            self.assertEqual(res_en_cached["raw_bytes"], b"ID3INDIAN_NEURAL_MP3")
            self.assertEqual(len(recorded_calls), call_count_before)

            # Optional explicit voice per locale
            st_en_male, _ = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "Bus arrives in 5 minutes.", "lang": "en-IN", "voice": "en-IN-PrabhatNeural"},
            )
            self.assertEqual(st_en_male, 200)
            self.assertEqual(recorded_calls[-1], ("Bus arrives in 5 minutes.", "en-IN-PrabhatNeural", "-5%"))

            # hi-IN default & alternate voices + mixed English stop/date/route normalization into Devanagari
            st_hi, _ = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "2026-12-13 के लिए Majestic से Electronic City बस 353-E ₹40", "lang": "hi-IN"},
            )
            self.assertEqual(st_hi, 200)
            self.assertEqual(
                recorded_calls[-1],
                ("13 दिसंबर 2026 के लिए मैजेस्टिक से इलेक्ट्रॉनिक सिटी बस 353 ई 40 रुपये", "hi-IN-SwaraNeural", "-5%"),
            )

            st_hi_male, _ = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "अगला स्टॉप", "lang": "hi-IN", "voice": "hi-IN-MadhurNeural"},
            )
            self.assertEqual(st_hi_male, 200)
            self.assertEqual(recorded_calls[-1], ("अगला स्टॉप", "hi-IN-MadhurNeural", "-5%"))

            # kn-IN default & alternate voices + fallback English stop normalization into Kannada
            st_kn, _ = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "Electronic City (30m) ಬಸ್ ಬಂದಿದೆ", "lang": "kn-IN"},
            )
            self.assertEqual(st_kn, 200)
            self.assertEqual(
                recorded_calls[-1],
                ("ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ (30 ನಿಮಿಷ) ಬಸ್ ಬಂದಿದೆ", "kn-IN-SapnaNeural", "-5%"),
            )

            st_kn_male, _ = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "ನಮಸ್ಕಾರ", "lang": "kn-IN", "voice": "kn-IN-GaganNeural"},
            )
            self.assertEqual(st_kn_male, 200)
            self.assertEqual(recorded_calls[-1], ("ನಮಸ್ಕಾರ", "kn-IN-GaganNeural", "-5%"))

            # Validation errors: invalid voice for language & unsupported language
            st_bad_voice, res_bad_voice = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "Hello", "lang": "en-IN", "voice": "hi-IN-SwaraNeural"},
            )
            self.assertEqual(st_bad_voice, 400)
            self.assertEqual(res_bad_voice["detail"]["code"], "INVALID_TTS_VOICE")

            st_bad_lang, res_bad_lang = call_api(
                app,
                "POST",
                "/api/tts",
                json_body={"text": "Bonjour", "lang": "fr-FR"},
            )
            self.assertEqual(st_bad_lang, 400)
            self.assertEqual(res_bad_lang["detail"]["code"], "UNSUPPORTED_TTS_LANG")

    def test_gemini_assistant_tool_calls_guardrails_and_fallback(self) -> None:
        _write_gtfs_zip(self.zip_path, _base_fixture_files())
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        import os
        from types import SimpleNamespace

        # 1. Domain guardrail refuses unrelated non-BMTC queries without invoking Gemini.
        st_off, res_off = call_api(
            app,
            "POST",
            "/api/assistant",
            json_body={"message": "Write a Python script for quicksort and tell me the weather in Tokyo", "lang": "en-IN"},
        )
        self.assertEqual(st_off, 200)
        self.assertEqual(res_off["source"], "fallback")
        self.assertEqual(res_off["tools_used"], ["domain_guardrail"])
        self.assertEqual(res_off["ui_action"]["type"], "NONE")
        self.assertIn("NammaSafar", res_off["reply"])

        # 2. Missing GEMINI_API_KEY gracefully falls back to deterministic BMTC policy & nearby lookup.
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False):
            st_shakti, res_shakti = call_api(
                app,
                "POST",
                "/api/assistant",
                json_body={"message": "Is Shakti pass valid on Vajra AC?", "lang": "en-IN"},
            )
            self.assertEqual(st_shakti, 200)
            self.assertEqual(res_shakti["source"], "fallback")
            self.assertIn("NOT valid on Vajra", res_shakti["reply"])

            st_near, res_near = call_api(
                app,
                "POST",
                "/api/assistant",
                json_body={"message": "Places to visit near Lalbagh", "lang": "en-IN"},
            )
            self.assertEqual(st_near, 200)
            self.assertEqual(res_near["source"], "fallback")
            self.assertIn("find_nearby_places", res_near["tools_used"])
            self.assertIn("Lalbagh Botanical Garden", res_near["reply"])

        # 3. Mocked Gemini client executes plan_bmtc_route & find_nearby_places tools against local GTFS DB.
        recorded_models: list[str] = []

        class _FakeModels:
            def __init__(self) -> None:
                self.calls = 0

            def generate_content(self, model: str, contents: Any, config: Any = None) -> Any:
                recorded_models.append(model)
                self.calls += 1
                if self.calls == 1:
                    fc1 = SimpleNamespace(
                        name="plan_bmtc_route",
                        args={
                            "origin": "Alpha Hub",
                            "destination": "Gamma Gate",
                            "service_date": "2026-11-18",
                            "departure_time": "08:00",
                        },
                    )
                    fc2 = SimpleNamespace(name="find_nearby_places", args={"stop_name_or_id": "Lalbagh"})
                    return SimpleNamespace(function_calls=[fc1, fc2], text="", candidates=[])
                # Verify tool outputs were passed back in user turn.
                last_parts = getattr(contents[-1], "parts", [])
                self.assert_tool_parts_count = len(last_parts)
                return SimpleNamespace(
                    function_calls=[],
                    text="Take BMTC 101 from Alpha Hub to Gamma Gate. Shakti ₹0 fare is valid on non-AC Ordinary buses.",
                    candidates=[],
                )

        class _FakeClient:
            def __init__(self, api_key: str) -> None:
                self.api_key = api_key
                self.models = _FakeModels()

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-test-key", "GEMINI_MODEL": "gemini-4-hydrogen"}, clear=False):
            with patch("app.assistant._create_genai_client", side_effect=lambda api_key: _FakeClient(api_key)):
                st_gem, res_gem = call_api(
                    app,
                    "POST",
                    "/api/assistant",
                    json_body={
                        "message": "Best bus from Alpha Hub to Gamma Gate and places near Lalbagh?",
                        "lang": "en-IN",
                        "history": [{"role": "user", "text": "Hi"}],
                        "context": {"origin": "Alpha Hub"},
                    },
                )
        self.assertEqual(st_gem, 200)
        self.assertEqual(res_gem["source"], "gemini")
        self.assertIn("plan_bmtc_route", res_gem["tools_used"])
        self.assertIn("find_nearby_places", res_gem["tools_used"])
        self.assertEqual(res_gem["ui_action"]["type"], "APPLY_ROUTE")
        self.assertEqual(res_gem["ui_action"]["payload"]["origin"], "Alpha Hub")
        self.assertEqual(res_gem["ui_action"]["payload"]["destination"], "Gamma Gate")
        self.assertGreaterEqual(len(res_gem["ui_action"]["payload"]["plan_result"]["routes"]), 1)
        self.assertEqual(recorded_models[0], "gemini-4-hydrogen")

        # 4. When Gemini client raises an exception/timeout, /api/assistant degrades gracefully to fallback.
        class _BrokenModels:
            def generate_content(self, model: str, contents: Any, config: Any = None) -> Any:
                raise RuntimeError("upstream rate limit")

        class _BrokenClient:
            def __init__(self, api_key: str) -> None:
                self.models = _BrokenModels()

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-test-key", "GEMINI_MODEL": "gemini-4-hydrogen"}, clear=False):
            with patch("app.assistant._create_genai_client", side_effect=lambda api_key: _BrokenClient(api_key)):
                st_fb, res_fb = call_api(
                    app,
                    "POST",
                    "/api/assistant",
                    json_body={"message": "Is Shakti pass valid on Vajra AC?", "lang": "en-IN"},
                )
        self.assertEqual(st_fb, 200)
        self.assertEqual(res_fb["source"], "fallback")
        self.assertIn("Vajra", res_fb["reply"])

    def test_live_share_create_update_fetch_and_expiry(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "test_bmtc.sqlite"
            app = create_app(db_path=db_path)

            # 1. Invalid share duration fails validation
            st_bad, _err_bad = call_api(
                app,
                "POST",
                "/api/share/create",
                json_body={
                    "origin_name": "Kengeri",
                    "destination_name": "Banashankari",
                    "route_summary": {"id": "r1", "line_name": "375-D"},
                    "duration_minutes": 45,
                },
            )
            self.assertEqual(st_bad, 422)

            # 2. Valid create (30 min) writes to temp runtime.sqlite next to db_path
            base_now = datetime(2026, 12, 13, 10, 0, 0, tzinfo=timezone.utc)
            with patch("app.share_store._utc_now", return_value=base_now):
                st_create, created = call_api(
                    app,
                    "POST",
                    "/api/share/create",
                    json_body={
                        "origin_name": "Kengeri",
                        "destination_name": "Banashankari",
                        "via_stops": [{"stop": "Jayanagar", "stay_minutes": 30}],
                        "route_summary": {
                            "id": "r-375",
                            "line_name": "BMTC 375-D",
                            "stops": ["Kengeri", "Jayanagar", "Banashankari"],
                        },
                        "geometry": {
                            "route_id": "r-375",
                            "polyline": [[12.91, 77.48], [12.92, 77.58]],
                            "stop_coords": [],
                            "geometry_source": "test",
                            "total_distance_m": 12000,
                            "cum_distances_m": [0, 12000],
                            "stop_arc_distances_m": [0, 12000],
                        },
                        "duration_minutes": 30,
                        "initial_lat": 12.91,
                        "initial_lng": 77.48,
                        "initial_stop_name": "Kengeri",
                        "initial_stops_remaining": 2,
                    },
                )
                self.assertEqual(st_create, 200)
                token = created["token"]
                self.assertTrue(len(token) >= 16)
                self.assertEqual(created["duration_minutes"], 30)
                self.assertTrue((tmp_dir / "runtime.sqlite").exists())

            # 3. Public GET returns live state before expiry
            with patch("app.share_store._utc_now", return_value=base_now + timedelta(minutes=5)):
                st_get, shared = call_api(app, "GET", f"/api/share/{token}")
                self.assertEqual(st_get, 200)
                self.assertFalse(shared["expired"])
                self.assertEqual(shared["origin_name"], "Kengeri")
                self.assertEqual(shared["destination_name"], "Banashankari")
                self.assertEqual(shared["current_stop_name"], "Kengeri")
                self.assertGreater(shared["remaining_seconds"], 1400)

            # 4. Update position pushes smoothly
            with patch("app.share_store._utc_now", return_value=base_now + timedelta(minutes=10)):
                st_upd, upd = call_api(
                    app,
                    "POST",
                    f"/api/share/{token}/update",
                    json_body={
                        "lat": 12.925,
                        "lng": 77.585,
                        "arc_distance_m": 6200,
                        "current_stop_name": "Jayanagar",
                        "stops_remaining": 1,
                        "status": "live_gps",
                    },
                )
                self.assertEqual(st_upd, 200)
                self.assertFalse(upd["expired"])

                st_get2, shared2 = call_api(app, "GET", f"/api/share/{token}")
                self.assertEqual(st_get2, 200)
                self.assertAlmostEqual(shared2["latest_lat"], 12.925, places=4)
                self.assertEqual(shared2["current_stop_name"], "Jayanagar")
                self.assertEqual(shared2["stops_remaining"], 1)

            # 5. Once time >= expires_at_utc, GET and POST update return 410 expired: True
            with patch("app.share_store._utc_now", return_value=base_now + timedelta(minutes=31)):
                st_exp, exp_res = call_api(app, "GET", f"/api/share/{token}")
                self.assertEqual(st_exp, 410)
                self.assertTrue(exp_res["expired"])

                st_upd_exp, upd_exp_res = call_api(
                    app,
                    "POST",
                    f"/api/share/{token}/update",
                    json_body={"lat": 12.93, "lng": 77.59, "stops_remaining": 0},
                )
                self.assertEqual(st_upd_exp, 410)
                self.assertTrue(upd_exp_res["expired"])

    def test_bootstrap_importing_health_notice_and_indic_asr_variants(self) -> None:
        # 1. During background bootstrap, /api/health updates data_notice so UI modals don't show stale missing-DB text.
        app_imp = create_app(self.root / "missing_while_importing.sqlite")
        app_imp.state.gtfs_bootstrap = {"state": "importing", "stage": "importing", "error": None}
        st_imp, health_imp = call_api(app_imp, "GET", "/api/health")
        self.assertEqual(st_imp, 200)
        self.assertEqual(health_imp["status"], "importing")
        self.assertFalse(health_imp["gtfs_ready"])
        self.assertIn("Importing BMTC GTFS", health_imp["message"])
        self.assertEqual(health_imp["data_notice"], health_imp["message"])

        app_err = create_app(self.root / "missing_with_err.sqlite")
        app_err.state.gtfs_bootstrap = {"state": "error", "stage": None, "error": "network timeout"}
        st_err, health_err = call_api(app_err, "GET", "/api/health")
        self.assertEqual(st_err, 200)
        self.assertEqual(health_err["status"], "setup_required")
        self.assertIn("network timeout", health_err["data_notice"])

        # 2. Kannada/Hindi ASR variants + fuzzy fallback after SQL LIKE mid-word rejection.
        files = {
            "agency.txt": """
agency_id,agency_name,agency_url,agency_timezone,agency_lang
BMTC,BMTC,https://mybmtc.karnataka.gov.in/english,Asia/Kolkata,en
""",
            "stops.txt": """
stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id
IND1,1001,Indiranagara,12.978,77.640,Z1
RVN1,1002,Ravindra Nagara,13.030,77.520,Z2
BSK1,1003,Banashankari Bus Station,12.925,77.546,Z3
SHN1,1004,Shanthinagara Bus Stand,12.955,77.590,Z4
SHV1,1005,Shivajinagara Bus Station,12.985,77.600,Z5
HSR1,1006,Depot-25 HSR Layout,12.912,77.644,Z6
HBR1,1007,HBR Layout,13.025,77.628,Z7
KNT_FAKE,1008,Chikkakantapuranahalli,12.990,77.500,Z8
KNT_REAL,1009,Kanthapura,12.992,77.502,Z8
""",
            "translations.txt": """
table_name,field_name,record_id,language,translation
stops,stop_name,IND1,kn,ಇಂದಿರಾನಗರ
stops,stop_name,BSK1,kn,ಬನಶಂಕರಿ ಬಸ್ ನಿಲ್ದಾಣ
stops,stop_name,SHN1,kn,ಶಾಂತಿನಗರ ಬಸ್ ನಿಲ್ದಾಣ
stops,stop_name,SHV1,kn,ಶಿವಾಜಿನಗರ ಬಸ್ ನಿಲ್ದಾಣ
""",
            "routes.txt": """
route_id,agency_id,route_short_name,route_long_name,route_desc,route_type
R201,BMTC,201-R,Indiranagara to Banashankari,Ordinary,3
R100,BMTC,100,Shivajinagara Loop,Ordinary,3
""",
            "calendar.txt": """
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,1,1,20261101,20261231
""",
            "trips.txt": """
route_id,service_id,trip_id,trip_headsign,direction_id
R201,WK,T_IND_BSK,Banashankari Bus Station,0
R100,WK,T_SHV_1,HBR Layout,0
R100,WK,T_SHV_2,HBR Layout,0
R100,WK,T_KNT_1,Chikkakantapuranahalli,0
""",
            "stop_times.txt": """
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
T_IND_BSK,09:00:00,09:00:00,IND1,1,0,0
T_IND_BSK,09:20:00,09:20:00,SHN1,2,0,0
T_IND_BSK,09:35:00,09:35:00,HSR1,3,0,0
T_IND_BSK,09:50:00,09:50:00,BSK1,4,0,0
T_SHV_1,10:00:00,10:00:00,SHV1,1,0,0
T_SHV_1,10:25:00,10:25:00,HBR1,2,0,0
T_SHV_2,11:00:00,11:00:00,SHV1,1,0,0
T_SHV_2,11:25:00,11:25:00,HBR1,2,0,0
T_KNT_1,12:00:00,12:00:00,RVN1,1,0,0
T_KNT_1,12:10:00,12:10:00,KNT_FAKE,2,0,0
T_KNT_1,12:20:00,12:20:00,KNT_REAL,3,0,0
""",
        }
        _write_gtfs_zip(self.zip_path, files)
        import_gtfs_zip(self.zip_path, self.db_path)
        app = create_app(self.db_path)

        for q in ("ಇಂದ್ರನಗರ್", "ಇಂದ್ರನಗರ", "ಇಂದ್ರ ನಗರ್", "इंद्रनगर", "indranagar"):
            st, res = call_api(app, "GET", "/api/stops/search", query={"q": q, "limit": 5})
            self.assertEqual(st, 200, q)
            self.assertGreaterEqual(len(res["stops"]), 1, f"No stops for {q}")
            self.assertEqual(res["stops"][0]["stop_id"], "IND1", f"Wrong top hit for {q}: {res['stops']}")

        st_plan, plan_res = call_api(
            app,
            "POST",
            "/api/plan",
            json_body={"origin": "ಇಂದ್ರನಗರ್", "destination": "ಬನಶಂಕರಿ", "service_date": "2026-12-13", "departure_time": "08:30"},
        )
        self.assertEqual(st_plan, 200)
        self.assertEqual(plan_res["origin"], "Indiranagara")
        self.assertEqual(plan_res["destination"], "Banashankari Bus Station")

        st_shn, shn_res = call_api(app, "GET", "/api/stops/search", query={"q": "ಶಾಂತಿನಗರ್", "limit": 3})
        self.assertEqual(st_shn, 200)
        self.assertEqual(shn_res["stops"][0]["stop_id"], "SHN1")

        for hsr_q in ("ಹೆಚ್ ಎಸ್ ಆರ್ ಲೇಔಟ್", "ಎಚ್ ಎಸ್ ಆರ್ ಲೇಔಟ್"):
            st_hsr, hsr_res = call_api(app, "GET", "/api/stops/search", query={"q": hsr_q, "limit": 3})
            self.assertEqual(st_hsr, 200, hsr_q)
            self.assertEqual(hsr_res["stops"][0]["stop_id"], "HSR1", hsr_q)

        st_knt, knt_res = call_api(app, "GET", "/api/stops/search", query={"q": "Kantapur", "limit": 5})
        self.assertEqual(st_knt, 200)
        self.assertEqual([s["stop_id"] for s in knt_res["stops"]], ["KNT_REAL"])


if __name__ == "__main__":
    unittest.main()
