# IMPACT ANALYSIS — BUG-2026-11-26-001-P6
## APS Mask Lost on Two Navigation Paths: Edit-Order Placement + View Bill

**ID:** BUG-2026-11-26-001 (Phase 6)  
**Investigation source:** INV-2026-11-30-001/INVESTIGATION_REPORT.md  
**Date:** 2026-11-30  
**Role:** PLANNING (Role 2)  
**Risk:** HIGH (ReviewOrder.jsx is a designated hotspot file)  
**Stage:** Impact Analysis

---

## 1. What Was Already Built (Phases 1–5)

BUG-2026-11-26-001 is a registered P1 bug tracking APS price display across the whole app. Five phases have been implemented and partially QA'd:

| Phase | What it fixed | Status |
|---|---|---|
| P1 | CartBar APS mask | QA PASS |
| P2 | isAPS() helper, ReviewOrder display chain, apsItemFoodIds introduced | QA PASS |
| P3 | CustomizeItemModal header, apsItemUnitPrices threshold | QA PASS |
| P4 | LandingPage 2 navigate calls now pass apsItemFoodIds; RC-2 unit_price as mask source; RC-3 PreviousOrderItems APS check | QA PENDING |
| P5 | liveHasAPS derived from live poll (lifts when waiter adjusts); real cgst/sgst from POS total_gst_tax_amount; effBS selection fix | QA PENDING |

**Phase 6 (this plan)** addresses two gaps not covered by P4/P5.

---

## 2. The Two Gaps

### Gap 1 — ReviewOrder.jsx edit mode: apsPassFoodIds misses previousOrderItems APS

**When this triggers:** Customer places an APS item on HOLD (rate pending). Then adds a **regular item** in edit mode (via ReviewOrder). After placing the edit order, navigates to OrderSuccess.

**Why it fails (code trace):**

```
ReviewOrder.jsx:1296-1301
─────────────────────────
const apsPassFoodIds = cartItems           ← CART (new items) only
  .filter(ci => isAPS(ci.item))
  .map(...)

const apsPassCount = cartItems             ← CART only
  .filter(ci => isAPS(ci.item))
  .reduce(...)
```

In edit mode, the existing APS item is in `previousOrderItems` (CartContext), **not** in `cartItems`. The regular new item being added is not APS. So `apsPassFoodIds = []`, `apsPassCount = 0`.

All 4 navigate calls in ReviewOrder.jsx use this empty `apsPassFoodIds`:
- Line 1397 (Razorpay success)
- Line 1724 (COD success)
- Line 1906 (COD retry success)
- Line 1956 (error recovery with known order_id)

After navigating with `apsItemFoodIds: []`:

```
OrderSuccess.jsx:160-172
────────────────────────
apsSuccessFoodIds = new Set([])          ← empty

liveHasAPS = liveOrderItems.some(item =>
  apsSuccessFoodIds.has(item.foodId)     ← always false (empty set)
  && unitPrice <= 1.5
)
→ liveHasAPS = false
→ APS item shows ₹1.00 + "Preparing"
```

---

### Gap 2 — MenuItems.jsx View Bill button: no apsItemFoodIds passed

**When this triggers:** Customer is in Edit Mode on the menu page. Presses **"View Bill"** in the edit-mode banner. OrderSuccess opens.

**Why it fails:**

```
MenuItems.jsx:852-861
─────────────────────
navigate(`/${restaurantId}/order-success`, {
  state: {
    orderData: {
      orderId: editingOrderId
      // apsItemFoodIds: ABSENT
      // apsCount: ABSENT
    }
  }
})
```

This is the **only** navigate-to-OrderSuccess call in the entire codebase that passes no APS state. All other 6 call sites pass it.

`previousOrderItems` **is available** via `useCart()` in MenuItems but is not currently destructured. The fix is 3 lines (destructure + compute + pass).

---

## 3. Code Reality Check

### 3.1 All existing apsPassFoodIds call sites confirmed

| File | Line | Currently passes APS state? | Gap? |
|---|---|---|---|
| ReviewOrder.jsx | 1397 | Yes — from cartItems only | YES (edit mode misses prevItems) |
| ReviewOrder.jsx | 1724 | Yes — from cartItems only | YES (edit mode misses prevItems) |
| ReviewOrder.jsx | 1906 | Yes — from cartItems only | YES (edit mode misses prevItems) |
| ReviewOrder.jsx | 1956 | Yes — from cartItems only | YES (edit mode misses prevItems) |
| LandingPage.jsx | 338 | Yes — from orderDetails.previousItems (unitPrice<=1) | ✅ CORRECT |
| LandingPage.jsx | 712 | Yes — from orderDetails.previousItems (unitPrice<=1) | ✅ CORRECT |
| MenuItems.jsx | 852 | No — orderId only | YES (complete gap) |

