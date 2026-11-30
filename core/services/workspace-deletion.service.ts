import type { SupabaseClient } from '@supabase/supabase-js';
import type { IStorageProvider } from '@/core/providers/storage/storage.provider';
import type { ISiloStorageProvider } from '@/core/providers/storage/silo-glacier.provider';
import type { ISubscriptionRepository } from '@/core/repositories/subscription.repository';
import { isUnknownColumn } from '@/lib/db-errors';
import { isUuid, parseStoredMedia } from '@/lib/storage/keys';
import { createScopedLogger } from '@/lib/logger';
import type { AssetUploadService } from './asset-upload.service';
import { isSiloKeyInWorkspace } from './silo.service';
import type { StripeService } from './stripe.service';

const log = createScopedLogger({ service: 'WorkspaceDeletionService' });
export const DELETION_KEEP_DAYS = 30;
const ASSETS_PER_RUN = 100;

export interface WorkspaceDeletionDeps {
  /** Service role. */
  supabase: SupabaseClient;
  stripe: Pick<StripeService, 'cancelAllForWorkspace'>;
  subscriptions: ISubscriptionRepository;
  upload: Pick<AssetUploadService, 'deleteStoredFiles'>;
  storage: IStorageProvider;
  silo: ISiloStorageProvider;
  /** WORKSPACE_PURGE_ENABLED: nothing is erased for good while it's off. */
  purgeEnabled: boolean;
}

export class WorkspaceDeletionService {
  constructor(private readonly deps: WorkspaceDeletionDeps) {}

  /** Whether the database can delete workspaces (20261209120000_workspace_deletion.sql). */
  async isInstalled(): Promise<boolean> {
    const { error } = await this.deps.supabase.from('workspaces').select('deletion_requested_at').limit(1);
    return !error;
  }

  /**
   * Cancels what the workspace pays for, then hides it. In that order: a workspace nobody can see
   * must never go on charging a card. The caller has checked that `userId` owns it.
   */
  async request(workspaceId: string, userId: string): Promise<void> {
    if (!(await this.isInstalled())) throw new Error("Deleting a workspace isn't switched on yet.");
    try {
      await this.deps.stripe.cancelAllForWorkspace(workspaceId);
    } catch (err) {
      log.error({ err, workspaceId }, 'Deletion stopped: Stripe could not cancel');
      throw new Error("We couldn't cancel your subscription, so nothing was deleted. Please try again.");
    }
    const sub = await this.deps.subscriptions.findByWorkspaceId(workspaceId);
    if (sub && sub.status !== 'canceled' && sub.paymentProviderSubId) {
      await this.deps.subscriptions.update(sub.id, { status: 'canceled', graceEndsAt: null });
    }
    const { data, error } = await this.deps.supabase
      .from('workspaces')
      .update({ deletion_requested_at: new Date().toISOString(), deletion_requested_by: userId })
      .eq('id', workspaceId)
      .eq('owner_id', userId)
      .select('id');
    if (error || !data?.length) throw new Error('The workspace could not be deleted. Please try again.');
    log.info({ workspaceId }, 'Workspace deleted by its owner; kept for 30 days');
  }

  /**
   * Erases workspaces deleted more than 30 days ago, a hundred files a run: files first, the rows
   * that say where they are last. Any failure stops that workspace until the next run.
   */
  async purgeDue(now: Date = new Date()): Promise<{ purged: number; skipped: number }> {
    if (!this.deps.purgeEnabled) return { purged: 0, skipped: 0 };
    const { data, error } = await this.deps.supabase
      .from('workspaces')
      .select('id, deletion_requested_at')
      .lt('deletion_requested_at', new Date(now.getTime() - DELETION_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString())
      .order('deletion_requested_at')
      .limit(3);
    if (error) {
      if (isUnknownColumn(error, 'deletion_requested_at')) return { purged: 0, skipped: 0 };
      throw new Error(`Couldn't list deleted workspaces: ${error.message}`);
    }
    let purged = 0;
    let skipped = 0;
    for (const row of data ?? []) {
      try {
        if (await this.purge(String(row.id))) purged += 1;
      } catch (err) {
        skipped += 1;
        log.error({ err, workspaceId: row.id }, 'Purging a deleted workspace failed; it will be tried again');
      }
    }
    return { purged, skipped };
  }

  /** True when the workspace is gone; false when files are left for the next run. */
  private async purge(workspaceId: string): Promise<boolean> {
    if (!isUuid(workspaceId)) throw new Error('Not a workspace id');
    const { supabase, storage, silo, upload } = this.deps;
    if (!storage.deleteWorkspaceObjects) throw new Error("This storage can't erase a workspace");
    // Once more: something may have been bought through a checkout page left open.
    await this.deps.stripe.cancelAllForWorkspace(workspaceId);

    const { data: assets, error } = await supabase
      .from('assets')
      .select('id, workspace_id')
      .eq('workspace_id', workspaceId)
      .order('id')
      .limit(ASSETS_PER_RUN);
    if (error) throw new Error(`Couldn't list files: ${error.message}`);

    for (const asset of assets ?? []) {
      const { data: rows, error: versionsError } = await supabase.from('asset_versions').select('*').eq('asset_id', asset.id);
      if (versionsError) throw new Error(`Couldn't list versions: ${versionsError.message}`);
      const versions = (rows ?? []).map((v: any) => ({
        id: v.id,
        assetId: v.asset_id,
        rawFileUrl: v.raw_file_url,
        hlsManifestUrl: v.hls_manifest_url,
        thumbnailUrl: v.thumbnail_url,
        siloArchiveKey: v.silo_archive_key ?? null,
      }));
      for (const { siloArchiveKey } of versions) {
        if (!siloArchiveKey || !isSiloKeyInWorkspace(siloArchiveKey, workspaceId)) continue;
        if (!silo.isConfigured()) throw new Error("The Silo isn't configured, so its copies can't be erased");
        await silo.deleteArchiveObject(siloArchiveKey);
      }
      await upload.deleteStoredFiles({ id: asset.id, workspaceId } as any, versions as any);
      // It doesn't throw: make sure the Stream copies are gone before their ids are.
      for (const version of versions) {
        for (const value of [version.rawFileUrl, version.hlsManifestUrl]) {
          const media = parseStoredMedia(value);
          if (media?.kind !== 'stream' || !storage.getStreamVideo) continue;
          const left = await storage.getStreamVideo(media.uid);
          if (left && (left.creator ?? left.workspaceId) === workspaceId) throw new Error('A Stream video is still there');
        }
      }
      const { error: rowError } = await supabase.from('assets').delete().eq('id', asset.id).eq('workspace_id', workspaceId);
      if (rowError) throw new Error(`Couldn't delete a file's row: ${rowError.message}`);
    }
    if ((assets ?? []).length === ASSETS_PER_RUN) return false;

    // Covers, logos, photos, and anything no row points at.
    await storage.deleteWorkspaceObjects(workspaceId);
    const { error: deleteError } = await supabase
      .from('workspaces')
      .delete()
      .eq('id', workspaceId)
      .not('deletion_requested_at', 'is', null);
    if (deleteError) throw new Error(`Couldn't delete the workspace: ${deleteError.message}`);
    log.info({ workspaceId }, 'Deleted workspace erased');
    return true;
  }
}
