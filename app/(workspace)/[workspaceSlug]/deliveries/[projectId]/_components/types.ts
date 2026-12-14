export interface AssetVersionItem {
  id: string;
  versionNumber: number;
  rawFileUrl: string;
  downloadUrl?: string | null;
  hlsManifestUrl?: string | null;
  thumbnailUrl?: string | null;
  durationSeconds?: number | null;
  fileSizeBytes: number;
  transcodingStatus: string;
  isActiveVersion: boolean;
  createdAt: string;
}

export interface FeedbackReplyItem {
  /** Written by the client, and new to this member when the page loaded. */
  isNew?: boolean;
  id: string;
  feedbackId: string;
  authorName: string;
  commentText: string;
  createdAt: string;
  updatedAt?: string;
}

export interface FeedbackItem {
  /** Written by the client, and new to this member when the page loaded. */
  isNew?: boolean;
  id: string;
  assetVersionId?: string;
  authorName: string;
  commentText: string;
  timestampSeconds?: number | null;
  createdAt: string;
  updatedAt?: string;
  isResolved?: boolean;
  replies?: FeedbackReplyItem[];
}

export interface GalleryItem {
  id: string;
  versionId?: string;
  versionNumber?: number;
  totalVersions?: number;
  versions?: AssetVersionItem[];
  title: string;
  type: "video" | "photo";
  aspectRatio: string;
  duration: string;
  src: string;
  status: "approved" | "review";
  rawUrl?: string;
  downloadUrl?: string;
  fileSizeBytes?: number;
  hlsUrl?: string | null;
  videoUrl?: string;
  feedback?: FeedbackItem[];
  createdAt?: string;
}

export interface AppearanceSettings {
  cardSize: "S" | "M" | "L";
  aspectRatioSetting: "masonry" | "16:9" | "1:1" | "9:16";
  thumbnailScale: "Fit" | "Fill";
  showCardInfo: boolean;
  watermarkMedia: boolean;
}

export interface UploadProgressState {
  fileName: string;
  fileSize: string;
  fileIndex: number;
  totalFiles: number;
  percentage: number;
}

export interface DeliveryDetailClientProps {
  workspace: {
    id: string;
    brandName: string;
    slug: string;
  };
  portfolio?: {
    id: string;
    slug: string;
    title: string;
  } | null;
  project: {
    id: string;
    title: string;
    description?: string | null;
    status: string;
    shareToken: string;
    /** The primary link's short code, when short links are on: what sharing sends. */
    shortCode?: string | null;
    isDownloadAllowed: boolean;
    isCommentAllowed?: boolean;
    notifyOnDownload?: boolean;
    passcodeProtected: boolean;
    clientName: string;
    clientEmail?: string | null;
    clientPhone?: string | null;
    expiresAt?: string | null;
    appearance?: AppearanceSettings | null;
    createdAt: string;
    updatedAt: string;
  };
  assets: Array<{
    id: string;
    title: string;
    type: string;
    aspectRatio?: string;
    isApproved?: boolean;
    versions: AssetVersionItem[];
    activeVersion?: AssetVersionItem | null;
    feedback?: FeedbackItem[];
    createdAt?: string;
  }>;
  initialTotalAssetsCount?: number;
  initialApprovedCount?: number;
  initialHasMore?: boolean;
  initialFeedback: FeedbackItem[];
  /** Opened with ?notes=open: the note to show, or null when none is open any more. */
  openNote?: { assetId: string; noteId: string } | null;
  features?: Record<string, any>;
  /** CineSpace's WhatsApp sender is set up, so review links can go out on WhatsApp. */
  whatsappAvailable?: boolean;
  /** The viewer is an admin or owner, so they may change the client link's settings. */
  canManageLinks?: boolean;
  /** The share_links migration is applied: the delivery can have several links (Links dialog). */
  linksEnabled?: boolean;
}
