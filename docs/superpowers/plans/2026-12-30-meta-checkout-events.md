# Meta Checkout Events Implementation Plan

**Goal:** tell Meta when a plan checkout starts and when it is paid, each counted once.
**Architecture:** one pure function turns a paid Stripe session into the Purchase; the success page (browser) and the webhook (server) both use it, so ID and amount match. Checkout responses carry `livemode`.
**Tech Stack:** Next.js, Stripe, Meta Pixel, Conversions API v26.0, Vitest.
**Spec:** docs/superpowers/specs/2026-12-30-meta-checkout-events-design.md

## Global Constraints
- Plans only; nothing for `livemode: false`; tracking never breaks checkout or the webhook.
- No commits: Aymen runs git himself.

## Review Focus
- Pixel loads after the page: Purchase waits, up to 10 s.
- Success page reloaded: one Purchase.
- Success link opened in another workspace: no Purchase.
- Free (100% off) checkout: no Purchase.
- Browser storage blocked: Purchase still sent.

### Task 1: server
Files: create `lib/meta/purchase.ts`; modify `core/services/stripe.service.ts`, `app/api/webhooks/stripe/route.ts`, `lib/meta/capi.ts`; tests in `tests/unit/meta-purchase.test.ts`, `tests/api/stripe-webhook.test.ts`, `tests/services/stripe.service.test.ts`.
Produces: `metaPurchaseFor(session, plan): MetaPurchase | null`; `changePlan` checkout result gains `livemode: boolean`; `syncCheckoutSession` gains `workspaceId` and `purchase`.
- [ ] Failing tests: live paid session gives ID, amount and currency; test-mode, unpaid and add-on sessions give null; webhook sends one Purchase per checkout, none for invoices.
- [ ] Implement; tests pass.

### Task 2: browser
Files: modify `lib/meta/pixel.ts`, subscription `page.tsx` and `subscription-client.tsx`, `components/landing/LandingPage.tsx`; test `tests/unit/meta-pixel.test.ts`.
Produces: `trackPurchase(purchase: MetaPurchase): () => void` (returns a cancel function).
- [ ] Failing tests: waits for the pixel; sends once per event ID; works with storage blocked.
- [ ] Implement; `InitiateCheckout` only when `action === "checkout" && url && livemode`.
- [ ] Run the tests, typecheck and lint.
