# IMPACT ANALYSIS — BUG-2026-12-22-001

Role: PLANNING (Role 2), stage: **Impact Analysis only** (no implementation plan, no code). Date: 2026-12-22.

## 1. Registration & code reality
- Registered: yes (index.yml, INTAKE → PLANNING). Related: INV-2026-12-22-001, BUG-2026-10-25-001.
- Code reality: **NONE** — no fix exists. Defect is live in `frontend/src/pages/ReviewOrder.jsx` (main `ab197a0`).

## 2. Data flow trace (all inside the `ReviewOrder` render, L127 onward)
| Line | Symbol | Notes |
|---|---|---|
| 165 | `restaurant` (useRestaurantDetails) | source of `total_round`, `razorpay.razorpay_key` |
| 246 | `paymentMethod` state, default `'cod'` | |
| 552-559 | `onlinePaymentEnabled` (useMemo) | needs razorpay key + per-order-type config flag |
| **561** | `showPaymentSelector = onlinePaymentEnabled && codEnabled && roundedTotal > 0` | **reads `roundedTotal` → TDZ throw** |
| 835 | `totalToPay` | from finalSubtotal + finalTotalTax |
| 838 | `isRoundingEnabled = restaurant?.total_round === 'Yes'` | |
| **839** | `const roundedTotal = ...` | declared 278 lines after first read |
| 2501 | `{showPaymentSelector && !isEditMode && <PaymentMethodSelector/>}` | **only consumer** |

## 3. Scan for other TDZ defects (same function scope)
Babel-AST scan of `ReviewOrder.jsx` (const/let referenced at render scope before its declaration, closures excluded): **exactly one hit — `roundedTotal` L561 → L839.** No other temporal-dead-zone risks in this file. (Callbacks/handlers referencing later consts are safe: they run after render.)

## 4. Affected files / consumers
| File | Impact |
|---|---|
| `frontend/src/pages/ReviewOrder.jsx` L561 (and relative position to L839-840) | **the only file affected** |
| `PaymentMethodSelector` component | receives same props; unchanged |
| `OrderSuccess`, backend `server.py`, config API, `taxCalculation.js`, `LoyaltyRewardsSection`, `ReviewOrderPriceBreakdown` | not impacted (`showPaymentSelector` is local, not exported/passed beyond L2501) |

Downstream consumers of `roundedTotal` (L1386-1975: bill summary, Razorpay gating, postpaid/prepaid choice) already run after L839 — **unaffected**.

## 5. Behaviour by build type
| Build | Result today |
|---|---|
| Dev / preview (`browserslist.development` = last 1 browser; native const) | Hard crash on every `/review-order` render — **all restaurants** (reported on 510) |
| Production (`>0.2%, not dead` → const/let down-leveled to `var`) | `roundedTotal` = `undefined` at L561 → `undefined > 0` false → **payment selector never rendered**; `paymentMethod` stays at effect-set default (online when both enabled, L565-574) so customer silently cannot choose COD. **Inferred, not verified on a built bundle.** |

Restaurant 510 config (`/api/config/510`): `codEnabled=true`, `onlinePayment{Dinein,Takeaway,Delivery}=true` → selector would be expected visible once Razorpay key present.

## 6. Interaction with BUG-2026-10-25-001 (must be preserved)
Intent of the L561 `&& roundedTotal > 0`: hide selector when loyalty/coupon fully covers bill. Related guards that already exist and are correct: L1646 `isZeroAmount`, L1647-1648, L1706, L1848, L1889, button label L2519 `roundedTotal <= 0 → 'Place Order'`. Any fix must keep `roundedTotal`-based semantics (not the APS `roundedTotalDisplay`) to stay consistent with those guards.

## 7. Risk
**CRITICAL** (ReviewOrder.jsx hotspot, payment-selector / money-path gating). Change size: 1 statement relocation. No Fast Lane; owner approval + QA of zero-amount and non-zero paths required.

## 8. Options for the fix (decision for Implementation Plan stage)
| Option | Description | Pros / cons |
|---|---|---|
| A (recommended) | Move the `showPaymentSelector` const to directly after L840 (`hasRoundingDiff`) | Zero logic change; no hook-order impact (no hooks between L561 and L839 read it); single consumer L2501 |
| B | Inline `roundedTotal > 0` at L2501 and drop the const | Also safe; slightly more diff at JSX site |
| C | Recompute total earlier | Rejected — duplicates money math (R5: single round at end) |

## 9. Verification matrix (for QA after implementation)
| # | Scenario | Expected |
|---|---|---|
| V1 | 510, 1 item (Hot Dog Rs55), View Cart | Page renders, no runtime error |
| V2 | Restaurant with Razorpay key + COD enabled, total > 0 | Payment selector shown; online default |
| V3 | Total fully covered by coupon/loyalty (roundedTotal 0) | Selector hidden, button "Place Order", postpaid, no Razorpay |
| V4 | COD-only restaurant / online-only restaurant | Selector hidden (needs both), `paymentMethod` auto set |
| V5 | `total_round='Yes'` restaurant | Selector visibility follows rounded (ceil) total |
| V6 | Edit-order mode | Selector hidden (`!isEditMode`), unchanged |
| V7 | Production build (`yarn build`) smoke | Selector visible when expected (confirms Section 5 inference) |

## 10. File declaration
- **WILL change (at implementation):** `frontend/src/pages/ReviewOrder.jsx` (L561 relocation only; add `// BUG-2026-12-22-001` marker).
- **WILL NOT touch:** backend (`server.py`), `PaymentMethodSelector`, `orderService.ts`, `OrderSuccess.jsx`, config/context files, any `.env`.

## 11. Owner decisions
1. Approve Option A (relocate) vs B (inline)?
2. Approve a production-build smoke (V7) as part of QA?
3. Test restaurant with Razorpay key + COD for V2/V3 (510's Razorpay key presence not confirmed).

```text
Planning complete: BUG-2026-12-22-001
Stage: Impact Analysis
Code reality: NONE
Risk: CRITICAL
Files WILL change: frontend/src/pages/ReviewOrder.jsx (L561 only)
Files WILL NOT touch: backend/server.py, PaymentMethodSelector, orderService.ts, OrderSuccess.jsx, .env files
Owner decisions: 3 (Option A vs B; prod-build smoke; Razorpay test restaurant)
Docs: change_requests/BUG-2026-12-22-001-reviewOrder-roundedTotal-tdz-crash/IMPACT_ANALYSIS.md
Next: Gate approval / Implementation Plan
```
