"use client";

import React, { createContext, useContext, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MediaGrid, MediaGridItem } from "./media-grid";
import type { MediaGridItemProps, MediaGridProps } from "./types";

interface SortableGridContextValue {
  enabled: boolean;
  isArrangeMode: boolean;
  activeId: string | null;
}

const SortableGridContext = createContext<SortableGridContextValue>({
  enabled: false,
  isArrangeMode: false,
  activeId: null,
});

export function useSortableMediaGrid() {
  return useContext(SortableGridContext);
}

interface SortableItemContextValue {
  id: string;
  isDragging: boolean;
  isArrangeMode: boolean;
  enabled: boolean;
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (element: HTMLElement | null) => void;
}

const SortableItemContext = createContext<SortableItemContextValue | null>(null);

export function useSortableMediaItem() {
  return useContext(SortableItemContext);
}

export interface SortableMediaGridProps extends MediaGridProps {
  /** Ordered list of item IDs currently rendered inside this grid. */
  itemIds: string[];
  /** Enable drag-and-drop sorting (typically `canEdit && itemIds.length > 1`). */
  enabled?: boolean;
  /** Explicit Arrange Mode: entire card is draggable, clicks don't open lightbox, overlays swap to order controls. */
  isArrangeMode?: boolean;
  /** Called with the new ordered list of IDs after a drop. */
  onReorder: (newOrderedIds: string[]) => void;
  /** Optional custom preview rendered inside DragOverlay while dragging an item. */
  renderDragOverlay?: (activeId: string) => React.ReactNode;
}

/**
 * Opt-in drag-and-drop wrapper around MediaGrid.
 * Supports hybrid interaction:
 * - Normal mode (`isArrangeMode = false`): drag via the hover GripVertical handle (`SortableDragHandle`).
 * - Arrange mode (`isArrangeMode = true`): drag anywhere on the card, with quick Move to front/end controls.
 */
export function SortableMediaGrid({
  itemIds,
  enabled = true,
  isArrangeMode = false,
  onReorder,
  renderDragOverlay,
  isMasonry = false,
  cardSize = "M",
  className = "",
  children,
  ...props
}: SortableMediaGridProps) {
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const isDragActive = enabled && itemIds.length > 1;

  const contextValue = useMemo<SortableGridContextValue>(
    () => ({
      enabled: isDragActive,
      isArrangeMode: isDragActive && isArrangeMode,
      activeId,
    }),
    [isDragActive, isArrangeMode, activeId]
  );

  if (!isDragActive) {
    return (
      <SortableGridContext.Provider value={contextValue}>
        <MediaGrid isMasonry={isMasonry} cardSize={cardSize} className={className} {...props}>
          {children}
        </MediaGrid>
      </SortableGridContext.Provider>
    );
  }

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);

    if (!over || active.id === over.id) return;

    const oldIndex = itemIds.indexOf(String(active.id));
    const newIndex = itemIds.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

    onReorder(arrayMove(itemIds, oldIndex, newIndex));
  };

  const handleDragCancel = () => {
    setActiveId(null);
  };

  const arrangingClass = isArrangeMode || activeId ? "media-grid--arranging" : "";

  return (
    <SortableGridContext.Provider value={contextValue}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <SortableContext items={itemIds} strategy={rectSortingStrategy}>
          <MediaGrid
            isMasonry={isMasonry}
            cardSize={cardSize}
            className={`${arrangingClass} ${className}`.trim()}
            {...props}
          >
            {children}
          </MediaGrid>
        </SortableContext>

        <DragOverlay
          dropAnimation={{
            duration: 180,
            easing: "cubic-bezier(0.2, 0, 0, 1)",
          }}
        >
          {activeId && renderDragOverlay ? (
            <div className="pointer-events-none scale-[1.03] shadow-2xl ring-2 ring-primary/70 rounded-2xl overflow-hidden opacity-95">
              {renderDragOverlay(activeId)}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </SortableGridContext.Provider>
  );
}

export interface SortableMediaGridItemProps extends MediaGridItemProps {
  id: string;
}

/**
 * A sortable MediaGridItem. Uses CSS.Translate (not CSS.Transform) so variable-height
 * masonry cards never squash or stretch while swapping positions.
 */
export function SortableMediaGridItem({
  id,
  ratio,
  className = "",
  style,
  children,
  ...props
}: SortableMediaGridItemProps) {
  const { enabled, isArrangeMode } = useSortableMediaGrid();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    disabled: !enabled,
  });

  const itemContext = useMemo<SortableItemContextValue>(
    () => ({
      id,
      isDragging,
      isArrangeMode,
      enabled,
      attributes,
      listeners,
      setActivatorNodeRef,
    }),
    [id, isDragging, isArrangeMode, enabled, attributes, listeners, setActivatorNodeRef]
  );

  const mergedStyle: React.CSSProperties = {
    ...style,
    transform: CSS.Translate.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
  };

  // In Arrange Mode the entire card acts as the drag activator.
  // In hybrid normal mode, only the dedicated SortableDragHandle activates dragging.
  const wholeCardDragProps =
    enabled && isArrangeMode
      ? {
          ...attributes,
          ...listeners,
        }
      : {};

  return (
    <SortableItemContext.Provider value={itemContext}>
      <MediaGridItem
        ref={setNodeRef}
        ratio={ratio}
        style={mergedStyle}
        className={`${
          isDragging ? "opacity-35" : ""
        } ${
          enabled && isArrangeMode
            ? "cursor-grab active:cursor-grabbing touch-pan-y sm:touch-none select-none"
            : ""
        } ${className}`.trim()}
        {...wholeCardDragProps}
        {...props}
      >
        {children}
      </MediaGridItem>
    </SortableItemContext.Provider>
  );
}

