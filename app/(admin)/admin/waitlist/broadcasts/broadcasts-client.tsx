"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  cancelWaitlistBroadcastAction,
  createWaitlistBroadcastAction,
  deleteWaitlistDraftAction,
  sendWaitlistBroadcastAction,
  testWaitlistBroadcastAction,
} from "@/app/actions/admin-waitlist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { AdminWaitlistBroadcast, WaitlistAudience } from "@/core/entities/waitlist";
import { Pill } from "../../../_components/badges";
import { AdminSection } from "../../../_components/page-header";
import { ReasonDialog } from "../../../_components/reason-dialog";
import { formatDateTime, formatNumber } from "../../../_lib/format";
import { RoleSelect, type RoleChoice } from "../role-select";

const AUDIENCES: { value: WaitlistAudience; label: string }[] = [
  { value: "pending", label: "People waiting" },
  { value: "invited", label: "People invited" },
  { value: "registered", label: "People who signed up" },
  { value: "all", label: "Everyone (not rejected)" },
];

export function BroadcastsClient({ broadcasts, adminEmail }: { broadcasts: AdminWaitlistBroadcast[]; adminEmail: string }) {
  return (
    <div className="space-y-6">
      <Compose />
      {broadcasts.map((broadcast) => (
        <Broadcast key={broadcast.id} broadcast={broadcast} adminEmail={adminEmail} />
      ))}
    </div>
  );
}

