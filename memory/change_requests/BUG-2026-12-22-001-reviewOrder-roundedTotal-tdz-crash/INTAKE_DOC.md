# INTAKE DOC — BUG-2026-12-22-001

## Item Identity

| Field | Value |
|-------|-------|
| **Bug ID** | BUG-2026-12-22-001 |
| **Title** | View Cart → /:restaurantId/review-order crashes: "can't access lexical declaration 'roundedTotal' before initialization" |
| **Classification** | BUG — customer-visible, **order-placement / money path** (checkout page cannot render) |
| **Date Registered** | 2026-12-22 |
| **Reported By** | Owner: "when go for view cart shows this error, for testing use 510 restaurant" (3 screenshots: /510/ landing → /510/menu with Hot Dog Rs55 in cart → /510/review-order runtime error overlay) |
| **Severity** | **P1** — core feature (checkout) broken in the dev/preview build, no workaround for the customer |
| **Risk** | **CRITICAL** — `ReviewOrder.jsx` is a CRITICAL hotspot (Alpha v0.1 Part C); payment-selector logic. **No Fast Lane.** |
| **Status** | INTAKE |
| **Source investigation** | `INV-2026-12-22-001-reviewOrder-roundedTotal-TDZ.md` (root cause HIGH confidence) |

---

## 1. Problem

Tapping **View Cart** with 1 item (Hot Dog, Rs55) on restaurant 510 opens `/510/review-order`, which immediately shows an
"Uncaught runtime errors" overlay: `can't access lexical declaration 'roundedTotal' before initialization` (stack: `ReviewOrder`).

## 2. Root cause (from INV-2026-12-22-001)

`frontend/src/pages/ReviewOrder.jsx`
- L561: `const showPaymentSelector = onlinePaymentEnabled && codEnabled && roundedTotal > 0;` — executed during render of `ReviewOrder` (L127).
- L839: `const roundedTotal = isRoundingEnabled ? Math.ceil(totalToPay) : totalToPay;` — declared ~280 lines later in the same function.

Temporal-dead-zone read → component throws on first render, independent of restaurant data. `showPaymentSelector` is used only at L2501.

## 3. Origin / regression

Introduced by edit **E-1 of BUG-2026-10-25-001** (zero-amount Razorpay guard; see its IMPLEMENTATION_PLAN.md — "Replace with … && roundedTotal > 0"). That plan noted
`roundedTotal` as "reactive" but did not check declaration order. Present in the baseline commit `c6026ea` and in `main` HEAD `ab197a0`.
BUG-2026-10-25-001 is marked IMPLEMENTED with testing-agent iteration_26 "ReviewOrder page renders correctly" (code-level), so it was likely not exercised in a dev build.

## 4. Environment note

- Dev/preview build (CRA, native `const`) → hard crash (as reported).
- Minified production build likely transpiles to `var` → `roundedTotal` is `undefined`, `undefined > 0` false → **payment selector silently hidden** (customer cannot choose online vs COD). NOT verified on a production build — needs confirmation in Planning/QA.

## 5. Duplicate check: RELATED (not duplicate)

- BUG-2026-10-25-001 — introduced this line; its goal (hide selector when total is 0) must be preserved by the fix.
- No registry item covers a ReviewOrder render crash / TDZ. `grep roundedTotal.*before init` in memory → no prior hits.

## 6. Code-already-exists check

No fix exists in the repo. Candidate fix (for Planning, not applied): move the `showPaymentSelector` declaration below L840, or compute it from `totalToPay`/`isRoundingEnabled`. Grep shows `showPaymentSelector` has a single consumer (L2501).

## 7. Scope hints for Planning

**IN:** `ReviewOrder.jsx` L561 (+ ordering relative to L839-840). **OUT:** backend, config, other pages.
Open questions for owner: (a) confirm whether production build/prod deployment also misbehaves (hidden selector); (b) test restaurants with `codEnabled` + Razorpay key for the selector; (c) smoke 510 plus a total_round=Yes restaurant.

## 8. Blast radius

**SMALL files (1 file, 1 line) / CRITICAL criticality** — checkout for every restaurant on this build.

## 9. Evidence

Captured: 3 owner screenshots (landing, menu with 1 item, runtime error overlay incl. stack/bundle.js); code trace L561 vs L839; `/api/config/510` → 200 (data not at fault). See INV-2026-12-22-001.

```text
Intake complete: BUG-2026-12-22-001
Classification: BUG (customer-visible, order-placement / money path)
Severity: P1
Risk: CRITICAL
Duplicate check: RELATED (BUG-2026-10-25-001 — regression source), not duplicate
Evidence: captured (owner screenshots + INV-2026-12-22-001)
Blast radius: SMALL files / CRITICAL criticality
Docs updated: change_requests/BUG-2026-12-22-001-reviewOrder-roundedTotal-tdz-crash/INTAKE_DOC.md, change_requests/index.yml
Next: Planning — say "Planning for BUG-2026-12-22-001"
```
