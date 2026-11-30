import { redirect } from "next/navigation";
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
