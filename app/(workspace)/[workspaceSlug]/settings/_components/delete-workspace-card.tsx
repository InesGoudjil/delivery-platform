"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteWorkspaceAction } from "@/app/actions/workspaces";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { UniversalDialog } from "@/components/ui/universal-dialog";

/** Shown to the workspace's owner only, at the end of Settings. */
export function DeleteWorkspaceCard({ workspaceId, brandName }: { workspaceId: string; brandName: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [isPending, startTransition] = useTransition();
  const matches = typed.trim() === brandName.trim();

  const remove = () =>
    startTransition(async () => {
      const result = await deleteWorkspaceAction(workspaceId, typed);
      if (result.success === false) {
        toast.error("The workspace wasn't deleted", { description: result.error });
        return;
      }
      window.location.href = "/";
    });

  return (
    <>
      <Card className="border border-destructive/40 bg-card">
        <CardHeader>
          <CardTitle className="text-base font-bold">Delete this workspace</CardTitle>
          <CardDescription className="text-sm">
            Its subscription is cancelled, client links and the portfolio close, and everyone loses access. Files are
            erased after 30 days. Until then, contact us to bring it back.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" variant="destructive" size="sm" onClick={() => setOpen(true)}>
            Delete workspace
          </Button>
        </CardContent>
      </Card>

      <UniversalDialog
        open={open}
        onOpenChange={(next) => {
          if (isPending) return;
          setOpen(next);
          setTyped("");
        }}
        size="sm"
        title={`Delete ${brandName}?`}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={remove} disabled={!matches || isPending}>
              {isPending ? "Deleting..." : "Delete workspace"}
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-2 text-sm text-foreground">
          <span>
            Type <strong>{brandName}</strong> to confirm.
          </span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={isPending} />
        </label>
      </UniversalDialog>
    </>
  );
}
