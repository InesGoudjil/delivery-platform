import type { SupabaseClient } from '@supabase/supabase-js';
import { isUnknownColumn, isUnknownTable } from '@/lib/db-errors';

export interface WorkspaceAddon {
  stripeSubscriptionId: string;
  workspaceId: string;
  kind?: 'storage' | 'silo';
  storageGb: number;
  siloTb?: number;
  /** Stripe's own status. */
  status: string;
  currentPeriodEnd: string | null;
  /** When it ends by itself, after a cancellation. Kept for The Silo only. */
  cancelAt?: string | null;
}

/** While Stripe retries a payment the add-on stays; once it gives up, it goes. */
export function addonCounts(status: string): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due';
}

export interface IWorkspaceAddonRepository {
  /** Storage from add-ons that count now, in GB. */
  storageGb(workspaceId: string): Promise<number>;
  /** False when the table isn't there yet (20261208120000_workspace_addons.sql). */
  save(addon: WorkspaceAddon): Promise<boolean>;
}

export class SupabaseWorkspaceAddonRepository implements IWorkspaceAddonRepository {
  /** Service role. */
  constructor(private readonly supabase: SupabaseClient) {}

  async storageGb(workspaceId: string): Promise<number> {
    const { data, error } = await this.supabase
      .from('workspace_addons')
      .select('storage_gb, status')
      .eq('workspace_id', workspaceId);
    if (error) {
      if (isUnknownTable(error)) return 0;
      throw new Error(`Error reading add-ons: ${error.message}`);
    }
    return (data ?? [])
      .filter((row) => addonCounts(String(row.status)))
      .reduce((sum, row) => sum + Number(row.storage_gb), 0);
  }

  async save(addon: WorkspaceAddon): Promise<boolean> {
    const row = {
      stripe_subscription_id: addon.stripeSubscriptionId,
      workspace_id: addon.workspaceId,
      kind: addon.kind ?? 'storage',
      storage_gb: addon.storageGb,
      // The column comes with 20261210120000_silo.sql.
      ...(addon.kind === 'silo' ? { silo_tb: addon.siloTb ?? 0 } : {}),
      status: addon.status,
      current_period_end: addon.currentPeriodEnd,
      updated_at: new Date().toISOString(),
    };
    const save = async (values: Record<string, unknown>) =>
      (await this.supabase.from('workspace_addons').upsert(values, { onConflict: 'stripe_subscription_id' })).error;
    let error = await save(addon.kind === 'silo' ? { ...row, cancel_at: addon.cancelAt ?? null } : row);
    // Before 20261212120000_silo_billing.sql.
    if (isUnknownColumn(error, 'cancel_at')) error = await save(row);
    if (!error) return true;
    if (isUnknownTable(error)) return false;
    throw new Error(`Error saving an add-on: ${error.message}`);
  }
}
