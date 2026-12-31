"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { TypographyH1, TypographyLead } from "@/components/ui/typography";
import { createClient } from "@/lib/supabase/client";
import { getAccountAction } from "@/app/actions/account";
import { getActiveSessionsAction } from "@/app/actions/sessions";
import { getWorkspaceSettingsAction } from "@/app/actions/settings";
import { AccountOverview } from "./_components/account-overview";
import { DevicesSection } from "./_components/devices-section";
import { LinkLifespanSection } from "./_components/link-lifespan-section";
import { ProfileSection } from "./_components/profile-section";
import { SectionShell } from "./_components/section-shell";
import { SignInDetails } from "./_components/sign-in-section";
import { TwoFactorSection, listAuthenticators } from "./_components/two-factor-section";
import { useLoaded } from "./_components/use-loaded";

const SECTIONS = [
  { href: "#profile", label: "Profile" },
  { href: "#sign-in", label: "Sign-in" },
  { href: "#devices", label: "Devices" },
  { href: "#workspace", label: "Workspace" },
];

/**
 * Account & security: the person's own profile, sign-in and devices, then the workspace's default
 * link lifespan. The four pieces load on their own; one that fails says so and can be retried.
 */
export default function AccountSecurityPage() {
  const params = useParams();
  const workspaceSlug = (params?.workspaceSlug as string) || "studio";
  const [supabase] = useState(() => createClient());

  const account = useLoaded(
    useCallback(async () => {
      const res = await getAccountAction();
      if (res.success === false) throw new Error(res.error);
      return res.data;
    }, [])
  );
  const authenticators = useLoaded(useCallback(() => listAuthenticators(supabase), [supabase]));
  const sessions = useLoaded(
    useCallback(async () => {
      const res = await getActiveSessionsAction();
      if (!res.success || !res.data) throw new Error(res.error);
      return res.data;
    }, [])
  );
  const settings = useLoaded(
    useCallback(async () => {
      const res = await getWorkspaceSettingsAction(workspaceSlug);
      if (!res.success || !res.data) throw new Error(res.error);
      return { workspaceId: res.data.workspaceId, defaultLinkDays: res.data.defaultLinkExpirationDays ?? null };
    }, [workspaceSlug])
  );

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-5">
        <div>
          <TypographyH1 className="text-3xl font-bold font-heading text-foreground">Account &amp; security</TypographyH1>
          <TypographyLead className="mt-1 text-sm text-muted-foreground">
            Your profile, how you sign in, and where you&apos;re signed in.
          </TypographyLead>
        </div>
        <nav aria-label="On this page" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <ul className="glass-pill inline-flex gap-1 rounded-full p-1">
            {SECTIONS.map((section) => (
              <li key={section.href}>
                <a
                  href={section.href}
                  className="block whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-semibold text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <AccountOverview account={account.state} authenticators={authenticators.state} sessions={sessions.state} />

      <ProfileSection
        account={account}
        workspaceId={settings.state.status === "ready" ? settings.state.data.workspaceId : null}
      />

      <SectionShell id="sign-in" title="Sign-in" description="Your email address, password and two-factor code.">
        <SignInDetails account={account} />
        <div id="two-factor" className="scroll-mt-6">
          <TwoFactorSection supabase={supabase} authenticators={authenticators} />
        </div>
      </SectionShell>

      <DevicesSection sessions={sessions} />

      <LinkLifespanSection workspaceSlug={workspaceSlug} settings={settings} />
    </div>
  );
}
