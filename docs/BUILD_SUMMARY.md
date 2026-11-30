# Sea Lion — Technical Build Summary

## 1. Canonical Hardware Architecture (Option A)
- **Chassis**: Free-flooding 1/2-inch PVC frame with open T-joints and drain holes (no pressure hull or foam collar).
- **Optics**: Front bracket-mounted epoxy-sealed USB endoscope camera (no acrylic dome) + twin 50 mm parallel lasers in epoxy-sealed plastic pen barrels (`50 mm design spacing, verify with calipers`).
- **Propulsion**: 2 horizontal pump thrusters (port & starboard) + 1 centerline vertical dive pump thruster.
- **Sensors & Topside**: Piezo hydrophone (`ADC1` pin group) + hydrostatic depth sensor (`depth = (P - P0) / (997 * 9.81)`) wired over umbilical tether to a dry topside laptop + ESP32 (no wireless underwater).

## 2. Software & Security Architecture
| Layer | Local Sandbox Implementation | AWS Production Implementation (`template.yaml`) |
|---|---|---|
| **Static Frontend** | Vite + React 19 + TS served via `server.ts` | Private S3 + CloudFront (OAC) + Security Headers Policy |
| **API Auth** | Optional `SEALION_ACCESS_CODE` Bearer token (`timingSafeEqual`) | HTTP API `PasscodeAuthorizer` Lambda (`hmac.compare_digest`, fail-closed) |
| **Image Upload** | `POST /api/upload-url` + `multer` `POST /api/local-upload` (5 MB max, magic bytes) | `s3.generate_presigned_post` enforcing `content-length-range` `[1024, 5242880]` & exact `Content-Type` |
| **CV Screening** | `server/imageScreening.ts` (`pngjs` + `jpeg-js`) | `backend/process_inspection/app.py` (Python 3.12, `Pillow==11.0.0`, `numpy==2.1.3`) |
| **Persistence** | `.sea-lion-data/inspections.json` + uploads directory | DynamoDB `InspectionsTable` (`PAY_PER_REQUEST`, SSE, TTL, `ByAllCreatedAt` GSI) |

## 3. Verification Status Boundary
- **Verified in Sandbox**: TypeScript build (`npm run build`), typecheck (`tsc --noEmit`), unit tests (`npm test`), Python syntax check (`python3 -m py_compile`), and Playwright E2E browser verification of local upload, CV screening, persistence across refresh, Showcase 2D, and 3D Model.
- **Prepared / Unverified in Sandbox**: SAM container packaging (`sam build --use-container`), live S3/DynamoDB/CloudFront provisioning (`sam deploy`), and physical ESP32 hardware wiring (`planned wiring, to be confirmed`).
