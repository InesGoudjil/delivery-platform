"use client";

import * as React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TypographyH2, TypographyH3, TypographyMuted } from "@/components/ui/typography";
import { cn } from "@/lib/utils";

/** 16px text and 40px tall on phones: iOS zooms into smaller fields. */
export const FIELD_CLASS = "h-10 rounded-xl px-3.5 bg-muted border-border text-foreground";

/** One part of the page (Profile, Sign-in, Devices, Workspace), which the jump menu links to. */
export function SectionShell({
  id,
  title,
  description,
  action,
  children,
}: {
  id: string;
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-0.5">
          <TypographyH2 id={`${id}-title`} className="border-none pb-0 text-lg font-bold font-heading text-foreground">
            {title}
          </TypographyH2>
          <TypographyMuted className="text-xs text-muted-foreground">{description}</TypographyMuted>
        </div>
        {action}
      </div>
      <div className="glass-card rounded-2xl divide-y divide-border overflow-hidden">{children}</div>
    </section>
  );
}

/** A setting on one line: what it is, its value, and a button. `children` opens below it. */
export function SettingRow({
  icon,
  title,
  value,
  badge,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  value: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="shrink-0 rounded-xl border border-border bg-muted p-2 text-primary [&_svg]:size-4" aria-hidden>
            {icon}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <TypographyH3 className="text-sm font-bold font-heading text-card-foreground">{title}</TypographyH3>
              {badge}
            </div>
            <div className="text-xs text-muted-foreground break-words">{value}</div>
          </div>
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2 pl-[46px] sm:pl-0">{action}</div>}
      </div>
      {children}
    </div>
  );
}

export function RowSkeleton({ rows = 1 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 p-5 sm:p-6">
          <div className="flex min-w-0 items-center gap-3">
            <Skeleton className="size-[34px] shrink-0 rounded-xl" />
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-36 rounded" />
              <Skeleton className="h-3 w-52 max-w-full rounded" />
            </div>
          </div>
          <Skeleton className="h-8 w-20 shrink-0 rounded-full" />
        </div>
      ))}
    </>
  );
}

export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex items-center gap-2.5 text-xs text-foreground">
        <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden />
        {`Couldn't load ${what}.`}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} className="self-start rounded-full text-xs cursor-pointer">
        <RefreshCw className="mr-1 size-3" /> Try again
      </Button>
    </div>
  );
}

export function FormError({ message, id }: { message: string | null; id?: string }) {
  if (!message) return null;
  return (
    <div
      id={id}
      role="alert"
      className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs leading-snug text-destructive"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </div>
  );
}

const TONES = {
  good: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
  warn: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  plain: "bg-muted text-muted-foreground border-border",
} as const;

export function Pill({ tone = "plain", children }: { tone?: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold", TONES[tone])}>
      {children}
    </span>
  );
}

export function formatDay(value: string | null | undefined): string | null {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
