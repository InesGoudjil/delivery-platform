export type DeliveryStatus = "draft" | "in_review" | "approved" | "archived";
export type SiloStatus = "archiving" | "archived" | "restoring" | "restored";

export interface DeliveryAppearanceSettings {
  cardSize: "S" | "M" | "L";
  aspectRatioSetting: "masonry" | "16:9" | "1:1" | "9:16";
  thumbnailScale: "Fit" | "Fill";
  showCardInfo: boolean;
  watermarkMedia: boolean;
  coverThumbnailUrl?: string | null;
}

export interface Delivery {
  id: string;
  workspaceId: string;
  clientId?: string | null;
  title: string;
  description?: string | null;
  shareToken: string;
  passcodeHash?: string | null;
  status: DeliveryStatus;
  isDownloadAllowed: boolean;
  isCommentAllowed: boolean;
  notifyOnDownload: boolean;
  isWatermarked: boolean;
  appearance?: DeliveryAppearanceSettings | null;
  approvedAt?: string | null;
  approvedByName?: string | null;
  expiresAt?: string | null;
  location?: string | null;
  deliveryDate?: string | null;
  siloStatus?: SiloStatus | null;
  siloArchivedAt?: string | null;
  siloRestoreRequestedAt?: string | null;
  siloRestoreTier?: "Bulk" | "Standard" | null;
  siloRestoredAt?: string | null;
  siloMetadata?: Record<string, any> | null;
  /** The room Trash restores into. Set by the server only. */
  isRecovery?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDeliveryDTO {
  workspaceId: string;
  clientId?: string | null;
  title: string;
  description?: string | null;
  shareToken?: string;
  passcodeHash?: string | null;
  status?: DeliveryStatus;
  isDownloadAllowed?: boolean;
  isCommentAllowed?: boolean;
  notifyOnDownload?: boolean;
  isWatermarked?: boolean;
  appearance?: DeliveryAppearanceSettings | null;
  expiresAt?: string | null;
  location?: string | null;
  deliveryDate?: string | null;
  siloStatus?: SiloStatus | null;
  siloArchivedAt?: string | null;
  siloRestoreRequestedAt?: string | null;
  siloRestoreTier?: "Bulk" | "Standard" | null;
  siloRestoredAt?: string | null;
  siloMetadata?: Record<string, any> | null;
  isRecovery?: boolean;
}

/**
 * Whether a room counts against the plan's limit. The recovery room doesn't while it's the draft
 * the server made; turned into anything else, it's a client room like the others.
 */
export function countsAsRoom(delivery: Pick<Delivery, "status" | "isRecovery">): boolean {
  if (delivery.status === "archived") return false;
  return !(delivery.isRecovery && delivery.status === "draft");
}

export const IN_SILO_MESSAGE = "This project is in The Silo. Restore it before changing it.";

export const IN_SILO_LINK_MESSAGE = "This project is in The Silo, so its client link is closed. Restore it before sharing it.";

/** In The Silo or on its way in or out: its files and status can't change (the database refuses too). */
export function isInSilo(delivery: Pick<Delivery, "siloStatus"> | null | undefined): boolean {
  const status = delivery?.siloStatus;
  return status === "archiving" || status === "archived" || status === "restoring";
}

/** What the client link allows. Parts depend on the plan, so only the server writes these. */
export type DeliveryLinkSettings = Pick<
  CreateDeliveryDTO,
  "shareToken" | "passcodeHash" | "expiresAt" | "isDownloadAllowed" | "isCommentAllowed" | "notifyOnDownload"
>;

export interface UpdateDeliveryDTO extends Partial<CreateDeliveryDTO> {
  approvedAt?: string | null;
  approvedByName?: string | null;
}

/** What a client room shows for the whole delivery, whichever page of files is loaded. */
export interface DeliveryRoomTotals {
  totalCount: number;
  approvedCount: number;
  videoCount: number;
  photoCount: number;
  totalSizeBytes: number;
}

export interface DeliverySummaryItem {
  id: string;
  workspaceId: string;
  clientId?: string | null;
  title: string;
  description?: string | null;
  shareToken: string;
  status: DeliveryStatus;
  isDownloadAllowed: boolean;
  isCommentAllowed: boolean;
  passcodeProtected: boolean;
  clientName: string;
  assetsCount: number;
  commentsCount: number;
  activeVersionNumber?: number | null;
  activeDurationSeconds?: number | null;
  createdAt: string;
  updatedAt: string;
  /** When the room was approved, and by whom. */
  approvedAt?: string | null;
  approvedByName?: string | null;
  /** Unresolved notes written by clients (guests). The studio's own notes don't count. */
  openNotesCount?: number;
  /** The newest note or reply, from anyone. */
  lastNoteAt?: string | null;
  /**
   * The last time a client opened, or downloaded from, any of the room's links. null: never.
   * Left out when the links couldn't be read, so "never" isn't claimed by mistake.
   */
  lastOpenedAt?: string | null;
  lastDownloadedAt?: string | null;
  /** The latest of: notes, replies, client visits and downloads, new files, approval, room edits. */
  lastActivityAt?: string | null;
}

