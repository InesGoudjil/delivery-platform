import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import Stripe from 'stripe';
import { createAdminClient } from '@/lib/supabase/server';
import { createCoreServices } from '@/core/container';
import { addonName } from '@/core/services/stripe.service';
import { sendServerEvent } from '@/lib/meta';
import { capturePurchase, flushServerEvents } from '@/lib/posthog';
import { configuredAppOrigin } from '@/lib/app-origin';
import { createScopedLogger } from '@/lib/logger';
import { withApiContext, flushObservability } from '@/lib/observability/request-context';
import * as Sentry from '@sentry/nextjs';

const log = createScopedLogger({ route: 'api/webhooks/stripe' });

export async function POST(req: Request) {
  return withApiContext(
    req,
    { name: 'POST /api/webhooks/stripe', op: 'webhook.stripe', route: 'api/webhooks/stripe' },
    async () => {
      const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

      if (!webhookSecret) {
        return NextResponse.json({ error: 'Stripe webhook secret configuration is missing' }, { status: 500 });
      }

      const signature = req.headers.get('stripe-signature');
      if (!signature) {
        return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 });
      }

      const body = await req.text();
      const { services } = createCoreServices(createAdminClient());

      let event: Stripe.Event;
      try {
        event = services.stripe.constructWebhookEvent(body, signature, webhookSecret);
      } catch (err: any) {
        log.error({ err }, 'Stripe webhook signature verification failed');
        await flushObservability();
        return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 400 });
      }

      Sentry.getActiveSpan()?.setAttribute('stripe.event_type', event.type);
      Sentry.getActiveSpan()?.setAttribute('stripe.event_id', event.id);

      try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const result = await services.stripe.applyCompletedCheckout(session, services.subscription);
        log.info(
          { sessionId: session.id, workspaceId: result.workspaceId, reason: result.reason },
          result.applied ? 'Applied completed checkout' : 'Completed checkout left the plan unchanged'
        );

        if (result.applied && result.workspaceId && result.plan) {
          const workspaceId = result.workspaceId;
          const targetPlan = result.plan;
          const stripeSubId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;

          // Fire server-side Purchase to Meta CAPI. Stripe is the
          // single source of truth for amount and currency here.
          const purchaseEmail =
            (session as any).customer_details?.email ||
            session.metadata?.email ||
            undefined;
          const chargedCents =
            typeof session.amount_total === 'number' ? session.amount_total : targetPlan.priceCents;
          const purchaseValue = chargedCents / 100;
          const purchaseCurrency = (session.currency || targetPlan.currency).toUpperCase();

          await sendServerEvent({
            eventName: 'Purchase',
            eventId: `pur_${stripeSubId}_co`,
            actionSource: 'system_generated',
            userData: purchaseEmail ? { email: purchaseEmail } : {},
            customData: {
              content_name: targetPlan.name,
              content_category: 'subscription',
              content_type: 'subscription',
              value: purchaseValue,
              currency: purchaseCurrency,
            },
          });

          // PostHog: same Purchase but with a stable workspace group
          // so the workspace's analytics roll up correctly.
          capturePurchase({
            email: purchaseEmail,
            workspaceId,
            planName: targetPlan.name,
            value: purchaseValue,
            currency: purchaseCurrency,
            source: 'checkout',
          });
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        // Only the workspace's current subscription moves its plan, read as Stripe has it now.
        const stripeSub = event.data.object as Stripe.Subscription;
        const result = await services.stripe.applySubscriptionUpdate(stripeSub, services.subscription);
        log.info(
          { eventType: event.type, stripeSubId: stripeSub.id, applied: result.applied, workspaceId: result.workspaceId, reason: result.reason },
          result.applied ? 'Updated subscription for workspace' : 'Subscription event left the plan unchanged'
        );
        await services.billing?.afterSubscriptionEvent(result, configuredAppOrigin(), event.id);
        break;
      }

      case 'customer.subscription.deleted': {
        // A replaced subscription or the storage add-on ending must not cancel the plan.
        const stripeSub = event.data.object as Stripe.Subscription;
        const result = await services.stripe.applySubscriptionDeleted(stripeSub, services.subscription);
        log.info(
          { stripeSubId: stripeSub.id, ...result },
          result.applied ? 'Canceled subscription for workspace' : 'Subscription deletion left the plan unchanged'
        );
        break;
      }

      case 'invoice.payment_succeeded': {
        const invoiceObj = event.data.object as Stripe.Invoice;
        const customerId = invoiceObj.customer as string;
        // Older API versions name the subscription directly, newer ones under `parent`.
        const invoiceSub = (invoiceObj as any).subscription ?? (invoiceObj as any).parent?.subscription_details?.subscription;
        const stripeSubId: string | undefined = typeof invoiceSub === 'string' ? invoiceSub : invoiceSub?.id;
        const amountCents = invoiceObj.amount_paid;
        const currency = invoiceObj.currency;
        const pdfUrl = invoiceObj.invoice_pdf;
        const hostedUrl = invoiceObj.hosted_invoice_url;
        const stripeInvoiceId = invoiceObj.id;

        let matchingSub =
          (stripeSubId && typeof services.subscription.findByProviderSubId === 'function'
            ? await services.subscription.findByProviderSubId(stripeSubId)
            : null) ??
          (customerId && typeof services.subscription.findByProviderCustId === 'function'
            ? await services.subscription.findByProviderCustId(customerId)
            : null);

        if (
          !matchingSub &&
          typeof services.subscription.findByProviderSubId !== 'function' &&
          typeof services.subscription.findByProviderCustId !== 'function' &&
          typeof services.subscription.listAllSubscriptions === 'function'
        ) {
          const allSubs = await services.subscription.listAllSubscriptions();
          matchingSub =
            allSubs.find(
              (s) => (customerId && s.paymentProviderCustId === customerId) || (stripeSubId && s.paymentProviderSubId === stripeSubId)
            ) ?? null;
        }

        let targetWorkspaceId = matchingSub?.workspaceId;
        let planId = matchingSub?.planId;

        // Fallback: If DB subscription record isn't updated yet, fetch Stripe subscription metadata
        if (!targetWorkspaceId && stripeSubId) {
          try {
            const stripeSub = await services.stripe.retrieveSubscription(stripeSubId);
            targetWorkspaceId = stripeSub.metadata?.workspace_id;
            planId = stripeSub.metadata?.plan_id;
          } catch (e) {
            log.error({ err: e, stripeSubId }, 'Failed to retrieve subscription metadata for invoice');
          }
        }

        if (targetWorkspaceId) {
          const currentPlan = planId ? await services.subscription.getPlanById(planId) : null;
          const isPlanInvoice = !stripeSubId || stripeSubId === matchingSub?.paymentProviderSubId || !matchingSub;
          // Add-ons are paid by the same customer: they mustn't be reported under the plan's name.
          const subscriptionDetails = (invoiceObj as any).parent?.subscription_details ?? (invoiceObj as any).subscription_details;
          let metadata: Stripe.Metadata | null = subscriptionDetails?.metadata ?? null;
          if (stripeSubId && stripeSubId !== matchingSub?.paymentProviderSubId && !metadata?.type) {
            metadata = await services.stripe
              .retrieveSubscription(stripeSubId)
              .then((sub) => sub.metadata)
              .catch((err) => {
                log.warn({ err, stripeSubId }, "Couldn't read what an invoice is for");
                return metadata;
              });
          }
          const addon = addonName(metadata);
          const paidFor = addon ?? (isPlanInvoice ? currentPlan?.name : undefined) ?? 'subscription';
          const firstTime = await services.stripe.oncePerInvoice(stripeInvoiceId!, targetWorkspaceId, async () => {
            await services.subscription.recordInvoice({
              workspaceId: targetWorkspaceId,
              stripeInvoiceId,
              stripeCustomerId: customerId,
              amountCents,
              currency: (currency || 'USD').toUpperCase(),
              description: addon
                ? `${addon} Payment`
                : currentPlan && isPlanInvoice ? `${currentPlan.name} Plan Payment` : 'Subscription Payment',
              hostedInvoiceUrl: hostedUrl,
              pdfUrl,
              status: 'paid',
            });
          });
          if (!firstTime) break;
          log.info({ stripeInvoiceId, targetWorkspaceId }, 'Logged invoice for workspace');

          // Fire server-side Purchase for renewals. Use the
          // stripeInvoiceId to make a stable eventId that differs
          // from the checkout.session.completed one (so Meta dedupes
          // correctly when both fire for the same payment).
          const invoiceEmail =
            (invoiceObj as any).customer_email ||
            (invoiceObj as any).customer_details?.email ||
            undefined;
          await sendServerEvent({
            eventName: 'Purchase',
            eventId: `pur_${stripeInvoiceId}_inv`,
            actionSource: 'system_generated',
            userData: invoiceEmail ? { email: invoiceEmail } : {},
            customData: {
              content_name: paidFor,
              content_category: 'subscription',
              content_type: 'subscription',
              value: (amountCents || 0) / 100,
              currency: (currency || 'USD').toUpperCase(),
            },
          });

          // PostHog: same Purchase for renewals.
          capturePurchase({
            email: invoiceEmail,
            workspaceId: targetWorkspaceId,
            planName: paidFor,
            value: (amountCents || 0) / 100,
            currency: (currency || 'USD').toUpperCase(),
            source: 'invoice',
          });
        } else {
          log.warn({ stripeInvoiceId }, 'Could not resolve workspaceId for invoice');
        }
        break;
      }

      default:
        log.info({ eventType: event.type }, 'Unhandled stripe webhook event type');
    }

    revalidatePath("/[workspaceSlug]", "layout");
    revalidatePath("/[workspaceSlug]/subscription", "page");
    revalidatePath("/[workspaceSlug]/storage", "page");
    revalidatePath("/admin/subscriptions", "page");

    return NextResponse.json({ received: true });
      } catch (err: any) {
        log.error({ err, eventType: event.type, eventId: event.id }, 'Stripe webhook handler error');
        return NextResponse.json({ error: 'Server error processing webhook' }, { status: 500 });
      } finally {
        // Flush queued analytics & observability events before the serverless function freezes.
        await Promise.all([flushServerEvents(), flushObservability()]);
      }
    }
  );
}
