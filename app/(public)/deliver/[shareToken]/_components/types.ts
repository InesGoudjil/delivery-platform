import type { DeliveryRoomTotals } from "@/core/entities/delivery";

export type { DeliveryRoomTotals };

export interface AssetVersionItem {
  id: string;
  versionNumber: number;
  rawFileUrl: string;
  downloadUrl?: string | null;
  hlsManifestUrl?: string | null;
  thumbnailUrl?: string | null;
  fileSizeBytes?: number | null;
  durationSeconds?: number | null;
  transcodingStatus?: string | null;
  isActiveVersion?: boolean;
  createdAt?: string;
}

export interface FeedbackReplyItem {
  id: string;
  feedbackId: string;
  authorName: string;
  commentText: string;
  createdAt: string;
  updatedAt?: string;
  /** False when this viewer can't edit, resolve or delete it (the server enforces this too). */
  canModify?: boolean;
}

export interface FeedbackItem {
  id: string;
  assetVersionId: string;
  authorName: string;
  commentText: string;
  timestampSeconds?: number | null;
  isResolved: boolean;
  createdAt: string;
  updatedAt?: string;
  replies?: FeedbackReplyItem[];
  /** False when this viewer can't edit, resolve or delete it (the server enforces this too). */
  canModify?: boolean;
}

export interface DeliveryAssetItem {
  id: string;
  title: string;
  type: string;
  aspectRatio?: string;
  isApproved?: boolean;
  sortOrder?: number;
  createdAt?: string;
  versions: AssetVersionItem[];
  activeVersion?: AssetVersionItem | null;
  feedback: FeedbackItem[];
}

export interface DeliveryAppearance {
  cardSize?: "S" | "M" | "L";
  aspectRatioSetting?: "masonry" | "16:9" | "1:1" | "9:16";
  thumbnailScale?: "Fit" | "Fill";
  showCardInfo?: boolean;
  watermarkMedia?: boolean;
  coverThumbnailUrl?: string | null;
}

export interface DeliveryRoomProps {
  delivery: {
    id: string;
    workspaceId: string;
    title: string;
    description?: string | null;
    shareToken: string;
    status: "draft" | "in_review" | "approved" | "archived";
    isDownloadAllowed: boolean;
    isCommentAllowed?: boolean;
    /** False when this visitor's link can't approve: the room shows approval status only. */
    isApproveAllowed?: boolean;
    isWatermarked: boolean;
    appearance?: DeliveryAppearance | null;
    approvedAt?: string | null;
    approvedByName?: string | null;
    expiresAt?: string | null;
    location?: string | null;
    deliveryDate?: string | null;
    createdAt?: string;
  };
  workspace: {
    brandName: string;
    slug: string;
    logoUrl?: string | null;
    accentColor?: string | null;
    /** The studio's WhatsApp number (from its portfolio settings), once the room is open. */
    whatsappNumber?: string | null;
  };
  clientName?: string | null;
  brandingLocation?: string | null;
  /** The first page of files (lib/client-room/content.ts ROOM_PAGE_SIZE); more load as the client scrolls. */
  initialAssets: DeliveryAssetItem[];
  /** More files after the first page. */
  initialHasMore?: boolean;
  /** Counts and size for the whole delivery. Null: work them out from initialAssets. */
  initialTotals?: DeliveryRoomTotals | null;
  isPasscodeProtected: boolean;
  isInitiallyUnlocked: boolean;
  currentUser?: {
    id: string;
    name?: string | null;
    email?: string | null;
  } | null;
  isWorkspaceMember?: boolean;
  whiteLabel?: boolean;
  /**
   * Set when this room is the site's demo room (/demo). "visitor": what they do stays in their
   * browser (the server refuses it anyway). "member": a member of the demo's workspace, whose
   * comments and approvals are saved and seen by every visitor.
   */
  demoMode?: DemoRoomMode | null;
}

export type DemoRoomMode = "visitor" | "member";

export type AssetFilterTab = "all" | "video" | "photo";
