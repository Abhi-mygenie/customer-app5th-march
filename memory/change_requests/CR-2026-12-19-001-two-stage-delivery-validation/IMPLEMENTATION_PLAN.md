# IMPLEMENTATION_PLAN — CR-2026-12-19-001

**Role:** 2 (Planning, no code) · **Date:** 2026-12-19 · **Risk:** CRITICAL
**Preconditions:** D1–D4 RULED 2026-12-19 as recommended (IMPACT_ANALYSIS §7). Remaining: owner go-ahead for Implementation (Role 3). Code markers: `// CR-2026-12-19-001: <reason>`.

## Files WILL change
| File | Why |
|---|---|
| `frontend/src/pages/DeliveryAddress.jsx` | Step 1 distance-only call, reason-aware UI, retry |
| `frontend/src/pages/ReviewOrder.jsx` (hotspot §6.1) | Step 2 full check, gate, banner, final check on tap |
| `frontend/src/pages/ReviewOrder.css` | Banner styles (only if no reusable class) |

## Files WILL NOT touch
`CartContext.js`, `RestaurantConfigContext.jsx`, `AuthContext.jsx`, `LandingPage.jsx`, `OrderSuccess.jsx`, `MenuItems.jsx`, `api/**` (services, interceptors, transformers), `backend/**`, `.env` files, any Restaurant 716 logic, `payment_method` (BUG-007), tax/SC/GST formulas, button label logic (APS / Update Order).

## Steps — DeliveryAddress.jsx
| # | Change | Lines (today) |
|---|---|---|
| A1 | Request body: replace `order_value: String(getTotalPrice()||0)` with `ignore_order_amount: 1`; drop `getTotalPrice` from `checkDistance` deps | 316–331 |
| A2 | Remove cart-total re-check effect (BUG-2026-02-XX-001 R1) and `cartTotal`; drop `getTotalPrice` from `useCart()` if unused | 50, 653–660 |
| A3 | Derived: `notServiceable = shipping_status==='No' && (delivery_unavailable_reason==='distance_not_serviceable' \|\| delivery_area_available===false)`; any other `No` treated as not deliverable with generic text "Delivery isn't available for this address right now." | 637–639 |
| A4 | Deliverable bar (D2): "Deliverable • {distance} • {shipping_time}" + hint "Delivery charge confirmed at checkout"; remove "Free Delivery / Delivery: ₹X" | 796–808 |
| A5 | Error bar (D3): add **Retry** button (`data-testid="distance-retry-btn"`) → `checkDistance(markerPos.lat, markerPos.lng)`; add `isDistanceError` to `isContinueDisabled` | 819–823, 1031–1033 |
| A6 | `handleContinue` keeps `setDeliveryCharge(shipping_charge)` as provisional value (ReviewOrder overwrites) — no change | 498 |

## Steps — ReviewOrder.jsx
| # | Change | Lines (today) |
|---|---|---|
| B1 | New state `deliveryCheck = { status: 'idle'\|'checking'\|'ok'\|'min_order'\|'not_serviceable'\|'no_address'\|'error', requiredMin, shortfall }`; `deliveryCheckSeqRef` (stale-response guard) | near 315–322 |
| B2 | `runDeliveryCheck()` (async, returns status): body `{ restaurant_id, destination_lat, destination_lng, order_value: String(itemTotal) }` (D1 gross, Q5 combined); 10 s AbortController timeout → `error`; map response: `Yes`→`ok` + `setDeliveryCharge(shipping_charge)`; `minimum_order_not_met`→`min_order` (requiredMin=`required_min_order_value`, shortfall=`max(0, requiredMin−itemTotal)`); `distance_not_serviceable`/`area false`→`not_serviceable`; other/no JSON→`error`. Ignore result if seq changed | replaces fetch in 914–934 |
| B3 | Effect: same guards; no lat/lng on delivery → `no_address` (D4); deps `[itemTotal, deliveryAddress, scannedOrderType]` (was `subtotal`); 500 ms debounce kept; set `checking` immediately | 907–947 |
| B4 | `deliveryBlocked = scannedOrderType==='delivery' && deliveryCheck.status !== 'ok'` | after B3 |
| B5 | Banner above footer (`data-testid="delivery-check-banner"`), delivery only: checking → "Checking delivery…"; min_order → "Minimum order ₹{requiredMin} for delivery to this address. Add ₹{shortfall} more."; not_serviceable → "Delivery isn't available to this address."; no_address → "Select a delivery address" + link `/:rid/delivery-address`; error → "Couldn't confirm delivery. Please retry." + **Retry** (`data-testid="delivery-check-retry-btn"`) | ~2497 |
| B6 | Button `disabled={… \|\| deliveryBlocked}`; when `checking`, label "Checking delivery…" (other labels untouched) | 2507–2510 |
| B7 | `handlePlaceOrder`: right after `isPlacingOrderRef.current = true` (1292) — if delivery: `const s = await runDeliveryCheck(); if (s !== 'ok') { isPlacingOrderRef.current = false; return; }` (Q6). Runs before any placeOrder / Razorpay dispatch | 1291–1293 |

## Verification matrix (QA)
| # | Scenario (restaurant 505, address 1.67 km unless noted) | Expected |
|---|---|---|
| V1 | Address page, empty cart, 1.67 km | Network body has `ignore_order_amount:1`, no `order_value`; "Deliverable • 1.67 km • 5 mins"; Continue enabled |
| V2 | Address ~20 km | "not available" message; Continue disabled |
| V3 | Address page API offline (DevTools block) | Error + Retry; Continue disabled; Retry recovers |
| V4 | Review, cart ₹50 | Banner "Minimum order ₹100… Add ₹50 more."; Place Order disabled |
| V5 | Add items to ≥ ₹100 | Banner clears; charge row correct; button enabled |
| V6 | ~6.5 km, cart ₹50 | Charge ₹75 applied; enabled (tier min 0) |
| V7 | Review API blocked | "Couldn't confirm delivery. Please retry." + Retry; disabled |
| V8 | Change qty then tap Place Order immediately | Final check runs; no order if below min; no double submit |
| V9 | Edit mode: previous ₹80 + new ₹30 | `order_value` = 110 → allowed |
| V10 | Online payment, cart below min | Razorpay never opens |
| V11 | Delivery review with lat/lng removed (localStorage) | `no_address` banner + link; disabled |
| V12 | Dine-in / takeaway / room / walk-in | Zero distance calls; button behaviour unchanged |
| V13 | Payload on success | `deliveryCharge` = Review Order API `shipping_charge`; delivery GST unchanged formula |

## Regression (CRITICAL)
E2E place order: dine-in, takeaway, delivery (COD + online), edit order; coupons/loyalty on ReviewOrder; APS label/Update Order label; Restaurant 716 behaviour; non-QR block modal; channel time gate. `yarn build` PASS.

## Rollback
Single commit revert of the 2–3 files; no data/schema/env change.
