"use client";

import React, { createContext, useContext, useEffect, useMemo } from "react";
import type { WorkspaceRole } from "@/core/entities/workspace-member";
import { rememberWorkspace } from "@/lib/workspaces/home-workspace";

export interface WorkspaceRoleValue {
  role: WorkspaceRole;
  /** Editor and up: rooms, files, portfolio. */
  canEdit: boolean;
  /** Admin and up: branding, links, permanent deletion, the team. */
  canAdmin: boolean;
  /** Billing. */
  isOwner: boolean;
  /** How this member's comments are signed; null outside a workspace. */
  memberName: string | null;
}

export function roleAbilities(role: WorkspaceRole, memberName: string | null = null): WorkspaceRoleValue {
  const isOwner = role === "owner";
  const canAdmin = isOwner || role === "admin";
  return { role, isOwner, canAdmin, canEdit: canAdmin || role === "editor", memberName };
}

/** Outside a workspace (previews, tests) nothing is hidden. */
const EVERYTHING = roleAbilities("owner");
const WorkspaceRoleContext = createContext<WorkspaceRoleValue>(EVERYTHING);

/**
 * What the signed-in member may do here, so screens don't offer what the server would refuse.
 * It only hides controls: every action checks the role itself.
 */
export function WorkspaceRoleProvider({
  role,
  memberName,
  workspaceSlug,
  children,
}: {
  role: WorkspaceRole;
  memberName: string;
  workspaceSlug: string;
  children: React.ReactNode;
}) {
  useEffect(() => rememberWorkspace(workspaceSlug), [workspaceSlug]);
  const value = useMemo(() => roleAbilities(role, memberName), [role, memberName]);
  return <WorkspaceRoleContext.Provider value={value}>{children}</WorkspaceRoleContext.Provider>;
}

export function useWorkspaceRole(): WorkspaceRoleValue {
  return useContext(WorkspaceRoleContext);
}
