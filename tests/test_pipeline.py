import http.server
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend" / "analyze"))
sys.path.insert(0, str(ROOT / "scripts"))

import app as analyze_app  # noqa: E402
import stream_telemetry  # noqa: E402
import watch_rov_frames  # noqa: E402


class PipelineUnitTests(unittest.TestCase):
    def test_torricelli_hydraulics_and_risk_tiers(self):
        h = analyze_app.compute_torricelli_hydraulics(2.0, 5.0)
        self.assertGreater(h["water_loss_liters_per_day"], 100.0)
        self.assertEqual(
            h["annual_loss_inr"],
            round(h["water_loss_liters_per_day"] * 365.0 * 0.05),
        )

        low = analyze_app.compute_composite_risk_index(0.2, 200.0, 0.5, 1.0)
        self.assertEqual(low["risk_tier"], "LOW")

        crit = analyze_app.compute_composite_risk_index(2.5, 18000.0, 45.0, 8.5)
        self.assertEqual(crit["risk_tier"], "CRITICAL")

    def test_stream_telemetry_packet_builder(self):
        pkt = stream_telemetry.build_packet("DAM-TEST-01", 4.0, 70.0, 14.7)
        self.assertEqual(pkt["asset_id"], "DAM-TEST-01")
        self.assertEqual(pkt["depth_m"], 4.0)
        self.assertGreater(pkt["pressure_kpa"], 135.0)
        self.assertEqual(pkt["acoustic_hiss_pct"], 70.0)

    def test_watch_rov_frames_sha256_deduplication(self):
        calls = {"presign": 0, "put": 0, "analyze": 0}

        class MockHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                return

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                if self.path == "/api/uploads/presign":
                    calls["presign"] += 1
                    resp = {
                        "upload_url": "/api/dev-upload?key=raw/TEST/frame1.jpg",
                        "key": "raw/TEST/frame1.jpg",
                    }
                elif self.path == "/api/inspections/analyze":
                    calls["analyze"] += 1
                    resp = {
                        "id": "insp_mock01",
                        "inspection_id": "insp_mock01",
                        "asset_id": body["asset_id"],
                        "risk_tier": "MODERATE",
                        "crack_max_width_mm": 0.65,
                    }
                else:
                    self.send_response(404)
                    self.end_headers()
                    return
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_PUT(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                calls["put"] += 1
                raw = json.dumps({"ok": True}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                folder = Path(tmpdir)
                sample_src = ROOT / "public" / "samples" / "crack-c02-moderate.jpg"
                (folder / "frame1.jpg").write_bytes(sample_src.read_bytes())
                state_file = folder / ".sealion_watcher_state.json"

                first = watch_rov_frames.scan_once(
                    folder=folder,
                    api_base=f"http://127.0.0.1:{port}",
                    asset_id="TEST-ASSET",
                    depth_m=3.0,
                    state_file=state_file,
                )
                self.assertEqual(first["processed"], 1)
                self.assertEqual(first["skipped"], 0)
                self.assertEqual(calls["analyze"], 1)

                # Second scan must skip already-hashed file
                second = watch_rov_frames.scan_once(
                    folder=folder,
                    api_base=f"http://127.0.0.1:{port}",
                    asset_id="TEST-ASSET",
                    depth_m=3.0,
                    state_file=state_file,
                )
                self.assertEqual(second["processed"], 0)
                self.assertEqual(second["skipped"], 1)
                self.assertEqual(calls["analyze"], 1)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
