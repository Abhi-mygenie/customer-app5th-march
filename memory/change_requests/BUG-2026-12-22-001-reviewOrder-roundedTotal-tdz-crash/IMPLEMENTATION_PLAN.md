# IMPLEMENTATION PLAN — BUG-2026-12-22-001
## ReviewOrder: relocate `showPaymentSelector` below `roundedTotal` (Option A)

| Field | Value |
|-------|-------|
| **Bug ID** | BUG-2026-12-22-001 |
| **Role** | Role 2 — PLANNING (Implementation Plan) |
| **Date** | 2026-12-22 |
| **Risk** | **CRITICAL** (ReviewOrder.jsx hotspot; payment-selector gating) — edit is a pure relocation |
| **Owner approvals** | Option A chosen by owner (2026-12-22). Prod-build smoke + Razorpay test restaurant: still open (see §6) |
| **Prerequisite** | IMPACT_ANALYSIS.md (same folder) |

---

## 0. Rules for the implementer

1. Follow E-1 then E-2 **in order**; they form one logical move and must land together.
2. Add code marker `// BUG-2026-12-22-001: <reason>` on the relocated block.
3. **Only touch `frontend/src/pages/ReviewOrder.jsx`.** No other file.
4. **Do not change the expression.** `onlinePaymentEnabled && codEnabled && roundedTotal > 0` stays byte-identical; do not swap in `roundedTotalDisplay` (APS-masked) or any other variable.
5. Keep BUG-2026-10-25-001 intent: selector hidden when `roundedTotal <= 0`.
6. If any other TDZ / scope expansion is found → STOP and report.

---

## 1. Edits (file: `frontend/src/pages/ReviewOrder.jsx`)

### E-1 — Remove the early declaration (L560-561)

**Current code (verified at L560-561):**
```jsx
  // BUG-2026-10-25-001: no payment choice needed when nothing to pay
  const showPaymentSelector = onlinePaymentEnabled && codEnabled && roundedTotal > 0;
```
(followed by a blank line, then the `// Set default payment method…` `useEffect` at L563.)

**Replace with:** nothing (delete both lines; keep a single blank line between the `onlinePaymentEnabled` `useMemo` and the `useEffect`).

### E-2 — Re-declare after `roundedTotal` (after L840)

**Current code (verified at L838-840):**
```jsx
  const isRoundingEnabled = restaurant?.total_round === 'Yes';
  const roundedTotal = isRoundingEnabled ? Math.ceil(totalToPay) : totalToPay;
  const hasRoundingDiff = isRoundingEnabled && roundedTotal !== totalToPay;
```

**Insert immediately after the `hasRoundingDiff` line (new L840+):**
```jsx
  // BUG-2026-10-25-001: no payment choice needed when nothing to pay
  // BUG-2026-12-22-001: declared after roundedTotal (was L561 → TDZ crash on render)
  const showPaymentSelector = onlinePaymentEnabled && codEnabled && roundedTotal > 0;
```
Both inputs (`onlinePaymentEnabled` L552, `codEnabled` destructured L131) are declared earlier — valid at the new position.

---

## 2. Why this is safe (verified in Impact Analysis)
- Only consumer: L2501 `{showPaymentSelector && !isEditMode && …}` (render-time, after new position).
- Not used in any hook dependency array, `useEffect`, or handler → relocating a plain `const` cannot alter hook order.
- Babel scope scan: `roundedTotal` L561→L839 is the **only** same-scope TDZ in the file.
- Line numbers after E-2 shift by +1 net (−2 +3) → no other edit depends on them.

---

## 3. Self-test matrix (implementer)

| # | Test | Method | Expected |
|---|------|--------|----------|
| ST-1 | Frontend compiles | supervisor log / `yarn start` | `Compiled successfully`, no new warnings |
| ST-2 | TDZ scan re-run (Babel script from IMPACT_ANALYSIS §3) | Terminal | **zero hits** |
| ST-3 | 510: add Hot Dog (Rs55) → View Cart | Browser | `/510/review-order` renders, no overlay |
| ST-4 | Restaurant with Razorpay key + COD, total > 0 | Browser | Payment selector visible, online default |
| ST-5 | Coupon/loyalty makes total 0 | Browser | Selector hidden, button "Place Order", no Razorpay |
| ST-6 | Remove coupon → total > 0 | Browser | Selector reappears (reactivity) |
| ST-7 | Edit-order mode | Browser | Selector hidden (unchanged) |
| ST-8 | `git diff --stat` | Terminal | 1 file, ~+3/−2 lines, no `.env` / other file |

## 4. Build verification
```bash
cd /app/frontend && yarn build     # plain; do NOT use CI=true (project rule)
```
Optional V7 (owner Q2): serve the build and confirm the selector renders where expected (validates the production-build inference in IMPACT_ANALYSIS §5).

## 5. Files
- **WILL change:** `frontend/src/pages/ReviewOrder.jsx` (E-1, E-2).
- **WILL NOT touch:** `backend/server.py`, `PaymentMethodSelector`, `orderService.ts`, `OrderSuccess.jsx`, config/context files, `.env` files, `memory/` (except registry/QA docs by the roles that own them).

## 6. Open owner decisions (do not block E-1/E-2)
1. Approve production-build smoke (V7) as part of QA? — recommended.
2. Restaurant with Razorpay key + COD enabled for ST-4/ST-5 (510's Razorpay key not confirmed).
3. Gate: CRITICAL risk → explicit owner "go" for Role 3 required.

## 7. Rollback
Revert the single commit; baseline behaviour is the crash, so rollback = redeploy previous known build.

---

```text
Planning complete: BUG-2026-12-22-001
Stage: Implementation Plan (Option A)
Code reality: NONE (verified L561, L839-840 at exact positions)
Risk: CRITICAL (pure relocation, 1 file)
Edits: E-1, E-2 (1 file)
Files WILL change: frontend/src/pages/ReviewOrder.jsx
Files WILL NOT touch: backend/server.py, PaymentMethodSelector, orderService.ts, OrderSuccess.jsx, .env files
Owner decisions: Option A APPROVED; 2 minor open (prod-build smoke, Razorpay test restaurant) + CRITICAL gate approval
Docs: change_requests/BUG-2026-12-22-001-reviewOrder-roundedTotal-tdz-crash/IMPLEMENTATION_PLAN.md
Next: Gate approval → Role 3 (Implementation)
```
