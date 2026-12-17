import { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { getServerServices } from "@/core/server";
import { WaitlistScreen } from "@/components/waitlist/WaitlistScreen";
import { createScopedLogger } from "@/lib/logger";
import { defaultSiteSetting } from "@/lib/site-settings";

const log = createScopedLogger({ page: "WaitlistPage" });

const WAITLIST_DESCRIPTION =
  "Deliver films like a studio. Join the CineSpace private beta waitlist for early access.";

export const metadata: Metadata = {
  title: "Join the Waitlist",
  description: WAITLIST_DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "CineSpace",
    title: "Join the Waitlist — CineSpace",
    description: WAITLIST_DESCRIPTION,
    url: "/waitlist",
    images: [
      {
        url: "/images/hero.jpg",
        alt: "CineSpace — Studio-grade film delivery and client review",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Join the Waitlist — CineSpace",
    description: WAITLIST_DESCRIPTION,
    images: ["/images/hero.jpg"],
  },
};

/** The public number is one full-table count, so it's read once a minute for everyone (the page stays dynamic for ?ref=). */
const cachedPublicCount = (count: () => Promise<number>) =>
  unstable_cache(count, ["waitlist-public-count"], { revalidate: 60, tags: ["waitlist-public-count"] })();

export default async function WaitlistPage(props: { searchParams?: Promise<{ ref?: string | string[] }> }) {
  const ref = (await props.searchParams)?.ref;
  const rawRef = typeof ref === "string" ? ref.trim() : "";
  const initialReferralCode = /^[a-zA-Z0-9]{1,32}$/.test(rawRef) ? rawRef : undefined;

  let settings = defaultSiteSetting("waitlist");
  let count: number | null = null;
  try {
    const services = await getServerServices();
    settings = await services.siteSettings.get("waitlist");
    if (settings.publicCountFrom > 0) {
      const joined = await cachedPublicCount(() => services.waitlist.publicCount());
      if (joined >= settings.publicCountFrom) count = joined;
    }
  } catch (err) {
    log.warn({ err }, "Could not read the waitlist's settings or count");
  }

  return (
    <WaitlistScreen
      initialReferralCode={initialReferralCode}
      count={count}
      joinsOpen={settings.joinsOpen}
    />
  );
}
