import { NextResponse } from 'next/server';
import { getServerServices } from '@/core/server';
import { stripePortalSchema, safeValidate } from '@/lib/validations';
import { configuredAppOrigin } from '@/lib/app-origin';
import { createScopedLogger } from '@/lib/logger';

const log = createScopedLogger({ route: 'api/stripe/portal' });

export async function POST(req: Request) {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const validated = safeValidate(stripePortalSchema, body);
    if (!validated.success) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const { workspaceId, workspaceSlug } = validated.data;
    // Stripe sends people back here after paying: our configured address, not a header's.
    const origin = configuredAppOrigin() ?? (process.env.NODE_ENV === 'production' ? null : req.headers.get('origin'));
    if (!origin) throw new Error("NEXT_PUBLIC_APP_URL isn't set to the app's public address.");

    // Delegate billing portal session creation to core StripeService
    const portalSession = await services.stripe.createBillingPortalSession({
      workspaceId,
      workspaceSlug,
      userId: user.id,
      origin,
    });

    return NextResponse.json({ url: portalSession.url });
  } catch (err: any) {
    log.error({ err }, 'Stripe billing portal route error');
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
