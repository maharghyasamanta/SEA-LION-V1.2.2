import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import boto3

ASSET_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
dynamodb = boto3.resource("dynamodb")


def _json_response(status: int, payload: dict) -> dict:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps(payload),
    }


def lambda_handler(event, context):
    table = dynamodb.Table(os.environ["TELEMETRY_TABLE"])
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _json_response(400, {"error": "Invalid JSON body."})

    asset_id = str(body.get("asset_id") or "DAM-SPILLWAY-01").strip()
    if not ASSET_ID_RE.match(asset_id):
        return _json_response(400, {"error": "Invalid asset_id."})

    try:
        depth_m = float(body.get("depth_m"))
        pressure_kpa = float(body.get("pressure_kpa", 101.325 + 9.78 * depth_m))
        altitude_m = float(body.get("altitude_m", max(0.35, 1.8 - depth_m * 0.25)))
        hiss_pct = float(body.get("acoustic_hiss_pct"))
        battery_v = float(body.get("battery_voltage_v", 14.8))
        thr_p = float(body.get("thruster_port_pct", 0))
        thr_s = float(body.get("thruster_stbd_pct", 0))
        thr_v = float(body.get("thruster_vert_pct", 0))
    except (TypeError, ValueError):
        return _json_response(400, {"error": "Numeric telemetry fields are required."})

    if not (0.0 <= depth_m <= 100.0):
        return _json_response(400, {"error": "depth_m must be between 0 and 100 m."})
    if not (80.0 <= pressure_kpa <= 1200.0):
        return _json_response(400, {"error": "pressure_kpa must be between 80 and 1200 kPa."})
    if not (0.0 <= altitude_m <= 100.0):
        return _json_response(400, {"error": "altitude_m must be between 0 and 100 m."})
    if not (0.0 <= hiss_pct <= 100.0):
        return _json_response(400, {"error": "acoustic_hiss_pct must be between 0 and 100."})
    if not (8.0 <= battery_v <= 28.0):
        return _json_response(400, {"error": "battery_voltage_v must be between 8 and 28 V."})
    for val in (thr_p, thr_s, thr_v):
        if not (0.0 <= val <= 100.0):
            return _json_response(400, {"error": "Thruster PWM % must be between 0 and 100."})

    acoustic_state = "Active Leak Detected" if hiss_pct >= 62 else ("Elevated Hiss" if hiss_pct >= 26 else "Ambient Flow")
    altitude_guard_active = bool(body.get("altitude_guard_active", True))
    buoyancy_trim = str(body.get("buoyancy_trim") or "Slight Positive")[:40]
    now = datetime.now(timezone.utc)
    packet_id = f"pkt_{uuid.uuid4().hex[:10]}"
    expires_at = int((now + timedelta(hours=24)).timestamp())

    item = {
        "pk": "LATEST",
        "timestamp": now.isoformat(),
        "packet_id": packet_id,
        "asset_id": asset_id,
        "depth_m": Decimal(str(round(depth_m, 2))),
        "pressure_kpa": Decimal(str(round(pressure_kpa, 2))),
        "altitude_m": Decimal(str(round(altitude_m, 2))),
        "altitude_guard_active": altitude_guard_active,
        "buoyancy_trim": buoyancy_trim,
        "acoustic_hiss_pct": Decimal(str(round(hiss_pct, 1))),
        "acoustic_state": acoustic_state,
        "battery_voltage_v": Decimal(str(round(battery_v, 2))),
        "power_source_label": "Topside Shore Power (14.8V 4S LiPo)",
        "thruster_port_pct": int(round(thr_p)),
        "thruster_stbd_pct": int(round(thr_s)),
        "thruster_vert_pct": int(round(thr_v)),
        "tether_ok": bool(body.get("tether_ok", True)),
        "source": str(body.get("source") or "esp32_tether")[:32],
        "expiresAt": expires_at,
    }
    table.put_item(Item=item)

    return _json_response(
        200,
        {
            "packet_id": packet_id,
            "asset_id": asset_id,
            "timestamp": item["timestamp"],
            "depth_m": round(depth_m, 2),
            "pressure_kpa": round(pressure_kpa, 2),
            "altitude_m": round(altitude_m, 2),
            "altitude_guard_active": altitude_guard_active,
            "buoyancy_trim": buoyancy_trim,
            "acoustic_hiss_pct": round(hiss_pct, 1),
            "acoustic_state": acoustic_state,
            "battery_voltage_v": round(battery_v, 2),
            "power_source_label": item["power_source_label"],
            "thruster_port_pct": item["thruster_port_pct"],
            "thruster_stbd_pct": item["thruster_stbd_pct"],
            "thruster_vert_pct": item["thruster_vert_pct"],
            "tether_ok": item["tether_ok"],
            "source": item["source"],
        },
    )
