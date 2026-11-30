#!/usr/bin/env python3
"""
Standalone CLI runner for S.E.A.-L.I.O.N. crack image analysis.
Usage:
  python3 backend/analyze/cli.py --image path/to/frame.jpg --depth-m 3.5 --out-annotated out.jpg
"""
import argparse
import json
import sys
from pathlib import Path

from app import analyze_image_bytes


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyze underwater concrete crack frame.")
    parser.add_argument("--image", required=True, help="Path to JPEG/PNG/WebP image.")
    parser.add_argument("--depth-m", type=float, default=2.5, help="Water depth in meters.")
    parser.add_argument("--calibration", type=float, default=None, help="Optional mm/px override.")
    parser.add_argument("--out-annotated", default=None, help="Optional output JPEG path.")
    args = parser.parse_args()

    img_path = Path(args.image)
    if not img_path.is_file():
        print(json.dumps({"error": f"Image file not found: {img_path}"}), file=sys.stderr)
        return 1

    raw = img_path.read_bytes()
    result, ann_bytes = analyze_image_bytes(
        raw,
        auto_detect=True,
        calibration_mm_per_px=args.calibration,
        water_depth_m=args.depth_m,
    )
    if args.out_annotated:
        Path(args.out_annotated).write_bytes(ann_bytes)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
