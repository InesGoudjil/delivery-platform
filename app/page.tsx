import { cookies } from "next/headers";
import LandingPage from "@/components/landing/LandingPage";
import { getServerAdminServices, getServerServices } from "@/core/server";
import { isDemoRoomLive, loadDemoRoom } from "@/lib/client-room/demo-room";
import { isPlanListed } from "@/core/entities/plan";
import { getWaitlistMode } from "@/lib/middleware/waitlist-mode";
import { WAITLIST_BYPASS_COOKIE_NAME, isBypassCookieValid } from "@/lib/middleware/waitlist";
import { createScopedLogger } from "@/lib/logger";

const log = createScopedLogger({ page: "Home" });

export default async function Home(props: {
  searchParams?: Promise<{ ref?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : undefined;
  const referralCode = searchParams?.ref;

  try {
    // The session, the demo link and the plans don't depend on each other: read at once.
    const services = await getServerServices();
    const [{ user, workspace }, demoHref, availablePlans, waitlistMode] = await Promise.all([
      services.auth.getCurrentSessionData(),
      demoRoomHref(),
      services.subscription.listAvailablePlans().catch((err: unknown): any[] => {
        log.warn({ err }, "Could not fetch plans from DB");
        return [];
      }),
      isWaitlistModeForVisitor(),
    ]);

    const displayPlans = (availablePlans || [])
      .filter(isPlanListed)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
      .map((p) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        priceCents: p.priceCents,
        currency: p.currency,
        billingInterval: p.billingInterval,
        sortOrder: p.sortOrder,
        stripePriceId: p.stripePriceId,
        features: p.features,
      }));


    return (
      <LandingPage
        user={user}
        workspace={workspace}
        referralCode={referralCode}
        plans={displayPlans}
        demoHref={demoHref}
        waitlistMode={waitlistMode}
      />
    );
  } catch {
    return <LandingPage user={null} workspace={null} referralCode={referralCode} plans={[]} waitlistMode={await isWaitlistModeForVisitor()} />;
  }
}

/**
 * True while waitlist mode is on and this visitor isn't the team (preview cookie): the landing
 * page then sends every sign-up button to /waitlist. Fails closed: if the mode can't be read, the
 * waitlist wins.
 */
async function isWaitlistModeForVisitor(): Promise<boolean> {
  try {
    const [mode, jar] = await Promise.all([getWaitlistMode(), cookies()]);
    if (!mode.on) return false;
    return !(await isBypassCookieValid(jar.get(WAITLIST_BYPASS_COOKIE_NAME)?.value));
  } catch (err) {
    log.warn({ err }, "Could not read waitlist mode");
    return true;
  }
}

/**
 * "/demo" when an admin put the demo room on the landing page (Admin -> Site settings) and
 * visitors can open it. Otherwise no demo link at all.
 */
async function demoRoomHref(): Promise<string | undefined> {
  try {
    const services = await getServerAdminServices({ request: true });
    // Most of the time the link is off: then the delivery and its workspace aren't read.
    const setting = await services.siteSettings.get("demo_room");
    if (!setting.showOnLanding || !setting.deliveryId) return undefined;
    const demo = await loadDemoRoom(services);
    return isDemoRoomLive(demo) ? "/demo" : undefined;
  } catch (err) {
    log.warn({ err }, "Could not check the demo room");
    return undefined;
  }
}