function Compose() {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<WaitlistAudience>("pending");
  const [role, setRole] = useState<RoleChoice>(null);

  return (
    <AdminSection title="New broadcast" description="Saved as a draft first. Nobody gets it until you've tested it and sent it.">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="broadcast-subject" className="text-sm font-medium">
            Subject
          </label>
          <Input id="broadcast-subject" maxLength={150} value={subject} onChange={(event) => setSubject(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="broadcast-body" className="text-sm font-medium">
            Message
          </label>
          <Textarea id="broadcast-body" className="min-h-56" rows={10} maxLength={10_000} value={body} onChange={(event) => setBody(event.target.value)} />
          <p className="text-xs text-muted-foreground">
            Plain text; an empty line starts a paragraph, and web addresses become links. You can use {"{{first_name}}"}{" "}
            (&ldquo;there&rdquo; when we don&apos;t know it) and {"{{signup_link}}"} (it only works for everyone once
            waitlist mode is off). An unsubscribe line is added.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select items={AUDIENCES} value={audience} onValueChange={(value) => setAudience((value as WaitlistAudience) ?? "pending")}>
            <SelectTrigger size="sm" aria-label="Who gets it">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AUDIENCES.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <RoleSelect value={role} onChange={setRole} />
          <Button size="sm" disabled={subject.trim().length < 3 || body.trim().length < 10} onClick={() => setOpen(true)}>
            Save draft…
          </Button>
        </div>
      </div>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Save this draft?"
        description="It can't be edited afterwards: what you test is what goes out. Delete it and write another to change it."
        confirmLabel="Save draft"
        onConfirm={async (reason) => {
          const result = await createWaitlistBroadcastAction({ subject, body, audienceStatus: audience, audienceRole: role, reason });
          if (!result.success) return result.error;
          setSubject("");
          setBody("");
          toast.success("Draft saved. Send yourself a test next.");
        }}
      />
    </AdminSection>
  );
}

function StatePill({ broadcast }: { broadcast: AdminWaitlistBroadcast }) {
  if (broadcast.state === "cancelled") return <Pill tone="warning">Cancelled</Pill>;
  if (broadcast.state === "draft") return <Pill>{broadcast.testedAt ? "Draft, tested" : "Draft, not tested"}</Pill>;
  if (broadcast.queued > 0) return <Pill tone="primary">Sending</Pill>;
  return <Pill tone="success">Sent</Pill>;
}

function Broadcast({ broadcast, adminEmail }: { broadcast: AdminWaitlistBroadcast; adminEmail: string }) {
  const [dialog, setDialog] = useState<"test" | "send" | "cancel" | "delete" | null>(null);
  const [typed, setTyped] = useState("");
  const props = (name: Exclude<typeof dialog, null>) => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });
  const audience = AUDIENCES.find((item) => item.value === broadcast.audienceStatus)?.label ?? broadcast.audienceStatus;

  return (
    <AdminSection
      title={broadcast.subject}
      description={`${audience}${broadcast.audienceRole ? `, ${broadcast.audienceRole}` : ""} · ${formatNumber(broadcast.audience)} recipients · written ${formatDateTime(broadcast.createdAt)}`}
      actions={<StatePill broadcast={broadcast} />}
    >
      <p className="max-h-60 overflow-y-auto text-sm whitespace-pre-wrap">{broadcast.body}</p>
      {broadcast.state !== "draft" && (
        <p className="mt-4 text-sm text-muted-foreground tabular-nums">
          {formatNumber(broadcast.sent)} sent · {formatNumber(broadcast.queued)} waiting · {formatNumber(broadcast.failed)} failed ·{" "}
          {formatNumber(broadcast.cancelled)} not sent · started {formatDateTime(broadcast.startedAt)}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4 empty:hidden">
        {broadcast.state === "draft" && (
          <>
            <Button size="sm" variant="outline" onClick={() => setDialog("test")}>
              Send me a test…
            </Button>
            <Button
              size="sm"
              disabled={!broadcast.testedAt || broadcast.audience === 0}
              onClick={() => {
                setTyped("");
                setDialog("send");
              }}
            >
              Send to {formatNumber(broadcast.audience)}…
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDialog("delete")}>
              Delete draft…
            </Button>
          </>
        )}
        {broadcast.state === "sending" && broadcast.queued > 0 && (
          <Button size="sm" variant="outline" onClick={() => setDialog("cancel")}>
            Cancel the rest…
          </Button>
        )}
      </div>

      <ReasonDialog
        {...props("test")}
        title="Send yourself a test?"
        description={`Only ${adminEmail} gets it.`}
        confirmLabel="Send test"
        onConfirm={async (reason) => {
          const result = await testWaitlistBroadcastAction({ id: broadcast.id, reason });
          if (!result.success) return result.error;
          toast.success(`Test sent to ${result.sentTo}. Read it before you send the rest.`);
        }}
      />
      <ReasonDialog
        {...props("send")}
        title={`Send to ${formatNumber(broadcast.audience)} ${broadcast.audience === 1 ? "person" : "people"}?`}
        description="Emails already sent can't be called back. It goes out in batches."
        confirmLabel="Send it"
        canConfirm={typed.trim() === String(broadcast.audience)}
        onConfirm={async (reason) => {
          const result = await sendWaitlistBroadcastAction({ id: broadcast.id, recipients: Number(typed), reason });
          if (!result.success) return result.error;
          toast.success(`Sending to ${formatNumber(result.recipients)} people.`);
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor={`send-${broadcast.id}`} className="text-sm font-medium">
            Type the number of recipients, {broadcast.audience}, to confirm
          </label>
          <Input id={`send-${broadcast.id}`} inputMode="numeric" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </div>
      </ReasonDialog>
      <ReasonDialog
        {...props("cancel")}
        title="Cancel the rest of this broadcast?"
        description="People who haven't got it yet won't. It can't be started again."
        confirmLabel="Cancel the rest"
        destructive
        onConfirm={async (reason) => {
          const result = await cancelWaitlistBroadcastAction({ id: broadcast.id, reason });
          if (!result.success) return result.error;
          toast.success(`Cancelled. ${formatNumber(result.notSent)} people won't get it.`);
        }}
      />
      <ReasonDialog
        {...props("delete")}
        title="Delete this draft?"
        confirmLabel="Delete"
        destructive
        onConfirm={async (reason) => {
          const result = await deleteWaitlistDraftAction({ id: broadcast.id, reason });
          if (!result.success) return result.error;
          toast.success("Draft deleted.");
        }}
      />
    </AdminSection>
  );
}
