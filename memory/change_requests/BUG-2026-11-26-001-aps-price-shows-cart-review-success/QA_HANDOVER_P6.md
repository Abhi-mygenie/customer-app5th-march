# QA HANDOVER — BUG-2026-11-26-001-P6

**ID:** BUG-2026-11-26-001-P6  
**Title:** APS mask lost on two navigation paths: edit-order placement + View Bill  
**Status:** QA  
**Implemented:** 2026-11-30  
**Risk:** HIGH (ReviewOrder.jsx hotspot) — display-only, zero payload/cart-math change  
**Build:** PASS (yarn build, 0 errors, 0 warnings added)

---

## What Changed

| Edit | File | What |
|---|---|---|
| E-1 (1 block + 4 nav sites) | `frontend/src/pages/ReviewOrder.jsx` | Added `prevApsIds` / `prevApsCount` from `previousOrderItems` where `unitPrice <= 1`; merged into `finalApsPassFoodIds` / `finalApsPassCount`; all 4 navigate-to-OrderSuccess calls now use the final values |
| E-2a | `frontend/src/pages/MenuItems.jsx` | Added `previousOrderItems` to `useCart()` destructure |
| E-2b | `frontend/src/pages/MenuItems.jsx` | "View Bill" click handler now computes `viewBillApsIds` / `viewBillApsCount` from `previousOrderItems` and passes them in navigate state |

**Code marker:** `BUG-2026-11-26-001-P6` in all changed lines.

**What did NOT change:** OrderSuccess.jsx · CartContext.js · apsUtils.js · orderTransformer.ts · PreviousOrderItems.jsx · server.py · any CSS · any API payload · POS ₹1 placeholder.

---

## Test Restaurant

| Restaurant | ID | APS items to use |
|---|---|---|
| The Goan Kitchen | 69 | "melo fish" (aps=yes, unit_price=1 until waiter adjusts), "check in" |

**URL base:** `/69?tableId=9239&tableName=a1&type=room&orderType=dinein&foodFor=Normal`  
**Known order with APS:** #000102

---

## Test Cases

### Gap 1 — Edit mode: APS on hold + regular item added

| ID | Steps | Expected | Surface |
|---|---|---|---|
| V-P6-01 | Restaurant 69 → place order with APS item (e.g. "melo fish") → waiter places it **on hold** | OrderSuccess opens; APS item shows "APS" (not ₹1.00); status shows "Yet to be confirmed" | Per-item price |
| V-P6-02 | While on OrderSuccess, tap **Edit Order** → menu opens in edit mode | Edit-mode banner appears: "Adding items to Order #XXXXX" | Edit-mode banner |
| V-P6-03 | From edit mode, add a regular item (non-APS, e.g. "moo duudh") → go to ReviewOrder → place order | After placing edit order, navigate to OrderSuccess. **APS item still shows "APS"** (not ₹1.00). Regular item shows ₹100.00. | Per-item price |
| V-P6-04 | Same scenario — Bill Summary section | liveHasAPS=true → totals show "+ APS" masking | Bill Summary |
| V-P6-05 | Same scenario — waiter now adjusts APS price in POS (e.g. sets melo fish = ₹89) → wait ≤30s poll | APS mask lifts: per-item shows ₹89.00. Bill Summary shows real totals. | Per-item + Bill Summary |

### Gap 2 — View Bill button drops APS marking

| ID | Steps | Expected | Surface |
|---|---|---|---|
| V-P6-06 | Restaurant 69, table with existing order that has APS item → land on edit mode banner | Banner visible: "Adding items to Order #000102 \| View Bill \| Clear New Items" | Edit-mode banner |
| V-P6-07 | Click **View Bill** | OrderSuccess opens. **APS items show "APS"** (not ₹1.00). Status shows correctly. | Per-item price |
| V-P6-08 | View Bill → Bill Summary section | liveHasAPS=true → totals masked with "+ APS" | Bill Summary |
| V-P6-09 | View Bill → waiter adjusts APS → poll update | APS mask lifts. Real prices and GST rows appear. | Live poll |

### Regression

| ID | Scenario | Expected |
|---|---|---|
| R-01 | Non-edit-mode order (no previousOrderItems) | `prevApsIds = []` → `finalApsPassFoodIds` = same as old `apsPassFoodIds`. No behavioral change. |
| R-02 | Edit-mode order with NO APS items in previous or cart | `finalApsPassFoodIds = []` → no APS mask (correct — none needed). |
| R-03 | Edit-mode order where BOTH cart AND previousItems have APS | Both merged into `finalApsPassFoodIds`. OrderSuccess masks all APS correctly. |
| R-04 | View Bill with no APS items in previous order | `viewBillApsIds = []` → `apsItemFoodIds: []` → OrderSuccess no mask (correct). |
| R-05 | POS payload during place order | `order_amount` unchanged — still ₹1 for unconfirmed APS. No payload change. |
| R-06 | CartBar APS display | Unchanged — reads from `cartItems` only. |
| R-07 | ReviewOrder price breakdown | `hasCartAPS` checks cart only → unchanged for edit mode (intentional — user sees new items only in ReviewOrder; prevItems have their own section). |
| R-08 | Restaurant 716 order placement | 716 guard on separate branch; computation block before the branch. No change. |

---

## Known Limitation

V-P6-03, V-P6-05, V-P6-07, V-P6-09 require a live order with APS items on restaurant 69 in preprod, plus a waiter adjusting the price in the POS. Cannot be fully automated without live preprod session.

V-P6-01, V-P6-06, R-01 through R-08 can be verified in the preview environment by navigating to the correct URL and observing the UI state.

---

## Exit Gate Checklist

```
1. Registry updated: PENDING (index.yml to be updated below)
2. Issue tracker updated: PENDING
3. File ownership updated: N/A (no new files)
4. Code markers added: YES (BUG-2026-11-26-001-P6 in all changed lines)
5. Build/compile: PASS (yarn build, 0 errors)
6. Self-test: Edit 1 — all 4 navigate sites confirmed. Edit 2 — destructure + handler confirmed.
7. QA handover written: THIS FILE
```
