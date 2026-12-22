# INV-2026-12-22-001 — View Cart crashes: "can't access lexical declaration 'roundedTotal' before initialization"

Restaurant: 510 (Mygenie Dev). Route: /510/review-order. Env: preview (CRA dev build).

## Root cause (HIGH confidence)
`frontend/src/pages/ReviewOrder.jsx`
- Line 561: `const showPaymentSelector = onlinePaymentEnabled && codEnabled && roundedTotal > 0;` (runs during render of `ReviewOrder`, line 127)
- Line 839: `const roundedTotal = isRoundingEnabled ? Math.ceil(totalToPay) : totalToPay;` (declared ~280 lines later in the same function)

`roundedTotal` is read in the temporal dead zone, so the component throws on first render, before any data conditions matter.
Introduced in the original commit c6026ea (BUG-2026-10-25-001 zero-amount guard). `showPaymentSelector` is used only at line 2501.

## Why it appears only in the preview
The dev bundle keeps native `const` semantics, so it throws. A minified production build typically transpiles to `var`, so `roundedTotal` is `undefined`, `undefined > 0` is false, and the page renders with the payment selector wrongly hidden (silent bug).

## Classification: FE. Recommendation: Bug Fix role.
Move the `showPaymentSelector` declaration below line 840 (after `roundedTotal`), or derive it from `totalToPay` (line 836). No backend/data/config involvement (/api/config/510 returns 200).
