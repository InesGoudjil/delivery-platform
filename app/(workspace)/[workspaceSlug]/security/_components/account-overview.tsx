"use client";

import { CheckCircle2, CircleAlert, CircleHelp, Info } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Account } from "@/app/actions/account";
import type { DeviceSession } from "@/app/actions/sessions";
import type { Authenticator } from "./two-factor-section";
import type { Loaded } from "./use-loaded";

type Tone = "good" | "todo" | "info" | "unknown" | "loading";
interface Item {
  label: string;
  tone: Tone;
  text: string;
  action?: { label: string; href: string };
}

const ICONS = {
  good: <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />,
  todo: <CircleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />,
  info: <Info className="size-4 text-muted-foreground" aria-hidden />,
  unknown: <CircleHelp className="size-4 text-muted-foreground" aria-hidden />,
} as const;

/** What `state` says once loaded; until then a placeholder, and "Couldn't check" when it failed. */
function item<T>(label: string, state: Loaded<T>, read: (data: T) => Omit<Item, "label">): Item {
  if (state.status === "loading") return { label, tone: "loading", text: "" };
  if (state.status === "error") return { label, tone: "unknown", text: "Couldn't check" };
  return { label, ...read(state.data) };
}

export function overviewItems(
  account: Loaded<Account>,
  authenticators: Loaded<Authenticator[]>,
  sessions: Loaded<DeviceSession[]>
): Item[] {
  return [
    item("Password", account, ({ hasPassword }) =>
      hasPassword === null
        ? { tone: "unknown", text: "Couldn't check" }
        : hasPassword
          ? { tone: "good", text: "Set" }
          : { tone: "info", text: "None: you use Google", action: { label: "Add one", href: "#sign-in" } }
    ),
    item("Two-factor", authenticators, (list) =>
      list.length > 0
        ? { tone: "good", text: "On" }
        : { tone: "todo", text: "Off", action: { label: "Set up", href: "#two-factor" } }
    ),
    item("Backup authenticator", authenticators, (list) =>
      list.length > 1
        ? { tone: "good", text: "Added" }
        : list.length === 1
          ? { tone: "todo", text: "None", action: { label: "Add one", href: "#two-factor" } }
          : { tone: "info", text: "After two-factor is on" }
    ),
    item("Other devices", sessions, (list) => {
      const others = list.filter((session) => !session.isCurrent).length;
      return others === 0
        ? { tone: "good", text: "None signed in" }
        : { tone: "info", text: `${others} signed in`, action: { label: "Review", href: "#devices" } };
    }),
  ];
}

export function AccountOverview(props: {
  account: Loaded<Account>;
  authenticators: Loaded<Authenticator[]>;
  sessions: Loaded<DeviceSession[]>;
}) {
  return (
    <ul aria-label="Security status" className="glass-card grid grid-cols-1 gap-px overflow-hidden rounded-2xl sm:grid-cols-2 lg:grid-cols-4">
      {overviewItems(props.account, props.authenticators, props.sessions).map((entry) => (
        <li key={entry.label} className="flex items-center justify-between gap-3 p-4 sm:block sm:space-y-1.5 sm:p-5">
          <div className="text-xs text-muted-foreground">{entry.label}</div>
          {entry.tone === "loading" ? (
            <Skeleton className="h-5 w-20 rounded" />
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-foreground">
              {ICONS[entry.tone]}
              {entry.text}
              {entry.action && (
                <a href={entry.action.href} aria-label={`${entry.action.label}: ${entry.label}`} className="text-xs font-semibold text-primary underline-offset-4 hover:underline">
                  {entry.action.label}
                </a>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
