import { Metadata } from "next";
import { getServerServices } from "@/core/server";
import { WaitlistScreen } from "@/components/waitlist/WaitlistScreen";
import { createScopedLogger } from "@/lib/logger";
import { defaultSiteSetting } from "@/lib/site-settings";

const log = createScopedLogger({ page: "WaitlistPage" });

export const metadata: Metadata = {
  title: "Join the Waitlist — CineSpace",
  description: "Deliver films like a studio. Join the CineSpace private beta waitlist for early access.",
};

export default async function WaitlistPage(props: { searchParams?: Promise<{ ref?: string | string[] }> }) {
  const ref = (await props.searchParams)?.ref;

  let settings = defaultSiteSetting("waitlist");
  let count: number | null = null;
  try {
    const services = await getServerServices();
    settings = await services.siteSettings.get("waitlist");
    if (settings.publicCountFrom > 0) {
      const joined = await services.waitlist.publicCount();
      if (joined >= settings.publicCountFrom) count = joined;
    }
  } catch (err) {
    log.warn({ err }, "Could not read the waitlist's settings or count");
  }

  return (
    <WaitlistScreen
      initialReferralCode={typeof ref === "string" ? ref : undefined}
      count={count}
      joinsOpen={settings.joinsOpen}
    />
  );
}
