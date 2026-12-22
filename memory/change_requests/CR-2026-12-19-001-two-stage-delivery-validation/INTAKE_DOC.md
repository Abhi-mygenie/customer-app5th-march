# INTAKE_DOC — CR-2026-12-19-001

**Title:** Two-stage delivery validation — distance-only on Delivery Address page (`ignore_order_amount: 1`), distance + actual cart value on Review Order with order blocking + min-order message
**Registered:** 2026-12-19
**Reporter:** Owner (screenshots + written proposal, this session)
**Intake by:** E1 (Role 1 — Intake, read-only, no code)
**Originating investigation:** INV-2026-12-19-001 (same session, CLOSED)

---

## 1. Report as received (summary of owner proposal)

Restaurant 505 (`https://18march.mygenie.online/505?type=walkin&orderType=delivery&foodFor=Normal`) shows
"Delivery not available to this location (1.67 km)" and a disabled **Not Deliverable** button for an address
inside the 0–5 km tier.

Owner proposal:
1. **Delivery Address page** — on address select, call `distance-api-new` with
   `restaurant_id, destination_lat, destination_lng, ignore_order_amount: 1`. Validate on distance only.
   If deliverable → user proceeds to menu.
2. **Review Order page** — on arrival, call `distance-api-new` with
   `restaurant_id, destination_lat, destination_lng, order_value: <cart amount>`. Validate on distance + amount.
   If not deliverable (e.g. 3 km, cart ₹50, tier min ₹100) → **block order placement** and show an error
   explaining the reason and the **required minimum order amount**.

Owner sample curls (restaurant 478) include an `Authorization: Bearer ***` header (value masked; not stored).

## 2. Classification

| Field | Value |
|---|---|
| Type | **CR** (behaviour change to delivery validation flow; fixes the INV-2026-12-19-001 defect) |
| Feature area | Delivery Address Flow — Alpha v0.1 Part B §5.6 (business-critical) |
| Severity | **P1** — near-distance delivery customers on any restaurant with a tier `min_order_value > 0` cannot get past the address step; no customer-side workaround |
| Risk | **HIGH** — touches 2 hotspot-adjacent files (`ReviewOrder.jsx` is Part B §6.1 hotspot), changes order-placement gating, depends on external API contract. Money-adjacent (delivery charge) → upgrade to CRITICAL if Planning confirms the charge value feeds the place-order payload change |
| Blast radius | **MEDIUM** — all delivery orders, all restaurants using distance tiers |
| money_path | **true** (delivery charge in order payload; order blocking) |

## 3. Duplicate / prior-art check

| Source | Result |
|---|---|
| `index.yml` — BUG-2026-02-XX-001 (status SMOKE) | **RELATED / PARTIALLY SUPERSEDED.** That bug changed `order_value` from hard-coded `'0'` to `getTotalPrice()` on DeliveryAddress (R1) and added a cart-change re-check on ReviewOrder (R3/R5). This CR reverses the Select-Address half of that design (amount ignored at step 1) and extends the ReviewOrder half (act on `No`, block, message). Planning must reconcile with its open SMOKE status. |
| CR-2026-09-12-013 (thick-page decomposition incl. delivery) | RELATED — same files; check for in-flight conflict. |
| CR-2026-06-17-004 (delivery GST backend key) | RELATED — delivery charge downstream (GST on charge). |
| grep `ignore_order_amount` in `frontend/src`, `backend/` | 0 hits — not implemented anywhere. |

**Verdict:** DISTINCT new CR, RELATED to BUG-2026-02-XX-001 (partial supersede).

## 4. Evidence captured

