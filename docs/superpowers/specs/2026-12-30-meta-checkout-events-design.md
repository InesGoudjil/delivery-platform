# Meta checkout events (30 Dec 2026)

Status: approved by Aymen in conversation, 30 Dec 2026.

**Why:** judge Meta ads on paying customers, not only waitlist sign-ups. (Our reading; he accepted it.)

## Approaches
1. **`InitiateCheckout` + `Purchase` from the browser, with a matching server Purchase (picked).** Works before the access token exists; one shared ID stops double counting.
2. `Lead` at checkout: rejected, it mixes buyers with waitlist sign-ups.
3. Server only: rejected, nothing is sent until `META_ACCESS_TOKEN` is set, and the ad click is harder to match.

## Behaviour
- **InitiateCheckout:** from the subscription page and the landing page, with plan and price, only when a Stripe Checkout page is about to open. Not on plan switches, confirmations or errors.
- **Purchase (browser):** on return from Stripe, only after the server has confirmed with Stripe that the session is paid, with Stripe's amount and currency. Once per checkout, including reloads.
- **Purchase (server):** from `checkout.session.completed`, same event ID as the browser.
- **Invoices and renewals:** no Meta Purchase. PostHog is unchanged.
- **Test mode:** neither event is sent for a Stripe test-mode session (`livemode: false`).
- **Scope:** plans only, monthly and yearly. No storage add-on or Silo.
- The Conversions API moves off the expired Graph v18.0.

## Non-goals
Waitlist Lead, cookie banner, `_fbp`/`_fbc` forwarding, PostHog changes, refunds.

## Builder's calls
- The pixel may not have loaded when the buyer lands back on our page, so Purchase waits for it.
- Sent purchases are remembered in the browser by event ID.
- A tracking failure never affects checkout or the webhook.
