# Sea Lion — Live Demo Script (< 3 Minutes)

**Target Timing:** 2 minutes 35 seconds (leaving 25s buffer under the 3-minute hackathon demo video limit).

---

### [0:00 – 0:30] Problem & Overview Landing (`Overview` Tab)
- **Show**: Default `Overview` screen and top status badge (`LOCAL DEMO` or `AWS LIVE`).
- **Say**:
  > "Across India, municipal water tanks, irrigation canals, and check dams rarely get inspected underwater because draining water wastes supply and sending divers into turbid water is risky. Sea Lion pairs a ~₹6,800 illustrative free-flooding PVC ROV concept with an AWS serverless screening app built for preliminary visual triage."

### [0:30 – 1:15] Real Image Upload & Honest CV Screening (`Inspect` Tab)
- **Action**: Click **Upload Inspection Photo**, select a local concrete/tank JPEG or PNG, fill Site (`Pune Ward 14 OHT`) and Infrastructure Type (`Civic / Municipal Water Tank`), and click **Upload & Screen Image**.
- **Show**: Multipart POST progress -> Completed screening card showing candidate bounding-box overlay, pixel widths, image quality metrics, and the **Uncalibrated Pixel Screening Only** honesty banner (or calibrated `mm` when twin 50 mm green dots are present).
- **Say**:
  > "When an operator uploads a real JPEG or PNG, Sea Lion validates file bounds and runs deterministic pixel screening. Crucially, if twin 50 mm green laser dots aren't detected in the image, Sea Lion refuses to invent millimeter widths and reports pixel metrics honestly."

### [1:15 – 1:50] Persistent History & Follow-Up Compare (`History` & `Compare` Tabs)
- **Action**: Refresh the page, open `History`, filter by `Real Upload`, click **View** on the saved record, then open `Compare`.
- **Say**:
  > "Every completed inspection persists across refreshes with source tagging separating real uploads from synthetic test frames, so engineers can compare baseline and follow-up captures without mixing demo data."

### [1:50 – 2:35] ROV Simulation & Canonical 3D PVC Build (`Showcase` & `3D Model` Tabs)
- **Action**: Open `Showcase` (nudge ROV to `C-03` showing open PVC frame, 2 horizontal + 1 vertical thrusters, and acoustic leak alert), then open `3D Model` and toggle `Side` / `Front` presets.
- **Say**:
  > "Our Showcase simulation and procedural 3D CAD view mirror our exact student build: an open free-flooding 1/2-inch PVC frame, epoxy-sealed USB endoscope, twin 50 mm pen-barrel lasers, and dry topside ESP32 + laptop connected via wired tether because Wi-Fi doesn't work underwater."
