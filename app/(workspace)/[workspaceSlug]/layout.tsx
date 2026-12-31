import type { Metadata } from "next";
import { cookies } from "next/headers";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerServices } from "@/core/server";
import {
  SidebarProvider,
  SidebarInset,
} from "@/components/ui/sidebar";
import { WorkspaceSidebar } from "@/components/workspaces/workspace-sidebar";
import { WorkspaceHeader } from "@/components/workspaces/workspace-header";
import { WorkspaceMobileBottomNav } from "@/components/workspaces/workspace-mobile-bottom-nav";
import { AmbientBackground } from "@/components/ui/ambient-background";
import { MetaComplregEcho } from "@/components/meta/MetaComplregEcho";
import { PlanIntentRedirect } from "@/components/billing/plan-intent-redirect";
import { AccentThemeProvider } from "@/components/theme/accent-theme-provider";
import { EntitlementsProvider } from "@/components/providers/entitlements-provider";
import { WorkspaceRoleProvider } from "@/components/providers/workspace-role-provider";
import { studioAuthorName } from "@/lib/workspaces/member-name";
import { ModalProvider } from "@/components/modals";
import { ViewPreferencesProvider } from "@/components/providers/view-preferences-provider";
import { readViewPreferences } from "@/lib/view-preferences";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const services = await getServerServices();
  // The session and the workspace don't depend on each other (RLS reads the session from the
  // request either way): one round trip for both.
  const workspaceRead = services.workspace.getWorkspaceBySlug(workspaceSlug);
  // The database refuses this read to a signed-out visitor. They go to login below, before it's
  // awaited, so its error must not count as unhandled.
  workspaceRead.catch(() => {});
  const user = await services.auth.getCurrentUser();

  if (!user) {
    redirect(`/login?redirect=/${workspaceSlug}`);
  }

  const workspace = await workspaceRead;

  if (!workspace) {
    const userWorkspaces = await services.workspace.getUserWorkspaces(user.id);
    if (userWorkspaces.length > 0 && userWorkspaces[0].slug !== workspaceSlug) {
      redirect(`/${userWorkspaces[0].slug}`);
    }
    const created = await services.workspace.getOrCreateWorkspace(
      user.id,
      user.user_metadata?.full_name || "My Studio"
    );
    redirect(`/${created.slug}`);
  }

  // The membership check and what the shell shows, in one round trip. Nothing is rendered before
  // the check passes, and RLS limits these reads to the visitor's own rows anyway.
  const isOwner = workspace.ownerId === user.id;
  const userWorkspacesRead = services.workspace.getUserWorkspaces(user.id);
  const [member, profile, { plan, entitlements }, userWorkspaces, cookieStore, canCreateWorkspace, planNames] = await Promise.all([
    services.member.getMember(workspace.id, user.id),
    services.profile.getProfile(user.id),
    services.subscription.getPlanAndEntitlements(workspace.id),
    userWorkspacesRead,
    cookies(),
    // Only decides whether the switchers offer "create workspace": never worth failing the page.
    services.workspace
      .checkTeamWorkspaceEligibility(user.id)
      .then((eligibility) => eligibility.eligible)
      .catch(() => false),
    // The switchers' labels: without them they just show names.
    userWorkspacesRead
      .then((list) => services.subscription.getPlanNames(list.map((w) => w.id)))
      .catch((): Record<string, string> => ({})),
  ]);

  if (!member) {
    if (userWorkspaces.length > 0 && userWorkspaces[0].slug !== workspaceSlug) {
      redirect(`/${userWorkspaces[0].slug}`);
    }
    redirect("/");
  }

  return (
    <EntitlementsProvider entitlements={entitlements}>
      <WorkspaceRoleProvider
        role={member.role}
        memberName={studioAuthorName(profile?.fullName, workspace.brandName)}
        workspaceSlug={workspace.slug}
      >
      {/* Custom accent is a branding feature: plans without it keep the default CineSpace orange. */}
      <AccentThemeProvider
        initialAccent={entitlements.can.customBranding ? workspace.accentColor : null}
      >
        <ModalProvider workspace={workspace}>
          <SidebarProvider defaultOpen={true}>
            <AmbientBackground variant="subtle" showNoise={false} />
            <MetaComplregEcho />
            <PlanIntentRedirect workspaceSlug={workspace.slug} />
            <WorkspaceSidebar
              workspace={workspace}
              workspaces={userWorkspaces}
              user={user}
              profile={profile}
              plan={plan}
              canCreateWorkspace={canCreateWorkspace}
              planNames={planNames}
            />
            <SidebarInset className="bg-transparent text-foreground min-h-screen flex flex-col transition-colors duration-200 relative overflow-hidden">
              {/* Top Header matching CineSpace Dashboard with LIVE PREVIEW */}
              <div className="relative z-10">
                <WorkspaceHeader
                  workspace={workspace}
                  workspaces={userWorkspaces}
                  user={user}
                  profile={profile}
                  plan={plan}
                  canCreateWorkspace={canCreateWorkspace}
                  planNames={planNames}
                  features={entitlements.features}
                />
              </div>

              {isOwner && entitlements.paymentGraceEndsAt && (
                <div
                  role="status"
                  className="relative z-10 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-foreground sm:px-6 lg:px-8"
                >
                  Your last payment didn&apos;t go through. Your plan stays until{" "}
                  {new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Asia/Dubai" }).format(
                    new Date(entitlements.paymentGraceEndsAt)
                  )}
                  .{" "}
                  <Link href={`/${workspace.slug}/subscription`} className="font-semibold underline">
                    Update your card
                  </Link>
                </div>
              )}

              {member.readOnlyAt && (
                <div
                  role="status"
                  className="relative z-10 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-foreground sm:px-6 lg:px-8"
                >
                  You can look but not make changes: this workspace&apos;s plan has no seat for you right now. Ask its
                  owner to add one.
                </div>
              )}

              {workspace.suspendedAt && (
                <div
                  role="alert"
                  className="relative z-10 border-b border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive sm:px-6 lg:px-8"
                >
                  This workspace is suspended. Client links and the portfolio are closed, and changes are paused. Contact
                  CineSpace support.
                </div>
              )}

              {/* Main Content View */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 pb-28 md:pb-16 relative z-10">
                {/* Grid or list per screen, so pages and their loading skeletons agree. */}
                <ViewPreferencesProvider initialViews={readViewPreferences(cookieStore)}>
                  {children}
                </ViewPreferencesProvider>
              </div>

              {/* Mobile Bottom Navigation Bar for Creators */}
              <WorkspaceMobileBottomNav workspaceSlug={workspace.slug} />
            </SidebarInset>
          </SidebarProvider>
        </ModalProvider>
      </AccentThemeProvider>
      </WorkspaceRoleProvider>
    </EntitlementsProvider>
  );
}
