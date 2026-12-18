import type { SupabaseClient } from "@supabase/supabase-js";

/** The migration 20261210120000_silo.sql isn't there yet. */
export class SiloNotInstalledError extends Error {
  constructor() {
    super("The Silo isn't set up in this database yet.");
    this.name = "SiloNotInstalledError";
  }
}

export interface SiloUsage {
  capacityBytes: number;
  usedBytes: number;
  reservedBytes: number;
  /** What may be restored in a year. */
  allowanceBytes: number;
  restoredBytes: number;
  /** When the add-on ended, while there's no capacity. */
  lapsedAt: string | null;
}

export interface SiloActivity {
  id: string;
  title: string;
  action: "archive_started" | "archived" | "archive_failed" | "restore_started" | "restored" | "restore_failed" | "deleted";
  /** Null when nobody is on record. */
  actor: string | null;
  bytes: number;
  created_at: string;
}

type SiloCheckLease = { check_id: string; token: string };
/** How the archive bucket compares with the database. */
export interface SiloCheckStatus {
  finished_at: string | null;
  objects: number | null;
  partial: boolean;
  /** Why the running comparison can't go on. */
  error: string | null;
  open: number;
  untold: number;
  sample: { archive_key: string; problem: "missing" | "extra" | "size" | "class" | "lost"; detail: string | null; found_at: string }[];
}

export interface SiloBilling {
  /** Storage we gave, which is then the total. Null when none was given. */
  grantedTb: number | null;
  /** The paid add-on, unless it has ended. */
  paid: { subscriptionId: string; tb: number; status: string; renewsAt: string | null; cancelAt: string | null } | null;
}

export type SiloBlockerCode =
  | "not_found" | "busy" | "recovery" | "empty" | "uploading" | "no_master" | "shared" | "portfolio" | "no_capacity" | "capacity";
export interface SiloBlocker {
  code: SiloBlockerCode;
  count?: number;
  free?: number;
}
export interface SiloPrecheck {
  blockers: SiloBlocker[];
  bytes?: number;
  files?: number;
  job_id?: string;
}

export interface SiloRestoreStart {
  job_id?: string;
  bytes?: number;
  error?: "not_found" | "busy" | "missing" | "locked" | "allowance" | "storage";
  left?: number;
  needed?: number;
  count?: number;
}

export interface SiloJob {
  id: string;
  workspace_id: string;
  delivery_id: string;
  kind: "archive" | "restore";
  state: "queued" | "waiting" | "cleanup" | "done" | "failed";
  bytes: number;
  attempts: number;
  lease_token: string;
  thaw_requested_at: string | null;
  created_at: string;
}

export interface SiloFile {
  version_id: string;
  asset_id: string;
  title: string;
  asset_type: string;
  version_number: number;
  raw_file_url: string;
  hls_manifest_url: string | null;
  file_size_bytes: number;
  object_id: string | null;
  object_job: string | null;
  archive_key: string | null;
  object_state: "uploading" | "stored" | null;
  object_bytes: number | null;
  sha256: string | null;
  content_type: string | null;
  source_url: string | null;
  stream_uid: string | null;
  copied: boolean;
  source_deleted: boolean;
}

export type SiloStage = "store" | "clean" | "thaw" | "copy" | "stream";

/** A job that needs a person. */
export interface SiloProblem {
  job_id: string;
  workspace_id: string;
  brand_name: string;
  title: string;
  kind: "archive" | "restore";
  problem: string;
  since: string;
  last_error: string | null;
}

export interface SiloListItem {
  delivery_id: string;
  title: string;
  silo_status: "archiving" | "archived" | "restoring" | "restored" | null;
  archived_at: string | null;
  bytes: number;
  files: number;
  job_kind: "archive" | "restore" | null;
  job_state: SiloJob["state"] | null;
  job_message: string | null;
  job_at: string | null;
}

export interface SiloOverviewRow {
  workspace_id: string;
  brand_name: string;
  slug: string;
  capacity_bytes: number;
  used_bytes: number;
  restored_bytes: number;
  lapsed_at: string | null;
  live_jobs: number;
  failed_jobs: number;
}

type Rpc = Pick<SupabaseClient<any, any, any>, "rpc">;

/**
 * The Silo's database functions (20261210120000_silo.sql). Service role only: authorize first.
 * Everything goes through functions, so the rules live in one place and are tested as they run.
 */
