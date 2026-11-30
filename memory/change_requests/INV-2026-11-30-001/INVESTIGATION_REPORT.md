# INV-2026-11-30-001 — Investigation Report
## APS Items: Price Mask Lost in Two Navigation Paths

**Date:** 2026-11-30  
**Role:** INVESTIGATION  
**Risk:** HIGH (financial display, customer-facing price)  
**Classification:** FE (Frontend-only)  
**Confidence:** HIGH  
**Steps used:** 10/10

---

## Session Start

```
Project: MyGenie Customer App
Role selected: INVESTIGATION
Reason: Root cause unknown — two distinct APS mask failures reported
Risk level: HIGH
Docs read: MYGENIE_CUSTOMER_APP_AGENT_SYSTEM_PROMPT_ALPHA_v0_1.md,
           ReviewOrder.jsx, MenuItems.jsx, OrderSuccess.jsx,
           PreviousOrderItems.jsx, CartContext.js, LandingPage.jsx,
           apsUtils.js, orderTransformer.ts, order.types.ts
Blocked by unknowns: none
Next action: Present root cause + recommendation
```

---

## Two Bugs Investigated

| # | Report | Reference |
|---|--------|-----------|
| 1 | APS held item shows "Preparing ₹1" after regular item added & accepted | Edit order placement path |
| 2 | APS marking disappears when View Bill pressed from Edit Mode banner | MenuItems.jsx View Bill path |

---

## Background: How APS Masking Works

APS (As Per Size) = items whose price is confirmed by the waiter after serving, not at order time.

The POS API returns `unit_price = "1"` for unconfirmed APS items (placeholder price).

**OrderSuccess.jsx** masks APS items using TWO pieces of information passed via React Router navigate state:

| State key | Purpose |
|-----------|---------|
| `apsItemFoodIds` | Array of food IDs that are APS items in this order |
| `apsCount` | Total APS quantity count |

```js
// OrderSuccess.jsx lines 160–172
const apsSuccessFoodIds = new Set(
  (orderData?.apsItemFoodIds || []).map(String)   // ← key dependency
);
const liveHasAPS = liveOrderItems.length > 0
  ? liveOrderItems.some(item =>
      apsSuccessFoodIds.has(String(item.foodId)) && // ← fails if set is empty
      parseFloat(item.unitPrice ?? item.price) <= 1.5)
  : hasSuccessAPS;
```

If `apsItemFoodIds` is not passed → `apsSuccessFoodIds` is an empty Set → `liveHasAPS = false` → all items show raw ₹1.00 price instead of "APS".

**LandingPage.jsx correctly derives these values** from `orderDetails.previousItems` using `unitPrice <= 1` as the APS signal (lines 331–345, 705–719). This is the reference pattern.

---

## BUG 1 — APS Shows "Preparing ₹1" After Edit Order

### Symptom
- APS item placed on hold (rate pending)
- User adds a Regular item → goes to ReviewOrder → places edit order
- OrderSuccess shows the APS item as "Preparing" at ₹1.00 instead of "APS"

### Root Cause

**File:** `frontend/src/pages/ReviewOrder.jsx` lines 1296–1304

```js
// BUG-2026-11-26-001-P2: APS capture — use isAPS helper (before clearCart())
const apsPassFoodIds = cartItems           // ← ONLY checks the CART (new items)
  .filter(ci => isAPS(ci.item))
  .map(ci => String(ci.item?.id || ci.item?.food_id || ''))
  .filter(Boolean);
const apsPassCount = cartItems             // ← same — CART only
  .filter(ci => isAPS(ci.item))
  .reduce((s, ci) => s + (ci.quantity || 1), 0);
```

**What's missing:** In edit mode, `cartItems` contains only the **new items being added** (the regular item). The existing APS item lives in `previousOrderItems` — which is never inspected for APS.

**Data flow:**
1. APS item is in `previousOrderItems` (from CartContext) — NOT in `cartItems`
2. `apsPassFoodIds = []` (empty — no APS in cart)
3. Navigate to OrderSuccess with `apsItemFoodIds: []`
4. `apsSuccessFoodIds` = empty Set
5. `liveHasAPS = false` even though APS item has `unitPrice=1` in polling
6. Item shows ₹1.00 + "Preparing"

### Why the POS status changes

When the waiter accepts the regular item on the POS:
- The POS changes `food_status` for items in the order to `1` (preparing)
- This correctly reflects that the kitchen is working on the order
- But the APS item's `unit_price` remains `1` until the waiter explicitly sets the final price
- The OrderSuccess page detects `food_status=1` → shows "Preparing" badge ✓
- But APS mask is gone → shows ₹1.00 instead of "APS" ✗

### Evidence
- `ReviewOrder.jsx:1296` — `apsPassFoodIds` reads only `cartItems`
- `CartContext.js:123` — `previousOrderItems = editOrder?.previousItems || []` (separate from cart)
- `LandingPage.jsx:331` — correct pattern: reads `orderDetails.previousItems` for APS detection

### Fix Direction
In `ReviewOrder.jsx`, before the navigate calls, extend `apsPassFoodIds` to include APS items from `previousOrderItems` when in edit mode:

```js
// Add after existing apsPassFoodIds computation:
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
const finalApsPassCount = apsPassCount + prevApsCount;
// Replace apsPassFoodIds → finalApsPassFoodIds and apsPassCount → finalApsPassCount
// in all 4 navigate() calls (lines 1397, 1724, 1906, 1956)
```

