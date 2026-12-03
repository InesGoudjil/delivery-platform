"use client";

import * as React from "react";
import Link from "next/link";
import {
  Play,
  Pencil,
  Palette,
  Star,
  Download,
  Lock,
  Bell,
  HardDrive,
  MessageCircle,
  ArrowRight,
  ExternalLink,
  Users,
} from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ModeToggle } from "@/components/mode-toggle";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  AvatarBadge,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOutAction } from "@/app/actions/auth";

import { WorkspaceHeaderSwitcher, WorkspaceHeaderItem } from "./workspace-header-switcher";
import { BrandLogo } from "@/components/ui/brand-logo";
import { InstallPwaMenuItem } from "@/components/pwa/install-pwa-button";
import { useWorkspace } from "@/lib/swr";
import { resolveMediaUrl } from "@/lib/media";
import {
  Typography,
  TypographySpan,
  TypographySmall,
  TypographyMuted,
  TypographyKicker,
} from "@/components/ui/typography";

export interface WorkspaceHeaderProps {
  workspace: {
    id: string;
    brandName: string;
    slug: string;
    logoUrl?: string | null;
  };
  workspaces?: Array<{
    id: string;
    brandName: string;
    slug: string;
  }>;
  user: {
    id: string;
    email?: string | null;
    user_metadata?: {
      full_name?: string;
      avatar_url?: string;
      [key: string]: any;
    };
  };
  profile?: {
    id: string;
    fullName?: string | null;
    avatarUrl?: string | null;
  } | null;
  canCreateWorkspace?: boolean;
  /** Plan name by workspace id. */
  planNames?: Record<string, string>;
  plan?: {
    id: string;
    name: string;
    features?: any;
  } | null;
  features?: any;
}

