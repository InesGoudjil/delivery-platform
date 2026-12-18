"use client";

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpDown, Check, GripVertical, Loader2, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TypographySpan } from "@/components/ui/typography";
import type { MediaSortOption, MediaSortPreset } from "@/lib/media-order";

interface MediaArrangeControlsProps {
  /** Whether arrange/sort controls should be shown (e.g., `canEdit && itemCount > 1`). */
  canArrange: boolean;
  isArrangeMode: boolean;
  onToggleArrangeMode: () => void;
  sortOptions: MediaSortOption[];
  onApplySort: (preset: MediaSortPreset) => void;
  isSaving?: boolean;
  /** Optional dark/glass styling variant to match portfolio vs delivery card headers. */
  variant?: "delivery" | "portfolio";
}

export function MediaArrangeControls({
  canArrange,
  isArrangeMode,
  onToggleArrangeMode,
  sortOptions,
  onApplySort,
  isSaving = false,
  variant = "delivery",
}: MediaArrangeControlsProps) {
  if (!canArrange) return null;

  const isPortfolio = variant === "portfolio";
  const idleButtonClass = isPortfolio
    ? "bg-white/5 hover:bg-white/10 border-white/10 hover:border-white/25 text-zinc-300 hover:text-white"
    : "bg-card/40 hover:bg-muted border-border hover:border-primary/40 text-foreground";

  return (
    <div className="flex items-center gap-2">
      {/* Quick Sort Presets Dropdown */}
      {sortOptions.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            asChild
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              className={`rounded-full px-3.5 py-1.5 h-auto text-xs font-bold transition-all cursor-pointer gap-1.5 ${idleButtonClass}`}
            >
              <SlidersHorizontal className="size-3.5 opacity-80" />
              <TypographySpan>Sort</TypographySpan>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuLabel>Quick sort & save order</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {sortOptions.map((option) => (
              <DropdownMenuItem
                key={option.id}
                onClick={() => onApplySort(option.id)}
                className="cursor-pointer text-xs"
              >
                {option.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Arrange Mode Toggle */}
      <Button
        type="button"
        variant={isArrangeMode ? "default" : "outline"}
        size="sm"
        onClick={onToggleArrangeMode}
        className={`rounded-full px-3.5 py-1.5 h-auto text-xs font-bold transition-all duration-150 active:scale-95 cursor-pointer gap-1.5 ${
          isArrangeMode
            ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
            : idleButtonClass
        }`}
      >
        <AnimatePresence mode="wait" initial={false}>
          {isSaving ? (
            <motion.span
              key="saving"
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.7, opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="inline-flex"
            >
              <Loader2 className="size-3.5 animate-spin" />
            </motion.span>
          ) : isArrangeMode ? (
            <motion.span
              key="done"
              initial={{ scale: 0.6, rotate: -45, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              exit={{ scale: 0.6, rotate: 45, opacity: 0 }}
              transition={{ type: "spring", stiffness: 500, damping: 26 }}
              className="inline-flex"
            >
              <Check className="size-3.5 stroke-[2.5]" />
            </motion.span>
          ) : (
            <motion.span
              key="arrange"
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.7, opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="inline-flex"
            >
              <ArrowUpDown className="size-3.5" />
            </motion.span>
          )}
        </AnimatePresence>
        <TypographySpan>{isArrangeMode ? "Done arranging" : "Arrange"}</TypographySpan>
      </Button>
    </div>
  );
}

/**
 * Subtle helper banner shown while Arrange Mode is active.
 */
export function MediaArrangeBanner({
  isArrangeMode,
  isSaving = false,
  hasMore = false,
  itemCount = 0,
}: {
  isArrangeMode: boolean;
  isSaving?: boolean;
  hasMore?: boolean;
  itemCount?: number;
}) {
  return (
    <AnimatePresence initial={false}>
      {isArrangeMode && (
        <motion.div
          key="arrange-banner"
          initial={{ opacity: 0, height: 0, y: -6 }}
          animate={{ opacity: 1, height: "auto", y: 0 }}
          exit={{ opacity: 0, height: 0, y: -6 }}
          transition={{ type: "spring", stiffness: 400, damping: 34 }}
          className="overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-xs text-foreground">
            <div className="flex items-center gap-2">
              <GripVertical className="size-4 text-primary shrink-0" />
              <span>
                <strong className="font-semibold">Arrange mode:</strong> drag any card to reorder, or use{" "}
                <span className="font-medium">Move to front / end</span>. Changes save automatically.
                {hasMore && itemCount > 0 ? (
                  <span className="text-muted-foreground">
                    {" "}
                    (Arranging the {itemCount} loaded items; load more below to include the rest.)
                  </span>
                ) : null}
              </span>
            </div>
            {isSaving && (
              <motion.span
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-primary"
              >
                <Loader2 className="size-3 animate-spin" />
                Saving order...
              </motion.span>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
