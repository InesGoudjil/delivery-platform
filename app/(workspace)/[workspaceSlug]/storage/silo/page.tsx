import { notFound, redirect } from "next/navigation";
import { getServerAdminServices, getServerServices } from "@/core/server";
import { requireWorkspaceMember } from "@/core/security/guards";
import { SiloNotInstalledError } from "@/core/repositories/silo.repository";
import { SILO_ON_SALE } from "@/lib/billing/plan-copy";
import { env } from "@/lib/env";
import { createScopedLogger } from "@/lib/logger";
import { SiloManager } from "./silo-manager";

const log = createScopedLogger({ page: "SiloPage" });
export const metadata = { title: "The Silo" };

export default async function SiloPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<{ billing?: string; session_id?: string }>;
}) {
  const { workspaceSlug } = await params;
  const { billing, session_id } = await searchParams;
  if (!env.isSiloEnabled) notFound();

  const services = await getServerServices();
  if (!(await services.auth.getCurrentUser())) redirect(`/login?redirect=/${workspaceSlug}/storage/silo`);
  const workspace = await services.workspace.getWorkspaceBySlug(workspaceSlug);
  if (!workspace) redirect("/");
  // The Silo's data is read with the service role: members only.
  const { role } = await requireWorkspaceMember(workspace.id, "viewer");

  if (billing === "success" && session_id) {
    // The webhook does the same: this only makes the purchase visible sooner.
    const admin = await getServerAdminServices();
    await admin.stripe
      .syncCheckoutSession(session_id, admin.subscription)
      .catch((err) => log.warn({ err }, "Checkout session sync error"));
  }

  let data;
  try {
    data = await Promise.all([
      services.silo.usage(workspace.id),
      services.silo.list(workspace.id),
      services.subscription.isSiloArchiveAllowed(workspace.id),
      services.silo.billing(workspace.id),
      role === "owner" || role === "admin" ? services.silo.activity(workspace.id) : [],
    ]);
  } catch (err) {
    if (err instanceof SiloNotInstalledError) notFound();
    throw err;
  }
  const [usage, items, allowed, addon, activity] = data;
  return (
    <SiloManager
      workspaceId={workspace.id}
      workspaceSlug={workspaceSlug}
      usage={usage}
      items={items}
      billing={addon}
      activity={activity}
      isOwner={role === "owner"}
      onSale={SILO_ON_SALE}
      planAllows={allowed}
      canManage={role === "owner" || role === "admin"}
    />
  );
}
