import { cookies } from "next/headers";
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
  const [user, workspaceBySlug] = await Promise.all([
    services.auth.getCurrentUser(),
    services.workspace.getWorkspaceBySlug(workspaceSlug),
  ]);

  if (!user) {
    redirect(`/login?redirect=/${workspaceSlug}`);
  }

  const workspace = workspaceBySlug;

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
  const [isMember, profile, { plan, entitlements }, userWorkspaces, cookieStore] = await Promise.all([
    services.member.isMember(workspace.id, user.id),
    services.profile.getProfile(user.id),
    services.subscription.getPlanAndEntitlements(workspace.id),
    services.workspace.getUserWorkspaces(user.id),
    cookies(),
  ]);

  if (!isOwner && !isMember) {
    if (userWorkspaces.length > 0 && userWorkspaces[0].slug !== workspaceSlug) {
      redirect(`/${userWorkspaces[0].slug}`);
    }
    redirect("/");
  }

  return (
    <EntitlementsProvider entitlements={entitlements}>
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
                  features={entitlements.features}
                />
              </div>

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
    </EntitlementsProvider>
  );
}
