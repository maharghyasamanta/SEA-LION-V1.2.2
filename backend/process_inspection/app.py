import io
import math
import os
import re
from collections import deque
from datetime import datetime, timezone
from decimal import Decimal
from urllib.parse import unquote_plus

import boto3
import numpy as np
from PIL import Image, ImageOps

MIN_BYTES = 1024
MAX_BYTES = 5 * 1024 * 1024
MIN_DIM = 160
MAX_DIM = 4096
KEY_ID_RE = re.compile(r"^uploads/(insp_[a-zA-Z0-9_-]{4,64})/")

s3 = boto3.client("s3")
dynamodb = boto3.resource("dynamodb")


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


def _detect_magic_type(raw: bytes):
    if len(raw) < 12:
        return None
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if raw[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    return None


def _box_mean_2d(arr: np.ndarray, radius: int) -> np.ndarray:
    h, w = arr.shape
    padded = np.pad(arr.astype(np.float64), ((radius, radius), (radius, radius)), mode="edge")
    integral = np.zeros((padded.shape[0] + 1, padded.shape[1] + 1), dtype=np.float64)
    integral[1:, 1:] = np.cumsum(np.cumsum(padded, axis=0), axis=1)
    k = 2 * radius + 1
    sums = (
        integral[k : k + h, k : k + w]
        - integral[0:h, k : k + w]
        - integral[k : k + h, 0:w]
        + integral[0:h, 0:w]
    )
    return sums / float(k * k)


def _detect_twin_green_dots(rgb: np.ndarray):
    height, width, _ = rgb.shape
    r = rgb[:, :, 0].astype(np.int16)
    g = rgb[:, :, 1].astype(np.int16)
    b = rgb[:, :, 2].astype(np.int16)
    mask = (g >= 165) & ((g - np.maximum(r, b)) >= 50)
    if int(np.count_nonzero(mask)) < 12:
        return None

    visited = np.zeros((height, width), dtype=bool)
    ys, xs = np.where(mask)
    blobs = []

    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        q = deque([(y0, x0)])
        visited[y0, x0] = True
        sum_x = 0.0
        sum_y = 0.0
        area = 0
        peak_g = 0
        min_x, max_x = x0, x0
        min_y, max_y = y0, y0

        while q:
            cy, cx = q.popleft()
            sum_x += cx
            sum_y += cy
            area += 1
            gv = int(g[cy, cx])
            if gv > peak_g:
                peak_g = gv
            min_x, max_x = min(min_x, cx), max(max_x, cx)
            min_y, max_y = min(min_y, cy), max(max_y, cy)
            if area > 1200:
                break

            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < height and 0 <= nx < width and mask[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))

        bw = max_x - min_x + 1
        bh = max_y - min_y + 1
        aspect = max(bw, bh) / max(1, min(bw, bh))
        if 6 <= area <= 900 and aspect <= 2.6:
            blobs.append({"x": sum_x / area, "y": sum_y / area, "area": area, "peak_g": peak_g})

    if len(blobs) < 2:
        return None

    blobs.sort(key=lambda item: item["area"] * item["peak_g"], reverse=True)
    top = blobs[:6]
    best_dist = None
    best_score = -1.0

    for i in range(len(top)):
        for j in range(i + 1, len(top)):
            a, b_dot = top[i], top[j]
            dist = math.hypot(a["x"] - b_dot["x"], a["y"] - b_dot["y"])
            ratio = min(a["area"], b_dot["area"]) / max(a["area"], b_dot["area"])
            if 25 <= dist <= max(width, height) * 0.85 and ratio >= 0.35:
                score = (a["area"] + b_dot["area"]) * ratio
                if score > best_score:
                    best_score = score
                    best_dist = dist

    if best_dist is None:
        return None
    return round(best_dist, 1)


