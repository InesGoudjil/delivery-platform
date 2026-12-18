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
import { motion, MotionConfig } from "framer-motion";
import { ArrowDownToLine, ArrowUpToLine, GripVertical } from "lucide-react";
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
      activationConstraint: { delay: 180, tolerance: 8 },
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
    <MotionConfig reducedMotion="user">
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
              duration: 240,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {activeId && renderDragOverlay ? (
              <motion.div
                initial={{ scale: 1, rotate: 0, opacity: 0.92 }}
                animate={{ scale: 1.04, rotate: 1.2, opacity: 0.98 }}
                transition={{ type: "spring", stiffness: 420, damping: 28, mass: 0.7 }}
                className="pointer-events-none shadow-[0_28px_60px_-12px_rgba(0,0,0,0.75)] ring-2 ring-primary/80 rounded-2xl overflow-hidden"
              >
                {renderDragOverlay(activeId)}
              </motion.div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </SortableGridContext.Provider>
    </MotionConfig>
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
  const { enabled, isArrangeMode, activeId } = useSortableMediaGrid();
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
    transition: {
      duration: 240,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    },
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
          enabled && isArrangeMode ? "cursor-grab active:cursor-grabbing touch-none select-none" : ""
        } ${className}`.trim()}
        {...wholeCardDragProps}
        {...props}
      >
        <motion.div
          layout={activeId ? false : "position"}
          transition={{ type: "spring", stiffness: 380, damping: 32, mass: 0.8 }}
          className={`size-full rounded-2xl transition-all duration-200 ${
            isDragging ? "opacity-35 scale-[0.97] ring-2 ring-primary/60 animate-pulse" : ""
          }`}
        >
          {children}
        </motion.div>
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
            className={`size-7 rounded-lg bg-black/60 backdrop-blur-md border border-white/20 text-zinc-300 hover:text-white hover:bg-white/20 hover:border-white/40 hover:scale-105 active:scale-95 flex items-center justify-center transition-all duration-150 cursor-grab active:cursor-grabbing touch-none opacity-0 group-hover:opacity-100 max-sm:opacity-100 shadow-md ${className}`}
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
    <motion.span
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 28 }}
      className="inline-flex items-center gap-1 rounded-full bg-primary text-primary-foreground px-2.5 py-0.5 text-[11px] font-bold tabular-nums shadow-md ring-1 ring-black/20"
    >
      <GripVertical className="size-3 opacity-80" />
      <motion.span
        key={index}
        initial={{ scale: 1.25, opacity: 0.7 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 520, damping: 26 }}
      >
        #{index + 1}
      </motion.span>
    </motion.span>
  );
}

/**
 * Quick Move-to-front / Move-to-end buttons shown in Arrange Mode for fast jumps in large galleries.
 */
export function SortableQuickMoveButtons({
  index,
  total,
  onMoveToFront,
  onMoveToEnd,
}: {
  index: number;
  total: number;
  onMoveToFront: () => void;
  onMoveToEnd: () => void;
}) {
  const item = useSortableMediaItem();
  if (!item || !item.enabled || !item.isArrangeMode) return null;

  const isFirst = index === 0;
  const isLast = index >= total - 1;

  return (
    <motion.div
      initial={{ scale: 0.8, opacity: 0, y: -4 }}
      animate={{ scale: 1, opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 460, damping: 28 }}
      className="flex items-center gap-1"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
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
              className="size-7 rounded-lg bg-black/75 backdrop-blur-md border-white/20 text-zinc-200 hover:text-white hover:bg-primary hover:border-primary hover:scale-105 active:scale-90 transition-all duration-150 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:scale-100 cursor-pointer shadow-md"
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
              className="size-7 rounded-lg bg-black/75 backdrop-blur-md border-white/20 text-zinc-200 hover:text-white hover:bg-primary hover:border-primary hover:scale-105 active:scale-90 transition-all duration-150 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:scale-100 cursor-pointer shadow-md"
            >
              <ArrowDownToLine className="size-3.5" />
            </Button>
          }
        />
        <TooltipContent>Move to end (#{total})</TooltipContent>
      </Tooltip>
    </motion.div>
  );
}
