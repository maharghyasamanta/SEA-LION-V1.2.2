import io
import json
import math
import os
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal

ASSET_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
SAFE_KEY_RE = re.compile(r"^[A-Za-z0-9._/-]{1,256}$")


def compute_torricelli_hydraulics(crack_area_cm2: float, water_depth_m: float) -> dict:
    safe_depth = max(0.1, float(water_depth_m))
    safe_area = max(0.0, float(crack_area_cm2))
    a_eff = max(1e-6, safe_area * 1e-4 * 0.15)
    q_m3_s = 0.62 * a_eff * math.sqrt(2.0 * 9.81 * safe_depth)
    liters_per_day = round(q_m3_s * 1000.0 * 86400.0, 1)
    annual_inr = round(liters_per_day * 365.0 * 0.05)
    return {
        "water_loss_liters_per_day": liters_per_day,
        "annual_loss_inr": annual_inr,
    }


def compute_composite_risk_index(
    max_width_mm: float,
    water_loss_liters_per_day: float,
    crack_area_cm2: float,
    water_depth_m: float,
) -> dict:
    w_term = min(100.0, (max(0.0, max_width_mm) / 2.0) * 100.0)
    l_term = min(100.0, (max(0.0, water_loss_liters_per_day) / 15000.0) * 100.0)
    a_term = min(100.0, (max(0.0, crack_area_cm2) / 40.0) * 100.0)
    d_term = min(100.0, (max(0.0, water_depth_m) / 8.0) * 100.0)
    risk_index = round(0.45 * w_term + 0.25 * l_term + 0.15 * a_term + 0.15 * d_term, 1)
    if risk_index <= 35.0:
        tier = "LOW"
    elif risk_index <= 70.0:
        tier = "MODERATE"
    else:
        tier = "CRITICAL"
    return {"risk_index": risk_index, "risk_tier": tier}


def _percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = (len(sorted_vals) - 1) * p
    lo = int(math.floor(idx))
    hi = int(math.ceil(idx))
    if lo == hi:
        return float(sorted_vals[lo])
    return float(sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo))


