import { SupabaseClient } from '@supabase/supabase-js';
import { Database } from '@/types/database.types';
import { Feedback, FeedbackReply } from '@/core/entities/feedback';
import { IN_FILTER_CHUNK, inChunks } from './in-chunks';

/** The order comments are listed in: by timecode (comments without one last), then oldest first. */
function byTimecodeThenAge(a: Feedback, b: Feedback): number {
  const at = a.timestampSeconds;
  const bt = b.timestampSeconds;
  if (at !== bt) {
    if (at === null || at === undefined) return 1;
    if (bt === null || bt === undefined) return -1;
    return at - bt;
  }
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

export interface CreateFeedbackDTO {
  assetVersionId: string;
  authorUserId?: string | null;
  guestAuthorKeyHash?: string | null;
  authorName: string;
  commentText: string;
  timestampSeconds?: number | null;
  parentId?: string | null;
  /** The share link a guest comment came through (needs the share_links migration). */
  shareLinkId?: string | null;
}

export interface CreateFeedbackReplyDTO {
  feedbackId: string;
  authorUserId?: string | null;
  guestAuthorKeyHash?: string | null;
  authorName: string;
  commentText: string;
  /** The share link a guest reply came through (needs the share_links migration). */
  shareLinkId?: string | null;
}

export interface IFeedbackRepository {
  findById(id: string): Promise<Feedback | null>;
  findReplyById(id: string): Promise<FeedbackReply | null>;
  listByAssetVersionId(assetVersionId: string): Promise<Feedback[]>;
  listByAssetVersionIds(assetVersionIds: string[]): Promise<Feedback[]>;
  create(dto: CreateFeedbackDTO): Promise<Feedback>;
  update(id: string, data: Partial<Feedback>): Promise<Feedback>;
  resolve(id: string, isResolved: boolean): Promise<Feedback>;
  delete(id: string): Promise<void>;
  createReply(dto: CreateFeedbackReplyDTO): Promise<FeedbackReply>;
  updateReply(replyId: string, commentText: string): Promise<FeedbackReply>;
  deleteReply(replyId: string): Promise<void>;
  listRepliesByFeedbackId(feedbackId: string): Promise<FeedbackReply[]>;
  /** How far the signed-in member has seen each version's notes. null when it can't be read (before the migration). */
  listSeenThrough(assetVersionIds: string[]): Promise<Map<string, string> | null>;
  markSeen(userId: string, assetVersionId: string, through: string): Promise<void>;
  /** The newest unresolved client note on the delivery's files that aren't in Trash. */
  findNewestOpenClientNote(deliveryId: string): Promise<{ id: string; assetId: string } | null>;
}

export class SupabaseFeedbackRepository implements IFeedbackRepository {
  constructor(private readonly supabase: SupabaseClient<Database>) {}

  private mapReplyRowToEntity(row: any): FeedbackReply {
    return {
      id: row.id,
      feedbackId: row.feedback_id,
      authorUserId: row.author_user_id,
      guestAuthorKeyHash: row.guest_author_key_hash ?? null,
      authorName: row.author_name,
      commentText: row.comment_text,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapRowToEntity(row: any): Feedback {
    const rawReplies = Array.isArray(row.feedback_replies)
      ? row.feedback_replies
      : Array.isArray(row.replies)
      ? row.replies
      : [];

    const replies: FeedbackReply[] = rawReplies
      .map((r: any) => this.mapReplyRowToEntity(r))
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    return {
      id: row.id,
      assetVersionId: row.asset_version_id,
      authorUserId: row.author_user_id,
      guestAuthorKeyHash: row.guest_author_key_hash ?? null,
      authorName: row.author_name,
      commentText: row.comment_text,
      timestampSeconds: row.timestamp_seconds !== null ? Number(row.timestamp_seconds) : null,
      isResolved: row.is_resolved ?? false,
      parentId: null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      replies,
    };
  }

  async findById(id: string): Promise<Feedback | null> {
    const { data, error } = await (this.supabase as any)
      .from('feedback')
      .select('*, feedback_replies(*)')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new Error(`Error fetching feedback: ${error.message}`);
    return data ? this.mapRowToEntity(data) : null;
  }

  async listByAssetVersionId(assetVersionId: string): Promise<Feedback[]> {
    const { data, error } = await (this.supabase as any)
      .from('feedback')
      .select('*, feedback_replies(*)')
      .eq('asset_version_id', assetVersionId)
      .order('timestamp_seconds', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });

    if (error) throw new Error(`Error listing feedback: ${error.message}`);
    return data ? data.map((r: any) => this.mapRowToEntity(r)) : [];
  }

  async listByAssetVersionIds(assetVersionIds: string[]): Promise<Feedback[]> {
    if (!assetVersionIds || assetVersionIds.length === 0) return [];
    const rows = await inChunks<Feedback>(assetVersionIds, async (chunk) => {
      const { data, error } = await (this.supabase as any)
        .from('feedback')
        .select('*, feedback_replies(*)')
        .in('asset_version_id', chunk)
        .order('timestamp_seconds', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });

      if (error) throw new Error(`Error listing feedback by version IDs: ${error.message}`);
      return data ? data.map((r: any) => this.mapRowToEntity(r)) : [];
    });
    // Several chunks: put the rows back in the query's order (timecode, nulls last, then age).
    return new Set(assetVersionIds).size > IN_FILTER_CHUNK ? rows.sort(byTimecodeThenAge) : rows;
  }

  async create(dto: CreateFeedbackDTO): Promise<Feedback> {
    const { data, error } = await (this.supabase as any)
      .from('feedback')
      .insert({
        asset_version_id: dto.assetVersionId,
        author_user_id: dto.authorUserId,
        guest_author_key_hash: dto.guestAuthorKeyHash ?? null,
        author_name: dto.authorName,
        comment_text: dto.commentText,
        timestamp_seconds: dto.timestampSeconds,
        // Only sent when set, so comments keep working before the column exists.
        ...(dto.shareLinkId ? { share_link_id: dto.shareLinkId } : {}),
      })
      .select('*, feedback_replies(*)')
      .single();

    if (error) throw new Error(`Failed to create feedback: ${error.message}`);
    return this.mapRowToEntity(data);
  }

  async update(id: string, data: Partial<Feedback>): Promise<Feedback> {
    const payload: any = {};
    if (data.commentText !== undefined) payload.comment_text = data.commentText;
    if (data.timestampSeconds !== undefined) payload.timestamp_seconds = data.timestampSeconds;
    if (data.isResolved !== undefined) payload.is_resolved = data.isResolved;

    const { data: updated, error } = await (this.supabase as any)
      .from('feedback')
      .update(payload)
      .eq('id', id)
      .select('*, feedback_replies(*)')
      .single();

    if (error) throw new Error(`Failed to update feedback: ${error.message}`);
    return this.mapRowToEntity(updated);
  }

  async resolve(id: string, isResolved: boolean): Promise<Feedback> {
    const { data, error } = await (this.supabase as any)
      .from('feedback')
      .update({ is_resolved: isResolved })
      .eq('id', id)
      .select('*, feedback_replies(*)')
      .single();

    if (error) throw new Error(`Failed to resolve feedback: ${error.message}`);
    return this.mapRowToEntity(data);
  }

  async delete(id: string): Promise<void> {
    const { data, error } = await (this.supabase as any)
      .from('feedback')
      .delete()
      .eq('id', id)
      .select('id');

    if (error) throw new Error(`Failed to delete feedback: ${error.message}`);
    if (!data || data.length === 0) throw new Error('Comment not found, or you can\'t delete it.');
  }

  async createReply(dto: CreateFeedbackReplyDTO): Promise<FeedbackReply> {
    const { data, error } = await (this.supabase as any)
      .from('feedback_replies')
      .insert({
        feedback_id: dto.feedbackId,
        author_user_id: dto.authorUserId,
        guest_author_key_hash: dto.guestAuthorKeyHash ?? null,
        author_name: dto.authorName,
        comment_text: dto.commentText,
        ...(dto.shareLinkId ? { share_link_id: dto.shareLinkId } : {}),
      })
      .select()
      .single();

    if (error) throw new Error(`Failed to create feedback reply: ${error.message}`);
    return this.mapReplyRowToEntity(data);
  }

  async updateReply(replyId: string, commentText: string): Promise<FeedbackReply> {
    const { data, error } = await (this.supabase as any)
      .from('feedback_replies')
      .update({ comment_text: commentText })
      .eq('id', replyId)
      .select()
      .single();

    if (error) throw new Error(`Failed to update feedback reply: ${error.message}`);
    return this.mapReplyRowToEntity(data);
  }

  async deleteReply(replyId: string): Promise<void> {
    const { data, error } = await (this.supabase as any)
      .from('feedback_replies')
      .delete()
      .eq('id', replyId)
      .select('id');

    if (error) throw new Error(`Failed to delete feedback reply: ${error.message}`);
    if (!data || data.length === 0) throw new Error('Reply not found, or you can\'t delete it.');
  }

  async findReplyById(id: string): Promise<FeedbackReply | null> {
    const { data, error } = await (this.supabase as any)
      .from('feedback_replies')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new Error(`Error fetching feedback reply: ${error.message}`);
    return data ? this.mapReplyRowToEntity(data) : null;
  }

  async listRepliesByFeedbackId(feedbackId: string): Promise<FeedbackReply[]> {
    const { data, error } = await (this.supabase as any)
      .from('feedback_replies')
      .select('*')
      .eq('feedback_id', feedbackId)
      .order('created_at', { ascending: true });

    if (error) throw new Error(`Failed to list feedback replies: ${error.message}`);
    return data ? data.map((r: any) => this.mapReplyRowToEntity(r)) : [];
  }

  async listSeenThrough(assetVersionIds: string[]): Promise<Map<string, string> | null> {
    try {
      const rows = await inChunks<{ asset_version_id: string; seen_through: string }>(assetVersionIds, async (chunk) => {
        const { data, error } = await (this.supabase as any)
          .from('feedback_seen')
          .select('asset_version_id, seen_through')
          .in('asset_version_id', chunk);
        if (error) throw new Error(error.message);
        return data ?? [];
      });
      return new Map(rows.map((row) => [row.asset_version_id, row.seen_through]));
    } catch {
      return null;
    }
  }

  async markSeen(userId: string, assetVersionId: string, through: string): Promise<void> {
    // A database trigger keeps the later time, so an older tab can't move it back.
    const { error } = await (this.supabase as any)
      .from('feedback_seen')
      .upsert(
        { user_id: userId, asset_version_id: assetVersionId, seen_through: through },
        { onConflict: 'user_id,asset_version_id' }
      );
    if (error) throw new Error(`Failed to mark notes as seen: ${error.message}`);
  }

  async findNewestOpenClientNote(deliveryId: string): Promise<{ id: string; assetId: string } | null> {
    const { data, error } = await (this.supabase as any)
      .from('feedback')
      .select('id, asset_versions!inner(asset_id, assets!inner(delivery_id, is_archived))')
      .eq('asset_versions.assets.delivery_id', deliveryId)
      .eq('asset_versions.assets.is_archived', false)
      .is('author_user_id', null)
      .not('is_resolved', 'is', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(`Error finding the newest open note: ${error.message}`);
    return data ? { id: data.id, assetId: data.asset_versions.asset_id } : null;
  }
}
