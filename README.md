# Sea Lion — Underwater Structural Visual Screening & ROV Telemetry Platform

Sea Lion is an educational, low-cost ROV-assisted underwater structural visual screening system built for the **Techfest 2026–27 Campus to Cloud Hackathon (sponsored by AWS)**. It pairs a ~₹6,800 illustrative student-prototype tethered PVC ROV concept with an AWS serverless screening pipeline to help municipal and irrigation teams screen submerged concrete in overhead water tanks, irrigation canal linings, check dams, and bridge piers before committing divers or draining water.

---

## Architecture & Honest Scope

### 1. Locally Verified Sandbox (Runs Right Now)
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS (`src/`)
  - **Overview**: Bharat Infrastructure mission, 5-step field-to-cloud workflow, illustrative INR prototype BOM, and engineering limits.
  - **Inspect**: Real JPEG/PNG image upload (`1 KB–5 MB`, `160–4096 px`) and synthetic sample screening, optional in-memory Inspector Access Passcode, candidate bounding-box SVG overlay, and strict pixel-vs-mm calibration honesty.
  - **History & Compare**: Searchable/filterable persistent inspection log with source separation (`REAL UPLOAD` vs `SYNTHETIC`) and baseline vs follow-up comparison.
  - **Showcase (`SIMULATED`) & 3D Model (`CONCEPT MODEL`)**: Interactive 2D Demo Dam cross-section and Three.js procedural ROV aligned to the canonical free-flooding 1/2-inch PVC frame (`2 horizontal + 1 vertical` thrusters, epoxy-sealed USB endoscope, twin 50 mm plastic-pen-barrel lasers).
- **Local Express Dev Server (`server.ts`, port 3000)**:
  - Mirrors the AWS HTTP API + S3 Presigned POST contract (`GET /api/health`, `POST /api/upload-url`, `POST /api/local-upload`, `GET /api/inspections`, `GET /api/inspections/:id`, `GET /api/uploads/:id/image`).
  - Runs **real deterministic pixel-level CV screening** (`server/imageScreening.ts` using `pngjs` + `jpeg-js`) and persists files + records under `.sea-lion-data/`.

### 2. AWS Serverless Backend (SAM + Python 3.12 — Prepared, Not Deployed in Sandbox)
- **`template.yaml`** (`ap-south-1`, Free Tier-friendly):
  - **HTTP API + Lambda Authorizer (`backend/authorizer/app.py`)**: Validates `Authorization: Bearer <UploadAccessSecret>` using timing-safe `hmac.compare_digest` (fails closed if secret unset).
  - **S3 Presigned POST (`backend/upload_url/app.py`)**: Enforces `["content-length-range", 1024, 5242880]` and exact `Content-Type` (`image/jpeg` or `image/png`) directly on S3 upload policy.
  - **Private S3 Bucket (`InspectionsBucket`)**: AES256 encrypted, all public access blocked, 30-day object lifecycle expiration on `uploads/`.
  - **Python 3.12 Screening Lambda (`backend/process_inspection/app.py`)**: Triggered on `s3:ObjectCreated:*`, uses pinned `Pillow==11.0.0` + `numpy==2.1.3` (`requirements.txt`) for deterministic image quality + local-contrast dark-ridge segmentation + optional twin green 50 mm laser dot detection.
  - **DynamoDB (`InspectionsTable`)**: `PAY_PER_REQUEST`, SSE, 30-day TTL, and `ByAllCreatedAt` GSI queried by `backend/list_inspections/app.py` and `backend/get_inspection/app.py`.
  - **CloudFront + OAC (`FrontendDistribution`)**: Serves private `FrontendBucket` over HTTPS with strict security response headers.

---

## Local Setup & Verification

```bash
npm install
npm test        # Unit tests for CV screening, Store persistence, API client, and 2D/3D ROV math
npm run lint    # TypeScript typecheck (tsc --noEmit)
npm run build   # Production Vite SPA bundle
npm run dev     # Starts Express + Vite on http://localhost:3000
```

