"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Ellipsis,
  ExternalLink,
  Film,
  FolderOpen,
  Loader2,
  Lock,
  MessageCircle,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  deliverySortOption,
  describeActivity,
  fullDate,
  nextColumnSort,
  shortDate,
  type DeliveryProjectItem,
  type DeliverySort,
  type DeliverySortKey,
} from "@/lib/deliveries/list-view";
import { DELIVERY_LIST_COLUMNS, type DeliveryListColumn } from "./delivery-list-columns";
import {
  ACTIVITY_ICONS,
  DeliveriesEmpty,
  DeliveryStatusBadge,
  shareRoomOnWhatsApp,
  type DeliveriesEmptyState,
} from "./delivery-list-parts";

/** The room's icon takes its status colour, which is all a narrow list shows of the status. */
const TILE_CLASSES: Record<DeliveryProjectItem["status"], string> = {
  draft: "bg-primary/15 text-primary",
  in_review: "bg-primary/15 text-primary",
  approved: "bg-[#86b98f]/20 text-[#86b98f]",
  archived: "bg-muted text-muted-foreground",
};

const STATUS_LABELS: Record<DeliveryProjectItem["status"], string> = {
  draft: "In review",
  in_review: "In review",
  approved: "Approved",
  archived: "Archived",
};

interface DeliveryListViewProps {
  deliveries: DeliveryProjectItem[];
  workspaceSlug: string;
  /** Relative times count from here (the server's render time, so both sides agree). */
  now: number;
  sort: DeliverySort;
  onSortChange: (sort: DeliverySort) => void;
  canSendWhatsApp?: boolean;
  deletingId?: string | null;
  onDeleteDelivery?: (item: DeliveryProjectItem) => void;
  /** Shown instead of the first-room invitation when filters hide every room. */
  empty?: DeliveriesEmptyState;
  /** Client names become a filter: only that client's rooms (again: every client). */
  activeClientId?: string | null;
  onClientFilter?: (clientId: string) => void;
}

/**
 * The rooms as rows, like a file manager's list view: one line per room, a column per detail,
 * sorted by clicking a column's header (again to reverse). Columns drop off as the list gets
 * narrower; what they held moves under the room's name. A click on a row opens the room, the
 * arrow keys move between rows, and the ⋯ button or a right click opens the room's menu.
 */