### 3.2 apsItemUnitPrices for previousOrderItems

`apsItemUnitPrices` (the threshold-widener for variations/addons) is currently **dead code** in OrderSuccess.jsx — it is defined (line 175) but never referenced in any computed value. `liveHasAPS` uses hardcoded `<= 1.5` threshold. Therefore:
- Not required to populate `apsItemUnitPrices` from `previousOrderItems` for this plan.
- Noted as a future improvement if the dead code is ever activated.

### 3.3 apsSuccessFoodIds detection logic confirmed sound

`liveHasAPS` in Phase 5 is correct **given a populated `apsSuccessFoodIds`**. The check:
```js
apsSuccessFoodIds.has(String(item.foodId)) && parseFloat(item.unitPrice ?? item.price) <= 1.5
```
…will work correctly once the food IDs are present. No change to OrderSuccess.jsx needed.

### 3.4 PreviousOrderItems.jsx uses independent unitPrice<=1 check — unaffected

`PreviousOrderItems.jsx` line 102 and 164 use `unitPrice <= 1` directly (no `apsSuccessFoodIds` dependency). It is already self-contained and **does not need fixing**.

### 3.5 `previousOrderItems` availability in MenuItems

`CartContext.js` line 569: `previousOrderItems` is exported from `useCart()`. MenuItems.jsx line 283 currently destructures from `useCart()` but **does not include** `previousOrderItems`. It is immediately accessible with one addition to the destructure.

---

## 4. Affected Files and Blast Radius

### Files WILL change

| File | What changes | Lines affected | Risk |
|---|---|---|---|
| `frontend/src/pages/ReviewOrder.jsx` | Extend `apsPassFoodIds` + `apsPassCount` computation (1 block, ~6 lines) to merge APS items from `previousOrderItems` when in edit mode | ~1296–1304 (computation block only) | HIGH — hotspot file |
| `frontend/src/pages/MenuItems.jsx` | Add `previousOrderItems` to useCart destructure; compute viewBillApsIds; pass in navigate state | ~283 (destructure) + ~852 (navigate) | MEDIUM |

### Files WILL NOT change

| File | Reason |
|---|---|
| `frontend/src/pages/OrderSuccess.jsx` | Already reads `apsItemFoodIds` correctly from state. `liveHasAPS` logic is correct. No change needed. |
| `frontend/src/context/CartContext.js` | `previousOrderItems` already exported. No change needed. |
| `frontend/src/utils/apsUtils.js` | `isAPS()` works for menu/cart items. For previousOrderItems (no `aps` field), we use `unitPrice <= 1` directly (same pattern as LandingPage.jsx). |
| `frontend/src/api/transformers/orderTransformer.ts` | `unitPrice` already exposed correctly. No change needed. |
| `frontend/src/components/PreviousOrderItems/PreviousOrderItems.jsx` | Already uses independent `unitPrice <= 1`. Correct as-is. |
| `backend/server.py` | No backend change. |
| Any CSS files | No styling change. |
| POS API payload | Unchanged — ₹1 still sent for unconfirmed APS. |

---

## 5. Interaction Risk

| Component | Interaction check | Safe? |
|---|---|---|
| Non-edit-mode order placement | `isEditMode = false` → `previousOrderItems = []` → prevApsIds = [] → no change to behavior | ✅ |
| Edit-mode order with NO APS items in previousOrderItems | prevApsIds = [] → apsPassFoodIds same as before → no change | ✅ |
| Edit-mode order where BOTH cart AND previousItems have APS | Dedup by filter + Set in OrderSuccess (Set.has is dedup-safe) | ✅ |
| View Bill with no APS order | viewBillApsIds = [] → apsItemFoodIds = [] → OrderSuccess behavior same as before (no APS mask, correct) | ✅ |
| Restaurant 716 (hardcoded logic in ReviewOrder) | 716 guard logic is on a separate branch, computation block is BEFORE navigate calls → 716 guard unaffected | ✅ |
| Non-APS orders at other restaurants | apsPassFoodIds + prevApsIds = [] → no behavioral change | ✅ |

---

## 6. Data Flow Trace — Gap 1 Fix (Edit Mode)

**Before fix:**
```
ReviewOrder.jsx (edit mode)
  cartItems = [regular item]
  previousOrderItems = [APS item (unitPrice=1)]
  
  apsPassFoodIds = cartItems.filter(isAPS) → []   ← BUG
  
  navigate → apsItemFoodIds: []
  
OrderSuccess.jsx
  apsSuccessFoodIds = Set([])
  liveHasAPS = false                              ← BUG
  → APS item shows ₹1.00 + "Preparing"
```

