import { WorkspaceMember, WorkspaceInvitation, WorkspaceRole, InvitationStatus, EnrichedWorkspaceMember, SentInvitation } from '@/core/entities/workspace-member';
import type { Workspace } from '@/core/entities/workspace';
import { IWorkspaceMemberRepository, IWorkspaceInvitationRepository } from '@/core/repositories/workspace-member.repository';
import { IWorkspaceFeaturesRepository, IWorkspaceRepository } from '@/core/repositories/workspace.repository';
import { IUserProfileRepository } from '@/core/repositories/user-profile.repository';
import { ASSIGNABLE_WORKSPACE_ROLES, type AssignableWorkspaceRole } from '@/lib/validations/members';
import { NotificationService, type NotificationRecipient } from './notification.service';
import type { IAuthEmailLookup } from '@/core/repositories/auth-user-email.repository';
import { SEAT_LIMIT_MESSAGE, WORKSPACE_CLOSED_MESSAGE, planLimitMessage } from '@/lib/plan-limits';
import type { SubscriptionService } from './subscription.service';
import { createScopedLogger } from '@/lib/logger';

const log = createScopedLogger({ service: 'MemberService' });

/** What the invitation email promises ("The invite works for 7 days"), and the column's default. */
const INVITATION_DAYS = 7;

/** The signed-in user accepting an invitation, as Supabase Auth reports them. */
export interface InvitationAcceptor {
  id: string;
  email?: string | null;
  /** auth.users.email_confirmed_at: only a confirmed address shows the caller owns the invited inbox. */
  emailConfirmedAt?: string | null;
}

/** Why a signed-in user can't accept an invitation. */
export type InvitationAcceptBlocker = 'wrong_email' | 'unconfirmed_email';

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

/**
 * Whether `acceptor` may accept an invitation sent to `invitedEmail`: their account's email must be
 * the invited address (ignoring case and surrounding spaces), and confirmed. Null when they may.
 */
export function getInvitationAcceptBlocker(
  invitedEmail: string,
  acceptor: Pick<InvitationAcceptor, 'email' | 'emailConfirmedAt'>
): InvitationAcceptBlocker | null {
  const email = normalizeEmail(acceptor.email);
  if (!email || email !== normalizeEmail(invitedEmail)) return 'wrong_email';
  if (!acceptor.emailConfirmedAt) return 'unconfirmed_email';
  return null;
}

/** An invitation without an expiry date counts as expired, like the database's `expires_at > now()` checks. */
export function isInvitationExpired(invite: Pick<WorkspaceInvitation, 'expiresAt'>, now: Date = new Date()): boolean {
  const expiresAt = invite.expiresAt ? new Date(invite.expiresAt).getTime() : NaN;
  return Number.isNaN(expiresAt) || expiresAt <= now.getTime();
}

const INVITATION_INVALID = 'This invitation link is invalid. Ask the workspace admin to send you a new one.';
const INVITATION_ACCEPTED = 'This invitation has already been accepted.';
const INVITATION_REVOKED = 'This invitation was revoked. Ask the workspace admin to send you a new one.';
const INVITATION_EXPIRED = 'This invitation has expired. Ask the workspace admin to send you a new one.';

/** Why an invitation in `status` can't be accepted. */
function unavailableInvitationMessage(status: InvitationStatus | undefined): string {
  switch (status) {
    case 'accepted':
      return INVITATION_ACCEPTED;
    case 'revoked':
      return INVITATION_REVOKED;
    case 'expired':
    case 'pending': // still pending but not claimable: its expiry date has passed
      return INVITATION_EXPIRED;
    default:
      return INVITATION_INVALID;
  }
}

function acceptBlockerMessage(blocker: InvitationAcceptBlocker, invitedEmail: string): string {
  return blocker === 'wrong_email'
    ? `This invitation was sent to ${invitedEmail}. Sign in with that email address to accept it.`
    : `Confirm your email address (${invitedEmail}) before accepting this invitation: open the confirmation link we emailed you.`;
}

