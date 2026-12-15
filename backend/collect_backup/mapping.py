"""Turn a MOTID survey row into Collect answers. No network I/O."""

from __future__ import annotations

import hashlib
import json
from typing import Any

CATEGORY_TABLES = {
    "sealed": "survey_sealed_roads",
    "gravel": "survey_gravel_roads",
    "earth": "survey_earth_roads",
    "bridge": "survey_bridges",
    "footbridge": "survey_footbridges",
    "rail_crossing": "survey_rail_crossings",
    "tollgate": "survey_tollgates",
    "layby": "survey_laybys",
    "busstop": "survey_busstops",
    "junction": "survey_junctions",
    "road_rupture": "survey_road_ruptures",
    "sign": "survey_road_signs",
    "traffic_calming": "survey_traffic_calming",
    "traffic_lights": "survey_traffic_lights",
    "streetlight": "survey_streetlights",
    "shelvet": "survey_shelvets",
    "culvert": "survey_culverts",
    "piped_causeway": "survey_piped_causeways",
    "drift": "survey_drifts",
    "catchpit": "survey_catchpits",
    "grid": "survey_grids",
}

FORM_IDS = {
    "sealed": "39be35b4-5939-4d98-818d-3408c3b442cd",
    "gravel": "50717f4c-d0b5-4c87-84e3-6b73077c33b1",
    "earth": "fd8af99b-b55b-496b-9646-7c93e1e1e1df",
    "bridge": "9545bda9-6e78-4275-bdf7-b80762df5fcf",
    "footbridge": "9893f7e8-095b-454e-9a5e-71cf48fd3a09",
    "rail_crossing": "62fdfad4-8a49-4319-9c3f-718401dfec01",
    "tollgate": "aeb017e1-d969-49f8-98b9-89588dcd9232",
    "layby": "42e28188-92a1-4ca4-b14e-d7ee1404d5e4",
    "busstop": "4837da8d-5b2c-4b78-966c-98afc6edbfa1",
    "junction": "f75cd6a1-bd82-4a68-9943-d70dd99a5bcf",
    "road_rupture": "c7e90ded-8e9f-4b8f-9c07-6463156ff0c6",
    "sign": "1b3d9c41-6f30-4251-aa99-716f473c827d",
    "traffic_calming": "e884d6de-c542-4a72-945f-7f91c7416dd3",
    "traffic_lights": "6fb19dd8-e110-4dbf-83b9-2acd0abbb79f",
    "streetlight": "12ed123f-8d26-44cc-9cde-2f6ea8b8ee0e",
    "shelvet": "5556733b-8dbd-4e2d-ac0b-942ccc023149",
    "culvert": "aba9802f-a03d-45dc-8c2a-1e0fd008eb28",
    "piped_causeway": "04eb2eda-5b81-4202-8278-18016c89b57c",
    "drift": "79e056b3-fe0b-414c-a1b7-b3b69aa249be",
    "catchpit": "bff4a1cf-9c0a-4c93-9f2e-843fd031a2eb",
    "grid": "bc03a608-b86b-42f8-af18-dd677338773f",
}

ROAD_CATEGORIES = {"sealed", "gravel", "earth"}
PHOTO_COUNTS = {category: (6 if category in ROAD_CATEGORIES else 2) for category in CATEGORY_TABLES}

VEGETATION_KEYS = (
    "vegetation",
    "servitude_vegetation_001",
    "servitude_vegetation",
)


def raw_object(row: dict[str, Any]) -> dict[str, Any]:
    raw = row.get("raw_data")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            raw = {}
    return raw if isinstance(raw, dict) else {}


def field_value(row: dict[str, Any], key: str) -> Any:
    if key in row and row[key] not in (None, ""):
        return row[key]
    raw = raw_object(row)
    if key in raw and raw[key] not in (None, ""):
        return raw[key]
    return None


