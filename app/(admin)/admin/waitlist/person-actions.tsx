"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, MoreHorizontal, Send, StickyNote, Trash2, Undo2, UserX, ArrowUpDown } from "lucide-react";
import { toast } from "sonner";
import {
  copyWaitlistLinkAction,
  deleteFromWaitlistAction,
  inviteWaitlistPeopleAction,
  rejectWaitlistPeopleAction,
  resendWaitlistInviteAction,
  restoreWaitlistPeopleAction,
  revokeWaitlistInviteAction,
  setWaitlistNoteAction,
  setWaitlistPriorityAction,
} from "@/app/actions/admin-waitlist";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AdminWaitlistRow } from "@/core/entities/waitlist";
import { COPY_BY_HAND, copyToClipboard } from "@/lib/clipboard";
import { ReasonDialog } from "../../_components/reason-dialog";
import { formatDateTime } from "../../_lib/format";

type Open = "invite" | "resend" | "copy" | "revoke" | "reject" | "restore" | "priority" | "note" | "delete" | null;

export function PersonActions({ person, onPage = false }: { person: AdminWaitlistRow; onPage?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState<Open>(null);
  const [priority, setPriority] = useState("");
  const [note, setNote] = useState("");
  const [typed, setTyped] = useState("");
  const [issued, setIssued] = useState<{ link: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const dialog = (name: Exclude<Open, null>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  });
  const ids = [person.id];
  const priorityValue = Number(priority);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant={onPage ? "outline" : "ghost"} size="icon-sm" aria-label={`Actions for ${person.email}`}>
              <MoreHorizontal className="size-4" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-60">
          {person.status === "pending" && (
            <DropdownMenuItem onClick={() => setOpen("invite")}>
              <Send /> Invite now…
            </DropdownMenuItem>
          )}
          {person.status === "invited" && (
            <>
              <DropdownMenuItem onClick={() => setOpen("resend")}>
                <Send /> Resend the invite…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setOpen("copy")}>
                <Link2 /> Get a link to send yourself…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setOpen("revoke")}>
                <Undo2 /> Take the invite back…
              </DropdownMenuItem>
            </>
          )}
          {person.status === "rejected" && (
            <DropdownMenuItem onClick={() => setOpen("restore")}>
              <Undo2 /> Put back in the queue…
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {person.status === "pending" && (
            <DropdownMenuItem
              onClick={() => {
                setPriority(String(person.priorityScore));
                setOpen("priority");
              }}
            >
              <ArrowUpDown /> Change priority…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              setNote(person.adminNote ?? "");
              setOpen("note");
            }}
          >
            <StickyNote /> {person.adminNote ? "Edit note…" : "Add a note…"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {(person.status === "pending" || person.status === "invited") && (
            <DropdownMenuItem onClick={() => setOpen("reject")} variant="destructive">
              <UserX /> Reject…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              setTyped("");
              setOpen("delete");
            }}
            variant="destructive"
          >
            <Trash2 /> Delete their data…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ReasonDialog
        {...dialog("invite")}
        title={`Invite ${person.email}?`}
        description="They get an invite email."
        confirmLabel="Send invite"
        onConfirm={async (reason) => {
          const result = await inviteWaitlistPeopleAction({ ids, reason });
          if (!result.success) return result.error;
          toast.success("Invited. The email is on its way.");
        }}
      />
      <ReasonDialog
        {...dialog("resend")}
        title={`Resend the invite to ${person.email}?`}
        description="They get a new link, with its full time again. Links sent before stop working once it goes out."
        confirmLabel="Resend"
        onConfirm={async (reason) => {
          const result = await resendWaitlistInviteAction({ id: person.id, reason });
          if (!result.success) return result.error;
          toast.success("A new invite is on its way.");
        }}
      />
      <ReasonDialog
        {...dialog("copy")}
        title="Get an invite link"
        description={`For you to send to ${person.email} another way. Links sent before stop working.`}
        confirmLabel="Make the link"
        onConfirm={async (reason) => {
          const result = await copyWaitlistLinkAction({ id: person.id, reason });
          if (!result.success) return result.error;
          setIssued({ link: result.link, expiresAt: result.expiresAt });
        }}
      />
      <ReasonDialog
        {...dialog("revoke")}
        title={`Take back ${person.email}'s invite?`}
        description="Their link stops working and they go back in the queue. They aren't told."
        confirmLabel="Take it back"
        destructive
        onConfirm={async (reason) => {
          const result = await revokeWaitlistInviteAction({ ids, reason });
          if (!result.success) return result.error;
          toast.success("They're back in the queue.");
        }}
      />
      <ReasonDialog
        {...dialog("reject")}
        title={`Reject ${person.email}?`}
        description="They leave the queue, any invite link stops working, and they aren't told. You can restore them later."
        confirmLabel="Reject"
        destructive
        onConfirm={async (reason) => {
          const result = await rejectWaitlistPeopleAction({ ids, reason });
          if (!result.success) return result.error;
          toast.success("Rejected.");
        }}
      />
      <ReasonDialog
        {...dialog("restore")}
        title={`Put ${person.email} back in the queue?`}
        confirmLabel="Put back"
        onConfirm={async (reason) => {
          const result = await restoreWaitlistPeopleAction({ ids, reason });
          if (!result.success) return result.error;
          toast.success("They're back in the queue.");
        }}
      />
      <ReasonDialog
        {...dialog("priority")}
        title="Change priority"
        description="The highest priority is invited first. Between equals, whoever joined first. Each referral adds to it."
        confirmLabel="Save"
        canConfirm={priority.trim() !== "" && Number.isInteger(priorityValue)}
        onConfirm={async (reason) => {
          const result = await setWaitlistPriorityAction({ id: person.id, priority: priorityValue, reason });
          if (!result.success) return result.error;
          toast.success("Priority saved.");
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor="waitlist-priority" className="text-sm font-medium">
            Priority
          </label>
          <Input id="waitlist-priority" type="number" step={1} value={priority} onChange={(event) => setPriority(event.target.value)} />
        </div>
      </ReasonDialog>
      <ReasonDialog
        {...dialog("note")}
        title={`Note about ${person.email}`}
        description="Only admins see it."
        confirmLabel="Save note"
        onConfirm={async (reason) => {
          const result = await setWaitlistNoteAction({ id: person.id, note, reason });
          if (!result.success) return result.error;
          toast.success("Note saved.");
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor="waitlist-note" className="text-sm font-medium">
            Note
          </label>
          <Textarea id="waitlist-note" rows={3} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
      </ReasonDialog>
      <ReasonDialog
        {...dialog("delete")}
        title="Delete this person's data?"
        description={`This erases ${person.email} from the waitlist with their email history. It can't be undone. An account they made stays.`}
        confirmLabel="Delete for good"
        destructive
        canConfirm={typed.trim().toLowerCase() === person.email.toLowerCase()}
        onConfirm={async (reason) => {
          const result = await deleteFromWaitlistAction({ id: person.id, confirmEmail: typed, reason });
          if (!result.success) return result.error;
          toast.success("Deleted.");
          if (onPage) router.push("/admin/waitlist");
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor="waitlist-delete" className="text-sm font-medium">
            Type their email to confirm
          </label>
          <Input id="waitlist-delete" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </div>
      </ReasonDialog>

      <Dialog open={issued !== null} onOpenChange={(next) => !next && setIssued(null)}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Invite link</DialogTitle>
            <DialogDescription>
              Works once, until {formatDateTime(issued?.expiresAt)}, and only with {person.email}. It isn&apos;t shown
              again.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label="Invite link"
              value={issued?.link ?? ""}
              onFocus={(event) => event.currentTarget.select()}
              className="font-mono text-xs"
            />
            <Button
              variant="outline"
              onClick={async () => {
                if (!issued || !(await copyToClipboard(issued.link, "the link", COPY_BY_HAND))) return;
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