/** Owners and admins manage members and invitations, like has_workspace_role(..., 'admin') in the database. */
function managesMembers(role: WorkspaceRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

function isAssignableRole(role: unknown): role is AssignableWorkspaceRole {
  return (ASSIGNABLE_WORKSPACE_ROLES as readonly unknown[]).includes(role);
}

/** The owner in workspaces.owner_id is a member even without a workspace_members row. */
function ownerMembership(workspace: Workspace): WorkspaceMember {
  return {
    id: `owner_${workspace.id}`,
    workspaceId: workspace.id,
    userId: workspace.ownerId,
    role: 'owner',
    joinedAt: workspace.createdAt,
  };
}

/** A read-only member ranks as a viewer, as in has_workspace_role(). */
function effective(member: WorkspaceMember | null): WorkspaceMember | null {
  return member?.readOnlyAt ? { ...member, role: 'viewer' } : member;
}

export class MemberService {
  constructor(
    private readonly memberRepo: IWorkspaceMemberRepository,
    private readonly invitationRepo: IWorkspaceInvitationRepository,
    private readonly featuresRepo: IWorkspaceFeaturesRepository,
    private readonly workspaceRepo?: IWorkspaceRepository,
    private readonly userProfileRepo?: IUserProfileRepository,
    private readonly notificationService?: NotificationService,
    private readonly systemMemberRepo?: IWorkspaceMemberRepository,
    private readonly subscriptionService?: SubscriptionService,
    private readonly authEmails?: IAuthEmailLookup,
    /** Service role: an invitee can't read the workspace they're about to join. */
    private readonly systemWorkspaceRepo?: IWorkspaceRepository,
    /** Service role: people can't read each other's profiles. Only for members of a workspace the caller can list. */
    private readonly systemProfileRepo?: IUserProfileRepository
  ) {}

  /**
   * The team, the owner first and then the longest-standing. Who's listed goes through the caller's
   * session; names and addresses are then read by the server. `withEmails` is for the Team page.
   */
  async listMembers(workspaceId: string, options: { withEmails?: boolean } = {}): Promise<EnrichedWorkspaceMember[]> {
    const rawMembers = await this.memberRepo.listByWorkspaceId(workspaceId);
    const workspace = this.workspaceRepo ? await this.workspaceRepo.findById(workspaceId) : null;

    const memberList = [...rawMembers];
    // Ensure workspace owner is present in the list even if not yet in workspace_members table
    if (workspace && !memberList.some((m) => m.userId === workspace.ownerId)) {
      memberList.unshift(ownerMembership(workspace));
    }

    const profiles = this.systemProfileRepo ?? this.userProfileRepo;
    const emails = options.withEmails
      ? await this.authEmails?.emailsByUserId(memberList.map((m) => m.userId)).catch(() => undefined)
      : undefined;

    const enriched: EnrichedWorkspaceMember[] = await Promise.all(
      memberList.map(async (m) => {
        let name = 'Team Collaborator';
        let avatarUrl: string | null = null;
        const email: string | null = emails?.get(m.userId) ?? null;

        if (profiles) {
          try {
            const profile = await profiles.findById(m.userId);
            if (profile?.fullName) name = profile.fullName;
            if (profile?.avatarUrl) avatarUrl = profile.avatarUrl;
          } catch {
            // Ignore profile resolution error
          }
        }

        if (workspace && m.userId === workspace.ownerId && name === 'Team Collaborator') {
          name = workspace.brandName ? `${workspace.brandName} (Owner)` : 'Workspace Owner';
        }

        return {
          ...m,
          name,
          email,
          avatarUrl,
          isOwner: m.role === 'owner' || (workspace ? m.userId === workspace.ownerId : false),
        };
      })
    );

    // Postgres returns rows in no particular order, so they'd move after a role change.
    const rank = (m: EnrichedWorkspaceMember) => (workspace && m.userId === workspace.ownerId ? 0 : 1);
    return enriched.sort(
      (a, b) => rank(a) - rank(b) || Date.parse(a.joinedAt) - Date.parse(b.joinedAt) || String(a.id).localeCompare(String(b.id))
    );
  }

  /**
   * The people who get a studio alert (by default the owners and admins), each with the address to write to.
   * Addresses come from Supabase Auth, because listMembers doesn't carry them. Nobody without an address is listed.
   */
  async listNotificationRecipients(
    workspaceId: string,
    roles: readonly string[] = ['owner', 'admin']
  ): Promise<NotificationRecipient[]> {
    const members = (await this.listMembers(workspaceId)).filter((m) => roles.includes(m.role));
    if (members.length === 0 || !this.authEmails) return [];

    const emails = await this.authEmails.emailsByUserId(members.map((m) => m.userId));
    const recipients: NotificationRecipient[] = [];
    for (const member of members) {
      const email = emails.get(member.userId);
      if (!email) continue;
      recipients.push({ userId: member.userId, email, firstName: await this.firstNameOf(member.userId) });
    }
    return recipients;
  }

  private async firstNameOf(userId: string): Promise<string | null> {
    try {
      const profile = await (this.systemProfileRepo ?? this.userProfileRepo)?.findById(userId);
      return profile?.fullName?.trim().split(/\s+/)[0] || null;
    } catch {
      return null;
    }
  }

  async isMember(workspaceId: string, userId: string): Promise<boolean> {
    // The workspace (for its owner) and the member row are read at once: every workspace page
    // and many actions wait on this check.
    const [ws, member] = await Promise.all([
      this.loadWorkspace(workspaceId),
      this.memberRepo.findByWorkspaceAndUserId(workspaceId, userId),
    ]);
    if (ws && ws.ownerId === userId) return true;
    return Boolean(member);
  }

  /**
   * The user's membership: role "owner" for the owner in workspaces.owner_id, otherwise their
   * workspace_members row (where "owner" means a co-owner). Ranks like has_workspace_role().
   */
  async getMember(workspaceId: string, userId: string): Promise<WorkspaceMember | null> {
    // As memberIn, with the workspace and the member row read at once.
    const [workspace, row] = await Promise.all([
      this.loadWorkspace(workspaceId),
      this.memberRepo.findByWorkspaceAndUserId(workspaceId, userId),
    ]);
    if (workspace && workspace.ownerId === userId) return ownerMembership(workspace);
    return effective(row);
  }

  private async loadWorkspace(workspaceId: string): Promise<Workspace | null> {
    return this.workspaceRepo ? this.workspaceRepo.findById(workspaceId) : null;
  }

  private async memberIn(
    workspace: Workspace | null,
    workspaceId: string,
    userId: string,
    repo: IWorkspaceMemberRepository = this.memberRepo
  ): Promise<WorkspaceMember | null> {
    if (workspace && workspace.ownerId === userId) return ownerMembership(workspace);
    return effective(await repo.findByWorkspaceAndUserId(workspaceId, userId));
  }

  async getWorkspaceSeatStats(workspaceId: string): Promise<{
    maxSeats: number;
    activeCount: number;
    pendingCount: number;
    usedSeats: number;
    remainingSeats: number;
    canInvite: boolean;
  }> {
    let maxSeats = 1;
    if (this.subscriptionService) {
      const features = await this.subscriptionService.getFeatures(workspaceId);
      maxSeats = features.team_seats ?? 1;
    } else {
      const featuresRecord = await this.featuresRepo.findByWorkspaceId(workspaceId);
      maxSeats = featuresRecord?.features?.team_seats ?? 1;
    }

    const activeMembers = await this.listMembers(workspaceId);
    const pendingInvites = await this.invitationRepo.listPendingByWorkspaceId(workspaceId);

    const activeCount = activeMembers.length;
    const pendingCount = pendingInvites.length;
    const usedSeats = activeCount + pendingCount;
    const remainingSeats = Math.max(0, maxSeats - usedSeats);
    const canInvite = usedSeats < maxSeats;

    return {
      maxSeats,
      activeCount,
      pendingCount,
      usedSeats,
      remainingSeats,
      canInvite,
    };
  }

  async inviteMember(
    workspaceId: string,
    inviterId: string,
    email: string,
    role: AssignableWorkspaceRole = 'editor',
    options?: { inviterName?: string; origin?: string }
  ): Promise<SentInvitation> {
    if (!isAssignableRole(role)) {
      throw new Error('Invitations can only give the admin, editor or viewer role.');
    }

    // Invitations are written with the service role (no RLS), so the inviter is checked here too.
    const inviter = await this.getMember(workspaceId, inviterId);
    if (!managesMembers(inviter?.role)) {
      throw new Error('Permission denied: Only workspace owners and admins can invite team members.');
    }

    const cleanEmail = normalizeEmail(email);
    // Already here (the inviter included)? They'd use up a seat and change nothing.
    const members = await this.listMembers(workspaceId);
    const emails = await this.authEmails?.emailsByUserId(members.map((m) => m.userId));
    if (emails && [...emails.values()].some((address) => normalizeEmail(address) === cleanEmail)) {
      throw new Error(`${cleanEmail} is already a member of this workspace.`);
    }

    await this.invitationRepo.expireOverdue(workspaceId);
    const stats = await this.getWorkspaceSeatStats(workspaceId);

    if (!stats.canInvite) {
      throw new Error(
        `Your plan allows up to ${stats.maxSeats} team seat(s). You currently have ${stats.activeCount} member(s) and ${stats.pendingCount} pending invite(s). Remove someone, revoke an invitation, or upgrade your plan.`
      );
    }

    const pending = await this.invitationRepo.listPendingByWorkspaceId(workspaceId);
    if (pending.some((inv) => normalizeEmail(inv.email) === cleanEmail)) {
      throw new Error(`An invitation has already been sent to ${cleanEmail}.`);
    }

    const invitation = await this.invitationRepo.create({
      workspaceId,
      inviterId,
      email: cleanEmail,
      role,
    });

    return { ...invitation, emailSent: await this.emailInvitation(invitation, inviterId, options) };
  }

  /**
   * Emails a pending invitation again, good for another 7 days. The link stays the same; the person
   * who first sent it stays the inviter. Call it for owners and admins only.
   */
  async resendInvitation(
    invitationId: string,
    workspaceId: string,
    actorId: string,
    options?: { inviterName?: string; origin?: string }
  ): Promise<SentInvitation> {
    const actor = await this.getMember(workspaceId, actorId);
    if (!managesMembers(actor?.role)) {
      throw new Error('Permission denied: Only workspace owners and admins can invite team members.');
    }
    const invite = await this.findInvitation(invitationId, workspaceId);
    const renewed = await this.invitationRepo.extend(
      invite.id,
      new Date(Date.now() + INVITATION_DAYS * 86_400_000).toISOString()
    );
    return { ...renewed, emailSent: await this.emailInvitation(renewed, actorId, options) };
  }

  /** The invitation, when it belongs to this workspace. */
  async findInvitation(invitationId: string, workspaceId: string): Promise<WorkspaceInvitation> {
    const invite = await this.invitationRepo.findById(invitationId);
    if (!invite || invite.workspaceId !== workspaceId) {
      throw new Error('Invitation not found in this workspace.');
    }
    return invite;
  }

  /** Whether the email went out. Never throws: the invitation exists, and its link can be copied. */
  private async emailInvitation(
    invitation: WorkspaceInvitation,
    inviterId: string,
    options?: { inviterName?: string; origin?: string }
  ): Promise<boolean> {
    if (!this.notificationService) return false;
    const { workspaceId, email: recipientEmail, role } = invitation;
    try {
      let inviterName = options?.inviterName;
      if (!inviterName && this.userProfileRepo) {
        try {
          const profile = await this.userProfileRepo.findById(inviterId);
          if (profile?.fullName) inviterName = profile.fullName;
        } catch {
          // ignore lookup error
        }
      }

      const sent = await this.notificationService.sendMemberInvitationEmail({
        workspaceId,
        recipientEmail,
        inviterName: inviterName || "A team admin",
        inviteToken: invitation.token,
        role,
        origin: options?.origin,
      });
      if (!sent.success) log.error({ error: sent.error, workspaceId }, "Invitation email not sent");
      return sent.success;
    } catch (err) {
      log.error({ err, workspaceId }, "Failed to dispatch member invitation email");
      return false;
    }
  }

  /**
   * Pending invitations, join tokens included, as shown to `viewerId` on the members page: only
   * owners and admins see them, anyone else gets an empty list.
   */
  async listPendingInvitations(workspaceId: string, viewerId: string): Promise<WorkspaceInvitation[]> {
    const viewer = await this.getMember(workspaceId, viewerId);
    if (!managesMembers(viewer?.role)) return [];
    return this.invitationRepo.listPendingByWorkspaceId(workspaceId);
  }

  async revokeInvitation(invitationId: string, workspaceId: string): Promise<void> {
    const invite = await this.findInvitation(invitationId, workspaceId);
    if (invite.status !== 'pending') {
      throw new Error(`This invitation was already ${invite.status}.`);
    }
    await this.invitationRepo.updateStatus(invitationId, 'revoked', 'pending');
  }

  /** Read with the service role by the invite page: the token is the capability to view the invitation. */
  async getInvitationByToken(token: string): Promise<WorkspaceInvitation | null> {
    return this.invitationRepo.findByToken(token);
  }

  /**
   * Adds `acceptor` to the inviting workspace. Their confirmed email must be the invited one. The
   * invitation is claimed first, atomically, so a token works once; someone who is already a member
   * keeps their membership and role (the invitation is still used up).
   */
  async acceptInvitation(token: string, acceptor: InvitationAcceptor): Promise<WorkspaceMember> {
    const invite = await this.invitationRepo.findByToken(token);
    if (!invite) throw new Error(INVITATION_INVALID);
    if (invite.status !== 'pending') throw new Error(unavailableInvitationMessage(invite.status));
    if (isInvitationExpired(invite)) {
      await this.invitationRepo.updateStatus(invite.id, 'expired', 'pending').catch(() => {});
      throw new Error(INVITATION_EXPIRED);
    }

    const blocker = getInvitationAcceptBlocker(invite.email, acceptor);
    if (blocker) throw new Error(acceptBlockerMessage(blocker, invite.email));

    // Already in the workspace? The membership row is read with the server's client, as the invitee
    // can't read the workspace's rows yet (the owner in owner_id can read their own workspace).
    const memberRepoToUse = this.systemMemberRepo || this.memberRepo;
    const workspace = this.systemWorkspaceRepo
      ? await this.systemWorkspaceRepo.findById(invite.workspaceId)
      : await this.loadWorkspace(invite.workspaceId);
    // A deleted workspace reads as suspended too (suspendedAt).
    if ((this.systemWorkspaceRepo && !workspace) || workspace?.suspendedAt) throw new Error(WORKSPACE_CLOSED_MESSAGE);

    // Only as good as the person who sent it: someone removed or demoted since can't bring people in.
    const inviter = await this.memberIn(workspace, invite.workspaceId, invite.inviterId, memberRepoToUse);
    if (!managesMembers(inviter?.role)) {
      await this.invitationRepo.updateStatus(invite.id, 'revoked', 'pending').catch(() => {});
      throw new Error(INVITATION_REVOKED);
    }

    const existing = await this.memberIn(workspace, invite.workspaceId, acceptor.id, memberRepoToUse);

    if (!existing) await this.assertFreeSeat(invite.workspaceId, workspace?.ownerId, memberRepoToUse);

    const claimed = await this.invitationRepo.claimPendingByToken(token);
    if (!claimed) {
      const latest = await this.invitationRepo.findByToken(token);
      if (latest?.status === 'pending' && !isInvitationExpired(latest)) {
        // Still claimable, yet the UPDATE changed nothing: the server couldn't write it (no service role?).
        log.error({ invitationId: latest.id }, 'Claiming a pending invitation changed no row');
        throw new Error('We could not accept this invitation. Please try again.');
      }
      // Accepted, revoked or expired since it was read above.
      throw new Error(unavailableInvitationMessage(latest?.status));
    }

    if (existing) return existing;

    try {
      return await memberRepoToUse.addMember(claimed.workspaceId, acceptor.id, claimed.role);
    } catch (err) {
      // Joined in the meantime (another invitation): keep that membership.
      const joined = await memberRepoToUse.findByWorkspaceAndUserId(claimed.workspaceId, acceptor.id).catch(() => null);
      if (joined) return joined;

      log.error({ err, workspaceId: claimed.workspaceId, invitationId: claimed.id }, 'Failed to add member after claiming invitation');
      // Hand the invitation back so it can be used again.
      await this.invitationRepo.updateStatus(claimed.id, 'pending', 'accepted').catch((releaseErr) => {
        log.error({ err: releaseErr, invitationId: claimed.id }, 'Failed to release claimed invitation');
      });
      throw new Error(planLimitMessage(err) ?? 'We could not add you to the workspace. Please try again.');
    }
  }

  /**
   * Seats are counted when someone joins, not only when they're invited: the plan may have changed
   * since, and an invitation isn't proof that its seat was ever free. The owner holds one.
   */
  private async assertFreeSeat(
    workspaceId: string,
    ownerId: string | undefined,
    repo: IWorkspaceMemberRepository
  ): Promise<void> {
    if (!this.subscriptionService) return;
    const [features, members] = await Promise.all([
      this.subscriptionService.getFeatures(workspaceId),
      repo.listByWorkspaceId(workspaceId),
    ]);
    const taken = new Set(members.map((m) => m.userId));
    if (ownerId) taken.add(ownerId);
    if (taken.size >= Number(features.team_seats ?? 1)) throw new Error(SEAT_LIMIT_MESSAGE);
  }

  /**
   * Changes a member's role on behalf of `actorId`, with the database's rules: owners and admins
   * change roles (admins may change other admins), only owners change an owner's role, nobody changes
   * the workspace owner's, and nobody can be made owner (there's no ownership transfer yet).
   */
  async updateMemberRole(
    workspaceId: string,
    actorId: string,
    targetUserId: string,
    role: AssignableWorkspaceRole
  ): Promise<WorkspaceMember> {
    if (!isAssignableRole(role)) {
      throw new Error('Members can only be given the admin, editor or viewer role. Ownership transfer is not available yet.');
    }

    const workspace = await this.loadWorkspace(workspaceId);
    const actor = await this.memberIn(workspace, workspaceId, actorId);
    if (!actor || !managesMembers(actor.role)) {
      throw new Error('Permission denied: Only workspace owners and admins can change roles.');
    }
    if (workspace?.ownerId === targetUserId) {
      throw new Error("The workspace owner's role cannot be changed.");
    }

    const target = await this.memberRepo.findByWorkspaceAndUserId(workspaceId, targetUserId);
    if (!target) throw new Error('This person is not a member of this workspace.');
    if (target.role === 'owner' && actor.role !== 'owner') {
      throw new Error("Only owners can change another owner's role.");
    }
    if (target.role === role) return target;

    return this.memberRepo.updateRole(workspaceId, targetUserId, role);
  }

  /**
   * Removes `targetUserId` on behalf of `actorId`, with the database's rules: anyone can leave,
   * owners and admins remove others, only owners remove an owner, and the workspace owner can't be
   * removed (the database also keeps at least one owner). Throws if nothing was removed.
   */
  async removeMember(workspaceId: string, actorId: string, targetUserId: string): Promise<void> {
    const workspace = await this.loadWorkspace(workspaceId);
    if (workspace?.ownerId === targetUserId) {
      throw new Error('Cannot remove the workspace owner.');
    }

    const actor = await this.memberIn(workspace, workspaceId, actorId);
    if (!actor) throw new Error('Permission denied: You are not a member of this workspace.');

    if (actorId !== targetUserId) {
      if (!managesMembers(actor.role)) {
        throw new Error('Permission denied: Only workspace owners and admins can remove collaborators.');
      }
      const target = await this.memberRepo.findByWorkspaceAndUserId(workspaceId, targetUserId);
      if (!target) throw new Error('This person is not a member of this workspace.');
      if (target.role === 'owner' && actor.role !== 'owner') {
        throw new Error('Only owners can remove another owner.');
      }
    }

    await this.memberRepo.removeMember(workspaceId, targetUserId);
  }
}
