import { NextResponse } from 'next/server';
import { getServerServices } from '@/core/server';
import { stripeCheckoutSchema, safeValidate } from '@/lib/validations';
import { configuredAppOrigin } from '@/lib/app-origin';
import { env } from '@/lib/env';
import { TB } from '@/lib/silo/copy';
import { requireWorkspaceMember } from '@/core/security/guards';
import { isBillingError } from '@/core/errors/billing-error';
import { SILO_ON_SALE, STORAGE_ADDON_ON_SALE } from '@/lib/billing/plan-copy';
import { checkRateLimit } from '@/lib/upstash/assert-rate-limit';
import { RATELIMIT_POLICIES } from '@/lib/upstash/ratelimit-policies';
import { createScopedLogger } from '@/lib/logger';
import { withApiContext, flushObservability } from '@/lib/observability/request-context';

const log = createScopedLogger({ route: 'api/stripe/checkout' });

export async function POST(req: Request) {
  return withApiContext(
    req,
    { name: 'POST /api/stripe/checkout', op: 'billing.checkout', route: 'api/stripe/checkout' },
    async () => {
      try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const validated = safeValidate(stripeCheckoutSchema, body);
    if (!validated.success) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const { workspaceId, workspaceSlug, planId, type, tb, confirmed } = validated.data;

    const rateLimit = await checkRateLimit({
      policy: RATELIMIT_POLICIES.stripeCheckout,
      identifier: [user.id, workspaceId],
    });
    if (!rateLimit.success) {
      const retryAfterSec = Math.max(Math.ceil((rateLimit.reset - Date.now()) / 1000), 1);
      return NextResponse.json(
        { error: rateLimit.error || 'Too many billing requests. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
      );
    }

    // Stripe sends people back here after paying: our configured address, not a header's.
    const origin = configuredAppOrigin() ?? (process.env.NODE_ENV === 'production' ? null : req.headers.get('origin'));
    if (!origin) throw new Error("NEXT_PUBLIC_APP_URL isn't set to the app's public address.");

    if (type === 'storage_addon') {
      if (!STORAGE_ADDON_ON_SALE) {
        return NextResponse.json({ error: "The storage add-on isn't available right now." }, { status: 400 });
      }
      const session = await services.stripe.createStorageAddonCheckoutSession({
        workspaceId,
        workspaceSlug,
        userId: user.id,
        userEmail: user.email,
        origin,
      });
      return NextResponse.json({ url: session.url });
    }

    if (type === 'silo') {
      if (!env.isSiloEnabled) {
        return NextResponse.json({ error: "The Silo isn't available right now." }, { status: 400 });
      }
      // Membership and the plan first; setSiloStorage checks that it's the owner.
      await requireWorkspaceMember(workspaceId, 'owner');
      const [allowed, usage, billing] = await Promise.all([
        services.subscription.isSiloArchiveAllowed(workspaceId),
        services.silo.usage(workspaceId),
        services.silo.billing(workspaceId),
      ]);
      const given = billing.grantedTb !== null;
      // Who pays already can always pay less, whatever the plan.
      const refuseMore = !SILO_ON_SALE
        ? "More Silo storage isn't available right now."
        : !allowed
          ? "More Silo storage isn't available on your plan."
          : given
            ? 'We gave you your Silo storage, so buying more would add nothing. Contact us to get more.'
            : undefined;
      return NextResponse.json(
        await services.stripe.setSiloStorage({
          workspaceId, workspaceSlug, userId: user.id, userEmail: user.email, origin,
          tb: tb ?? 1,
          // Storage we gave is the total: what's paid doesn't hold the projects.
          minimumTb: given ? 0 : Math.ceil((usage.usedBytes + usage.reservedBytes) / TB),
          restoredTb: given ? 0 : Math.ceil((usage.restoredBytes * 2) / TB),
          refuseMore,
          confirmed,
        })
      );
    }

    if (!planId) {
      return NextResponse.json({ error: 'planId is required for subscription checkouts' }, { status: 400 });
    }

    // Checkout for a first purchase. A workspace that already pays has its subscription switched
    // instead, once `confirmed`; the response then carries no url (see ChangePlanResult).
    const result = await services.stripe.changePlan(
      {
        workspaceId,
        workspaceSlug,
        userId: user.id,
        userEmail: user.email,
        planId,
        origin,
        confirmed,
      },
      services.subscription
    );

    if (result.action === 'updated' && result.previousPlanId) {
      const plan = await services.subscription.getPlanById(planId);
      if (plan) {
        // Keyed by the minute: a double click is one change.
        const key = `change:${plan.id}:${Math.floor(Date.now() / 60_000)}`;
        await services.billing
          .planChanged(workspaceId, result.previousPlanId, plan, origin, key)
          .catch((err: unknown) => log.error({ err }, 'The plan change email failed'));
      }
    }

    return NextResponse.json(result);
      } catch (err: unknown) {
        if (isBillingError(err)) {
          log.warn({ code: err.code, statusCode: err.statusCode, message: err.message }, 'Stripe checkout rejected');
          return NextResponse.json({ error: err.message }, { status: err.statusCode });
        }
        const message = err instanceof Error ? err.message : '';
        if (message.startsWith('Forbidden:')) {
          log.warn({ message }, 'Stripe checkout forbidden');
          return NextResponse.json({ error: 'Permission denied for this workspace.' }, { status: 403 });
        }
        if (message.startsWith('Unauthorized:')) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        log.error({ err }, 'Stripe checkout route error');
        return NextResponse.json({ error: 'Something went wrong processing your billing request.' }, { status: 500 });
      } finally {
        await flushObservability();
      }
    }
  );
}
