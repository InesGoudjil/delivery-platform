"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Archive, Loader2 } from "lucide-react";
import { getSiloStateAction } from "@/app/actions/silo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TypographyH1, TypographyMuted } from "@/components/ui/typography";
import { formatBytes } from "@/lib/silo/copy";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Asia/Dubai" });
const POLL_MS = 10_000;

interface ArchivedProjectProps {
  deliveryId: string;
  title: string;
  clientName?: string | null;
  workspaceSlug: string;
  status: "archiving" | "archived" | "restoring";
  archivedAt?: string | null;
  bytes?: number | null;
  files?: number | null;
  canManage: boolean;
  onRestore: () => void;
}

/** In place of a project's page while it's in The Silo, or on its way: its files aren't here to show. */
export function ArchivedProject({
  deliveryId,
  title,
  clientName,
  workspaceSlug,
  status,
  archivedAt,
  bytes,
  files,
  canManage,
  onRestore,
}: ArchivedProjectProps) {
  // It moves in the background: the page follows by itself.
  useEffect(() => {
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const now = await getSiloStateAction(deliveryId).catch(() => null);
      if (now?.success && now.siloStatus !== status) window.location.reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [deliveryId, status]);

  const moving = status !== "archived";
  const contents = files && bytes ? `${files} file${files === 1 ? "" : "s"}, ${formatBytes(Number(bytes))}` : null;
  return (
    <Card className="gap-6 p-6 sm:p-10 hover:translate-y-0">
      <div className="flex size-12 items-center justify-center rounded-xl border border-blue-500/30 bg-blue-500/15 text-blue-400">
        {moving ? <Loader2 className="size-6 animate-spin" /> : <Archive className="size-6" />}
      </div>
      <div className="space-y-2">
        <TypographyH1 className="font-heading text-3xl font-bold sm:text-4xl">{title}</TypographyH1>
        {clientName && <TypographyMuted className="text-sm">{clientName}</TypographyMuted>}
      </div>
      <div role="status" className="space-y-2 text-sm">
        <p className="text-base font-semibold">
          {status === "archiving"
            ? "Moving to The Silo"
            : status === "restoring"
              ? "Coming back from The Silo, within 48 hours"
              : "This project is in The Silo"}
        </p>
        <p className="text-muted-foreground">
          {status === "archiving"
            ? "Nothing to do: you can close this page. We'll email you when it's done."
            : status === "restoring"
              ? "We'll email you when it's ready."
              : "Its files are safe, with every version, comment and approval. They come back as they were."}
        </p>
        {(contents || archivedAt) && !(status === "archiving") && (
          <p className="text-muted-foreground">
            {[contents, archivedAt && `archived on ${DATE.format(new Date(archivedAt))}`].filter(Boolean).join(", ")}
          </p>
        )}
        <p className="text-muted-foreground">
          {status === "restoring" ? "Until then, its client link is closed." : "Its client link is closed, and opens again when you restore it."}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        {status === "archived" && canManage && <Button onClick={onRestore}>Restore this project</Button>}
        <Button asChild variant="outline">
          <Link href={`/${workspaceSlug}/storage/silo`}>Open The Silo</Link>
        </Button>
      </div>
      {status === "archived" && !canManage && (
        <TypographyMuted className="text-sm">An owner or admin of this workspace can restore it.</TypographyMuted>
      )}
    </Card>
  );
}