| Item | Source | State |
|---|---|---|
| POS Delivery Management tiers (505): 0–5 km min ₹100 charge 0; 5–10 km min ₹0 charge ₹75 | owner screenshot 1 | ✅ |
| DeliveryAddress page + Network response (`minimum_order_not_met`, `order_value: 0`, `delivery_area_available: true`) | owner screenshot 2 | ✅ |
| Live API probes (preprod, no auth header) | INV-2026-12-19-001, see §5 | ✅ |
| Code trace | §6 | ✅ |
| Test customer alias | owner-supplied test phone (alias: `owner-test-505`, value not stored) | ✅ (not used — OTP not triggered) |

## 5. API contract probe (R7 — verify before wiring) — restaurant 505, preprod

| Request | shipping_status | delivery_area_available | reason | amount_check_ignored | charge | tier |
|---|---|---|---|---|---|---|
| 1.67 km, `order_value` 0 | No | true | `minimum_order_not_met` | false | 0 | null |
| 1.67 km, `order_value` 99 | No | true | `minimum_order_not_met` | false | 0 | null |
| 1.67 km, `order_value` 100 / 500 | Yes | true | null | false | 0 | 303 (0–5, min 100) |
| 1.67 km, `order_value` 50 | No | true | `minimum_order_not_met` | false | 0 | null |
| 1.67 km, `ignore_order_amount` 1 | **Yes** | true | null | **true** | 0 | 303 |
| 6.56 km, `ignore_order_amount` 1 | Yes | true | null | true | 75 | 286 (5–10, min 0) |
| 19.89 km, `ignore_order_amount` 1 | No | **false** | `distance_not_serviceable` | true | 0 | null |
| 1.67 km, `ignore_order_amount` "1" + `order_value` "0" (strings) | Yes | true | null | true | 0 | 303 |

Findings:
- `ignore_order_amount` works today; numeric or string accepted.
- Endpoint works **without** `Authorization` header (current app sends none).
- **Contract gap:** on `minimum_order_not_met`, `matched_delivery_tier` is `null` → response does **not** carry the required minimum amount needed for the owner's required error message.

## 6. Code reality (read-only)

| File | Lines | Today |
|---|---|---|
| `frontend/src/pages/DeliveryAddress.jsx` | 299–331 | `checkDistance` sends `order_value: getTotalPrice()` (cart is empty at this step — page precedes menu, CTA "Confirm & Proceed to Menu") |
| `frontend/src/pages/DeliveryAddress.jsx` | 637–639, 810–818, 1030–1047 | Only `shipping_status` read; any `No` → "Delivery not available to this location" + disabled "Not Deliverable"; `delivery_area_available` / `delivery_unavailable_reason` ignored |
| `frontend/src/pages/DeliveryAddress.jsx` | 653–660 | cart-total re-check effect (BUG-2026-02-XX-001 R1) |
| `frontend/src/pages/DeliveryAddress.jsx` | 498 | `setDeliveryCharge(distanceResult?.shipping_charge || 0)` on continue |
| `frontend/src/pages/ReviewOrder.jsx` | 907–945 | debounced re-check on `subtotal / deliveryAddress / scannedOrderType`; acts **only** on `Yes` (sets charge); `No` and errors silently ignored → no blocking today |
| `frontend/src/pages/ReviewOrder.jsx` | 1135, 1291+ | `handlePlaceOrder` — no delivery-eligibility guard |
| Entry points | `LandingPage.jsx:453, 672`, `PasswordSetup.jsx:42` | navigate to `/:rid/delivery-address` |

## 7. Scope (proposed — Planning to confirm)

In scope:
- DeliveryAddress: distance-only call (`ignore_order_amount: 1`), reason-aware messaging.
- ReviewOrder: full call with cart value; block Place Order on `No`; min-order error message; loading/disabled state while checking.

Out of scope (unless owner adds): POS server-side enforcement, menu-page banner, backend proxy for auth.

## 8. Clarifications needed (⚠ block Planning)

