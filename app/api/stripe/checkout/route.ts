import { NextResponse } from 'next/server';
import { getServerServices } from '@/core/server';
import { stripeCheckoutSchema, safeValidate } from '@/lib/validations';
import { configuredAppOrigin } from '@/lib/app-origin';
import { STORAGE_ADDON_ON_SALE } from '@/lib/billing/plan-copy';
import { createScopedLogger } from '@/lib/logger';

const log = createScopedLogger({ route: 'api/stripe/checkout' });

export async function POST(req: Request) {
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

    const { workspaceId, workspaceSlug, planId, type, confirmed } = validated.data;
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
  } catch (err: any) {
    log.error({ err }, 'Stripe checkout route error');
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
