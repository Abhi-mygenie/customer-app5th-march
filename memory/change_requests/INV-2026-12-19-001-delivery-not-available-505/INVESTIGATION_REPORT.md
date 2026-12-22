# INVESTIGATION_REPORT — INV-2026-12-19-001

**Title:** Restaurant 505 — "Delivery not available to this location (1.67 km)" for an in-range address
**Date:** 2026-12-19 · **Role:** 6 (Investigation, no code) · **Steps:** 6/10

## Root cause (HIGH confidence)
1. DeliveryAddress page runs before the menu, so `order_value = getTotalPrice()` is always 0.
2. Tier 0–5 km has `min_order_value 100` → API returns `shipping_status: No`, `delivery_unavailable_reason: minimum_order_not_met`, `delivery_area_available: true`.
3. FE (`DeliveryAddress.jsx` 637–639, 812) reads only `shipping_status` → shows a min-order block as an out-of-area block and disables Continue.

Anomaly: 6.56 km (tier min 0, ₹75) is deliverable while 1.67 km is not.

Classification: FE + CONFIG interaction. Evidence: owner screenshots; live probe table in
`CR-2026-12-19-001-two-stage-delivery-validation/INTAKE_DOC.md` §5.

Side finding: `ReviewOrder.jsx` 907–945 ignores `No` → min order not enforced at checkout.

Recommendation: Planning → led to CR-2026-12-19-001.
