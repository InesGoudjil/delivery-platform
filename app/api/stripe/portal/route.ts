import { NextResponse } from 'next/server';
import { getServerServices } from '@/core/server';
import { stripePortalSchema, safeValidate } from '@/lib/validations';
import { configuredAppOrigin } from '@/lib/app-origin';
import { isBillingError } from '@/core/errors/billing-error';
import { checkRateLimit } from '@/lib/upstash/assert-rate-limit';
import { RATELIMIT_POLICIES } from '@/lib/upstash/ratelimit-policies';
import { createScopedLogger } from '@/lib/logger';
import { withApiContext, flushObservability } from '@/lib/observability/request-context';

const log = createScopedLogger({ route: 'api/stripe/portal' });

export async function POST(req: Request) {
  return withApiContext(
    req,
    { name: 'POST /api/stripe/portal', op: 'billing.portal', route: 'api/stripe/portal' },
    async () => {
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

    const rateLimit = await checkRateLimit({
      policy: RATELIMIT_POLICIES.stripePortal,
      identifier: [user.id, workspaceId],
    });
    if (!rateLimit.success) {
      const retryAfterSec = Math.max(Math.ceil((rateLimit.reset - Date.now()) / 1000), 1);
      return NextResponse.json(
        { error: rateLimit.error || 'Too many billing portal requests. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
      );
    }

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
      } catch (err: unknown) {
        if (isBillingError(err)) {
          log.warn({ code: err.code, statusCode: err.statusCode, message: err.message }, 'Stripe billing portal rejected');
          return NextResponse.json({ error: err.message }, { status: err.statusCode });
        }
        log.error({ err }, 'Stripe billing portal route error');
        return NextResponse.json({ error: 'Something went wrong opening the billing portal.' }, { status: 500 });
      } finally {
        await flushObservability();
      }
    }
  );
}
