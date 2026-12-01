export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer';
export type InvitationStatus = 'pending' | 'accepted' | 'expired' | 'revoked';

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  joinedAt: string;
  /** The plan has no seat for them: they can look, not change. */
  readOnlyAt?: string | null;
}

export interface WorkspaceInvitation {
  id: string;
  workspaceId: string;
  inviterId: string;
  email: string;
  role: 'admin' | 'editor' | 'viewer';
  token: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

/** An invitation just created or sent again, and whether its email went out. */
export interface SentInvitation extends WorkspaceInvitation {
  emailSent: boolean;
}

export interface EnrichedWorkspaceMember extends WorkspaceMember {
  name: string;
  email?: string | null;
  avatarUrl?: string | null;
  isOwner?: boolean;
}
