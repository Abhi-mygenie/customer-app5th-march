# QA HANDOVER — BUG-2026-12-22-001

| Field | Value |
|-------|-------|
| Role | Role 3 — Implementation (complete) |
| Date | 2026-12-22 |
| Branch | `20261222-092833` (NOT `main` — owner tests before merge) |
| Risk | CRITICAL (money path) — pure relocation |

## Change
`frontend/src/pages/ReviewOrder.jsx` only (+3 / −3):
- E-1: removed `showPaymentSelector` from former L560-561.
- E-2: re-declared identically after `hasRoundingDiff` (now L838-840) with marker `// BUG-2026-12-22-001`.
Expression unchanged: `onlinePaymentEnabled && codEnabled && roundedTotal > 0`.

## Implementer self-test
| # | Test | Result |
|---|------|--------|
| ST-1 | Dev compile | PASS |
| ST-2 | Babel TDZ scan | PASS (zero hits) |
| ST-3 | 510: add item → View Cart | PASS — `/510/review-order` renders, no error |
| ST-4 | 510 (Razorpay key + COD), total > 0 | PASS — Pay Online / Pay at Counter selector visible, online default |
| ST-5/6 | Total → 0 via coupon/loyalty, then back | NOT RUN — needs owner test (no writes allowed to UAT/POS) |
| ST-7 | Edit-order mode hides selector | NOT RUN — needs an existing order |
| ST-8 | Diff scope | PASS — 1 file |
| Build | `yarn build` (no CI=true) | PASS |

## Known environment issue (unrelated to fix)
`/api/pos/auth-token` returns 502 because POS login secrets are rejected (401). Toast "Unable to initialize. Please refresh the page." appears on review-order; order placement cannot be tested until `MYGENIE_POS_LOGIN_PHONE` / `MYGENIE_POS_LOGIN_PASSWORD` are corrected.

## QA focus
ST-5, ST-6, ST-7, plus one real order (online + COD) on 510 once POS login works.