**After fix:**
```
ReviewOrder.jsx (edit mode)
  cartItems = [regular item]
  previousOrderItems = [APS item (unitPrice=1)]
  
  cartApsIds = cartItems.filter(isAPS) → []
  prevApsIds = previousOrderItems.filter(pi => unitPrice<=1) → [food_id_of_aps]
  apsPassFoodIds = [...cartApsIds, ...prevApsIds] → [food_id_of_aps]  ← FIXED
  apsPassCount = 0 + 1 = 1                                             ← FIXED
  
  navigate → apsItemFoodIds: [food_id_of_aps], apsCount: 1
  
OrderSuccess.jsx
  apsSuccessFoodIds = Set([food_id_of_aps])
  liveHasAPS = liveItems.some(i => apsSuccessFoodIds.has(i.foodId) && unitPrice<=1.5)
             = true (APS item is in set, unitPrice=1)                   ← FIXED
  → APS item shows "APS" + "Preparing"
```

---

## 7. Data Flow Trace — Gap 2 Fix (View Bill)

**Before fix:**
```
MenuItems.jsx (edit mode)
  "View Bill" clicked
  navigate → { orderId: editingOrderId }   ← BUG: no apsItemFoodIds
  
OrderSuccess.jsx
  apsSuccessFoodIds = Set([])
  liveHasAPS = false                       ← BUG
  → APS items show ₹1.00
```

**After fix:**
```
MenuItems.jsx (edit mode)
  previousOrderItems = [APS item (unitPrice=1)]  ← from useCart()
  viewBillApsIds = previousOrderItems.filter(pi => unitPrice<=1).map(pi => pi.foodId)
                 = [food_id_of_aps]              ← FIXED
  navigate → { orderId, apsItemFoodIds: [food_id_of_aps], apsCount: 1 }

OrderSuccess.jsx
  apsSuccessFoodIds = Set([food_id_of_aps])
  liveHasAPS = true                             ← FIXED
  → APS items show "APS"
```

---

## 8. Owner Decisions Required

**None for the core fix.** The APS detection pattern (`unitPrice <= 1` for previousOrderItems) is already established in LandingPage.jsx (Phases 4 / RC-1) and in PreviousOrderItems.jsx (Phase 4 / RC-3). This plan applies the same pattern to two new call sites.

One observation (not blocking):
> `apsItemUnitPrices` from previousOrderItems is not being populated. This is acceptable because `apsItemUnitPrices` is currently dead code in OrderSuccess.jsx (line 175 defines it; no other line reads it). If it is activated in a future phase, a separate plan will be needed.

---

## 9. Verification Matrix

| ID | Scenario | Expected result | Surface |
|---|---|---|---|
| V-P6-01 | Edit mode: APS item on hold, add regular item, place order → OrderSuccess | APS item shows "APS", status shows "Preparing" | Per-item price |
| V-P6-02 | Edit mode: APS item on hold, add regular item, place order → Bill Summary | liveHasAPS=true → "APS" masking on totals | Bill Summary |
| V-P6-03 | Edit mode: View Bill clicked from menu page → OrderSuccess | APS items show "APS" (not ₹1.00) | Per-item price |
| V-P6-04 | Edit mode: View Bill, then waiter adjusts APS → poll updates | liveHasAPS lifts → real price shows | Live poll |
| V-P6-05 | Non-edit-mode order (no previousOrderItems) | Behavior identical to current (no regression) | All |
| V-P6-06 | Edit mode, NO APS items in previous order → View Bill | viewBillApsIds = [] → no APS mask (correct) | All |
| V-P6-07 | Restaurant 716 — place order (edit or new) | No change — 716 guard unaffected | Regression |
| V-P6-08 | View Bill URL: /69?tableId=9239&tableName=a1&type=room&orderType=dinein&foodFor=Normal → order #000102 | APS items in that order show "APS" | Live test |

---

## 10. Implementation Plan (outline — awaiting owner approval)

### Edit 1 — `ReviewOrder.jsx` (1 block change, ~6 lines added)

**Location:** Lines 1296–1317 (the `apsPassFoodIds / apsPassCount / apsItemUnitPrices` computation block)

**Change:** After computing `apsPassFoodIds` and `apsPassCount` from `cartItems`, add a merge step for `previousOrderItems` APS items:

