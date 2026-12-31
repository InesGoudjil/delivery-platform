"use client";

import * as React from "react";
import {
  LayoutDashboard,
  Pencil,
  LayoutGrid,
  Link2,
  Upload,
  Star,
  Download,
  Lock,
  MessageSquare,
  MessageCircle,
  Send,
  BookOpen,
  HelpCircle,
  ArrowRight,
  Users,
  Trash2,
  Share2,
} from "lucide-react";
import { useModals } from "@/components/modals";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { signOutAction } from "@/app/actions/auth";
import { TypographySpan } from "@/components/ui/typography";
import { NavDocuments } from "./nav-documents";
import { useWorkspace } from "@/lib/swr";

import { WorkspaceSwitcher, WorkspaceItem } from "./workspace-switcher";

export interface WorkspaceSidebarProps extends React.ComponentProps<
  typeof Sidebar
> {
  workspace?: {
    id: string;
    brandName: string;
    slug: string;
    logoUrl?: string | null;
    accentColor?: string | null;
    storageUsedBytes?: number;
  } | null;
  workspaces?: Array<{
    id: string;
    brandName: string;
    slug: string;
  }>;
  user?: {
    id: string;
    email?: string | null;
    user_metadata?: {
      full_name?: string;
      avatar_url?: string;
      [key: string]: any;
    };
  } | null;
  profile?: {
    id: string;
    fullName?: string | null;
    avatarUrl?: string | null;
    platformRole?: "user" | "admin";
  } | null;
  canCreateWorkspace?: boolean;
  /** Plan name by workspace id. */
  planNames?: Record<string, string>;
  plan?: {
    id: string;
    name: string;
    slug: string;
  } | null;
  onSignOut?: () => void;
}

export function WorkspaceSidebar({
  workspace: initialWorkspace,
  workspaces = [],
  user,
  profile,
  plan,
  canCreateWorkspace = false,
  planNames = {},
  onSignOut,
  ...props
}: WorkspaceSidebarProps) {
  const [isPending, startTransition] = React.useTransition();
  const { setShowTrashModal } = useModals();
  const { workspace: liveWorkspace } = useWorkspace(
    initialWorkspace?.slug,
    initialWorkspace as any
  );
  const workspace = liveWorkspace || initialWorkspace;
  const workspaceSlug = workspace?.slug || "studio";

  const handleLogout = () => {
    if (onSignOut) {
      onSignOut();
      return;
    }
    startTransition(async () => {
      await signOutAction();
    });
  };

  const data = {
    documents: [
      {
        name: "Dashboard",
        url: `/${workspaceSlug}`,
        icon: LayoutDashboard,
        exact: true,
      },
      {
        name: "Portfolio",
        url: `/${workspaceSlug}/portfolio`,
        icon: LayoutGrid,
      },
      {
        name: "Client Deliveries",
        url: `/${workspaceSlug}/deliveries`,
        icon: Link2,
      },
      {
        name: "Client Links",
        url: `/${workspaceSlug}/links`,
        icon: Share2,
      },
      {
        name: "Storage & Usage",
        url: `/${workspaceSlug}/storage`,
        icon: Upload,
      },
    ],
    account: [
      {
        name: "Add your branding",
        url: `/${workspaceSlug}/settings#branding`,
        icon: Pencil,
      },
      {
        name: "Subscription & Billing",
        url: `/${workspaceSlug}/subscription`,
        icon: Star,
      },
      {
        name: "Team Collaborators",
        url: `/${workspaceSlug}/members`,
        icon: Users,
      },
      {
        name: "Account & security",
        url: `/${workspaceSlug}/security`,
        icon: Lock,
      },
      {
        name: "Notifications",
        url: `/${workspaceSlug}/notifications`,
        icon: MessageSquare,
      },
    ],
    // resources: [
    //   {
    //     name: "Help & Shortcuts",
    //     url: `/${workspaceSlug}/help`,
    //     icon: HelpCircle,
    //   },
    //   {
    //     name: "Studio Docs",
    //     url: `/${workspaceSlug}/docs`,
    //     icon: BookOpen,
    //   },
    // ],
  };

  const brandName = workspace?.brandName || "Pedro Concreato";
  const planName = plan?.name || "Super 8";

  const listToMap = workspaces.length > 0 ? workspaces : workspace ? [workspace] : [];
  const workspaceItems: WorkspaceItem[] = listToMap.map((w) => {
    const isCurrent = w.slug === workspaceSlug || w.id === workspace?.id;
    return {
      id: w.id,
      name: isCurrent && workspace?.brandName ? workspace.brandName : w.brandName,
      slug: w.slug,
      plan: planNames[w.id] ?? (isCurrent ? planName : undefined),
    };
  });

  return (
    <Sidebar
      collapsible="icon"
      className="border-r border-sidebar-border/30  backdrop-blur-xl bg-background/10 text-sidebar-foreground transition-colors duration-200"
      {...props}
    >
      <SidebarHeader className="p-3 border-b border-sidebar-border/30">
        <WorkspaceSwitcher
          workspaces={workspaceItems}
          activeSlug={workspaceSlug}
          canCreateWorkspace={canCreateWorkspace}
        />
      </SidebarHeader>

      <SidebarContent className="px-3 py-4 space-y-6">
        <NavDocuments title="WORKSPACE" items={data.documents} />
        <NavDocuments title="ACCOUNT" items={data.account} />
        {/*<NavDocuments title="RESOURCES" items={data.resources} />*/}
      </SidebarContent>

      <SidebarFooter className="p-3 border-t border-sidebar-border/30">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={handleLogout}
              disabled={isPending}
              tooltip="Log out"
              className="flex items-center gap-3 px-3 py-2 text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2"
            >
              <ArrowRight className="size-4 shrink-0 text-destructive rtl:rotate-180" />
              <TypographySpan variant="small" className="group-data-[collapsible=icon]:hidden text-xs font-medium text-destructive">
                {isPending ? "Logging out..." : "Log out"}
              </TypographySpan>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

export default WorkspaceSidebar;
