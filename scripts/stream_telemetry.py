#!/usr/bin/env python3
"""
Pure Python stdlib ROV telemetry streamer for S.E.A.-L.I.O.N.
Posts bounded sensor packets (pressure/depth, acoustic hiss %, shore battery voltage, thruster PWM)
to POST /api/telemetry/ingest.
"""
import argparse
import json
import math
import sys
import time
import urllib.request


def build_packet(asset_id: str, depth_m: float, hiss_pct: float, battery_v: float = 14.6) -> dict:
    pressure_kpa = round(101.325 + (997.0 * 9.81 * max(0.0, depth_m)) / 1000.0, 2)
    altitude_m = round(max(0.38, 1.45 - depth_m * 0.15), 2)
    return {
        "asset_id": asset_id,
        "depth_m": round(depth_m, 2),
        "pressure_kpa": pressure_kpa,
        "altitude_m": altitude_m,
        "altitude_guard_active": True,
        "buoyancy_trim": "Slight Positive",
        "acoustic_hiss_pct": round(hiss_pct, 1),
        "battery_voltage_v": round(battery_v, 2),
        "thruster_port_pct": 42,
        "thruster_stbd_pct": 42,
        "thruster_vert_pct": 24,
        "tether_ok": True,
        "source": "cli_stream",
    }


def post_packet(api_base: str, packet: dict, token: str = "") -> dict:
    url = f"{api_base.rstrip('/')}/api/telemetry/ingest"
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(
        url,
        data=json.dumps(packet).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser(description="Stream ROV telemetry packets to S.E.A.-L.I.O.N.")
    parser.add_argument("--asset-id", default="DAM-SPILLWAY-01")
    parser.add_argument("--api-base", default="http://localhost:3000")
    parser.add_argument("--depth-m", type=float, default=3.2)
    parser.add_argument("--hiss-pct", type=float, default=68.0)
    parser.add_argument("--interval", type=float, default=4.0)
    parser.add_argument("--token", default="")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()

    if args.once:
        pkt = build_packet(args.asset_id, args.depth_m, args.hiss_pct)
        res = post_packet(args.api_base, pkt, args.token)
        print(json.dumps(res, indent=2))
        return 0

    step = 0
    while True:
        depth = max(0.2, args.depth_m + math.sin(step * 0.4) * 0.25)
        hiss = max(5.0, min(98.0, args.hiss_pct + math.cos(step * 0.5) * 12.0))
        try:
            res = post_packet(args.api_base, build_packet(args.asset_id, depth, hiss), args.token)
            print(f"[stream_telemetry] {res.get('packet_id')} -> depth={depth:.2f}m hiss={hiss:.1f}%")
        except Exception as exc:
            print(f"[stream_telemetry] Error: {exc}", file=sys.stderr)
        step += 1
        time.sleep(max(1.0, args.interval))


if __name__ == "__main__":
    raise SystemExit(main())
