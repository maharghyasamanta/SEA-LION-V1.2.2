# Sea Lion — Round 1 Idea Brief (Techfest 2026–27 Campus to Cloud Hackathon)

## 1. Problem Statement (Bharat Context)
Across India, thousands of municipal overhead water tanks (OHTs), ground sumps, concrete irrigation canal linings, check dams, and rural bridge piers suffer hidden submerged cracking and seepage. Today, inspecting them faces two painful choices:
- **Draining water structures** wastes scarce municipal/irrigation water and disrupts supply.
- **Sending human divers** into turbid, low-visibility water for preliminary checks is costly, hazardous, and often postponed until visible failure or heavy leakage occurs.

## 2. Proposed Solution: Sea Lion
Sea Lion combines a low-cost **student-prototype tethered PVC inspection vehicle** (~₹6,800 illustrative component estimate, excluding laptop) with a **zero-idle-cost AWS serverless visual screening pipeline** (`ap-south-1`):
1. **ROV Hardware Concept**: Free-flooding 1/2-inch PVC pipe frame carrying an epoxy-sealed USB endoscope camera, twin 50 mm parallel laser diodes potted in plastic pen barrels, 3 submersible pump thrusters (2 horizontal + 1 vertical dive), a piezo hydrophone disc (`ADC1`), and a hydrostatic depth sensor linked by wired tether to a dry topside laptop + ESP32.
2. **Cloud Screening Platform**: Browser uploads inspection frames directly to private S3 via a **Lambda-Authorizer-gated Presigned POST policy** (1 KB–5 MB, JPEG/PNG only). S3 triggers a **Python 3.12 Lambda (`Pillow` + `NumPy`)** to evaluate brightness/contrast/sharpness, isolate crack-like dark linear candidates, check for genuine twin green 50 mm laser dots, and store results in **DynamoDB** for searchable history and baseline-vs-followup comparison.

## 3. Target Beneficiaries
- Municipal water boards & panchayat OHT maintenance teams
- State irrigation & minor check-dam field engineers
- Student civil/robotics teams prototyping low-cost submerged screening rigs

## 4. AWS Services Used (Free Tier Aligned)
- **Amazon S3 + CloudFront (OAC)**: HTTPS SPA delivery + private encrypted upload bucket with 30-day object expiration
- **Amazon API Gateway (HTTP API) + AWS Lambda Authorizer**: Throttled, passcode-protected REST endpoints
- **AWS Lambda (Python 3.12)**: Deterministic image quality & crack candidate screening (`Pillow` + `NumPy`)
- **Amazon DynamoDB**: On-demand persistence with `ByAllCreatedAt` GSI and 30-day TTL

## 5. Honest Scope & Engineering Boundaries
- **Preliminary visual screening tool only** — assists prioritization; never replaces certified civil structural engineers or ultrasonic/NDT inspection.
- **Honest Calibration** — reports millimeter width **only** when twin 50 mm green laser dots are detected in the frame; uncalibrated uploads report pixel widths only.
- **Zero fabricated impact claims** — prototype cost is an illustrative student BOM estimate and no live municipal field deployment is claimed.
