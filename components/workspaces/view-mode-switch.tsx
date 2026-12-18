"use client";

import React from "react";
import { LayoutGrid, List, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ViewMode } from "@/lib/view-preferences";

const MODES: ReadonlyArray<{ mode: ViewMode; label: string; Icon: LucideIcon }> = [
  { mode: "grid", label: "Grid view", Icon: LayoutGrid },
  { mode: "list", label: "List view", Icon: List },
];

/** Grid or list, like a file manager's view buttons. */
export function ViewModeSwitch({
  value,
  onChange,
  className,
}: {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Layout"
      className={cn("glass-pill inline-flex h-9 shrink-0 items-center gap-0.5 rounded-full p-1", className)}
    >
      {MODES.map(({ mode, label, Icon }) => {
        const active = value === mode;
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={active}
            aria-label={label}
            title={label}
            onClick={() => onChange(mode)}
            className={cn(
              "inline-flex size-7 items-center justify-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
              active
                ? "bg-foreground/[0.12] text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
            )}
          >
            <Icon aria-hidden="true" className="size-3.5" />
          </button>
        );
      })}
    </div>
  );
}
