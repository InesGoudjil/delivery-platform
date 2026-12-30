"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * neutral: open, edit, download, move. approve: not approved yet. approved: stays visible, and
 * turns amber on hover because a click takes the approval back. active: the current choice.
 */
export type MediaIconButtonTone = "neutral" | "approve" | "approved" | "danger" | "active";

const ON_IMAGE = "bg-black/75 border-white/25 text-white";

const TONES: Record<MediaIconButtonTone, string> = {
  neutral: `${ON_IMAGE} hover:bg-white hover:border-white hover:text-black`,
  approve: `${ON_IMAGE} hover:bg-emerald-400 hover:border-emerald-400 hover:text-black`,
  approved: "bg-emerald-400 border-emerald-300 text-black hover:bg-amber-400 hover:border-amber-300",
  danger: `${ON_IMAGE} hover:bg-red-700 hover:border-red-500 hover:text-white`,
  active: "bg-primary border-primary text-primary-foreground hover:bg-primary/90",
};

export interface MediaIconButtonProps extends Omit<React.ComponentProps<typeof Button>, "variant" | "size" | "className"> {
  tone?: MediaIconButtonTone;
  className?: string;
}

/**
 * An icon button that sits on a photo or a video, readable whatever the picture behind it.
 *
 * It takes no Button variant on purpose: the outline and ghost ones set their own dark-mode
 * background, which replaces the one here and leaves the icon unreadable on a bright picture.
 */
export function MediaIconButton({ tone = "neutral", className, ...props }: MediaIconButtonProps) {
  const alwaysVisible = tone === "approved" || tone === "active";
  return (
    <Button
      type="button"
      variant={null}
      size="icon-xs"
      className={cn(
        "size-7 rounded-lg border shadow-md backdrop-blur-md cursor-pointer active:scale-95 touch-manipulation",
        TONES[tone],
        // Shown when the card is hovered, reached by keyboard, or on a touch screen.
        !alwaysVisible &&
          "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100 [@media(hover:none)]:opacity-100",
        className
      )}
      {...props}
    />
  );
}
