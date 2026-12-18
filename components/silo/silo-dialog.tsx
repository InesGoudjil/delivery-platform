"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  archiveDeliveryAction,
  checkSiloArchiveAction,
  checkSiloRestoreAction,
  deleteArchivedDeliveryAction,
  restoreDeliveryFromSiloAction,
} from "@/app/actions/silo";
import { formatBytes } from "@/lib/silo/copy";

export type SiloDialogMode = "archive" | "restore" | "delete";

interface SiloDialogProps {
  mode: SiloDialogMode | null;
  deliveryId: string;
  title: string;
  workspaceSlug: string;
  onClose: () => void;
  onStarted: (mode: SiloDialogMode) => void;
}

interface Check {
  bytes: number;
  files?: number;
  problems: string[];
  /** Silo storage left, or what's left of the free restores. */
  left: number;
}

const WORDS = {
  archive: { title: "Archive to The Silo", action: "Archive", done: "Moving to The Silo. We'll email you when it's done." },
  restore: { title: "Restore from The Silo", action: "Restore", done: "Coming back within 48 hours. We'll email you." },
  delete: { title: "Delete for good", action: "Delete for good", done: "Deleted." },
} as const;

/** Says what will happen before a project goes into The Silo, comes back, or is deleted from it. */
export function SiloDialog({ mode, deliveryId, title, workspaceSlug, onClose, onStarted }: SiloDialogProps) {
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!mode) return;
    let current = true;
    setCheck(null);
    setError(null);
    setTyped("");
    const load = async () => {
      if (mode === "delete") return;
      const result: any = mode === "archive" ? await checkSiloArchiveAction(deliveryId) : await checkSiloRestoreAction(deliveryId);
      if (!current) return;
      if (!result.success) setError(result.error);
      else {
        setCheck({
          bytes: result.bytes,
          files: result.files,
          problems: result.problems ?? [],
          left: result.freeBytes ?? result.leftBytes,
        });
      }
    };
    load().catch(() => current && setError("Couldn't check this project. Try again."));
    return () => {
      current = false;
    };
  }, [mode, deliveryId]);

  if (!mode) return null;
  const words = WORDS[mode];
  const ready = mode === "delete" ? typed.trim() === title.trim() : Boolean(check && check.problems.length === 0);

  const run = async () => {
    setPending(true);
    setError(null);
    try {
      const result =
        mode === "archive"
          ? await archiveDeliveryAction(deliveryId)
          : mode === "restore"
            ? await restoreDeliveryFromSiloAction(deliveryId)
            : await deleteArchivedDeliveryAction(deliveryId, typed);
      if (!result.success) {
        setError(result.error ?? "Something went wrong.");
        return;
      }
      toast.success(words.done);
      onStarted(mode);
      onClose();
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm text-foreground" aria-live="polite">
          {mode !== "delete" && !check && !error && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Checking…
            </p>
          )}
          {mode === "archive" && check && check.problems.length === 0 && (
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                {formatBytes(check.bytes)} in {check.files} file{check.files === 1 ? "" : "s"} move to The Silo, every version included.
              </li>
              <li>Its active space is freed once all files are safely there.</li>
              <li>The client link closes until you restore the project.</li>
              <li>Restoring takes up to 48 hours.</li>
            </ul>
          )}
          {mode === "restore" && check && (
            <ul className="list-disc space-y-1.5 pl-5">
              <li>{formatBytes(check.bytes)} come back to your active storage, within 48 hours.</li>
              <li>It uses your free restores: {formatBytes(check.left)} left this year.</li>
              <li>The client link opens again by itself.</li>
            </ul>
          )}
          {check && check.problems.length > 0 && (
            <ul className="list-disc space-y-1.5 pl-5 text-destructive">
              {check.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          {mode === "archive" && check && check.problems.length > 0 && (
            <Link href={`/${workspaceSlug}/storage/silo`} className="underline">
              Open The Silo
            </Link>
          )}
          {mode === "delete" && (
            <>
              <p>The project and all its files are deleted from The Silo. This can&apos;t be undone.</p>
              <label className="block space-y-1.5">
                <span>
                  Type <strong>{title}</strong> to confirm
                </span>
                <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
              </label>
            </>
          )}
          {error && <p className="text-destructive">{error}</p>}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={run} disabled={!ready || pending} variant={mode === "delete" ? "destructive" : "default"}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {words.action}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