export function WorkspaceHeader({
  workspace: initialWorkspace,
  workspaces = [],
  user,
  profile,
  plan,
  canCreateWorkspace = false,
  planNames = {},
  features,
}: WorkspaceHeaderProps) {
  const [isPending, startTransition] = React.useTransition();
  const { workspace: liveWorkspace } = useWorkspace(
    initialWorkspace?.slug,
    initialWorkspace as any
  );
  const workspace = liveWorkspace || initialWorkspace;

  const brandName = workspace?.brandName || "Pedro Concreato";
  const workspaceSlug = workspace?.slug || "studio";
  const userEmail = user?.email || "pedro@cinespace.pro";
  const userName = profile?.fullName || user?.user_metadata?.full_name || brandName;
  // A stored photo or logo (an R2 location, or an older data URL) as a URL the browser can load.
  const avatarUrl = resolveMediaUrl(profile?.avatarUrl || user?.user_metadata?.avatar_url || workspace?.logoUrl);
  const planName = plan?.name || "Super 8";

  const initials = userName
    .split(" ")
    .map((n: string) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "PC";

  const handleLogout = () => {
    startTransition(async () => {
      await signOutAction();
    });
  };

  const listToMap = workspaces.length > 0 ? workspaces : workspace ? [workspace] : [];
  const headerWorkspaceItems: WorkspaceHeaderItem[] = listToMap.map((w) => {
    const isCurrent = w.slug === workspaceSlug || w.id === workspace?.id;
    return {
      id: w.id,
      name: isCurrent && workspace?.brandName ? workspace.brandName : w.brandName,
      slug: w.slug,
      plan: planNames[w.id] ?? (isCurrent ? planName : undefined),
    };
  });

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-2 sm:gap-4 border-b border-border/40 bg-background/10 backdrop-blur-xl px-3 sm:px-6 lg:px-8 sticky top-0 z-40 text-foreground transition-colors duration-200">
      {/* Left: Trigger + Logo + Workspace Switcher Pill */}
      <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
        <SidebarTrigger className="text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0" />

        <BrandLogo href={`/${workspaceSlug}`} size="sm" className="shrink-0" />

        <TypographySpan className="text-muted-foreground/30  text-sm hidden sm:inline">/</TypographySpan>

        {/* Top Header Workspace Switcher Dropdown */}
        <WorkspaceHeaderSwitcher
          workspaces={headerWorkspaceItems}
          activeSlug={workspaceSlug}
          canCreateWorkspace={canCreateWorkspace}
        />
      </div>

      {/* Right: Live Preview + Language + Theme + User Menu */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* LIVE PREVIEW Glowing Button (compact on mobile, full on desktop) */}
        <Button
          asChild
          className="rounded-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs tracking-wider uppercase px-2.5 sm:px-4 py-1.5 shadow-lg shadow-primary/25 border-0 transition-all duration-200 hover:scale-[1.02] active:scale-95 cursor-pointer h-8 gap-1.5 shrink-0"
          title="Open Live Portfolio Preview"
        >
          <Link href={`/p/${workspaceSlug}`} target="_blank" rel="noreferrer">
            <Play className="size-3 fill-current" />
            <TypographySpan variant="kicker" className="text-xs font-bold tracking-wider text-primary-foreground hidden sm:inline">
              LIVE PREVIEW
            </TypographySpan>
          </Link>
        </Button>

        {/*<LanguageToggle
          allowedLanguages={features?.languages || plan?.features?.languages}
          workspaceSlug={workspaceSlug}
        />*/}
        {/* <ModeToggle /> */}

        {/* User Avatar Menu */}
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center rounded-full p-0.5 outline-none cursor-pointer group">
            <Avatar size="sm" className="size-8 ring-2 ring-border group-hover:ring-primary/60 transition-all">
              {avatarUrl && <AvatarImage src={avatarUrl} alt={userName} />}
              <AvatarFallback className="bg-primary text-primary-foreground font-bold text-xs">
                {initials}
              </AvatarFallback>
              <AvatarBadge className="bg-[#86b98f] ring-2 ring-background" />
            </Avatar>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            className="w-64 rounded-2xl bg-popover border border-border text-popover-foreground p-2 shadow-2xl backdrop-blur-xl z-50 animate-in fade-in zoom-in-95 duration-150"
            side="bottom"
            align="end"
            sideOffset={8}
          >
            {/* Identity Header */}
            <DropdownMenuLabel className="p-2.5 space-y-1 font-normal">
              <div className="flex items-center gap-3">
                <Avatar size="sm" className="size-9 ring-1 ring-border shrink-0">
                  {avatarUrl && <AvatarImage src={avatarUrl} alt={userName} />}
                  <AvatarFallback className="bg-primary text-primary-foreground font-bold text-xs">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-col flex-1 truncate leading-tight">
                  <TypographySpan variant="small" className="font-bold text-sm text-foreground truncate">
                    {userName}
                  </TypographySpan>
                  <TypographySpan variant="muted" className="text-xs  truncate">
                    {userEmail}
                  </TypographySpan>
                  <div className="mt-1">
                    <TypographySpan
                      variant="kicker"
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px]  font-semibold bg-primary/15 text-primary border border-primary/30 normal-case tracking-normal"
                    >
                      {planName} plan
                    </TypographySpan>
                  </div>
                </div>
              </div>
            </DropdownMenuLabel>

            <DropdownMenuSeparator className="bg-border my-1" />

            {/* Core Account & Branding Settings */}
            <DropdownMenuGroup className="space-y-0.5">
              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/settings`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <Pencil className="size-4 text-primary" />
                  <TypographySpan variant="small" className="text-xs font-medium">Profile &amp; Bio</TypographySpan>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/settings#branding`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <Palette className="size-4 text-amber-500" />
                  <TypographySpan variant="small" className="text-xs font-medium">Brand &amp; Logo</TypographySpan>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/members`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <Users className="size-4 text-sky-500" />
                  <TypographySpan variant="small" className="text-xs font-medium">Team Collaborators</TypographySpan>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>

            <DropdownMenuSeparator className="bg-border my-1" />

            {/* Subscription, Billing, Security & Notifications */}
            <DropdownMenuGroup className="space-y-0.5">
              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/subscription`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <Star className="size-4 text-amber-400" />
                  <TypographySpan variant="small" className="text-xs font-medium">Subscription &amp; Billing</TypographySpan>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/security`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <Lock className="size-4 text-blue-500" />
                  <TypographySpan variant="small" className="text-xs font-medium">Security &amp; Passcodes</TypographySpan>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/notifications`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <Bell className="size-4 text-purple-400" />
                  <TypographySpan variant="small" className="text-xs font-medium">WhatsApp &amp; Alerts</TypographySpan>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild>
                <Link
                  href={`/${workspaceSlug}/storage`}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <HardDrive className="size-4 text-slate-400" />
                  <TypographySpan variant="small" className="text-xs font-medium">Storage &amp; Usage</TypographySpan>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>

            <DropdownMenuSeparator className="bg-border my-1" />

            {/* Public Link & PWA Install */}
            <DropdownMenuGroup className="space-y-0.5">
              <InstallPwaMenuItem />
              <DropdownMenuItem asChild>
                <Link
                  href={`/p/${workspaceSlug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <ExternalLink className="size-4 text-primary" />
                    <TypographySpan variant="small" className="text-xs font-medium">View Public Portfolio</TypographySpan>
                  </div>
                  <TypographySpan variant="muted" className="text-[10px] ">Live</TypographySpan>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>

            <DropdownMenuSeparator className="bg-border my-1" />

            {/* Logout Action */}
            <DropdownMenuItem
              onClick={handleLogout}
              disabled={isPending}
              className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer transition-colors"
            >
              <ArrowRight className="size-4 text-destructive" />
              <TypographySpan variant="small" className="text-xs font-semibold text-destructive">
                {isPending ? "Logging out..." : "Log out"}
              </TypographySpan>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
