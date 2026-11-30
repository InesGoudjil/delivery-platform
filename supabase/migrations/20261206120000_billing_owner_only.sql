-- Billing rows (Stripe ids, amounts, invoice links) are for the workspace's owners. The app reads
-- the plan for everyone else through the server. Safe to re-run.
-- Undo: recreate both policies from the baseline.

DROP POLICY IF EXISTS "Workspace members can view subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Workspace owners can view subscriptions" ON public.subscriptions;
CREATE POLICY "Workspace owners can view subscriptions" ON public.subscriptions
  FOR SELECT TO authenticated
  USING (public.has_workspace_role(workspace_id, 'owner') OR public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Workspace members can view invoices" ON public.invoices;
DROP POLICY IF EXISTS "Workspace owners can view invoices" ON public.invoices;
CREATE POLICY "Workspace owners can view invoices" ON public.invoices
  FOR SELECT TO authenticated
  USING (public.has_workspace_role(workspace_id, 'owner') OR public.is_platform_admin(auth.uid()));
