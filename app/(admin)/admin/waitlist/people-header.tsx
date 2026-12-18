"use client";

import { useState } from "react";
import { Download, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { addToWaitlistAction, exportWaitlistAction } from "@/app/actions/admin-waitlist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ReasonDialog } from "../../_components/reason-dialog";
import { formatNumber } from "../../_lib/format";
import { RoleSelect, type RoleChoice } from "./role-select";

export function AddPersonButton() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<RoleChoice>(null);
  const [invite, setInvite] = useState(true);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <UserPlus className="size-4" /> Add person
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Add someone to the waitlist"
        confirmLabel={invite ? "Add and invite" : "Add"}
        canConfirm={email.includes("@")}
        onConfirm={async (reason) => {
          const result = await addToWaitlistAction({ email, name, role, invite, reason });
          if (!result.success) return result.error;
          toast.success(result.invited ? "Added. Their invite is on its way." : "Added to the queue.");
          setEmail("");
          setName("");
          setRole(null);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="waitlist-add-email" className="text-sm font-medium">
              Email
            </label>
            <Input id="waitlist-add-email" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="waitlist-add-name" className="text-sm font-medium">
              Name (optional)
            </label>
            <Input id="waitlist-add-name" autoComplete="off" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
          </div>
        </div>
        <RoleSelect value={role} onChange={setRole} none="Role not known" />
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={invite} onCheckedChange={setInvite} /> Email them an invite now
        </label>
      </ReasonDialog>
    </>
  );
}

/** Downloads the list as CSV: everyone, or the status the table is filtered by. */
export function ExportButton({ status }: { status: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Download className="size-4" /> Export
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={status ? `Export people with status “${status}”` : "Export the whole waitlist"}
        description="A CSV file with names and email addresses: keep it safe. The export is in the audit log."
        confirmLabel="Export"
        onConfirm={async (reason) => {
          const result = await exportWaitlistAction({ status, reason });
          if (!result.success) return result.error;
          // The mark tells spreadsheets it's UTF-8 (Arabic names).
          const url = URL.createObjectURL(new Blob(["﻿", result.csv], { type: "text/csv;charset=utf-8" }));
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = `waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          if (result.truncated) toast.warning(`Exported the newest ${formatNumber(result.rows)} people only.`);
          else toast.success(`Exported ${formatNumber(result.rows)} people.`);
        }}
      />
    </>
  );
}
