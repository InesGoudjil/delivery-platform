import Link from "next/link";
import { redirect } from "next/navigation";
import { hasMinRole } from "@/core/security/guards";
import { getServerServices } from "@/core/server";
import { BrandingClient } from "./branding-client";
import { DeleteWorkspaceCard } from "./_components/delete-workspace-card";

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const services = await getServerServices();
  const user = await services.auth.getCurrentUser();

  if (!user) {
    redirect(`/login?redirect=/${workspaceSlug}/settings`);
  }

  const workspace = await services.workspace.getWorkspaceBySlug(workspaceSlug);
  if (!workspace) {
    redirect("/");
  }

  // Studio settings are for owners and admins; anyone else used to fill in a form that was then refused.
  const member = await services.member.getMember(workspace.id, user.id);
  if (!hasMinRole(member?.role, "admin")) {
    return (
      <div className="mx-auto max-w-xl space-y-3 py-16 text-center">
        <h1 className="text-2xl font-bold font-heading text-foreground">Studio settings</h1>
        <p className="text-sm text-muted-foreground">
          Only the owners and admins of {workspace.brandName} can change its branding and settings.
        </p>
        <p className="text-sm">
          <Link href={`/${workspaceSlug}/security`} className="font-semibold text-primary underline">
            Your sign-in and devices
          </Link>
        </p>
      </div>
    );
  }

  const [portfolio, features, userProfile] = await Promise.all([
    services.portfolio.getOrCreatePortfolio(
      workspace.id,
      `${workspace.brandName} Portfolio`,
      workspaceSlug
    ),
    services.subscription.getFeatures(workspace.id),
    services.profile.getProfile(user.id),
  ]);

  const canDelete = workspace.ownerId === user.id && (await services.workspaceDeletion.isInstalled());

  return (
    <>
      <BrandingClient
        workspace={workspace}
        portfolio={portfolio}
        features={features}
        userProfile={userProfile}
      />
      {canDelete && (
        <div className="mx-auto mt-10 max-w-7xl">
          <DeleteWorkspaceCard workspaceId={workspace.id} brandName={workspace.brandName} />
        </div>
      )}
    </>
  );
}