def photo_paths(row: dict[str, Any], limit: int) -> list[str]:
    found: list[str] = []

    def add(item: Any) -> None:
        if isinstance(item, str):
            text = item.strip()
            if text.startswith("[") and text.endswith("]"):
                try:
                    parsed = json.loads(text)
                except json.JSONDecodeError:
                    parsed = None
                if isinstance(parsed, list):
                    for child in parsed:
                        add(child)
                    return
            if text and text not in found:
                found.append(text)
        elif isinstance(item, list):
            for child in item:
                add(child)
        elif isinstance(item, dict):
            add(item.get("path") or item.get("url") or item.get("filename"))

    add(row.get("photos"))
    add(row.get("photo"))
    add(raw_object(row).get("photos"))
    add(raw_object(row).get("photo"))
    return found[:limit]


def _as_geojson(value: Any) -> dict[str, Any] | None:
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            value = json.loads(text)
        except json.JSONDecodeError:
            return None
    if not isinstance(value, dict):
        return None
    if value.get("type") == "Feature" and isinstance(value.get("geometry"), dict):
        return value["geometry"]
    if value.get("type") in {"Point", "LineString", "MultiLineString"}:
        return value
    return None


def _point_from_gps(gps: Any) -> dict[str, Any] | None:
    if not isinstance(gps, str):
        return None
    parts = gps.strip().split()
    if len(parts) < 2:
        return None
    try:
        lat = float(parts[0])
        lng = float(parts[1])
    except ValueError:
        return None
    if abs(lat) > 90 or abs(lng) > 180:
        return None
    return {"type": "Point", "coordinates": [lng, lat]}


def geometry_answer(category: str, row: dict[str, Any]) -> dict[str, Any] | None:
    if category in ROAD_CATEGORIES:
        line = _as_geojson(row.get("segment_geojson")) or _as_geojson(raw_object(row).get("road_segment_geojson"))
        if line and line.get("type") in {"LineString", "MultiLineString"}:
            if line.get("type") == "MultiLineString":
                coords = line.get("coordinates") or []
                if coords:
                    return {"type": "LineString", "coordinates": coords[0]}
            return line
        point = _point_from_gps(field_value(row, "gps_point") or field_value(row, "gps"))
        if point:
            lng, lat = point["coordinates"]
            return {"type": "LineString", "coordinates": [[lng, lat], [lng, lat]]}
        return None
    point = _as_geojson(row.get("geom_point"))
    if point and point.get("type") == "Point":
        return point
    return _point_from_gps(field_value(row, "gps_point") or field_value(row, "gps"))


def _plain(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=True, separators=(",", ":"))
    return value


def answers_for_row(category: str, row: dict[str, Any], question_ids: list[str], photo_urls: dict[str, str]) -> dict[str, Any]:
    answers: dict[str, Any] = {}
    geom = geometry_answer(category, row)
    if geom is not None:
        answers["geom"] = geom

    for qid in question_ids:
        if qid == "geom" or qid.startswith("photo_"):
            continue
        if qid == "vegetation":
            value = None
            for key in VEGETATION_KEYS:
                value = field_value(row, key)
                if value not in (None, ""):
                    break
        elif qid == "user_id":
            value = field_value(row, "user_id") or raw_object(row).get("user_id")
        elif qid == "survey_notes":
            value = field_value(row, "survey_notes") or field_value(row, "notes")
        else:
            value = field_value(row, qid)
        if value in (None, ""):
            continue
        if qid == "survey_date" and isinstance(value, str) and len(value) >= 10:
            value = value[:10]
        answers[qid] = _plain(value)

    if not answers.get("survey_id"):
        answers["survey_id"] = row.get("survey_id")
    if not answers.get("surveyor_name"):
        answers["surveyor_name"] = field_value(row, "surveyor_name") or "Unknown"
    if not answers.get("road_name"):
        answers["road_name"] = field_value(row, "road_name") or field_value(row, "section_name") or "Unknown"
    if not answers.get("survey_date"):
        created = str(row.get("created_at") or "")
        answers["survey_date"] = created[:10] if len(created) >= 10 else "1970-01-01"

    for qid, url in photo_urls.items():
        if url:
            answers[qid] = url
    return answers


def row_fingerprint(row: dict[str, Any]) -> str:
    payload = {key: row.get(key) for key in sorted(row) if not str(key).startswith("geom")}
    blob = json.dumps(payload, sort_keys=True, default=str, ensure_ascii=True)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()