Python Lambda syntax check:
```bash
python3 -m py_compile backend/*/*.py
```

---

## AWS SAM Deployment (Human Owner Action Outside Sandbox)

> **Note:** `aws` CLI, `sam` CLI, `Pillow`, `numpy`, and `boto3` are not installed in this sandbox, so SAM packaging and live AWS deployment have **not** been executed here. Run the commands below from your workstation with AWS credentials configured for `ap-south-1`:

```bash
# 1. Build Python 3.12 Lambda packages inside SAM container (for Pillow & NumPy wheels)
sam build --use-container

# 2. Deploy stack with a strong secret passcode (minimum 12 chars; never commit it)
sam deploy --guided \
  --parameter-overrides \
    UploadAccessSecret="<YOUR_STRONG_PASSCODE>" \
    AllowedCorsOrigin="*" \
    BudgetAlertEmail="<OPTIONAL_EMAIL>"

# 3. Lock AllowedCorsOrigin to your deployed CloudFront URL, rebuild & deploy frontend:
VITE_API_BASE_URL="https://<ApiBaseUrl>" npm run build
aws s3 sync dist/ s3://<FrontendBucketName>/ --delete
aws cloudfront create-invalidation --distribution-id <CloudFrontDistributionId> --paths "/*"
```

---

## Engineering Honesty & Limitations
1. **Preliminary Visual Screening Only**: Sea Lion identifies crack-like dark linear candidates and computes pixel/laser metrics. It is not a structural engineering diagnosis and never replaces certified divers, ultrasonic NDT, or structural engineers.
2. **Calibration Requirement**: Millimeter crack widths (`mm/px = 50 / dot_distance_px`) are reported **only** when two genuine green 50 mm laser dots are detected in the uploaded image; otherwise, outputs strictly state **Uncalibrated Pixel Screening Only**.
3. **No Live Physical ROV Attached**: Showcase and 3D views simulate shallow-water (~1 m) inspection mechanics for education and demonstration.


<img width="596" height="333" alt="image" src="https://github.com/user-attachments/assets/56a0352d-00d8-49ef-a681-b25608332a9f" />

<img width="607" height="409" alt="image" src="https://github.com/user-attachments/assets/66ea5f88-bc78-49f3-a989-bdd3a72fe89b" />

<img width="599" height="373" alt="image" src="https://github.com/user-attachments/assets/b830cf26-5f6e-444d-bbd4-5352081e9e70" />

<img width="607" height="512" alt="image" src="https://github.com/user-attachments/assets/ebad93f4-7bd4-4e19-afaf-d22c882c5bb1" />

<img width="604" height="407" alt="image" src="https://github.com/user-attachments/assets/b1d7fea1-5f41-409d-8a10-2ff6dc3a696f" />

<img width="608" height="510" alt="image" src="https://github.com/user-attachments/assets/97e5fd6b-7368-46a3-ae88-afd823203e11" />

<img width="595" height="216" alt="image" src="https://github.com/user-attachments/assets/fbe8a026-7af3-4e3a-9feb-9965a80614ac" />

<img width="610" height="539" alt="image" src="https://github.com/user-attachments/assets/69273fc3-8055-40c1-9bde-a3dd1770bbfb" />

<img width="590" height="260" alt="image" src="https://github.com/user-attachments/assets/b8339b0b-7468-4a5f-ada4-36717b295c00" />

<img width="348" height="182" alt="image" src="https://github.com/user-attachments/assets/c161ed26-00f4-4e3a-b768-e3d7c3d7aa24" />

<img width="614" height="497" alt="image" src="https://github.com/user-attachments/assets/10bb9110-6b87-4494-9457-f8045429d068" />

<img width="593" height="217" alt="image" src="https://github.com/user-attachments/assets/fbfde162-8965-4a7c-b57c-58b6af04aa97" />