export class SiloRepository {
  constructor(private readonly client: Rpc) {}

  private async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.client.rpc(name, args);
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") throw new SiloNotInstalledError();
      throw Object.assign(new Error(error.message), { code: error.code });
    }
    return data as T;
  }

  async billing(workspaceId: string): Promise<SiloBilling> {
    const [row] = await this.call<any[]>("silo_billing", { p_workspace: workspaceId });
    return {
      grantedTb: row?.granted_tb == null ? null : Number(row.granted_tb),
      paid: row?.subscription_id
        ? { subscriptionId: row.subscription_id, tb: Number(row.paid_tb), status: row.status, renewsAt: row.current_period_end, cancelAt: row.cancel_at }
        : null,
    };
  }
  async usage(workspaceId: string): Promise<SiloUsage> {
    const [row] = await this.call<any[]>("silo_usage", { p_workspace: workspaceId });
    return {
      capacityBytes: Number(row?.capacity_bytes ?? 0),
      usedBytes: Number(row?.used_bytes ?? 0),
      reservedBytes: Number(row?.reserved_bytes ?? 0),
      allowanceBytes: Number(row?.allowance_bytes ?? 0),
      restoredBytes: Number(row?.restored_bytes ?? 0),
      lapsedAt: row?.lapsed_at ?? null,
    };
  }
  precheck = (deliveryId: string) => this.call<SiloPrecheck>("silo_precheck", { p_delivery: deliveryId });
  startArchive = (deliveryId: string, userId: string | null) =>
    this.call<SiloPrecheck>("silo_start_archive", { p_delivery: deliveryId, p_user: userId });
  startRestore = (deliveryId: string, userId: string | null, storageMax: number) =>
    this.call<SiloRestoreStart>("silo_start_restore", { p_delivery: deliveryId, p_user: userId, p_storage_max: storageMax });
  claim = async (): Promise<SiloJob | null> =>
    (await this.call<SiloJob[]>("silo_claim", { p_lease_seconds: 1200 }))[0] ?? null;
  hold = (job: SiloJob) => this.call<unknown>("silo_hold", { p_job: job.id, p_token: job.lease_token });
  release = (
    job: SiloJob,
    next: { state?: "waiting" | "done"; inSeconds?: number; error?: string | null; message?: string | null; progress?: boolean }
  ) =>
    this.call<void>("silo_release", {
      p_job: job.id,
      p_token: job.lease_token,
      p_state: next.state ?? null,
      p_seconds: next.inSeconds ?? 0,
      p_error: next.error ?? null,
      p_message: next.message ?? null,
      p_progress: next.progress ?? false,
    });
  fail = (job: SiloJob, error: string, message: string) =>
    this.call<void>("silo_fail", { p_job: job.id, p_token: job.lease_token, p_error: error, p_message: message });
  /** The next files of a job's stage; an API answer holds 1,000 rows at most, so never all of them. */
  async next(job: SiloJob, stage: SiloStage, limit: number): Promise<SiloFile[]> {
    const rows = await this.call<any[]>("silo_job_next", { p_job: job.id, p_stage: stage, p_limit: limit });
    return rows.map((r) => ({
      ...r,
      file_size_bytes: Number(r.file_size_bytes),
      object_bytes: r.object_bytes === null ? null : Number(r.object_bytes),
    }));
  }
  /** What a restore still has to copy, and in how many seconds to look again. */
  async wait(job: SiloJob): Promise<{ left: number; seconds: number }> {
    const [row] = await this.call<any[]>("silo_job_wait", { p_job: job.id });
    return { left: Number(row?.files_left ?? 0), seconds: Number(row?.seconds ?? 5) };
  }
  thawAsked = (job: SiloJob, objectIds: string[], seconds: number) =>
    this.call<void>("silo_thaw_asked", { p_job: job.id, p_token: job.lease_token, p_objects: objectIds, p_seconds: seconds });
  wakeObject = (archiveKey: string) => this.call<boolean>("silo_wake_object", { p_key: archiveKey });
  /** Switches the whole delivery over: in for an archive, out for a restore. */
  commit = (job: SiloJob) => this.call<void>("silo_commit", { p_job: job.id, p_token: job.lease_token });
  problems = () => this.call<SiloProblem[]>("silo_problems", {});
  begin = (job: SiloJob, versionId: string, key: string, bytes: number, contentType: string | null) =>
    this.call<string>("silo_object_begin", {
      p_job: job.id, p_token: job.lease_token, p_version: versionId, p_key: key, p_bytes: bytes, p_content_type: contentType,
    });
  stored = (job: SiloJob, objectId: string, sha256: string, storageClass: string) =>
    this.call<void>("silo_object_stored", {
      p_job: job.id, p_token: job.lease_token, p_object: objectId, p_sha256: sha256, p_class: storageClass,
    });
  reuse = (job: SiloJob, objectId: string) =>
    this.call<void>("silo_object_reuse", { p_job: job.id, p_token: job.lease_token, p_object: objectId });
  sourceDeleted = (job: SiloJob, objectId: string) =>
    this.call<void>("silo_source_deleted", { p_job: job.id, p_token: job.lease_token, p_object: objectId });
  copied = (job: SiloJob, objectId: string) =>
    this.call<void>("silo_object_copied", { p_job: job.id, p_token: job.lease_token, p_object: objectId });
  streamMade = (job: SiloJob, versionId: string, source: string, hls: string, thumbnail: string) =>
    this.call<boolean>("silo_stream_made", {
      p_job: job.id, p_token: job.lease_token, p_version: versionId, p_source: source, p_hls: hls, p_thumbnail: thumbnail,
    });
  sweep = (limit: number) =>
    this.call<{ id: string; archive_key: string; workspace_id: string }[]>("silo_sweep", { p_limit: limit });
  objectDeleted = (objectId: string) => this.call<void>("silo_object_deleted", { p_object: objectId });
  deleteDelivery(deliveryId: string, userId: string | null): Promise<boolean> {
    return this.call("silo_delete_delivery", { p_delivery: deliveryId, p_user: userId });
  }

  activity(workspaceId: string, limit: number): Promise<SiloActivity[]> {
    return this.call("silo_activity", { p_workspace: workspaceId, p_limit: limit });
  }

  // What a deleted project leaves in active storage.
  leftovers(limit: number): Promise<{ delivery_id: string; workspace_id: string; asset_ids: string[] }[]> {
    return this.call("silo_leftovers_next", { p_limit: limit });
  }
  leftoversDone(deliveryId: string): Promise<void> {
    return this.call("silo_leftovers_done", { p_delivery: deliveryId });
  }
  unusedKeys(workspaceId: string, keys: string[]): Promise<string[]> {
    return this.call("silo_unused_keys", { p_workspace: workspaceId, p_keys: keys });
  }

  // The daily comparison with the bucket.
  async claimCheck(): Promise<{ check_id: string; token: string; after: string } | null> {
    return (await this.call<any[]>("silo_check_claim", {}))?.[0] ?? null;
  }
  checkPage(check: SiloCheckLease, until: string | null, objects: { key: string; sizeBytes: number; storageClass: string }[]): Promise<string[]> {
    return this.call("silo_check_page", {
      p_check: check.check_id, p_token: check.token, p_until: until,
      p_keys: objects.map((o) => o.key), p_sizes: objects.map((o) => o.sizeBytes), p_classes: objects.map((o) => o.storageClass),
    });
  }
  checkNext(check: SiloCheckLease, until: string | null, objects: number, missing: string[], partial: boolean): Promise<void> {
    return this.call("silo_check_next", {
      p_check: check.check_id, p_token: check.token, p_until: until, p_objects: objects, p_missing: missing, p_partial: partial,
    });
  }
  checkFailed(check: SiloCheckLease, error: string): Promise<void> {
    return this.call("silo_check_failed", { p_check: check.check_id, p_token: check.token, p_error: error });
  }
  checkStatus(): Promise<SiloCheckStatus> {
    return this.call("silo_check_status", {});
  }
  checkTold(): Promise<void> {
    return this.call("silo_check_told", {});
  }
  eraseWorkspace = (workspaceId: string, limit: number) =>
    this.call<{ id: string; archive_key: string }[]>("silo_erase_workspace", { p_workspace: workspaceId, p_limit: limit });
  list = (workspaceId: string) => this.call<SiloListItem[]>("silo_list", { p_workspace: workspaceId });
  overview = () => this.call<SiloOverviewRow[]>("silo_overview", {});
}
