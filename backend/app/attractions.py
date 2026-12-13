from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from app.gtfs_common import BACKEND_DIR, haversine_meters

DEFAULT_ATTRACTIONS_PATH = BACKEND_DIR / "data" / "attractions" / "bengaluru_attractions.json"


@lru_cache(maxsize=4)
def load_attractions(path_str: str = str(DEFAULT_ATTRACTIONS_PATH)) -> tuple[dict[str, Any], ...]:
    """Load the version-controlled Bengaluru attractions catalog independently of GTFS."""
    file_path = Path(path_str)
    if not file_path.exists():
        return ()
    with file_path.open("r", encoding="utf-8") as handle:
        raw = json.load(handle)
    if not isinstance(raw, list):
        return ()
    return tuple(item for item in raw if isinstance(item, dict) and item.get("id"))


def find_nearby_attractions(
    lat: float,
    lon: float,
    radius_m: int = 2000,
    limit: int = 3,
    catalog_path: Optional[Path] = None,
) -> list[dict[str, Any]]:
    """Return up to `limit` curated attractions within `radius_m` straight-line meters."""
    items = load_attractions(str(catalog_path or DEFAULT_ATTRACTIONS_PATH))
    matches: list[tuple[float, dict[str, Any]]] = []
    for entry in items:
        e_lat = entry.get("lat")
        e_lon = entry.get("lon")
        if e_lat is None or e_lon is None:
            continue
        dist = haversine_meters(float(lat), float(lon), float(e_lat), float(e_lon))
        if dist <= float(radius_m):
            record = dict(entry)
            record["distance_m"] = int(round(dist))
            record["distance_type"] = "straight-line"
            matches.append((dist, record))

    matches.sort(key=lambda pair: (pair[0], str(pair[1].get("id", ""))))
    return [item for _, item in matches[:limit]]
