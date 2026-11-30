import json
import os
from datetime import datetime
from decimal import Decimal

import boto3

dynamodb = boto3.resource("dynamodb")


def _clean_decimals(val):
    if isinstance(val, Decimal):
        return int(val) if val % 1 == 0 else float(val)
    if isinstance(val, dict):
        return {k: _clean_decimals(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_clean_decimals(v) for v in val]
    return val


def _json_response(status: int, payload: dict) -> dict:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps(payload),
    }


def lambda_handler(event, context):
    table = dynamodb.Table(os.environ["INSPECTIONS_TABLE"])
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _json_response(400, {"error": "Invalid JSON body."})

    baseline_id = str(body.get("baseline_id") or "").strip()
    followup_id = str(body.get("followup_id") or "").strip()
    if not baseline_id or not followup_id or baseline_id == followup_id:
        return _json_response(400, {"error": "baseline_id and followup_id must be two distinct inspection IDs."})

    base_item = table.get_item(Key={"id": baseline_id}).get("Item")
    follow_item = table.get_item(Key={"id": followup_id}).get("Item")
    if not base_item or not follow_item:
        return _json_response(404, {"error": "Baseline or follow-up inspection not found."})

    baseline = _clean_decimals(base_item)
    followup = _clean_decimals(follow_item)
    asset_a = baseline.get("asset_id") or "UNASSIGNED"
    asset_b = followup.get("asset_id") or "UNASSIGNED"
    if asset_a != asset_b:
        return _json_response(400, {"error": f"Cannot compare different assets ({asset_a} vs {asset_b})."})

    explicit_days = body.get("elapsed_days")
    if explicit_days is not None:
        elapsed_days = float(explicit_days)
        if elapsed_days <= 0:
            return _json_response(400, {"error": "elapsed_days must be positive."})
    else:
        try:
            t0 = datetime.fromisoformat(str(baseline["createdAt"]).replace("Z", "+00:00"))
            t1 = datetime.fromisoformat(str(followup["createdAt"]).replace("Z", "+00:00"))
            elapsed_days = max(0.01, round(abs((t1 - t0).total_seconds()) / 86400.0, 3))
        except Exception:
            elapsed_days = 1.0

    bw = float(baseline.get("crack_max_width_mm") or baseline.get("widthMm") or 0.0)
    fw = float(followup.get("crack_max_width_mm") or followup.get("widthMm") or 0.0)
    ba = float(baseline.get("crack_area_cm2") or 0.0)
    fa = float(followup.get("crack_area_cm2") or 0.0)
    bl = float(baseline.get("water_loss_liters_per_day") or 0.0)
    fl = float(followup.get("water_loss_liters_per_day") or 0.0)
    br = float(baseline.get("risk_index") or 0.0)
    fr = float(followup.get("risk_index") or 0.0)

    w_delta = round(fw - bw, 3)
    w_pct = round((w_delta / bw) * 100.0, 1) if bw > 0 else 0.0
    w_rate = round(w_delta / elapsed_days, 4)

    scale_a = baseline.get("calibration_mm_per_px") or baseline.get("scaleMmPerPx")
    scale_b = followup.get("calibration_mm_per_px") or followup.get("scaleMmPerPx")
    mismatch = False
    reason = None
    if baseline.get("calibration_source") == "default_fallback" or followup.get("calibration_source") == "default_fallback":
        mismatch = True
        reason = "One or both frames used the uncalibrated 0.25 mm/px fallback scale."
    elif scale_a and scale_b:
        rel = abs(float(scale_a) - float(scale_b)) / max(float(scale_a), float(scale_b))
        if rel > 0.15:
            mismatch = True
            reason = f"Calibration scale changed by {rel * 100:.1f}% between frames."

    return _json_response(
        200,
        {
            "baseline": baseline,
            "followup": followup,
            "asset_id": asset_a,
            "elapsed_days": elapsed_days,
            "width_delta_mm": w_delta,
            "width_growth_pct": w_pct,
            "width_rate_mm_per_day": w_rate,
            "area_delta_cm2": round(fa - ba, 3),
            "water_loss_delta_l_day": round(fl - bl, 1),
            "risk_delta": round(fr - br, 1),
            "scale_mismatch_warning": mismatch,
            "scale_mismatch_reason": reason,
        },
    )