def analyze_image_bytes(
    image_bytes: bytes,
    trace=None,
    auto_detect: bool = True,
    calibration_mm_per_px: float | None = None,
    water_depth_m: float = 2.5,
) -> tuple[dict, bytes]:
    """
    Deterministic Python 3.12 CV + Laser Calibration + Torricelli Hydraulics engine
    matching src/lib/localAnalyzer.ts. Uses OpenCV, NumPy, and Pillow in AWS Lambda.
    """
    import cv2
    import numpy as np
    from PIL import Image, ImageDraw, ImageOps

    with Image.open(io.BytesIO(image_bytes)) as pil_img:
        pil_img = ImageOps.exif_transpose(pil_img).convert("RGB")
        width, height = pil_img.size
        if width < 160 or height < 160 or width > 4096 or height > 4096:
            raise ValueError(f"Resolution {width}x{height} outside 160..4096 px bounds.")
        rgb = np.asarray(pil_img, dtype=np.uint8)

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    p2, p5, p95, p98 = np.percentile(gray, [2, 5, 95, 98]).tolist()
    mean_brightness = float(np.mean(gray))
    contrast = max(0.0, float(p95 - p5))
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    sharpness = float(np.mean(np.hypot(gx, gy) * 0.25))

    if mean_brightness < 42:
        quality_flag = "DARK"
    elif contrast < 32:
        quality_flag = "LOW_CONTRAST"
    elif sharpness < 4.5:
        quality_flag = "BLURRY"
    else:
        quality_flag = "GOOD"

    stretch_denom = max(12.0, float(p98 - p2))
    enhanced = np.clip(((gray - p2) / stretch_denom) * 255.0, 0.0, 255.0).astype(np.float32)

    # 1. Twin 50 mm green laser dots
    r_ch = rgb[:, :, 0].astype(np.int16)
    g_ch = rgb[:, :, 1].astype(np.int16)
    b_ch = rgb[:, :, 2].astype(np.int16)
    green_mask = ((g_ch > 165) & ((g_ch - r_ch) > 35) & ((g_ch - b_ch) > 20)).astype(np.uint8)
    num_labels, _, stats, centroids = cv2.connectedComponentsWithStats(green_mask, connectivity=8)

    total_px = width * height
    max_blob_area = max(20, int(total_px * 0.01))
    blobs = []
    for lbl in range(1, num_labels):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        bw = int(stats[lbl, cv2.CC_STAT_WIDTH])
        bh = int(stats[lbl, cv2.CC_STAT_HEIGHT])
        aspect = max(bw, bh) / max(1, min(bw, bh))
        if 4 <= area <= max_blob_area and aspect <= 3.2:
            cx, cy = float(centroids[lbl][0]), float(centroids[lbl][1])
            blobs.append({"x": cx, "y": cy, "area": area})

    min_sep = max(20.0, 0.04 * min(width, height))
    max_sep = 0.9 * max(width, height)
    best_pair = None
    best_score = -1.0
    blobs.sort(key=lambda b: b["area"], reverse=True)
    top_blobs = blobs[:8]
    for i in range(len(top_blobs)):
        for j in range(i + 1, len(top_blobs)):
            a, b_dot = top_blobs[i], top_blobs[j]
            dist = math.hypot(a["x"] - b_dot["x"], a["y"] - b_dot["y"])
            ratio = min(a["area"], b_dot["area"]) / max(a["area"], b_dot["area"])
            if min_sep <= dist <= max_sep and ratio >= 0.3:
                score = (a["area"] + b_dot["area"]) * ratio
                if score > best_score:
                    best_score = score
                    best_pair = (a, b_dot, dist)

    laser_dots_px = None
    dot_distance_px = None
    laser_scale = None
    if best_pair is not None:
        a, b_dot, dist = best_pair
        laser_dots_px = [[round(a["x"], 1), round(a["y"], 1)], [round(b_dot["x"], 1), round(b_dot["y"], 1)]]
        dot_distance_px = round(dist, 1)
        laser_scale = 50.0 / dist

    if calibration_mm_per_px is not None and 0.01 <= calibration_mm_per_px <= 5.0:
        calibration_source = "operator_scale"
        scale_mm_per_px = round(float(calibration_mm_per_px), 4)
    elif laser_scale is not None and 0.01 <= laser_scale <= 5.0:
        calibration_source = "laser_50mm_auto"
        scale_mm_per_px = round(laser_scale, 4)
    else:
        calibration_source = "default_fallback"
        scale_mm_per_px = 0.25

    # 2. Adaptive dark ridge detection (4% border mask)
    local_mean = cv2.boxFilter(enhanced, ddepth=-1, ksize=(21, 21), borderType=cv2.BORDER_REPLICATE)
    dark_thresh = max(16.0, min(42.0, contrast * 0.25))
    dark_mask = ((local_mean - enhanced >= dark_thresh) & (enhanced < np.minimum(200.0, local_mean * 0.86))).astype(np.uint8)
    mx = max(2, int(width * 0.04))
    my = max(2, int(height * 0.04))
    dark_mask[:my, :] = 0
    dark_mask[-my:, :] = 0
    dark_mask[:, :mx] = 0
    dark_mask[:, -mx:] = 0

    n_comp, comp_labels, comp_stats, _ = cv2.connectedComponentsWithStats(dark_mask, connectivity=8)
    min_comp_area = max(16, round(total_px * 0.0002))
    components = []
    for lbl in range(1, n_comp):
        area = int(comp_stats[lbl, cv2.CC_STAT_AREA])
        if area < min_comp_area or area > total_px * 0.30:
            continue
        bw = int(comp_stats[lbl, cv2.CC_STAT_WIDTH])
        bh = int(comp_stats[lbl, cv2.CC_STAT_HEIGHT])
        fill = area / max(1, bw * bh)
        aspect = max(bw, bh) / max(1, min(bw, bh))
        if fill > 0.78 and aspect < 1.8:
            continue
        span = math.hypot(bw, bh)
        components.append((lbl, span * math.sqrt(area), area, comp_stats[lbl]))

    components.sort(key=lambda c: c[1], reverse=True)

    # 3. Centerline selection
    trace_source = "auto_centerline"
    centerline_norm = []
    if trace and 2 <= len(trace) <= 64:
        trace_source = "operator_trace"
        centerline_norm = [[max(0.0, min(1.0, float(x))), max(0.0, min(1.0, float(y)))] for x, y in trace]
    elif components and auto_detect:
        best_lbl, _, _, st = components[0]
        bx, by, bw, bh = int(st[cv2.CC_STAT_LEFT]), int(st[cv2.CC_STAT_TOP]), int(st[cv2.CC_STAT_WIDTH]), int(st[cv2.CC_STAT_HEIGHT])
        ys, xs = np.where(comp_labels == best_lbl)
        horiz = bw >= bh
        bins = 12
        span_start = bx if horiz else by
        span_len = max(1, bw if horiz else bh)
        for b in range(bins):
            lo = span_start + (b / bins) * span_len
            hi = span_start + ((b + 1) / bins) * span_len
            maj = xs if horiz else ys
            mnr = ys if horiz else xs
            sel = mnr[(maj >= lo) & (maj < hi + (1 if b == bins - 1 else 0))]
            if len(sel) == 0:
                continue
            med_minor = float(np.median(sel))
            center_major = span_start + ((b + 0.5) / bins) * span_len
            px = center_major if horiz else med_minor
            py = med_minor if horiz else center_major
            centerline_norm.append([round(max(0.0, min(1.0, px / width)), 4), round(max(0.0, min(1.0, py / height)), 4)])

    if len(centerline_norm) < 2:
        centerline_norm = [[0.2, 0.5], [0.8, 0.5]]

    pts_px = [(nx * (width - 1), ny * (height - 1)) for nx, ny in centerline_norm]
    seg_lens = [math.hypot(pts_px[i + 1][0] - pts_px[i][0], pts_px[i + 1][1] - pts_px[i][1]) for i in range(len(pts_px) - 1)]
    total_len_px = sum(seg_lens)
    steps = max(8, min(280, round(total_len_px / 3.0))) if total_len_px >= 2 else len(pts_px)

    resampled = []
    if total_len_px >= 2:
        for k in range(steps + 1):
            target = (k / steps) * total_len_px
            acc = 0.0
            for i, seg in enumerate(seg_lens):
                if acc + seg >= target and seg > 0:
                    t = (target - acc) / seg
                    resampled.append((pts_px[i][0] + (pts_px[i + 1][0] - pts_px[i][0]) * t, pts_px[i][1] + (pts_px[i + 1][1] - pts_px[i][1]) * t))
                    break
                acc += seg
    else:
        resampled = pts_px

    # 4. Perpendicular half-prominence width profiling
    half_search = max(12, min(48, round(0.06 * min(width, height))))
    valid_widths_px = []
    depths_prom = []
    tick_coords = []

    def _sample_bilinear(x: float, y: float) -> float:
        cx = max(0.0, min(width - 1.0001, x))
        cy = max(0.0, min(height - 1.0001, y))
        x0, y0 = int(cx), int(cy)
        x1, y1 = min(width - 1, x0 + 1), min(height - 1, y0 + 1)
        fx, fy = cx - x0, cy - y0
        top = float(enhanced[y0, x0]) + (float(enhanced[y0, x1]) - float(enhanced[y0, x0])) * fx
        bot = float(enhanced[y1, x0]) + (float(enhanced[y1, x1]) - float(enhanced[y1, x0])) * fx
        return top + (bot - top) * fy

    for i, (cx, cy) in enumerate(resampled):
        p_prev = resampled[max(0, i - 1)]
        p_next = resampled[min(len(resampled) - 1, i + 1)]
        dx, dy = p_next[0] - p_prev[0], p_next[1] - p_prev[1]
        dlen = math.hypot(dx, dy)
        if dlen < 1e-4:
            continue
        nx, ny = -dy / dlen, dx / dlen
        samples = [_sample_bilinear(cx + nx * s, cy + ny * s) for s in range(-half_search, half_search + 1)]
        outer_n = max(2, int(half_search * 0.2))
        shoulders = sorted(samples[:outer_n] + samples[-outer_n:])
        shoulder_lvl = _percentile(shoulders, 0.75)

        center_idx = half_search
        rad = max(3, int(half_search * 0.45))
        min_idx = min(range(center_idx - rad, center_idx + rad + 1), key=lambda k: samples[k])
        trough = samples[min_idx]
        depth = shoulder_lvl - trough
        if depth < 10.0:
            continue
        target = trough + 0.5 * depth

        s_left = None
        for k in range(min_idx - 1, -1, -1):
            if samples[k] >= target:
                denom = max(1e-4, samples[k] - samples[k + 1])
                frac = max(0.0, min(1.0, (target - samples[k + 1]) / denom))
                s_left = (k + 1 - frac) - center_idx
                break

        s_right = None
        for k in range(min_idx + 1, len(samples)):
            if samples[k] >= target:
                denom = max(1e-4, samples[k] - samples[k - 1])
                frac = max(0.0, min(1.0, (target - samples[k - 1]) / denom))
                s_right = (k - 1 + frac) - center_idx
                break

        if s_left is None or s_right is None:
            continue
        valid_widths_px.append(max(0.5, s_right - s_left))
        depths_prom.append(depth)
        if i % 3 == 0:
            tick_coords.append((cx + nx * s_left, cy + ny * s_left, cx + nx * s_right, cy + ny * s_right))

    valid_ratio = len(valid_widths_px) / len(resampled) if resampled else 0.0
    sorted_w = sorted(valid_widths_px)
    median_w_px = round(_percentile(sorted_w, 0.5), 2) if sorted_w else 0.0
    p90_w_px = round(_percentile(sorted_w, 0.9), 2) if sorted_w else 0.0

    median_mm = round(median_w_px * scale_mm_per_px, 3)
    max_mm = round(p90_w_px * scale_mm_per_px, 3)
    length_cm = round((total_len_px * scale_mm_per_px) / 10.0, 2)
    area_cm2 = round((median_mm / 10.0) * length_cm, 3)

    safe_depth = round(max(0.1, min(50.0, float(water_depth_m))), 2)
    hydraulics = compute_torricelli_hydraulics(area_cm2, safe_depth)
    risk = compute_composite_risk_index(max_mm, hydraulics["water_loss_liters_per_day"], area_cm2, safe_depth)

    mean_depth = sum(depths_prom) / len(depths_prom) if depths_prom else 0.0
    confidence = round(
        max(
            5,
            min(
                99,
                valid_ratio * 45
                + min(1.0, mean_depth / 60.0) * 30
                + (15 if calibration_source == "laser_50mm_auto" else 5)
                + min(1.0, len(valid_widths_px) / 20.0) * 10,
            ),
        )
    )
    status = "COMPLETED" if valid_ratio >= 0.30 and median_w_px >= 0.8 and len(resampled) >= 3 else "REVIEW_REQUIRED"

    # Draw annotated JPEG
    ann = Image.fromarray(rgb)
    draw = ImageDraw.Draw(ann)
    if len(pts_px) >= 2:
        draw.line(pts_px, fill=(34, 211, 238), width=2)
    for x1, y1, x2, y2 in tick_coords:
        draw.line([(x1, y1), (x2, y2)], fill=(249, 115, 22), width=2)
    if laser_dots_px is not None:
        (lx1, ly1), (lx2, ly2) = laser_dots_px
        draw.line([(lx1, ly1), (lx2, ly2)], fill=(74, 222, 128), width=2)
        for lx, ly in ((lx1, ly1), (lx2, ly2)):
            draw.ellipse([(lx - 8, ly - 8), (lx + 8, ly + 8)], outline=(74, 222, 128), width=2)
    out_buf = io.BytesIO()
    ann.save(out_buf, format="JPEG", quality=88)

    limitations = []
    if calibration_source == "default_fallback":
        limitations.append("No twin 50 mm green laser dots detected; using 0.25 mm/px fallback scale.")
    if status == "REVIEW_REQUIRED":
        limitations.append("Low valid perpendicular profile ratio — manual trace recommended.")
    limitations.append("Preliminary visual screening only; does not replace certified NDT inspection.")

    payload = {
        "status": status,
        "calibrationMode": "laser-50mm-calibrated" if calibration_source == "laser_50mm_auto" else "uncalibrated-px",
        "calibration_source": calibration_source,
        "calibration_mm_per_px": scale_mm_per_px,
        "dotDistancePx": dot_distance_px,
        "laser_dots_px": laser_dots_px,
        "trace_source": trace_source,
        "centerline": centerline_norm,
        "crack_median_width_mm": median_mm,
        "crack_max_width_mm": max_mm,
        "crack_total_length_cm": length_cm,
        "crack_area_cm2": area_cm2,
        "crackWidthPx": p90_w_px,
        "widthMm": max_mm,
        "confidence": confidence,
        "water_depth_m": safe_depth,
        "water_loss_liters_per_day": hydraulics["water_loss_liters_per_day"],
        "annual_loss_inr": hydraulics["annual_loss_inr"],
        "risk_index": risk["risk_index"],
        "risk_tier": risk["risk_tier"],
        "limitations": limitations,
        "quality": {
            "widthPx": width,
            "heightPx": height,
            "meanBrightness": round(mean_brightness, 1),
            "contrastP95MinusP5": round(contrast, 1),
            "sharpnessGradient": round(sharpness, 2),
            "qualityFlag": quality_flag,
        },
    }
    return payload, out_buf.getvalue()


