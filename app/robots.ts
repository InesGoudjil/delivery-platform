import type { MetadataRoute } from "next";
import { configuredAppOrigin } from "@/lib/app-origin";

/**
 * Crawlers stay out of the admin panel, the API and the two-factor page.
 *
 * Pages opened through a private link (/deliver/<token>, /r/<code>, /invite/<token>) are left out
 * of this list on purpose. Blocking them here would stop crawlers from reading their `noindex`,
 * and the bare link, token included, could then still be listed in search results. They send
 * `noindex` instead (their page metadata, or the X-Robots-Tag header for /r/).
 */
export default function robots(): MetadataRoute.Robots {
  const origin = (configuredAppOrigin() ?? "https://cinespace.pro").replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/api/", "/mfa"],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
