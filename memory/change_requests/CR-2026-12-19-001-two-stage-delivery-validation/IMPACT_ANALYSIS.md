# IMPACT_ANALYSIS — CR-2026-12-19-001

**Role:** 2 (Planning, no code) · **Date:** 2026-12-19 · **Inputs:** INTAKE_DOC §5, §8.1–§8.3
**Risk:** **CRITICAL** (upgraded from HIGH — order gating + delivery charge in place-order payload = money path, Alpha §5)

## 1. Code reality: PARTIAL
- Distance API already wired on both pages (`DeliveryAddress.jsx` 299–331, `ReviewOrder.jsx` 907–947).
- `ignore_order_amount` — 0 hits. `required_min_order_value` / `delivery_unavailable_reason` / `delivery_area_available` — never read.
- ReviewOrder has **no** delivery-eligibility gate on Place Order (`handlePlaceOrder` 1135; button 2507).

## 2. Data flow (today → after)

```
Landing ─► DeliveryAddress ─(setDeliveryAddress, setDeliveryCharge)─► Menu ─► ReviewOrder ─► placeOrder payload
                │ today: order_value = cart (=0)                           │ today: order_value = subtotal (new items only), acts on Yes only
                │ after: ignore_order_amount = 1                           │ after: order_value = itemTotal (prev + new), gate on result
```

- `deliveryCharge` (CartContext) → `effectiveDeliveryCharge` (ReviewOrder 800) → delivery GST (807+) → totals → `placeOrder({ deliveryCharge })` (1687, 1525, 1564, 1836, retry 1880).
- `subtotal = getTotalPrice()` (620) = **new cart items only**. `previousSubtotal = getPreviousOrderTotal()` (681, edit mode, excludes cancelled). `itemTotal = previousSubtotal + subtotal` (757) — pre-discount, pre-tax. **Today's ReviewOrder check sends `subtotal` → in edit mode it checks new items only (violates Q5).**

## 3. Affected consumers / downstream
| Consumer | Impact |
|---|---|
| CartContext `deliveryCharge` | Value source unchanged (still set by both pages); step-1 value becomes provisional |
| Totals / delivery GST / payload | Only via `deliveryCharge` — no formula change |
| Place Order / Update Order button | New disabled condition (delivery only) |
| Non-delivery order types | Must be zero-impact (guard `scannedOrderType === 'delivery'`) |
| Razorpay / online payment path | Gate runs before dispatch → no payment initiated when blocked |
| BUG-2026-02-XX-001 R1 (cart re-check on DeliveryAddress 653–660) | Removed (no longer meaningful with amount ignored) |
| BUG-2026-02-XX-001 R3/R5 (ReviewOrder re-check effect) | Kept and extended (state + order_value change) |

## 4. Conflicts
| Item | Status | Conflict |
|---|---|---|
| CR-2026-09-12-013 thick-page decomposition (DeliveryAddress) | INTAKE | Not started → no code conflict; that CR must rebase on this one |
| BUG-2026-10-12-004 edit-mode max-redeemable sends new items only | INTAKE | Same pattern, different call — no overlap, note for consistency |
| CR-2026-11-25-003 edit-mode ReviewOrder layout | QA | Touches ReviewOrder render; this CR adds a banner near footer — low overlap, re-run its QA items in regression |
| CR-2026-10-09-002/003, 10-11-*, 10-12-* coupons/loyalty | QA/SMOKE | ReviewOrder hotspot; no shared lines; include in regression |
| BUG-2026-11-26-001 / BUG-2026-11-27-001 (APS, Update button label) | IMPLEMENTED | Button label logic untouched; only `disabled` + a checking label prefix |

## 5. Edge cases
1. Stale responses (fast cart edits) → request-sequence guard required.
2. Delivery order on ReviewOrder with no saved lat/lng (deep link / cleared storage) → no check possible.
3. APS items (₹1 placeholder) inflate/deflate `itemTotal` slightly — accepted, same as today's totals.
4. Coupon/points discount: does POS minimum apply to gross or net value? (owner decision D1).
5. Address-page error state currently **allows** Continue (`isContinueDisabled` excludes error).
6. Multi-menu / station flows reach ReviewOrder the same way — no special path.

## 6. Owner decisions surfaced (new, from code reality)
| # | Question | Recommendation |
|---|---|---|
| D1 | `order_value` = gross item total (before coupon/points) or net after discounts? | **Gross `itemTotal`** (prev + new, pre-discount, pre-tax, excl. charges) — stable while user toggles coupons |
| D2 | Q3 exact copy on address page | **"Deliverable • 1.67 km • 5 mins"** + hint "Delivery charge confirmed at checkout" (no amount) |
| D3 | Address-page API error → block Continue + Retry (today it allows) | **Block + Retry** (consistent with Q2) |
| D4 | ReviewOrder delivery order without lat/lng → block with "Select a delivery address" + link to address page | **Yes** |

## 7. Owner rulings D1–D4 (2026-12-19) — LOCKED
| # | Ruling |
|---|---|
| D1 | `order_value` = **gross `itemTotal`** (previous + new items, before coupon/points, pre-tax, excl. charges) |
| D2 | Address page: **"Deliverable • {distance} • {time}"** + hint **"Delivery charge confirmed at checkout"**, no amount |
| D3 | Address-page API error → **block Continue + Retry** |
| D4 | ReviewOrder delivery order without lat/lng → **block** with **"Select a delivery address"** + link to `/:rid/delivery-address` |
