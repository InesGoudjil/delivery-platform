"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Users,
  UserPlus,
  Mail,
  Shield,
  Trash2,
  Check,
  Clock,
  Sparkles,
  AlertCircle,
  Copy,
  CheckCheck,
  Building2,
  ArrowUpRight,
  Loader2,
  XCircle,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { UniversalDialog, UniversalDialogAction } from "@/components/ui/universal-dialog";
import { toast } from "sonner";
import {
  TypographyH1,
  TypographyH2,
  TypographyLead,
  TypographyMuted,
  TypographyKicker,
  TypographySpan,
} from "@/components/ui/typography";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  inviteWorkspaceMemberAction,
  updateWorkspaceMemberRoleAction,
  removeWorkspaceMemberAction,
  revokeWorkspaceInvitationAction,
  resendWorkspaceInvitationAction,
  WorkspaceSeatStats,
} from "@/app/actions/members";
import { WorkspaceRole, WorkspaceInvitation, EnrichedWorkspaceMember } from "@/core/entities/workspace-member";
import type { AssignableWorkspaceRole } from "@/lib/validations/members";
import { DeleteConfirmDialog } from "@/components/workspaces/delete-confirm-dialog";
import { copyToClipboard } from "@/lib/clipboard";
import {
  useWorkspaceMembers,
  applyAddInvitation,
  applyUpdateMemberRole,
  applyRemoveMember,
  applyRevokeInvitation,
} from "@/lib/swr";
import { resolveMediaUrl } from "@/lib/media";

interface MembersClientProps {
  workspace: {
    id: string;
    brandName: string;
    slug: string;
    ownerId: string;
  };
  currentUser: {
    id: string;
    email?: string | null;
  };
  /** Owner or admin: invites, changes roles, removes members and sees pending invitations. */
  canManage: boolean;
  /** "owner" for the workspace owner and co-owners: they also manage other owners. */
  currentUserRole: WorkspaceRole;
  seatStats: WorkspaceSeatStats;
  members: EnrichedWorkspaceMember[];
  /** Empty unless canManage: they carry the join tokens. */
  pendingInvitations: WorkspaceInvitation[];
}

const EMAIL_NOT_SENT =
  "The invitation is ready, but its email couldn't be sent. Copy its link under Pending Invitations and share it yourself.";

