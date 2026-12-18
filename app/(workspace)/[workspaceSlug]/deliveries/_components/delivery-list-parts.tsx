"use client";

import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import React from "react";
import {
  Archive,
  Check,
  CircleCheck,
  Clock,
  Download,
  Eye,
  EyeOff,
  Film,
  MessageCircle,
  SearchX,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TypographyH3, TypographyMuted } from "@/components/ui/typography";
import type { DeliveryActivityKind, DeliveryProjectItem } from "@/lib/deliveries/list-view";
import { shareLinkUrl } from "@/lib/share-links/format";

/** What the grid and the list view share: the status badge, the activity icons, the empty state. */

export const ACTIVITY_ICONS: Record<DeliveryActivityKind, LucideIcon> = {
  archived: Archive,
  notes: MessageCircle,
  approved: CircleCheck,
  downloaded: Download,
  opened: Eye,
  empty: Upload,
  unopened: EyeOff,
  created: Clock,
};

export function DeliveryStatusBadge({ status }: { status: DeliveryProjectItem["status"] }) {
  switch (status) {
    case "in_review":
    case "draft":
      return (
        <Badge variant="orange" className=" text-[11px] flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-primary animate-pulse" />
          In Review
        </Badge>
      );
    case "approved":
      return (
        <Badge variant="sage" className=" text-[11px] flex items-center gap-1">
          <Check className="size-3" />
          Approved
        </Badge>
      );
    case "archived":
      return (
        <Badge variant="outline" className=" text-[11px] text-zinc-400 border-zinc-500/30">
          Archived
        </Badge>
      );
  }
}

/** Opens WhatsApp with the room's review link (the short one when there is one) in a message to the client. */
export function shareRoomOnWhatsApp(item: DeliveryProjectItem) {
  const url = shareLinkUrl({ token: item.shareToken, shortCode: item.shortCode });
  const message = `Hi ${item.clientName}, your review cut for ${item.title} is ready: ${url}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
}

/** What an empty list says, when rooms exist but none is shown. */
export interface DeliveriesEmptyState {
  title: string;
  description: string;
  action?: { label: string; onClick: () => void };
}

/** No rooms to show: why (`empty`), or an invitation to make the first one. */
export function DeliveriesEmpty({ empty }: { empty?: DeliveriesEmptyState }) {
  const { canEdit } = useWorkspaceRole();
  const EmptyIcon = empty ? SearchX : Film;
  return (
    <Card className="rounded-3xl border border-dashed border-border bg-card/40 p-12 text-center shadow-none">
      <div className="size-12 rounded-2xl bg-muted/60 text-muted-foreground flex items-center justify-center mx-auto mb-3">
        <EmptyIcon className="size-6 text-muted-foreground/60" />
      </div>
      <TypographyH3 className="text-base font-bold font-heading text-foreground">
        {empty ? empty.title : "No delivery rooms found"}
      </TypographyH3>
      <TypographyMuted className="text-xs text-muted-foreground max-w-sm mx-auto mt-1">
        {empty
          ? empty.description
          : !canEdit
          ? "Rooms appear here once someone on your team creates one."
          : "Get started by creating your first client delivery room using the 'New Delivery Room' button above."}
      </TypographyMuted>
      {empty?.action && (
        <div className="mt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={empty.action.onClick}
            className="rounded-full text-xs cursor-pointer"
          >
            {empty.action.label}
          </Button>
        </div>
      )}
    </Card>
  );
}
