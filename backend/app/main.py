from __future__ import annotations

from difflib import get_close_matches
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

app = FastAPI(title="SafarSaathi API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# IMPORTANT: This is an illustrative network for testing the prototype UI and
# route-finding flow. It is NOT a verified BMTC route map or timetable.
DEMO_NETWORK = [
    {"id": "DEMO-01", "name": "Sample network A", "stops": [
        "Majestic", "City Market", "Lalbagh", "Dairy Circle", "Madiwala", "Silk Board", "Electronic City"
    ]},
    {"id": "DEMO-02", "name": "Sample network B", "stops": [
        "Majestic", "Shivajinagar", "Ulsoor", "Indiranagar", "KR Puram", "Whitefield"
    ]},
    {"id": "DEMO-03", "name": "Sample network C", "stops": [
        "Majestic", "Mantri Square", "Yeshwanthpur", "Hebbal", "Manyata Tech Park"
    ]},
    {"id": "DEMO-04", "name": "Sample network D", "stops": [
        "Majestic", "Jayanagar", "Banashankari", "JP Nagar", "Silk Board", "HSR Layout", "Bellandur"
    ]},
    {"id": "DEMO-05", "name": "Sample network E", "stops": [
        "Silk Board", "HSR Layout", "Bellandur", "Marathahalli", "Whitefield"
    ]},
    {"id": "DEMO-06", "name": "Sample network F", "stops": [
        "Shivajinagar", "MG Road", "Indiranagar", "KR Puram", "Marathahalli"
    ]},
]

ALIASES = {
    "kempegowda bus station": "Majestic",
    "kempegowda bus stand": "Majestic",
    "bmtc bus stand": "Majestic",
    "city bus stand": "Majestic",
    "kr market": "City Market",
    "k r market": "City Market",
    "silk board junction": "Silk Board",
    "electronic city phase 1": "Electronic City",
    "ypr": "Yeshwanthpur",
    "yeshwantpur": "Yeshwanthpur",
    "kr puram railway station": "KR Puram",
    "m g road": "MG Road",
    "मैजेस्टिक": "Majestic",
    "केम्पेगौड़ा बस स्टेशन": "Majestic",
    "इलेक्ट्रॉनिक सिटी": "Electronic City",
    "सिल्क बोर्ड": "Silk Board",
    "इंदिरानगर": "Indiranagar",
    "व्हाइटफील्ड": "Whitefield",
    "ಮೆಜೆಸ್ಟಿಕ್": "Majestic",
    "ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ": "Majestic",
    "ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ": "Electronic City",
    "ಸಿಲ್ಕ್ ಬೋರ್ಡ್": "Silk Board",
    "ಇಂದಿರಾನಗರ": "Indiranagar",
    "ವೈಟ್‌ಫೀಲ್ಡ್": "Whitefield",
}

ALL_STOPS = sorted({stop for line in DEMO_NETWORK for stop in line["stops"]})


class PlanRequest(BaseModel):
    origin: str = Field(min_length=1, max_length=100)
    destination: str = Field(min_length=1, max_length=100)


class RecoveryRequest(BaseModel):
    current_stop: str = Field(min_length=1, max_length=100)
    destination: str = Field(min_length=1, max_length=100)


def resolve_stop(value: str) -> str:
    cleaned = " ".join(value.strip().split())
    alias = ALIASES.get(cleaned.lower())
    if alias:
        return alias
    exact = next((s for s in ALL_STOPS if s.lower() == cleaned.lower()), None)
    if exact:
        return exact
    matches = get_close_matches(cleaned.lower(), [s.lower() for s in ALL_STOPS], n=1, cutoff=0.68)
    if matches:
        return next(s for s in ALL_STOPS if s.lower() == matches[0])
    raise HTTPException(status_code=404, detail={"message": f"I couldn't match '{cleaned}' to a demo stop.", "suggestions": ALL_STOPS})


def route_segment(line: dict, start: str, end: str) -> Optional[List[str]]:
    stops = line["stops"]
    try:
        i, j = stops.index(start), stops.index(end)
    except ValueError:
        return None
    if i < j:
        return stops[i:j + 1]
    return None


def build_route(origin: str, destination: str) -> List[dict]:
    results: List[dict] = []

    # Direct routes.
    for line in DEMO_NETWORK:
        segment = route_segment(line, origin, destination)
        if segment:
            results.append({
                "id": line["id"],
                "label": line["name"],
                "segments": [{"line_id": line["id"], "line_name": line["name"], "stops": segment}],
                "stops": segment,
                "transfer_count": 0,
                "stop_count": len(segment) - 1,
            })

    # One-transfer routes through a stop shared by two sample lines.
    if not results:
        for first in DEMO_NETWORK:
            first_segment = route_segment(first, origin, first["stops"][-1])
            if not first_segment:
                continue
            for second in DEMO_NETWORK:
                if first["id"] == second["id"]:
                    continue
                shared = [s for s in first["stops"] if s in second["stops"]]
                for transfer in shared:
                    first_part = route_segment(first, origin, transfer)
                    second_part = route_segment(second, transfer, destination)
                    if first_part and second_part:
                        merged = first_part + second_part[1:]
                        results.append({
                            "id": f"{first['id']}+{second['id']}",
                            "label": f"{first['name']} + {second['name']}",
                            "segments": [
                                {"line_id": first["id"], "line_name": first["name"], "stops": first_part},
                                {"line_id": second["id"], "line_name": second["name"], "stops": second_part},
                            ],
                            "stops": merged,
                            "transfer_count": 1,
                            "transfer_stop": transfer,
                            "stop_count": len(merged) - 1,
                        })
                        break
                if results:
                    break
            if results:
                break

    # Prefer fewer transfers, then fewer stops. These are stop counts, not ETAs.
    results.sort(key=lambda r: (r["transfer_count"], r["stop_count"]))
    return results[:3]


@app.get("/api/health")
def health():
    return {"status": "ok", "mode": "demo", "data_notice": "Illustrative routes only; not verified BMTC service information."}


@app.get("/api/locations")
def locations():
    return {"locations": ALL_STOPS, "mode": "demo"}


@app.post("/api/plan")
def plan(request: PlanRequest):
    origin = resolve_stop(request.origin)
    destination = resolve_stop(request.destination)
    if origin == destination:
        raise HTTPException(status_code=400, detail="Starting point and destination must be different.")
    routes = build_route(origin, destination)
    if not routes:
        raise HTTPException(status_code=404, detail={"message": "No route found in the current demo network.", "suggestions": ALL_STOPS})
    return {
        "origin": origin,
        "destination": destination,
        "routes": routes,
        "mode": "demo",
        "notice": "Illustrative prototype routes only. Bus numbers, schedules, fares and live arrivals are not verified BMTC information.",
    }


@app.post("/api/recover")
def recover(request: RecoveryRequest):
    current = resolve_stop(request.current_stop)
    destination = resolve_stop(request.destination)
    routes = build_route(current, destination)
    if not routes:
        raise HTTPException(status_code=404, detail={"message": "I couldn't find a recovery route in the demo network.", "suggestions": ALL_STOPS})
    return {"origin": current, "current_stop": current, "destination": destination, "routes": routes, "mode": "demo", "notice": "Recovery routes are illustrative prototype data, not verified BMTC information."}
