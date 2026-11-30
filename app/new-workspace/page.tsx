import { redirect } from "next/navigation";
import { getServerServices } from "@/core/server";
import { NewWorkspaceClient } from "./new-workspace-client";

export default async function NewWorkspacePage() {
  const services = await getServerServices();
  const user = await services.auth.getCurrentUser();

  if (!user) {
    redirect("/login?redirect=/new-workspace");
  }

  const userWorkspaces = await services.workspace.getUserWorkspaces(user.id);
  if (userWorkspaces.length === 0) {
    // No workspace yet: make the first one and open it.
    const personal = await services.workspace.getOrCreateWorkspace(
      user.id,
      user.user_metadata?.full_name || "My Studio"
    );
    redirect(`/${personal.slug}`);
  }

  const ownWorkspace = userWorkspaces.find((w) => w.ownerId === user.id);
  const home = ownWorkspace ?? userWorkspaces[0];

  const eligibility = await services.workspace.checkTeamWorkspaceEligibility(user.id);

  // Without an active plan with team seats there's nothing to do here: show them the plans.
  if (eligibility.blocker === "plan") {
    redirect(ownWorkspace ? `/${ownWorkspace.slug}/subscription` : `/${home.slug}`);
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <NewWorkspaceClient
        isEligible={eligibility.eligible}
        limitMessage={eligibility.reason ?? null}
        primaryWorkspaceSlug={home.slug}
      />
    </div>
  );
}
