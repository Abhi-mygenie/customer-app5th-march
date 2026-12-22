# QA_HANDOVER — CR-2026-12-19-001

**Role:** 3 (Implementation) → 4 (QA) · **Date:** 2026-12-19 · **Risk:** CRITICAL
**Plan:** `IMPLEMENTATION_PLAN.md` (A1–A5, B1–B7) · **Decisions:** INTAKE_DOC §8.2, IMPACT_ANALYSIS §7

## 1. What changed
| File | Edits (marker `CR-2026-12-19-001`) |
|---|---|
| `frontend/src/pages/DeliveryAddress.jsx` | A1 body `ignore_order_amount: 1` (no `order_value`); A2 removed cart-total re-check + `getTotalPrice`; A3 `isOutOfRange` (reason / area flag); A4 "Deliverable • {distance} • {time}" + "Delivery charge confirmed at checkout" (no amount); A5 error → Retry (`distance-retry-btn`) + Continue disabled |
| `frontend/src/pages/ReviewOrder.jsx` | B1 `deliveryCheck` state + `deliveryCheckSeqRef`; B2 `runDeliveryCheck()` — `order_value = itemTotal` (previous + new, gross), 10 s timeout, maps ok / min_order / not_serviceable / no_address / error; B3 effect deps `[itemTotal, deliveryAddress, scannedOrderType]`, 500 ms debounce; B4 `deliveryBlocked`; B5 banner (`delivery-check-banner`); B6 button disabled + "Checking delivery…"; B7 final check in `handlePlaceOrder` right after the double-click lock, before any dispatch |
| `frontend/src/pages/ReviewOrder.css` | `.delivery-check-banner`, `.delivery-check-checking`, `.delivery-check-link` |

NOT touched: CartContext, contexts, LandingPage, OrderSuccess, api/**, backend/**, .env, tax/GST/SC formulas, payment_method, 716 logic, APS / Update Order labels.

## 2. Self-test (Implementation)
- `yarn build` PASS (no new warnings; pre-existing exhaustive-deps warnings only).
- Response-mapping logic replayed against live preprod (restaurant 505), 9/9 PASS:
  step1 near → Deliverable · step1 6.5 km → Deliverable · step1 20 km → Out of range ·
  review ₹50 near → min_order (100, shortfall 50) · ₹150 → ok · ₹50 @ 6.5 km → ok, ₹75 ·
  110 (edit 80+30) → ok · 20 km → not_serviceable · non-JSON → error.
- **Not self-tested in browser:** pages require CRM OTP login — QA to run with owner test account (alias `owner-test-505`).

## 3. Test data
- URL: `https://18march.mygenie.online/505?type=walkin&orderType=delivery&foodFor=Normal` (or preview with same path)
- Tiers 505: 0–5 km min ₹100 charge 0 · 5–10 km min ₹0 charge ₹75
- Near address: CSEB Colony, Korba (22.3662125, 82.7250156) ≈ 1.67 km

## 4. QA matrix — run IMPLEMENTATION_PLAN V1–V13 + regression list
Key testids: `distance-ok`, `distance-charge-hint`, `distance-not-available`, `distance-error`, `distance-retry-btn`, `continue-to-menu-btn`, `delivery-check-banner`, `delivery-check-checking`, `delivery-check-min-order`, `delivery-check-not-serviceable`, `delivery-check-select-address-btn`, `delivery-check-error`, `delivery-check-retry-btn`, `place-order-btn`.

## 5. Known notes
- Step-1 `shipping_charge` still stored as provisional `deliveryCharge` (A6, unchanged); ReviewOrder overwrites on `ok`.
- On `min_order` / error the previous charge remains in state but the order cannot be placed.
- BUG-2026-02-XX-001 remains open (Q7) — close after this CR passes QA + smoke.