```js
// --- existing (do not change) ---
const apsPassFoodIds = cartItems
  .filter(ci => isAPS(ci.item))
  .map(ci => String(ci.item?.id || ci.item?.food_id || ''))
  .filter(Boolean);
const apsPassCount = cartItems
  .filter(ci => isAPS(ci.item))
  .reduce((s, ci) => s + (ci.quantity || 1), 0);

// --- ADD (BUG-2026-11-26-001-P6) ---
// In edit mode, also include APS items from previousOrderItems.
// These have aps field absent; use unitPrice<=1 (same as LandingPage RC-1 pattern).
const prevApsIds = isEditMode
  ? (previousOrderItems || [])
      .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
      .map(pi => String(pi.foodId))
      .filter(Boolean)
  : [];
const prevApsCount = isEditMode
  ? (previousOrderItems || [])
      .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
      .reduce((s, pi) => s + (pi.quantity || 1), 0)
  : 0;
const finalApsPassFoodIds = [...apsPassFoodIds, ...prevApsIds].filter(Boolean);
const finalApsPassCount   = apsPassCount + prevApsCount;
// --- END ADD ---
```

Then replace `apsPassFoodIds` → `finalApsPassFoodIds` and `apsPassCount` → `finalApsPassCount` in all 4 navigate calls (lines 1397, 1724, 1906, 1956).

**Lines that change:** Computation block + 4 navigate call sites (8 string substitutions).

---

### Edit 2 — `MenuItems.jsx` (3-line change)

**Edit 2a** — Add `previousOrderItems` to useCart destructure (line ~283):

```js
// Before
const { addToCart, updateQuantity, getTotalQuantityForItem, cartItems,
        isEditMode, editingOrderId, clearCart, removeFromCart } = useCart();

// After
const { addToCart, updateQuantity, getTotalQuantityForItem, cartItems,
        isEditMode, editingOrderId, clearCart, removeFromCart,
        previousOrderItems } = useCart(); // BUG-2026-11-26-001-P6
```

**Edit 2b** — Replace View Bill navigate click handler (lines ~852–861):

```js
// Before
onClick={() => navigate(`/${restaurantId}/order-success`, {
  state: {
    orderData: {
      orderId: editingOrderId
    }
  }
})}

// After — BUG-2026-11-26-001-P6: pass APS state so OrderSuccess can mask ₹1 items
onClick={() => {
  const viewBillApsIds = (previousOrderItems || [])
    .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
    .map(pi => String(pi.foodId))
    .filter(Boolean);
  const viewBillApsCount = (previousOrderItems || [])
    .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
    .reduce((s, pi) => s + (pi.quantity || 1), 0);
  navigate(`/${restaurantId}/order-success`, {
    state: {
      orderData: {
        orderId: editingOrderId,
        apsItemFoodIds: viewBillApsIds,
        apsCount: viewBillApsCount,
      }
    }
  });
}}
```

---

## 11. Files WILL change / WILL NOT change (declaration)

### WILL change
- `frontend/src/pages/ReviewOrder.jsx` — computation block + 4 navigate call sites
- `frontend/src/pages/MenuItems.jsx` — useCart destructure + View Bill click handler

### WILL NOT change
- `frontend/src/pages/OrderSuccess.jsx`
- `frontend/src/context/CartContext.js`
- `frontend/src/utils/apsUtils.js`
- `frontend/src/api/transformers/orderTransformer.ts`
- `frontend/src/types/api/order.types.ts`
- `frontend/src/types/models/order.types.ts`
- `frontend/src/components/PreviousOrderItems/PreviousOrderItems.jsx`
- `backend/server.py`
- Any CSS / styling files
- Any API payload fields

---

## 12. Conflicts

None detected. No other active CR (open or QA-pending) touches `ReviewOrder.jsx` or `MenuItems.jsx` for APS-related changes. `BUG-2026-11-26-001` Phases 4/5 are QA-pending but their edits are in `LandingPage.jsx`, `orderTransformer.ts`, and `OrderSuccess.jsx` — no overlap.

---

```
Planning complete: BUG-2026-11-26-001-P6
Stage: Impact Analysis + Implementation Plan (outline)
Code reality: FULL — all edit locations confirmed, all unknowns resolved
Risk: HIGH (ReviewOrder.jsx hotspot) — full gate flow required
Files WILL change: ReviewOrder.jsx, MenuItems.jsx
Files WILL NOT touch: OrderSuccess.jsx, CartContext.js, apsUtils.js,
                       orderTransformer.ts, PreviousOrderItems.jsx, server.py
Owner decisions: none required for core fix
Docs: memory/change_requests/BUG-2026-11-26-001-aps-price-shows-cart-review-success/IMPACT_ANALYSIS_P6.md
Next: OWNER APPROVAL REQUIRED before implementation (HIGH risk — hotspot file)
```