| # | Question | Why |
|---|---|---|
| Q1 | ~~Will POS backend add the required minimum to the `minimum_order_not_met` response?~~ **RESOLVED 2026-12-19** — see §8.1 | — |
| Q2 | Review Order API failure / timeout → block or allow order? | Order-gating policy (R2: do not invent policy) |
| Q3 | Step 1 shows delivery charge, or only "Deliverable • distance • time"? | With amount ignored, charge may differ from final when tiers vary by amount at the same distance |
| Q4 | Will the endpoint start requiring the Bearer token? | If yes, call must move behind own backend (token cannot ship in FE bundle) |
| Q5 | Edit-order mode (adding items to existing delivery order): validate on new items only or combined total? | Determines `order_value` in edit mode |
| Q6 | Re-check at Place Order tap in addition to on-load/cart-change? (recommended) | Race between cart edit and debounced check |
| Q7 | Status of BUG-2026-02-XX-001 (SMOKE) — close as superseded-in-part, or keep open? | Registry hygiene |

### 8.1 Q1 resolution — `required_min_order_value` shipped by POS backend (2026-12-19)

Owner screenshot (Postman) + independent re-probe by Intake (preprod, restaurant 505, no auth header):

| Request | shipping_status | reason | amount_check_ignored | required_min_order_value | matched_delivery_tier |
|---|---|---|---|---|---|
| 1.67 km, `order_value` 0 | No | `minimum_order_not_met` | false | **100** | null |
| 1.67 km, `order_value` 50 | No | `minimum_order_not_met` | false | **100** | null |
| 1.67 km, `order_value` 150 | Yes | null | false | 100 | 303 |
| 1.67 km, `ignore_order_amount` 1 | Yes | null | true | 100 | 303 |
| 19.89 km, `order_value` 0 | No | `distance_not_serviceable` | false | **null** | null |

Contract (as observed):
- `required_min_order_value` is a number whenever a distance tier matches (any mode), `null` when out of range.
- Review Order message source: `required_min_order_value` (shortfall = `required_min_order_value − order_value`).
- Interim fallback (step-1 cached tier) no longer needed.
- Endpoint still works without `Authorization` header. Owner's curl included a Bearer token (masked, not stored); not required for this CR unless Q4 changes.

### 8.2 Owner decisions — Q2–Q7 (2026-12-19, owner: "go with recommendation")

| # | Decision (LOCKED) |
|---|---|
| Q2 | Review Order check fails / times out → **BLOCK** Place Order, show "Couldn't confirm delivery. Please retry." + **Retry** button. |
| Q3 | Address page shows **"Deliverable • <distance> • <time>"**; charge either omitted or labelled as estimate (e.g. "Delivery from ₹X"). **Final charge applied only on Review Order.** Exact copy to be fixed in Planning. |
| Q4 | Keep **direct FE call, no auth header** (works today). If POS later requires the token → route via own backend (already holds POS login). Token must never ship in FE bundle. |
| Q5 | Edit-order mode → minimum checked on **combined total** (existing order + new items). Planning must verify ReviewOrder total includes previous items in edit mode. |
| Q6 | **Yes** — Place Order disabled while a check is in flight; one final check on tap before submit. |
| Q7 | **Keep BUG-2026-02-XX-001 open**, linked; close after this CR passes QA + smoke with note "superseded in part by CR-2026-12-19-001". |

### 8.3 Scope lock (owner-approved)

In scope:
1. `DeliveryAddress.jsx` — distance-only call (`ignore_order_amount: 1`); reason-aware messages (`distance_not_serviceable` → not available; error → retry); Q3 display.
2. `ReviewOrder.jsx` — full call with actual order value (combined total in edit mode); block Place Order on `No` / error / in-flight; message "Minimum order ₹<required_min_order_value> for delivery to this address. Add ₹<shortfall> more."; Retry; final check on tap.

Out of scope: POS server-side enforcement on place-order; backend proxy (only if Q4 changes); menu-page min-order banner.

**Intake status: COMPLETE — all clarifications resolved. Next: Planning (Role 2).**
