"use client";

import type { CSSProperties } from "react";
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, toast, type ToasterProps } from "sonner";
import { useTheme } from "@/components/theme-provider";

// Status colours. Mixed into the toast surface for the tinted background, and mixed with the
// text colour for the title, so each works on the light and the dark theme.
const STATUS = {
  success: "#10b981",
  info: "#0ea5e9",
  warning: "#f59e0b",
  error: "var(--destructive)",
} as const;

const surface = "color-mix(in oklab, var(--popover) 84%, transparent)";

// Sonner injects its stylesheet outside Tailwind's cascade layers, so it beats any utility class
// on a property it sets (background, border, radius, shadow, text colour, font size). It reads
// these variables for all of them, so the look is set here rather than with classes.
const toasterVars = {
  "--width": "364px",
  "--border-radius": "16px",
  "--normal-bg": surface,
  "--normal-bg-hover": "color-mix(in oklab, var(--popover) 80%, var(--foreground) 8%)",
  "--normal-border": "color-mix(in oklab, var(--foreground) 12%, transparent)",
  "--normal-border-hover": "color-mix(in oklab, var(--foreground) 22%, transparent)",
  "--normal-text": "var(--popover-foreground)",
  ...Object.fromEntries(
    Object.entries(STATUS).flatMap(([type, color]) => [
      [`--${type}-bg`, `color-mix(in oklab, ${color} 9%, ${surface})`],
      [`--${type}-border`, `color-mix(in oklab, ${color} 38%, transparent)`],
      [`--${type}-text`, `color-mix(in oklab, ${color} 28%, var(--popover-foreground))`],
    ])
  ),
} as CSSProperties;

const icon = (type: keyof typeof STATUS) => ({ color: STATUS[type] });

// On phones and installed apps the page runs edge to edge (viewport-fit=cover), so keep toasts
// clear of the home indicator and the notch.
const edge = (gap: number) => ({
  top: `calc(${gap}px + env(safe-area-inset-top, 0px))`,
  right: `calc(${gap}px + env(safe-area-inset-right, 0px))`,
  bottom: `calc(${gap}px + env(safe-area-inset-bottom, 0px))`,
  left: `calc(${gap}px + env(safe-area-inset-left, 0px))`,
});

const Toaster = ({ style, toastOptions, ...props }: ToasterProps) => {
  // The app's own theme provider, not next-themes: no next-themes provider is mounted, so its
  // hook always said "system" and toasts followed the OS instead of the app.
  const { resolvedTheme } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme}
      offset={edge(24)}
      mobileOffset={edge(16)}
      icons={{
        success: <CircleCheckIcon className="size-4" style={icon("success")} />,
        info: <InfoIcon className="size-4" style={icon("info")} />,
        warning: <TriangleAlertIcon className="size-4" style={icon("warning")} />,
        error: <OctagonXIcon className="size-4" style={icon("error")} />,
        loading: <Loader2Icon className="size-4 animate-spin text-muted-foreground" />,
      }}
      style={{ ...toasterVars, ...style }}
      {...props}
      toastOptions={{
        ...toastOptions,
        classNames: {
          // Only what Sonner leaves alone (font, blur) or forced with `!` (shadow).
          toast:
            "font-sans backdrop-blur-xl backdrop-saturate-150 shadow-[inset_0_1px_0_0_rgb(255_255_255/0.06),0_18px_44px_-18px_rgb(0_0_0/0.6)]! focus-visible:ring-2! focus-visible:ring-ring/60",
          description: "text-xs text-muted-foreground!",
          actionButton:
            "bg-primary! text-primary-foreground! rounded-lg! h-7! px-3! font-semibold! hover:brightness-110 focus-visible:ring-2! focus-visible:ring-ring/60",
          cancelButton:
            "bg-foreground/10! text-foreground! rounded-lg! h-7! px-3! hover:bg-foreground/15! focus-visible:ring-2! focus-visible:ring-ring/60",
          closeButton:
            "bg-popover! text-muted-foreground! hover:text-foreground! focus-visible:ring-2! focus-visible:ring-ring/60",
          ...toastOptions?.classNames,
        },
      }}
    />
  );
};

export { Toaster, toast };
export type { ToasterProps };
