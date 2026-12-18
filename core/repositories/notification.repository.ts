import { SupabaseClient } from '@supabase/supabase-js';
import { Database } from '@/types/database.types';
import { NotificationLog, NotificationChannel, NotificationStatus } from '@/core/entities/notification';

export interface CreateNotificationLogDTO {
  workspaceId: string;
  clientId?: string | null;
  projectId?: string | null;
  channel?: NotificationChannel;
  recipientPhone?: string | null;
  recipientEmail?: string | null;
  subject?: string | null;
  status?: NotificationStatus;
  providerMessageId?: string | null;
  errorMessage?: string | null;
}

export interface INotificationLogRepository {
  findById(id: string): Promise<NotificationLog | null>;
  listByWorkspaceId(workspaceId: string): Promise<NotificationLog[]>;
  listByProjectId(projectId: string): Promise<NotificationLog[]>;
  create(dto: CreateNotificationLogDTO): Promise<NotificationLog>;
  /** Whether an email about this delivery was sent to this address, so the client already has the link. */
  hasSentEmailForDelivery(deliveryId: string, recipientEmail: string): Promise<boolean>;
  updateStatus(
    id: string,
    status: NotificationStatus,
    providerMessageId?: string | null,
    errorMessage?: string | null
  ): Promise<NotificationLog>;
}

export class SupabaseNotificationLogRepository implements INotificationLogRepository {
  /**
   * `writer`: members read the history but only the server writes it
   * (20261215120000_team_security.sql). Authorize before anything that logs.
   */
  constructor(
    private readonly supabase: SupabaseClient<Database>,
    private readonly writer: SupabaseClient<Database> = supabase
  ) {}

  private mapRowToEntity(row: any): NotificationLog {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      clientId: row.client_id,
      projectId: row.project_id || row.delivery_id,
      channel: row.channel as NotificationChannel,
      recipientPhone: row.recipient_phone,
      recipientEmail: row.recipient_email,
      subject: row.subject,
      status: row.status as NotificationStatus,
      providerMessageId: row.provider_message_id,
      errorMessage: row.error_message,
      createdAt: row.created_at,
    };
  }

  async findById(id: string): Promise<NotificationLog | null> {
    const { data, error } = await (this.supabase as any)
      .from('notification_logs')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new Error(`Error fetching notification log: ${error.message}`);
    return data ? this.mapRowToEntity(data) : null;
  }

  async listByWorkspaceId(workspaceId: string): Promise<NotificationLog[]> {
    const { data, error } = await (this.supabase as any)
      .from('notification_logs')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });

    if (error) throw new Error(`Error listing notification logs: ${error.message}`);
    return data ? data.map((r: any) => this.mapRowToEntity(r)) : [];
  }

  async listByProjectId(projectId: string): Promise<NotificationLog[]> {
    const { data, error } = await (this.supabase as any)
      .from('notification_logs')
      .select('*')
      .or(`project_id.eq.${projectId},delivery_id.eq.${projectId}`)
      .order('created_at', { ascending: false });

    if (error) throw new Error(`Error listing notification logs: ${error.message}`);
    return data ? data.map((r: any) => this.mapRowToEntity(r)) : [];
  }

  async hasSentEmailForDelivery(deliveryId: string, recipientEmail: string): Promise<boolean> {
    const { data, error } = await (this.supabase as any)
      .from('notification_logs')
      .select('id')
      .eq('delivery_id', deliveryId)
      .eq('channel', 'email')
      .eq('recipient_email', recipientEmail.trim().toLowerCase())
      .eq('status', 'sent')
      .limit(1);

    if (error) throw new Error(`Failed to check notification logs: ${error.message}`);
    return (data?.length ?? 0) > 0;
  }

  async create(dto: CreateNotificationLogDTO): Promise<NotificationLog> {
    const { data, error } = await (this.writer as any)
      .from('notification_logs')
      .insert({
        workspace_id: dto.workspaceId,
        client_id: dto.clientId,
        delivery_id: dto.projectId,
        channel: dto.channel || 'whatsapp',
        recipient_phone: dto.recipientPhone || null,
        recipient_email: dto.recipientEmail || null,
        subject: dto.subject || null,
        status: dto.status || 'queued',
        provider_message_id: dto.providerMessageId,
        error_message: dto.errorMessage,
      })
      .select()
      .single();

    if (error) throw new Error(`Failed to create notification log: ${error.message}`);
    return this.mapRowToEntity(data);
  }

  async updateStatus(
    id: string,
    status: NotificationStatus,
    providerMessageId?: string | null,
    errorMessage?: string | null
  ): Promise<NotificationLog> {
    const payload: any = { status };
    if (providerMessageId !== undefined) payload.provider_message_id = providerMessageId;
    if (errorMessage !== undefined) payload.error_message = errorMessage;

    const { data: updated, error } = await (this.writer as any)
      .from('notification_logs')
      .update(payload)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(`Failed to update notification status: ${error.message}`);
    return this.mapRowToEntity(updated);
  }
}
