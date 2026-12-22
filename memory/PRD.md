# MyGenie Customer App — PRD

## Source
- Repo: https://github.com/Abhi-mygenie/customer-app5th-march (branch: main)
- Deployed: 2026-11-30

## Architecture
- **Frontend**: React (TypeScript, CRA + CRACO), runs on port 3000
- **Backend**: FastAPI (Python), runs on port 8001, DB: MongoDB (`mygenie`)
- **Platform**: Emergent (Kubernetes pod), supervisor-managed services

## What Was Done
1. Git-fetched repo directly into `/app` via `git reset --hard` (no code edits)
2. Installed missing frontend packages via `yarn install` (react-icons, @tiptap/*, @dnd-kit/*, qrcode.react, file-saver, jszip, react-hot-toast, react-phone-number-input, react-select, @react-google-maps/api, etc.)
3. Installed missing backend packages via `pip install -r requirements.txt` (slowapi, etc.)
4. Wrote `backend/.env` with all required vars; CORS_ORIGINS set to preview URL (not `*` — server.py enforces this)
5. Wrote `frontend/.env` with all required vars including REACT_APP_BACKEND_URL preserved
6. Set secrets via Emergent secrets panel: GOOGLE_MAPS_API_KEY, REACT_APP_GOOGLE_MAPS_API_KEY, JWT_SECRET, MYGENIE_API_URL, etc.
7. Memory dir verified fully in sync with remote (no diff on `memory/`)
8. Only platform divergence: `.emergent/cron/webhook-crons` JOB_ID (pod-local, expected)

## Platform-Preserved Files
- `/app/.emergent/emergent.yml` — `env_image_name` (same in repo)
- `/app/frontend/.env` — `REACT_APP_BACKEND_URL` preserved
- `/app/backend/.env` — `MONGO_URL` preserved
- `.emergent/cron/webhook-crons` — JOB_ID is pod-specific, not overwritten

## Env Keys (all set)
### Backend
- `MONGO_URL` — platform-managed (mongodb://localhost:27017)
- `DB_NAME` — mygenie
- `CORS_ORIGINS` — preview URL
- `MYGENIE_API_URL` — https://preprod.mygenie.online/api/v1
- `JWT_SECRET` — set via secrets panel
- `GOOGLE_MAPS_API_KEY` — set via secrets panel
- `MYGENIE_POS_LOGIN_PHONE` — +919579504871
- `MYGENIE_POS_LOGIN_PASSWORD` — Qplazm@10

### Frontend
- `REACT_APP_BACKEND_URL` — platform-managed
- `WDS_SOCKET_PORT` — 443
- `ENABLE_HEALTH_CHECK` — false
- `REACT_APP_IMAGE_BASE_URL` — https://preprod.mygenie.online
- `REACT_APP_API_BASE_URL` — https://preprod.mygenie.online/api/v1
- `REACT_APP_LOGIN_PHONE` — +919579504871
- `REACT_APP_LOGIN_PASSWORD` — Qplazm@10
- `REACT_APP_CRM_URL` — https://crm.mygenie.online/api
- `REACT_APP_CRM_API_VERSION` — v2
- `REACT_APP_GOOGLE_MAPS_API_KEY` — set via secrets panel
- `MYGENIE_POS_LOGIN_PHONE` / `MYGENIE_POS_LOGIN_PASSWORD` — set

## Backlog / Next Steps
- P0: Provide outlet/restaurant ID in URL to load a real menu (currently shows "18march" placeholder)
- P1: Verify POS login flow end-to-end against preprod.mygenie.online
- P1: Test Google Maps delivery address flow with real key
- P2: Deploy to production when ready

## 2026-12-22 — BUG-2026-12-22-001 (IMPLEMENTED, on branch 20261222-092833, not main)
- View Cart TDZ crash fixed: `showPaymentSelector` moved below `roundedTotal` in ReviewOrder.jsx. yarn build PASS; 510 review-order renders with payment selector.
- Pending: owner test, QA (ST-5/6/7), POS login secrets rejected (401) blocking order placement.