export function MembersClient({
  workspace,
  currentUser,
  canManage,
  currentUserRole,
  seatStats: initialSeatStats,
  members: initialMembers,
  pendingInvitations: initialPendingInvitations,
}: MembersClientProps) {
  const {
    members,
    pendingInvitations,
    seatStats,
    data: membersData,
    mutate,
  } = useWorkspaceMembers(workspace.slug, {
    seatStats: initialSeatStats,
    members: initialMembers,
    pendingInvitations: initialPendingInvitations,
  });

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "editor" | "viewer">("editor");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  /** Who the confirmation dialog is about: someone else to remove, or themselves leaving. */
  const [removal, setRemoval] = useState<EnrichedWorkspaceMember | null>(null);
  const isLeaving = removal?.userId === currentUser.id;
  const [loadingActionId, setLoadingActionId] = useState<string | null>(null);

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = inviteEmail.trim();
    if (!trimmedEmail) return;

    setIsSubmitting(true);
    try {
      const res = await inviteWorkspaceMemberAction(workspace.slug, trimmedEmail, inviteRole);

      if (!res.success) {
        toast.error(res.error || "Failed to send invitation.");
        return;
      }

      if (res.data?.emailSent) {
        toast.success(`Invitation sent to ${trimmedEmail}`);
      } else {
        toast.warning(EMAIL_NOT_SENT);
      }
      setInviteEmail("");
      setShowInviteModal(false);

      const invitation = res.data;
      if (invitation) {
        await mutate(
          (current) => (current ? applyAddInvitation(current, invitation) : current),
          { revalidate: true }
        );
      } else {
        await mutate();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to send invitation.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRoleChange = async (memberUserId: string, newRole: AssignableWorkspaceRole) => {
    setLoadingActionId(`role_${memberUserId}`);

    const optimisticNext = membersData
      ? applyUpdateMemberRole(membersData, memberUserId, newRole)
      : undefined;

    try {
      await mutate(
        async () => {
          const res = await updateWorkspaceMemberRoleAction(workspace.slug, memberUserId, newRole);
          if (!res.success) {
            throw new Error(res.error || "Failed to update role.");
          }
          toast.success("Collaborator role updated successfully.");
          return optimisticNext;
        },
        {
          optimisticData: optimisticNext,
          rollbackOnError: true,
          populateCache: true,
          revalidate: true,
        }
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to update role.");
    } finally {
      setLoadingActionId(null);
    }
  };

  const handleRemoveMember = async (memberUserId: string, memberName: string) => {
    setLoadingActionId(`remove_${memberUserId}`);

    const optimisticNext = membersData
      ? applyRemoveMember(membersData, memberUserId)
      : undefined;

    try {
      await mutate(
        async () => {
          const res = await removeWorkspaceMemberAction(workspace.slug, memberUserId);
          if (!res.success) {
            throw new Error(res.error || "Failed to remove member.");
          }
          toast.success(`Removed ${memberName} from workspace.`);
          return optimisticNext;
        },
        {
          optimisticData: optimisticNext,
          rollbackOnError: true,
          populateCache: true,
          revalidate: true,
        }
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to remove member.");
    } finally {
      setLoadingActionId(null);
    }
  };

  const handleLeave = async () => {
    setLoadingActionId("leave");
    try {
      const res = await removeWorkspaceMemberAction(workspace.slug, currentUser.id);
      if (!res.success) {
        toast.error(res.error || "Failed to leave the workspace.");
        return;
      }
      // A full load: everything cached here belongs to a workspace they can't see any more.
      window.location.assign(res.data?.redirectTo ?? "/");
    } catch (err: any) {
      toast.error(err.message || "Failed to leave the workspace.");
    } finally {
      setLoadingActionId(null);
    }
  };

  const handleRevokeInvite = async (invitationId: string, email: string) => {
    setLoadingActionId(`revoke_${invitationId}`);

    const optimisticNext = membersData
      ? applyRevokeInvitation(membersData, invitationId)
      : undefined;

    try {
      await mutate(
        async () => {
          const res = await revokeWorkspaceInvitationAction(workspace.slug, invitationId);
          if (!res.success) {
            throw new Error(res.error || "Failed to revoke invitation.");
          }
          toast.success(`Revoked invitation for ${email}.`);
          return optimisticNext;
        },
        {
          optimisticData: optimisticNext,
          rollbackOnError: true,
          populateCache: true,
          revalidate: true,
        }
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to revoke invitation.");
    } finally {
      setLoadingActionId(null);
    }
  };

  const handleResendInvite = async (invitationId: string, email: string) => {
    setLoadingActionId(`resend_${invitationId}`);
    try {
      const res = await resendWorkspaceInvitationAction(workspace.slug, invitationId);
      if (!res.success) {
        toast.error(res.error || "Failed to send the invitation again.");
      } else if (res.data?.emailSent) {
        toast.success(`Invitation sent again to ${email}`);
      } else {
        toast.warning(EMAIL_NOT_SENT);
      }
      await mutate();
    } catch (err: any) {
      toast.error(err.message || "Failed to send the invitation again.");
    } finally {
      setLoadingActionId(null);
    }
  };

  const handleCopyLink = async (token: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const inviteUrl = `${origin}/invite/${token}`;
    if (!(await copyToClipboard(inviteUrl, "the invitation link"))) return;
    setCopiedToken(token);
    toast.success("Invitation link copied to clipboard!");
    setTimeout(() => setCopiedToken(null), 2500);
  };

  const isOverLimit = seatStats.activeCount > seatStats.maxSeats;
  const hasReadOnly = members.some((m) => m.readOnlyAt);
  const isSolo = seatStats.maxSeats <= 1;

  return (
    <div className="max-w-4xl mx-auto space-y-8 animate-in fade-in duration-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-border">
        <div>
          <TypographyKicker className="flex items-center gap-2 text-xs  text-primary uppercase tracking-wider mb-1">
            <TypographySpan>{workspace.brandName}</TypographySpan>
          </TypographyKicker>
          <TypographyH1 className="text-2xl sm:text-3xl font-bold font-heading text-foreground">
            Team Collaborators
          </TypographyH1>
          <TypographyLead className="text-sm text-muted-foreground mt-1">
            {isSolo
              ? "This workspace's plan has 1 seat. Upgrade it to a plan with team seats to invite people."
              : "Invite assistant editors, colorists, and post producers to manage cuts and client deliveries."}
          </TypographyLead>
        </div>

        <div className="flex items-center gap-3">
          {/* Seat Capacity Badge */}
          <div className="text-xs  text-muted-foreground bg-muted px-3.5 py-2 rounded-full border border-border flex items-center gap-2">
            <Users className="size-3.5 text-primary" />
            <TypographySpan>
              <strong className="text-foreground">{seatStats.usedSeats}</strong> of {seatStats.maxSeats} seats used
            </TypographySpan>
          </div>

          {!isSolo && canManage && (
            <Button
              onClick={() => setShowInviteModal(true)}
              disabled={!seatStats.canInvite}
              className="rounded-full bg-primary text-black font-bold hover:bg-primary/90 shadow-md shadow-primary/20 text-xs cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="size-3.5 mr-1.5" />
              <TypographySpan>Invite Collaborator</TypographySpan>
            </Button>
          )}
        </div>
      </div>

      {/* One seat: how to get more */}
      {isSolo && currentUserRole === "owner" && (
        <Card className="border border-border bg-gradient-to-r from-card via-card to-primary/5">
          <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                <Sparkles className="size-4 text-primary" />
                <TypographySpan>Collaborate with Team Members</TypographySpan>
              </div>
              <TypographyMuted className="text-xs text-muted-foreground max-w-xl">
                Team seats come with the plan of this workspace. Upgrade it to invite editors and colorists here.
                Your deliveries, links and portfolio stay where they are.
              </TypographyMuted>
            </div>

            <Button
              asChild
              size="sm"
              className="rounded-full bg-primary text-black font-bold hover:bg-primary/90 text-xs shrink-0 cursor-pointer"
            >
              <Link href={`/${workspace.slug}/subscription`}>
                <Building2 className="size-3.5 mr-1.5" />
                <TypographySpan>See plans with team seats</TypographySpan>
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Invite Modal */}
      <UniversalDialog
        open={showInviteModal}
        onOpenChange={setShowInviteModal}
        size="md"
        icon={<UserPlus className="size-5" />}
        title="Invite Team Collaborator"
        badge={
          <TypographySpan className="text-[11px]  text-muted-foreground">
            {seatStats.remainingSeats} seat{seatStats.remainingSeats > 1 ? "s" : ""} left
          </TypographySpan>
        }
        description="Collaborators can upload cuts, reply to client notes, and manage deliveries."
        footer={
          <>
            <UniversalDialogAction intent="secondary" onClick={() => setShowInviteModal(false)}>
              Cancel
            </UniversalDialogAction>
            <UniversalDialogAction
              intent="primary"
              onClick={handleSendInvite}
              disabled={!inviteEmail.trim()}
              loading={isSubmitting}
              loadingText="Sending..."
              icon={<Mail />}
            >
              Send Invitation
            </UniversalDialogAction>
          </>
        }
      >
        <form onSubmit={handleSendInvite} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground">
              Email Address
            </label>
            <input
              type="email"
              required
              disabled={isSubmitting}
              placeholder="editor@posthouse.film"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="w-full bg-muted border border-border rounded-xl px-3.5 py-2 text-xs text-foreground focus:outline-none focus:border-primary disabled:opacity-50"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground">
              Permission Role
            </label>
            <select
              value={inviteRole}
              disabled={isSubmitting}
              onChange={(e) => setInviteRole(e.target.value as any)}
              className="w-full bg-muted border border-border rounded-xl px-3.5 py-2 text-xs text-foreground focus:outline-none focus:border-primary cursor-pointer disabled:opacity-50"
            >
              <option value="editor">Editor (Upload cuts &amp; reply to client comments)</option>
              <option value="admin">Admin (Manage team seats &amp; workspace branding)</option>
              <option value="viewer">Viewer (Read-only internal review)</option>
            </select>
          </div>
        </form>
      </UniversalDialog>

      {isOverLimit && (
        <div role="status" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-foreground">
          This workspace has {seatStats.activeCount} members and its plan covers {seatStats.maxSeats}.{" "}
          {hasReadOnly
            ? "The newest members are read-only until there are enough seats."
            : "The newest members become read-only 14 days after the plan stopped covering them."}
          {currentUserRole === "owner" && (
            <>
              {" "}Remove someone, or{" "}
              <Link href={`/${workspace.slug}/subscription`} className="font-semibold underline">
                change the plan
              </Link>
              .
            </>
          )}
        </div>
      )}

      <DeleteConfirmDialog
        isOpen={removal !== null}
        onOpenChange={(open) => !open && setRemoval(null)}
        title={isLeaving ? "Leave this workspace" : "Remove from the team"}
        itemName={isLeaving ? workspace.brandName : removal?.email ?? removal?.name}
        description={
          isLeaving
            ? "You lose access to its rooms, files and clients at once. You need a new invitation to come back. Your own workspace and what you made here stay."
            : "They lose access at once, and invitations they sent stop working. What they made here stays."
        }
        isPermanent
        isDeleting={removal !== null && (loadingActionId === "leave" || loadingActionId === `remove_${removal.userId}`)}
        confirmText={isLeaving ? "Leave workspace" : "Remove"}
        onConfirm={async () => {
          if (!removal) return;
          if (isLeaving) await handleLeave();
          else await handleRemoveMember(removal.userId, removal.name);
          setRemoval(null);
        }}
      />

      {/* Active Members Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <TypographyH2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground  border-none pb-0">
            Active Members ({members.length})
          </TypographyH2>
        </div>

        <div className="rounded-2xl bg-card border border-border divide-y divide-border shadow-sm overflow-hidden">
          {members.map((mem) => {
            const initials = mem.name
              .split(" ")
              .map((n) => n[0])
              .join("")
              .slice(0, 2)
              .toUpperCase() || "MB";

            const isCurrentCaller = mem.userId === currentUser.id;
            const isPrimaryOwner = mem.userId === workspace.ownerId;
            const isWorkspaceOwner = mem.isOwner || mem.role === "owner" || isPrimaryOwner;
            // Admins manage everyone but owners, owners also manage co-owners; the workspace owner is fixed.
            const canChangeMember =
              canManage && !isPrimaryOwner && !isCurrentCaller && (!isWorkspaceOwner || currentUserRole === "owner");
            const isActionLoading = loadingActionId === `role_${mem.userId}` || loadingActionId === `remove_${mem.userId}`;

            return (
              <div
                key={mem.id}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5">
                  <Avatar size="sm" className="size-10 ring-1 ring-border">
                    {mem.avatarUrl && <AvatarImage src={resolveMediaUrl(mem.avatarUrl)} alt={mem.name} />}
                    <AvatarFallback className="bg-primary text-primary-foreground font-bold text-xs">
                      {initials}
                    </AvatarFallback>
                  </Avatar>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <TypographySpan className="font-bold text-sm text-card-foreground">
                        {mem.name}
                      </TypographySpan>
                      {isCurrentCaller && (
                        <TypographySpan className="text-[10px]  px-2 py-0.2 rounded-full bg-muted text-muted-foreground border border-border">
                          You
                        </TypographySpan>
                      )}
                      {mem.readOnlyAt && (
                        <TypographySpan
                          title="The plan has no seat for this person: they can look but not make changes"
                          className="text-[10px] font-semibold px-2 py-0.2 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30"
                        >
                          Read-only
                        </TypographySpan>
                      )}
                      {isWorkspaceOwner && (
                        <TypographySpan className="text-[10px]  font-semibold px-2 py-0.2 rounded-full bg-primary/15 text-primary border border-primary/30">
                          Workspace Owner
                        </TypographySpan>
                      )}
                    </div>
                    {mem.email && (
                      <div className="text-xs text-muted-foreground break-all">{mem.email}</div>
                    )}
                    <div className="text-xs text-muted-foreground ">
                      Joined {new Date(mem.joinedAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 self-end sm:self-auto">
                  {/* Role Selector or Badge */}
                  {canChangeMember ? (
                    <select
                      value={mem.role}
                      disabled={isActionLoading}
                      onChange={(e) => handleRoleChange(mem.userId, e.target.value as AssignableWorkspaceRole)}
                      className="bg-muted border border-border rounded-xl px-2.5 py-1 text-xs  font-medium text-foreground focus:outline-none focus:border-primary cursor-pointer disabled:opacity-50"
                    >
                      {/* A co-owner can be moved to another role, but nobody can be made owner. */}
                      {mem.role === "owner" && (
                        <option value="owner" disabled>
                          Owner
                        </option>
                      )}
                      <option value="editor">Editor</option>
                      <option value="admin">Admin</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  ) : (
                    <TypographySpan className="px-2.5 py-1 rounded-full text-xs  font-semibold bg-muted text-muted-foreground capitalize border border-border">
                      {mem.role}
                    </TypographySpan>
                  )}

                  {isCurrentCaller && !isPrimaryOwner && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={loadingActionId === "leave"}
                      onClick={() => setRemoval(mem)}
                      className="rounded-xl text-xs h-8 px-2.5 cursor-pointer"
                    >
                      Leave workspace
                    </Button>
                  )}

                  {/* Remove Member Button */}
                  {canChangeMember && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isActionLoading}
                      onClick={() => setRemoval(mem)}
                      className="size-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-xl cursor-pointer"
                      title="Remove collaborator"
                    >
                      {loadingActionId === `remove_${mem.userId}` ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4" />
                      )}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pending Invitations Section: owners and admins only (the server sends nobody else any) */}
      {canManage && pendingInvitations.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <TypographyH2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground  border-none pb-0">
              Pending Invitations ({pendingInvitations.length})
            </TypographyH2>
          </div>

          <div className="rounded-2xl bg-card border border-border divide-y divide-border shadow-sm overflow-hidden">
            {pendingInvitations.map((invite) => {
              const isResending = loadingActionId === `resend_${invite.id}`;
              const isActionLoading = isResending || loadingActionId === `revoke_${invite.id}`;

              return (
                <div
                  key={invite.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-500">
                      <Mail className="size-4" />
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <TypographySpan className="font-semibold text-sm text-card-foreground">
                          {invite.email}
                        </TypographySpan>
                        <TypographySpan className="flex items-center gap-1 text-[10px]  font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
                          <Clock className="size-2.5" /> Invited
                        </TypographySpan>
                      </div>
                      <div className="text-xs text-muted-foreground ">
                        Expires {new Date(invite.expiresAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2.5 self-end sm:self-auto">
                    <TypographySpan className="px-2.5 py-1 rounded-full text-xs  font-semibold bg-muted text-muted-foreground capitalize border border-border">
                      {invite.role}
                    </TypographySpan>

                    {/* Copy Invite Link: the link is the join token, so managers only */}
                    {canManage && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCopyLink(invite.token)}
                        className="rounded-xl text-xs gap-1.5 cursor-pointer h-8 px-2.5"
                        title="Copy invitation link"
                      >
                        {copiedToken === invite.token ? (
                          <>
                            <CheckCheck className="size-3.5 text-primary" />
                            <TypographySpan className="text-primary font-bold">Copied</TypographySpan>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5" />
                            <TypographySpan>Copy Link</TypographySpan>
                          </>
                        )}
                      </Button>
                    )}

                    {canManage && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isActionLoading}
                        onClick={() => handleResendInvite(invite.id, invite.email)}
                        className="rounded-xl text-xs gap-1.5 cursor-pointer h-8 px-2.5"
                        title="Email the invitation again"
                      >
                        {isResending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                        <TypographySpan>Resend</TypographySpan>
                      </Button>
                    )}

                    {/* Revoke Invite */}
                    {canManage && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isActionLoading}
                        onClick={() => handleRevokeInvite(invite.id, invite.email)}
                        className="size-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-xl cursor-pointer"
                        title="Revoke invitation"
                      >
                        {loadingActionId === `revoke_${invite.id}` ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <XCircle className="size-4" />
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
