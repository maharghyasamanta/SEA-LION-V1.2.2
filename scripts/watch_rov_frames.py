#!/usr/bin/env python3
"""
Pure Python stdlib folder watcher for S.E.A.-L.I.O.N. automated ROV frame ingestion.
Polls a capture directory, deduplicates by SHA-256 hash in .sealion_watcher_state.json,
requests presigned upload URL, PUTs raw bytes, and triggers /api/inspections/analyze.
"""
import argparse
import hashlib
import json
import mimetypes
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ALLOWED_EXTS = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def _http_json(url: str, method: str = "GET", payload: dict | None = None, headers: dict | None = None) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req_headers = {"Accept": "application/json", **(headers or {})}
    if data is not None:
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _http_put_bytes(url: str, body: bytes, content_type: str, headers: dict | None = None) -> None:
    req_headers = {"Content-Type": content_type, **(headers or {})}
    req = urllib.request.Request(url, data=body, headers=req_headers, method="PUT")
    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status not in (200, 201, 204):
            raise RuntimeError(f"Upload failed with HTTP {resp.status}")


def load_state(state_file: Path) -> dict:
    if state_file.is_file():
        try:
            data = json.loads(state_file.read_text("utf-8"))
            if isinstance(data, dict) and isinstance(data.get("processed_hashes"), dict):
                return data
        except Exception:
            pass
    return {"processed_hashes": {}}


def save_state(state_file: Path, state: dict) -> None:
    tmp = state_file.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2), "utf-8")
    tmp.replace(state_file)


def scan_once(
    folder: Path,
    api_base: str,
    asset_id: str,
    depth_m: float,
    state_file: Path,
    auth_token: str = "",
) -> dict:
    folder.mkdir(parents=True, exist_ok=True)
    state = load_state(state_file)
    auth_headers = {"Authorization": f"Bearer {auth_token}"} if auth_token else {}
    base = api_base.rstrip("/")

    processed = 0
    skipped = 0
    errors = 0

    for entry in sorted(folder.iterdir()):
        if not entry.is_file():
            continue
        ext = entry.suffix.lower()
        if ext not in ALLOWED_EXTS:
            continue
        content_type = ALLOWED_EXTS[ext]
        raw_bytes = entry.read_bytes()
        sha = hashlib.sha256(raw_bytes).hexdigest()

        if sha in state["processed_hashes"]:
            skipped += 1
            continue

        try:
            presign_url = f"{base}/api/uploads/presign"
            presign = _http_json(
                presign_url,
                method="POST",
                payload={
                    "asset_id": asset_id,
                    "filename": entry.name,
                    "content_type": content_type,
                    "content_length": len(raw_bytes),
                    "ingestion_source": "edge_watcher",
                },
                headers=auth_headers,
            )
            upload_url = presign["upload_url"]
            if upload_url.startswith("/"):
                upload_url = f"{base}{upload_url}"
            _http_put_bytes(
                upload_url,
                raw_bytes,
                content_type,
                headers=auth_headers if upload_url.startswith(base) else {},
            )

            analyzed = _http_json(
                f"{base}/api/inspections/analyze",
                method="POST",
                payload={
                    "image_key": presign["key"],
                    "asset_id": asset_id,
                    "water_depth_m": depth_m,
                    "auto_detect": True,
                    "ingestion_source": "edge_watcher",
                    "inspection_name": f"ROV Frame {entry.name}",
                    "location_label": asset_id,
                },
                headers=auth_headers,
            )

            state["processed_hashes"][sha] = {
                "filename": entry.name,
                "inspection_id": analyzed.get("inspection_id") or analyzed.get("id"),
                "processed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            save_state(state_file, state)
            processed += 1
            print(
                f"[watch_rov_frames] Processed {entry.name} -> {analyzed.get('id')} "
                f"({analyzed.get('risk_tier')} risk, P90 {analyzed.get('crack_max_width_mm')} mm)"
            )
        except Exception as exc:
            errors += 1
            print(f"[watch_rov_frames] Error processing {entry.name}: {exc}", file=sys.stderr)

    return {"processed": processed, "skipped": skipped, "errors": errors}


def main() -> int:
    parser = argparse.ArgumentParser(description="Watch ROV incoming folder and upload frames to S.E.A.-L.I.O.N.")
    parser.add_argument("--folder", default="rov_incoming", help="Capture folder to watch")
    parser.add_argument("--asset-id", default="DAM-SPILLWAY-01", help="Target infrastructure asset ID")
    parser.add_argument("--api-base", default="http://localhost:3000", help="API base URL")
    parser.add_argument("--depth-m", type=float, default=3.2, help="Nominal water depth in meters")
    parser.add_argument("--interval", type=float, default=3.0, help="Polling interval in seconds")
    parser.add_argument("--state-file", default=None, help="Override path to .sealion_watcher_state.json")
    parser.add_argument("--token", default="", help="Optional Bearer passcode")
    parser.add_argument("--once", action="store_true", help="Scan once and exit")
    args = parser.parse_args()

    folder = Path(args.folder)
    state_file = Path(args.state_file) if args.state_file else (folder / ".sealion_watcher_state.json")

    if args.once:
        summary = scan_once(folder, args.api_base, args.asset_id, args.depth_m, state_file, args.token)
        print(json.dumps(summary))
        return 1 if summary["errors"] > 0 else 0

    print(f"[watch_rov_frames] Watching {folder.resolve()} -> {args.api_base} (asset={args.asset_id})")
    while True:
        scan_once(folder, args.api_base, args.asset_id, args.depth_m, state_file, args.token)
        time.sleep(max(0.5, args.interval))


if __name__ == "__main__":
    raise SystemExit(main())
