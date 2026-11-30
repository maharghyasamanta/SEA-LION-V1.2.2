# Sea Lion — Techfest 2026–27 Campus to Cloud Hackathon Submission Checklist

Verified against the official **Campus to Cloud Hackathon (sponsored by AWS)** rulebook PDF.

## Deadlines & Format
- [ ] **Round 1 Submission Deadline**: **30 November 2026, 11:59 PM IST** (submit via official portal using **Team Leader's account only**).
- [ ] **Single Google Drive Folder**: Place all submission artifacts inside **one shared Google Drive folder** with link sharing enabled (`Anyone with the link -> Viewer`) so evaluators are never blocked by Drive permission errors.
- [ ] **Demo Day Readiness**: **17 December 2026** (offline/finalist showcase if shortlisted).

## Required Google Drive Folder Contents
- [ ] **Idea Brief / Architecture PDF**: Export `/docs/IDEA_BRIEF.md` and `/docs/BUILD_SUMMARY.md` cleanly as PDF.
- [ ] **Demo Video (< 3 minutes)**: Screen recording following `/docs/DEMO_SCRIPT.md` clearly showing real upload, screening, persistence, Showcase, and 3D Model.
- [ ] **Source Code / Repository Link**: Clean GitHub repository link or zipped archive (excluding `node_modules/`, `.sea-lion-data/`, `.aws-sam/`, and any secrets).
- [ ] **Live Deployed URL (if deployed via SAM)**: CloudFront HTTPS URL from `sam deploy` outputs. (Do NOT claim live AWS deployment unless `sam deploy` actually completed and `/health` returns `mode: "aws"`.)

## Participant & AWS Eligibility Checks
- [ ] **Team Leader Submission Only**: Ensure only the Team Leader submits the final Round 1 form.
- [ ] **AWS Builder Center Alias**: Confirmed active AWS Builder Center alias for each eligible team member.
- [ ] **SheerID Student Verification**: Verified active student status in SheerID where required by hackathon rules.
- [ ] **AWS Free Tier & Budget Guardrails**: When deploying `template.yaml`, supply a non-committed `UploadAccessSecret` (>= 12 chars), lock `AllowedCorsOrigin` to the CloudFront domain, and optionally pass `BudgetAlertEmail` for the $1 monthly AWS Budget alert.
- [ ] **Security Check**: Confirm no secrets, `.env` files, or AWS credentials exist anywhere in the Drive folder or Git commit history.