SortableMediaGridItem.isMediaGridItem = true;

/**
 * Compact hover drag handle for hybrid normal mode.
 * Attaches dnd-kit activator listeners so users can drag any card without entering Arrange Mode.
 */
export function SortableDragHandle({
  className = "",
  label = "Drag to reorder",
}: {
  className?: string;
  label?: string;
}) {
  const item = useSortableMediaItem();
  if (!item || !item.enabled || item.isArrangeMode) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            ref={item.setActivatorNodeRef}
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            onClick={(e) => e.stopPropagation()}
            {...item.attributes}
            {...item.listeners}
            className={`hidden sm:flex size-7 rounded-lg bg-black/60 backdrop-blur-md border border-white/20 text-zinc-300 hover:text-white hover:bg-white/20 hover:border-white/40 items-center justify-center transition-all cursor-grab active:cursor-grabbing touch-none opacity-0 group-hover:opacity-100 shadow-md ${className}`}
          >
            <GripVertical className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Position badge (#1, #2, ...) shown in Arrange Mode so creators can see the exact order,
 * especially helpful in masonry layouts.
 */
export function SortableOrderBadge({ index }: { index: number }) {
  const item = useSortableMediaItem();
  if (!item || !item.enabled || !item.isArrangeMode) return null;

  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary text-primary-foreground px-2.5 py-1 sm:py-0.5 text-xs sm:text-[11px] font-bold tabular-nums shadow-md ring-1 ring-black/20 touch-none">
      <GripVertical className="size-3.5 sm:size-3 opacity-85" />
      #{index + 1}
    </span>
  );
}

/**
 * Quick move buttons shown in Arrange Mode:
 * - Move up / Move down (1 step, great on mobile touch where dragging across tall cards is awkward)
 * - Move to front / Move to end (fast jumps in large galleries)
 */
export function SortableQuickMoveButtons({
  index,
  total,
  onMoveUp,
  onMoveDown,
  onMoveToFront,
  onMoveToEnd,
}: {
  index: number;
  total: number;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onMoveToFront: () => void;
  onMoveToEnd: () => void;
}) {
  const item = useSortableMediaItem();
  if (!item || !item.enabled || !item.isArrangeMode) return null;

  const isFirst = index === 0;
  const isLast = index >= total - 1;
  const btnClass =
    "size-8 sm:size-7 rounded-lg bg-black/75 backdrop-blur-md border-white/20 text-zinc-200 hover:text-white hover:bg-primary hover:border-primary disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shadow-md touch-manipulation";

  return (
    <div
      className="flex items-center gap-1"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {onMoveUp && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                disabled={isFirst}
                onClick={(e) => {
                  e.stopPropagation();
                  onMoveUp();
                }}
                aria-label="Move earlier"
                className={btnClass}
              >
                <ChevronUp className="size-4 sm:size-3.5" />
              </Button>
            }
          />
          <TooltipContent>Move earlier</TooltipContent>
        </Tooltip>
      )}

      {onMoveDown && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                disabled={isLast}
                onClick={(e) => {
                  e.stopPropagation();
                  onMoveDown();
                }}
                aria-label="Move later"
                className={btnClass}
              >
                <ChevronDown className="size-4 sm:size-3.5" />
              </Button>
            }
          />
          <TooltipContent>Move later</TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              disabled={isFirst}
              onClick={(e) => {
                e.stopPropagation();
                onMoveToFront();
              }}
              aria-label="Move to front"
              className={btnClass}
            >
              <ArrowUpToLine className="size-3.5" />
            </Button>
          }
        />
        <TooltipContent>Move to front (#1)</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              disabled={isLast}
              onClick={(e) => {
                e.stopPropagation();
                onMoveToEnd();
              }}
              aria-label="Move to end"
              className={btnClass}
            >
              <ArrowDownToLine className="size-3.5" />
            </Button>
          }
        />
        <TooltipContent>Move to end (#{total})</TooltipContent>
      </Tooltip>
    </div>
  );
}