export function DeliveryListView({
  deliveries,
  workspaceSlug,
  now,
  sort,
  onSortChange,
  canSendWhatsApp = true,
  deletingId = null,
  onDeleteDelivery,
  empty,
  activeClientId = null,
  onClientFilter,
}: DeliveryListViewProps) {
  const router = useRouter();

  if (deliveries.length === 0) {
    return <DeliveriesEmpty empty={empty} />;
  }

  // ↑ ↓ Home End move between the rooms' names, as in a file manager.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTableSectionElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (!target.matches("[data-row-link]")) return;
    const links = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-row-link]"));
    const index = links.indexOf(target);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: links.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    links[Math.max(0, Math.min(links.length - 1, next))]?.focus();
  };

  return (
    <div className="@container">
      {/* overflow-clip rounds the corners without becoming a scroll box, so the header can stick. */}
      <div className="liquid-glass overflow-clip rounded-2xl">
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">Delivery rooms</caption>
          <thead>
            <tr>
              {DELIVERY_LIST_COLUMNS.map((column) => (
                <HeaderCell key={column.id} column={column} sort={sort} onSortChange={onSortChange} />
              ))}
            </tr>
          </thead>
          <tbody onKeyDown={handleKeyDown}>
            {deliveries.map((item) => (
              <DeliveryRow
                key={item.id}
                item={item}
                href={`/${workspaceSlug}/deliveries/${item.id}`}
                now={now}
                onOpen={(href) => router.push(href)}
                canSendWhatsApp={canSendWhatsApp}
                isDeleting={deletingId === item.id}
                onDeleteDelivery={onDeleteDelivery}
                activeClientId={activeClientId}
                onClientFilter={onClientFilter}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function HeaderCell({
  column,
  sort,
  onSortChange,
}: {
  column: DeliveryListColumn;
  sort: DeliverySort;
  onSortChange: (sort: DeliverySort) => void;
}) {
  const current = deliverySortOption(sort);
  const active = column.sort !== undefined && current.key === column.sort;
  return (
    <th
      scope="col"
      aria-sort={active ? (current.direction === "asc" ? "ascending" : "descending") : undefined}
      className={cn(
        // Opaque, so rows scrolling under the stuck header don't show through. (A blur per cell
        // left seams between the cells.) The glass panels are dark in both themes, so is this.
        "sticky top-0 z-10 h-10 border-b border-border bg-[#17151b] px-3 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-2",
        column.show,
        column.width,
        column.align === "right" && "text-right"
      )}
    >
      {column.sort ? (
        <SortButton label={column.label} sortKey={column.sort} sort={sort} onSortChange={onSortChange} alignRight={column.align === "right"} />
      ) : column.id === "actions" ? (
        <span className="sr-only">{column.label}</span>
      ) : (
        column.label
      )}
    </th>
  );
}

function SortButton({
  label,
  sortKey,
  sort,
  onSortChange,
  alignRight,
}: {
  label: string;
  sortKey: DeliverySortKey;
  sort: DeliverySort;
  onSortChange: (sort: DeliverySort) => void;
  alignRight: boolean;
}) {
  const current = deliverySortOption(sort);
  const active = current.key === sortKey;
  const next = deliverySortOption(nextColumnSort(sort, sortKey));
  // The arrow shows the order in use; on other columns, faintly on hover, the order a click picks.
  const Arrow = (active ? current.direction : next.direction) === "asc" ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      onClick={() => onSortChange(next.id)}
      title={`Sort: ${next.label}`}
      className={cn(
        "group/sort -mx-1.5 inline-flex max-w-[calc(100%+0.75rem)] items-center gap-1 rounded-md px-1.5 py-1 cursor-pointer transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        active && "text-foreground",
        alignRight && "flex-row-reverse"
      )}
    >
      <span className="truncate">{label}</span>
      <Arrow
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 transition-opacity",
          active ? "text-primary" : "opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60"
        )}
      />
    </button>
  );
}

interface DeliveryRowProps {
  item: DeliveryProjectItem;
  href: string;
  now: number;
  onOpen: (href: string) => void;
  canSendWhatsApp: boolean;
  isDeleting: boolean;
  onDeleteDelivery?: (item: DeliveryProjectItem) => void;
  activeClientId: string | null;
  onClientFilter?: (clientId: string) => void;
}

function DeliveryRow({
  item,
  href,
  now,
  onOpen,
  canSendWhatsApp,
  isDeleting,
  onDeleteDelivery,
  activeClientId,
  onClientFilter,
}: DeliveryRowProps) {
  const activity = describeActivity(item, now);
  const ActivityIcon = ACTIVITY_ICONS[activity.kind];
  const assetsCount = item.assetsCount ?? 0;
  const openNotes = item.openNotesCount;

  // One menu per row: the ⋯ button opens it under itself, a right click where the pointer is.
  // (A Base UI context menu around the row would make the ⋯ menu part of its tree, and break it.)
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const menuAnchor = useMemo(
    () =>
      menuPoint
        ? { getBoundingClientRect: () => DOMRect.fromRect({ x: menuPoint.x, y: menuPoint.y, width: 0, height: 0 }) }
        : undefined,
    [menuPoint]
  );
  const handleMenuOpenChange = (open: boolean) => {
    if (open) setMenuPoint(null);
    setMenuOpen(open);
  };
  const handleContextMenu = (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    // The keyboard's menu key reports (0, 0): open under the ⋯ button instead.
    const fromPointer = event.clientX !== 0 || event.clientY !== 0;
    setMenuPoint(fromPointer ? { x: event.clientX, y: event.clientY } : null);
    setMenuOpen(true);
  };

  // A click anywhere on the row opens the room, like the name does. Its links and buttons keep
  // their own clicks, and so do menus, whose clicks reach the row through React portals.
  const handleClick = (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target as Element;
    if (!event.currentTarget.contains(target)) return;
    if (target.closest("a, button, input, [role='menuitem']")) return;
    // Dragging across the row to copy its text isn't a click.
    if (window.getSelection()?.type === "Range") return;
    if (event.metaKey || event.ctrlKey) window.open(href, "_blank");
    else onOpen(href);
  };
  // Middle click: a new tab, as on a link.
  const handleAuxClick = (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (event.button !== 1 || !event.currentTarget.contains(event.target as Node)) return;
    if ((event.target as Element).closest("a, button")) return;
    window.open(href, "_blank");
  };

  return (
    <tr
      onClick={handleClick}
      onAuxClick={handleAuxClick}
      onContextMenu={handleContextMenu}
      aria-busy={isDeleting || undefined}
      data-menu-open={menuOpen || undefined}
      className={cn(
        "border-b border-border/60 last:border-b-0 cursor-pointer transition-colors even:bg-foreground/[0.015] hover:bg-foreground/[0.045] data-[menu-open]:bg-foreground/[0.06] has-[[data-row-link]:focus-visible]:bg-foreground/[0.045]",
        isDeleting && "pointer-events-none opacity-50"
      )}
    >
      {DELIVERY_LIST_COLUMNS.map((column) => (
        <td
          key={column.id}
          className={cn(
            "px-3 py-2.5 align-middle first:pl-4 last:pr-2",
            column.show,
            column.align === "right" && "text-right"
          )}
        >
          {column.id === "name" && (
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", TILE_CLASSES[item.status])}
              >
                <Film className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Link
                    href={href}
                    data-row-link=""
                    className={cn(
                      "truncate rounded-sm font-semibold text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                      item.status === "archived" && "text-muted-foreground"
                    )}
                  >
                    {item.title}
                  </Link>
                  {item.passcodeProtected && (
                    <span title="Password gate" className="shrink-0 text-blue-500">
                      <Lock aria-hidden="true" className="size-3" />
                      <span className="sr-only">Password gate</span>
                    </span>
                  )}
                  {item.downloadsAllowed && (
                    <span title="Downloads on" className="shrink-0 text-emerald-500">
                      <Download aria-hidden="true" className="size-3" />
                      <span className="sr-only">Downloads on</span>
                    </span>
                  )}
                  {/* Narrow lists have no notes column: the count rides along with the name. */}
                  {openNotes > 0 && (
                    <span
                      title={`${openNotes} open ${openNotes === 1 ? "note" : "notes"}`}
                      className="@xl:hidden inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold leading-4 text-primary tabular-nums"
                    >
                      <MessageCircle aria-hidden="true" className="size-2.5" />
                      {openNotes}
                      <span className="sr-only">open {openNotes === 1 ? "note" : "notes"}</span>
                    </span>
                  )}
                </div>
                {/* What the hidden columns would say: the client, then the latest activity. */}
                <p className="@3xl:hidden mt-0.5 truncate text-xs text-muted-foreground">
                  <ClientName item={item} activeClientId={activeClientId} onClientFilter={onClientFilter} />
                  <span className="@xl:hidden"> · {activity.label}</span>
                  <span className="sr-only @4xl:hidden">, {STATUS_LABELS[item.status]}</span>
                </p>
              </div>
            </div>
          )}

          {column.id === "client" && (
            <div className="truncate text-xs">
              <ClientName item={item} activeClientId={activeClientId} onClientFilter={onClientFilter} />
            </div>
          )}

          {column.id === "status" && (
            <div className="flex">
              <DeliveryStatusBadge status={item.status} />
            </div>
          )}

          {column.id === "notes" &&
            (openNotes > 0 ? (
              <span
                title={`${openNotes} open ${openNotes === 1 ? "note" : "notes"}`}
                className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary tabular-nums"
              >
                <MessageCircle aria-hidden="true" className="size-3" />
                {openNotes}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground/60">—</span>
            ))}

          {column.id === "files" && (
            <span className="text-xs text-muted-foreground tabular-nums">{assetsCount}</span>
          )}

          {column.id === "activity" && (
            <span
              className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
              // The label can be cut short; the tooltip has all of it, and the time the sort uses.
              title={`${activity.label}\nLast activity: ${fullDate(item.lastActivityAt)}`}
            >
              <ActivityIcon
                aria-hidden="true"
                className={cn("size-3.5 shrink-0", activity.kind === "notes" && "text-primary")}
              />
              <span className="truncate">{activity.label}</span>
            </span>
          )}

          {column.id === "created" && (
            <time
              dateTime={item.createdAt}
              title={fullDate(item.createdAt)}
              className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {shortDate(item.createdAt, now)}
            </time>
          )}

          {column.id === "actions" && (
            // Not modal: a right click on another row reaches that row, not a backdrop.
            <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange} modal={false}>
              <DropdownMenuTrigger
                aria-label={`Actions for ${item.title}`}
                title="Actions"
                className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 data-[popup-open]:bg-muted/60 data-[popup-open]:text-foreground"
              >
                {isDeleting ? <Loader2 className="size-4 animate-spin" /> : <Ellipsis className="size-4" />}
              </DropdownMenuTrigger>
              <DropdownMenuContent
                anchor={menuAnchor}
                align={menuAnchor ? "start" : "end"}
                sideOffset={menuAnchor ? 2 : 4}
                className="w-auto min-w-48"
              >
                <RoomMenuItems
                  item={item}
                  href={href}
                  canSendWhatsApp={canSendWhatsApp}
                  isDeleting={isDeleting}
                  onDeleteDelivery={onDeleteDelivery}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </td>
      ))}
    </tr>
  );
}

/** The client's name: a filter for that client's rooms, when the room has one. */
function ClientName({
  item,
  activeClientId,
  onClientFilter,
}: {
  item: DeliveryProjectItem;
  activeClientId: string | null;
  onClientFilter?: (clientId: string) => void;
}) {
  const clientId = item.clientId;
  if (!clientId || !onClientFilter) {
    return <span className="text-foreground/80">{item.clientName}</span>;
  }
  const filtered = clientId === activeClientId;
  return (
    <button
      type="button"
      onClick={() => onClientFilter(clientId)}
      aria-pressed={filtered}
      title={filtered ? "Show every client" : `Show only rooms for ${item.clientName}`}
      className={cn(
        "max-w-full truncate rounded-sm align-bottom font-medium underline-offset-4 transition-colors cursor-pointer hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        filtered ? "text-primary" : "text-foreground/80"
      )}
    >
      {item.clientName}
    </button>
  );
}

/** The room's actions, in its ⋯ menu and its right-click menu. */
function RoomMenuItems({
  item,
  href,
  canSendWhatsApp,
  isDeleting,
  onDeleteDelivery,
}: {
  item: DeliveryProjectItem;
  href: string;
  canSendWhatsApp: boolean;
  isDeleting: boolean;
  onDeleteDelivery?: (item: DeliveryProjectItem) => void;
}) {
  const assetsCount = item.assetsCount ?? 0;
  return (
    <>
      <DropdownMenuItem render={<Link href={href} />}>
        <FolderOpen /> Manage room
      </DropdownMenuItem>
      <DropdownMenuItem render={<a href={`/deliver/${item.shareToken}`} target="_blank" rel="noopener noreferrer" />}>
        <ExternalLink /> Open live review room
      </DropdownMenuItem>
      {canSendWhatsApp && (
        <DropdownMenuItem onClick={() => shareRoomOnWhatsApp(item)}>
          <MessageCircle className="text-emerald-500" /> Send via WhatsApp
        </DropdownMenuItem>
      )}
      {onDeleteDelivery && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={isDeleting} onClick={() => onDeleteDelivery(item)}>
            <Trash2 /> {assetsCount > 0 ? "Delete room…" : "Delete empty room"}
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}