def _to_decimal(val):
    if isinstance(val, bool):
        return val
    if isinstance(val, int):
        return val
    if isinstance(val, float):
        return Decimal(str(round(val, 4)))
    if isinstance(val, dict):
        return {k: _to_decimal(v) for k, v in val.items() if v is not None}
    if isinstance(val, list):
        return [_to_decimal(v) for v in val]
    return val


def lambda_handler(event, context):
    import boto3

    s3 = boto3.client("s3")
    dynamodb = boto3.resource("dynamodb")
    bucket_name = os.environ["INSPECTIONS_BUCKET"]
    table_name = os.environ["INSPECTIONS_TABLE"]

    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return {"statusCode": 400, "headers": {"Content-Type": "application/json"}, "body": json.dumps({"error": "Invalid JSON body."})}

    image_key = str(body.get("image_key") or "").strip()
    asset_id = str(body.get("asset_id") or "").strip()
    if not SAFE_KEY_RE.match(image_key) or ".." in image_key:
        return {"statusCode": 400, "headers": {"Content-Type": "application/json"}, "body": json.dumps({"error": "Invalid image_key."})}
    if not ASSET_ID_RE.match(asset_id):
        return {"statusCode": 400, "headers": {"Content-Type": "application/json"}, "body": json.dumps({"error": "Invalid asset_id."})}

    water_depth_m = float(body.get("water_depth_m") or 2.5)
    trace = body.get("trace")
    auto_detect = bool(body.get("auto_detect", True))
    cal_override = body.get("calibration_mm_per_px")
    cal_override_f = float(cal_override) if cal_override is not None else None
    ingestion_source = str(body.get("ingestion_source") or "manual_upload")

    obj = s3.get_object(Bucket=bucket_name, Key=image_key)
    raw_bytes = obj["Body"].read(12 * 1024 * 1024 + 1)
    result, annotated_bytes = analyze_image_bytes(
        raw_bytes,
        trace=trace,
        auto_detect=auto_detect,
        calibration_mm_per_px=cal_override_f,
        water_depth_m=water_depth_m,
    )

    inspection_id = f"insp_{uuid.uuid4().hex[:12]}"
    ann_key = f"annotated/{asset_id}/{inspection_id}.jpg"
    s3.put_object(Bucket=bucket_name, Key=ann_key, Body=annotated_bytes, ContentType="image/jpeg")

    now_iso = datetime.now(timezone.utc).isoformat()
    record = {
        **result,
        "id": inspection_id,
        "inspection_id": inspection_id,
        "asset_id": asset_id,
        "gsiPk": "ALL",
        "ingestion_source": ingestion_source,
        "raw_image_key": image_key,
        "annotated_image_key": ann_key,
        "processingOrigin": "aws-lambda-cv",
        "createdAt": now_iso,
        "updatedAt": now_iso,
    }
    dynamodb.Table(table_name).put_item(Item=_to_decimal(record))

    record["raw_image_url"] = s3.generate_presigned_url("get_object", Params={"Bucket": bucket_name, "Key": image_key}, ExpiresIn=300)
    record["annotated_image_url"] = s3.generate_presigned_url("get_object", Params={"Bucket": bucket_name, "Key": ann_key}, ExpiresIn=300)
    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps(record),
    }