---

## BUG 2 — View Bill Button Drops APS Marking

### Symptom
- In Edit Mode, the banner shows "Adding items to Order #XXXXXX | View Bill | Clear New Items"
- User clicks **View Bill**
- OrderSuccess loads but all APS items show ₹1.00 instead of "APS"
- Specific test case: order #000102 at `/69?tableId=9239&tableName=a1&type=room&orderType=dinein&foodFor=Normal`

### Root Cause

**File:** `frontend/src/pages/MenuItems.jsx` lines 852–861

```js
onClick={() => navigate(`/${restaurantId}/order-success`, {
  state: {
    orderData: {
      orderId: editingOrderId
      // ← apsItemFoodIds: NOT PASSED
      // ← apsCount: NOT PASSED
    }
  }
})}
```

This is the ONLY navigate-to-OrderSuccess call in the entire codebase that does not pass `apsItemFoodIds` or `apsCount`. All other call sites (ReviewOrder.jsx ×4, LandingPage.jsx ×2) pass these values.

The data is **available** — `previousOrderItems` is exposed by `useCart()` in MenuItems — but it is never computed for APS or included in the navigate state.

**Current MenuItems.jsx destructure (line 283):**
```js
const { addToCart, updateQuantity, getTotalQuantityForItem, cartItems,
        isEditMode, editingOrderId, clearCart, removeFromCart } = useCart();
// ← previousOrderItems NOT destructured
```

### Evidence
- `MenuItems.jsx:852` — navigate passes only `orderId`
- `CartContext.js:569` — `previousOrderItems` is exported from useCart
- `OrderSuccess.jsx:160–163` — `apsSuccessFoodIds` empty → `liveHasAPS = false`
- All other navigate call sites pass `apsItemFoodIds` (confirmed in ReviewOrder.jsx and LandingPage.jsx)

### Fix Direction
In `MenuItems.jsx`:

```js
// 1. Add previousOrderItems to useCart destructure
const { ..., previousOrderItems } = useCart();

// 2. Compute APS IDs before navigate
const viewBillApsIds = (previousOrderItems || [])
  .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
  .map(pi => String(pi.foodId))
  .filter(Boolean);
const viewBillApsCount = (previousOrderItems || [])
  .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
  .reduce((s, pi) => s + (pi.quantity || 1), 0);

// 3. Pass in navigate state
navigate(`/${restaurantId}/order-success`, {
  state: {
    orderData: {
      orderId: editingOrderId,
      apsItemFoodIds: viewBillApsIds,
      apsCount: viewBillApsCount,
    }
  }
})
```

---

## Shared Root Pattern

Both bugs share the same root design constraint: `apsItemFoodIds` in navigate state is the **sole** mechanism for APS price masking in OrderSuccess. The system cannot self-heal from live poll data because:

1. `ApiFoodDetails` type does NOT include `aps` field (order.types.ts:74–87) — transformer strips it
2. `transformOrderItem` does not preserve `aps` from `food_details` — no `isAPS` on transformed items
3. `liveHasAPS` check requires BOTH `apsSuccessFoodIds.has()` AND `unitPrice <= 1.5` — empty set kills it

**LandingPage.jsx** avoids both bugs because it derives APS IDs fresh from the fetched `orderDetails.previousItems` using `unitPrice <= 1` before every navigate. Neither ReviewOrder.jsx (edit mode path) nor MenuItems.jsx (View Bill path) do this.

---

## Impact

| Bug | Who is affected | Frequency | Financial impact |
|-----|----------------|-----------|-----------------|
| BUG 1 | Customer adds regular item to order that has APS items on hold | Every edit-order on a table with APS | Display only — shows ₹1.00 for APS, not actual wrong charge; but causes confusion and potential disputes |
| BUG 2 | Customer presses View Bill while in edit mode | Any table with APS items + edit mode | Same — display confusion |

Both are **display bugs** (the actual POS charge is set by the waiter, not by the frontend price). However they erode customer trust and could cause disputes about pricing.

---

## Files That Must Change (Fix)

| File | Change | Risk |
|------|--------|------|
| `frontend/src/pages/ReviewOrder.jsx` | Extend `apsPassFoodIds`/`apsPassCount` to include `previousOrderItems` APS when in edit mode | HIGH — hotspot file |
| `frontend/src/pages/MenuItems.jsx` | Add `previousOrderItems` to useCart, compute APS IDs, pass in View Bill navigate | MEDIUM |

**Files that WILL NOT change:** OrderSuccess.jsx, CartContext.js, apsUtils.js, orderTransformer.ts, server.py

---

## Recommendation

**Next role:** PLANNING → OWNER APPROVAL → IMPLEMENTATION  
**Risk:** HIGH (ReviewOrder.jsx is a hotspot file — requires full gate flow)  
**Owner approval required before coding.** No Fast Lane.

---

```
Investigation complete: INV-2026-11-30-001
Root cause: Navigate state gap — apsItemFoodIds not populated on 2 paths
Classification: FE
Confidence: HIGH
Steps used: 10/10
Evidence: This report + code references in ReviewOrder.jsx:1296, MenuItems.jsx:852
Recommendation: Planning → Owner Approval → Implementation
Report: /app/memory/change_requests/INV-2026-11-30-001/INVESTIGATION_REPORT.md
```