def screen_image_bytes(raw_bytes: bytes) -> dict:
    if len(raw_bytes) < MIN_BYTES or len(raw_bytes) > MAX_BYTES:
        raise ValueError(f"Object size {len(raw_bytes)} bytes outside {MIN_BYTES}..{MAX_BYTES} bounds.")

    magic = _detect_magic_type(raw_bytes)
    if not magic:
        raise ValueError("Uploaded file magic bytes are not valid PNG or JPEG.")

    with Image.open(io.BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img).convert("RGB")
        width, height = img.size
        if width < MIN_DIM or height < MIN_DIM or width > MAX_DIM or height > MAX_DIM:
            raise ValueError(f"Resolution {width}x{height} outside {MIN_DIM}..{MAX_DIM} px range.")
        rgb_full = np.asarray(img, dtype=np.uint8)

    scale_factor = max(1.0, max(width, height) / 640.0)
    work_w = max(64, round(width / scale_factor))
    work_h = max(64, round(height / scale_factor))
    px_scale_x = width / work_w
    px_scale_y = height / work_h
    avg_px_scale = (px_scale_x + px_scale_y) / 2.0

    with Image.fromarray(rgb_full) as full_img:
        work_rgb = np.asarray(full_img.resize((work_w, work_h), Image.Resampling.BILINEAR), dtype=np.float32)

    lum = 0.299 * work_rgb[:, :, 0] + 0.587 * work_rgb[:, :, 1] + 0.114 * work_rgb[:, :, 2]
    mean_brightness = float(np.mean(lum))
    p5 = float(np.percentile(lum, 5))
    p95 = float(np.percentile(lum, 95))
    contrast = max(0.0, p95 - p5)

    gx = (
        -lum[:-2, :-2]
        + lum[:-2, 2:]
        - 2.0 * lum[1:-1, :-2]
        + 2.0 * lum[1:-1, 2:]
        - lum[2:, :-2]
        + lum[2:, 2:]
    )
    gy = (
        -lum[:-2, :-2]
        - 2.0 * lum[:-2, 1:-1]
        - lum[:-2, 2:]
        + lum[2:, :-2]
        + 2.0 * lum[2:, 1:-1]
        + lum[2:, 2:]
    )
    sharpness = float(np.mean(np.hypot(gx, gy) * 0.25))

    if mean_brightness < 42:
        quality_flag = "DARK"
    elif contrast < 32:
        quality_flag = "LOW_CONTRAST"
    elif sharpness < 4.5:
        quality_flag = "BLURRY"
    else:
        quality_flag = "GOOD"

    local_mean = _box_mean_2d(lum, 7)
    local_drop = local_mean - lum
    dark_thresh = max(11.0, min(26.0, contrast * 0.16))
    candidate_mask = (local_drop >= dark_thresh) & (lum < np.minimum(205.0, local_mean * 0.88))
    candidate_mask[0, :] = False
    candidate_mask[-1, :] = False
    candidate_mask[:, 0] = False
    candidate_mask[:, -1] = False

    work_total = work_w * work_h
    min_area_work = max(10, round(18 / (avg_px_scale * avg_px_scale)))
    visited = np.zeros((work_h, work_w), dtype=bool)
    ys, xs = np.where(candidate_mask)

    raw_components = []
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        q = deque([(y0, x0)])
        visited[y0, x0] = True
        coords = []
        min_x, max_x = x0, x0
        min_y, max_y = y0, y0
        drop_sum = 0.0

        while q:
            cy, cx = q.popleft()
            coords.append((cy, cx))
            min_x, max_x = min(min_x, cx), max(max_x, cx)
            min_y, max_y = min(min_y, cy), max(max_y, cy)
            drop_sum += max(0.0, float(local_drop[cy, cx]))

            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dy == 0 and dx == 0:
                        continue
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < work_h and 0 <= nx < work_w and candidate_mask[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        q.append((ny, nx))

        area_work = len(coords)
        if area_work < min_area_work or area_work > work_total * 0.35:
            continue

        bbox_w = max_x - min_x + 1
        bbox_h = max_y - min_y + 1
        fill_ratio = area_work / max(1, bbox_w * bbox_h)
        aspect_ratio = max(bbox_w, bbox_h) / max(1, min(bbox_w, bbox_h))
        if fill_ratio > 0.78 and aspect_ratio < 1.8:
            continue

        horizontal_major = bbox_w >= bbox_h
        slices = {}
        for cy, cx in coords:
            key = cx if horizontal_major else cy
            slices[key] = slices.get(key, 0) + 1
        width_samples = list(slices.values())
        raw_components.append(
            {
                "min_x": min_x,
                "max_x": max_x,
                "min_y": min_y,
                "max_y": max_y,
                "area_work": area_work,
                "width_samples": width_samples,
                "mean_drop": drop_sum / area_work,
            }
        )

    raw_components.sort(key=lambda c: c["area_work"], reverse=True)
    all_widths_px = []
    total_area_px = 0
    candidates = []

    for idx, comp in enumerate(raw_components):
        area_orig = round(comp["area_work"] * px_scale_x * px_scale_y)
        total_area_px += area_orig
        scaled_widths = [round(w * avg_px_scale, 2) for w in comp["width_samples"]]
        all_widths_px.extend(scaled_widths)

        if idx < 6:
            scaled_sorted = sorted(scaled_widths)
            p95_comp = scaled_sorted[min(len(scaled_sorted) - 1, math.floor(len(scaled_sorted) * 0.95))]
            x_px = round(comp["min_x"] * px_scale_x)
            y_px = round(comp["min_y"] * px_scale_y)
            w_px = max(4, round((comp["max_x"] - comp["min_x"] + 1) * px_scale_x))
            h_px = max(4, round((comp["max_y"] - comp["min_y"] + 1) * px_scale_y))
            aspect_score = min(1.0, max(w_px, h_px) / max(1, min(w_px, h_px)) / 4.0)
            contrast_score = min(1.0, comp["mean_drop"] / 45.0)
            conf = round(max(0.2, min(0.96, 0.45 * contrast_score + 0.55 * aspect_score)), 2)

            candidates.append(
                {
                    "id": f"CAND-{idx + 1}",
                    "xPx": x_px,
                    "yPx": y_px,
                    "wPx": w_px,
                    "hPx": h_px,
                    "xNorm": round(x_px / width, 4),
                    "yNorm": round(y_px / height, 4),
                    "wNorm": round(w_px / width, 4),
                    "hNorm": round(h_px / height, 4),
                    "areaPx": area_orig,
                    "estimatedWidthPx": p95_comp,
                    "confidenceScore": conf,
                }
            )

    all_widths_px.sort()
    crack_width_px = (
        all_widths_px[min(len(all_widths_px) - 1, math.floor(len(all_widths_px) * 0.95))]
        if all_widths_px
        else 0.0
    )
    max_width_px = all_widths_px[-1] if all_widths_px else 0.0

    dot_dist_px = _detect_twin_green_dots(rgb_full)
    if dot_dist_px is not None:
        cal_mode = "laser-50mm-calibrated"
        scale_mm_per_px = round(50.0 / dot_dist_px, 4)
        width_mm = round(crack_width_px * scale_mm_per_px, 2) if crack_width_px > 0 else None
    else:
        cal_mode = "uncalibrated-px"
        scale_mm_per_px = None
        width_mm = None

    label = (
        "Preliminary visual screening: crack-like dark linear candidates detected (requires engineering review)."
        if raw_components
        else "Preliminary visual screening: no prominent crack-like dark linear candidates isolated above local background."
    )

    result = {
        "contentType": magic,
        "fileSizeBytes": len(raw_bytes),
        "calibrationMode": cal_mode,
        "screeningLabel": label,
        "crackWidthPx": crack_width_px,
        "maxCandidateWidthPx": max_width_px,
        "candidateCount": len(raw_components),
        "totalCandidateAreaPx": total_area_px,
        "candidates": candidates,
        "quality": {
            "widthPx": width,
            "heightPx": height,
            "meanBrightness": round(mean_brightness, 1),
            "contrastP95MinusP5": round(contrast, 1),
            "sharpnessGradient": round(sharpness, 2),
            "qualityFlag": quality_flag,
        },
    }
    if dot_dist_px is not None:
        result["dotDistancePx"] = dot_dist_px
        result["scaleMmPerPx"] = scale_mm_per_px
    if width_mm is not None:
        result["widthMm"] = width_mm
    return result


def lambda_handler(event, context):
    table_name = os.environ["INSPECTIONS_TABLE"]
    table = dynamodb.Table(table_name)

    for rec in event.get("Records", []):
        bucket = rec["s3"]["bucket"]["name"]
        key = unquote_plus(rec["s3"]["object"]["key"])
        match = KEY_ID_RE.match(key)
        if not match:
            continue
        inspection_id = match.group(1)
        now_iso = datetime.now(timezone.utc).isoformat()

        try:
            head = s3.head_object(Bucket=bucket, Key=key)
            content_len = int(head.get("ContentLength") or 0)
            if content_len < MIN_BYTES or content_len > MAX_BYTES:
                raise ValueError(f"S3 object size {content_len} bytes exceeds safe limit.")

            table.update_item(
                Key={"id": inspection_id},
                UpdateExpression="SET #s = :s, updatedAt = :u",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={":s": "PROCESSING", ":u": now_iso},
            )

            obj = s3.get_object(Bucket=bucket, Key=key)
            raw_bytes = obj["Body"].read(MAX_BYTES + 1)
            screening = screen_image_bytes(raw_bytes)

            expr_names = {"#s": "status"}
            expr_values = {
                ":s": "COMPLETED",
                ":u": datetime.now(timezone.utc).isoformat(),
                ":po": "aws-lambda-cv",
                ":ct": screening["contentType"],
                ":fs": screening["fileSizeBytes"],
                ":cm": screening["calibrationMode"],
                ":sl": screening["screeningLabel"],
                ":cw": _to_decimal(screening["crackWidthPx"]),
                ":mw": _to_decimal(screening["maxCandidateWidthPx"]),
                ":cc": screening["candidateCount"],
                ":ta": screening["totalCandidateAreaPx"],
                ":ca": _to_decimal(screening["candidates"]),
                ":qu": _to_decimal(screening["quality"]),
            }
            update_parts = [
                "#s = :s",
                "updatedAt = :u",
                "processingOrigin = :po",
                "contentType = :ct",
                "fileSizeBytes = :fs",
                "calibrationMode = :cm",
                "screeningLabel = :sl",
                "crackWidthPx = :cw",
                "maxCandidateWidthPx = :mw",
                "candidateCount = :cc",
                "totalCandidateAreaPx = :ta",
                "candidates = :ca",
                "quality = :qu",
            ]
            if "dotDistancePx" in screening:
                update_parts.append("dotDistancePx = :dd")
                expr_values[":dd"] = _to_decimal(screening["dotDistancePx"])
            if "scaleMmPerPx" in screening:
                update_parts.append("scaleMmPerPx = :sc")
                expr_values[":sc"] = _to_decimal(screening["scaleMmPerPx"])
            if "widthMm" in screening:
                update_parts.append("widthMm = :wm")
                expr_values[":wm"] = _to_decimal(screening["widthMm"])

            table.update_item(
                Key={"id": inspection_id},
                UpdateExpression="SET " + ", ".join(update_parts),
                ExpressionAttributeNames=expr_names,
                ExpressionAttributeValues=expr_values,
            )
        except Exception as exc:
            table.update_item(
                Key={"id": inspection_id},
                UpdateExpression="SET #s = :s, errorMessage = :e, updatedAt = :u",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={
                    ":s": "FAILED",
                    ":e": str(exc)[:240],
                    ":u": datetime.now(timezone.utc).isoformat(),
                },
            )

    return {"ok": True}
