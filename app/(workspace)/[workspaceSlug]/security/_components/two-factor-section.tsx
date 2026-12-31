"use client";

import { useState } from "react";
import { Check, Copy, Plus, ShieldCheck, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UniversalDialog, UniversalDialogAction } from "@/components/ui/universal-dialog";
import { COPY_BY_HAND, copyToClipboard } from "@/lib/clipboard";
import type { createClient } from "@/lib/supabase/client";
import { FormError, LoadError, Pill, RowSkeleton, SettingRow, formatDay } from "./section-shell";
import type { LoadedControls } from "./use-loaded";

type BrowserClient = ReturnType<typeof createClient>;

/** A finished (verified) authenticator. */
export interface Authenticator {
  id: string;
  name: string;
  createdAt: string;
}

export async function listAuthenticators(supabase: BrowserClient): Promise<Authenticator[]> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return data.totp
    .filter((factor) => factor.status === "verified")
    .map((factor) => ({ id: factor.id, name: factor.friendly_name || "Authenticator app", createdAt: factor.created_at }));
}

/** Set-ups that were started and never finished: they count toward the limit of authenticators. */
async function clearUnfinished(supabase: BrowserClient) {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  for (const factor of data.all.filter((candidate) => candidate.status === "unverified")) {
    const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
    if (removeError) throw removeError;
  }
}

function messageOf(err: unknown, fallback: string): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "mfa_verification_failed") return "That code didn't work. Try the newest one in your app.";
  if (code === "mfa_factor_name_conflict") return "You already have an authenticator with that name. Choose another.";
  return err instanceof Error && err.message ? err.message : fallback;
}

export function TwoFactorSection({
  supabase,
  authenticators,
}: {
  supabase: BrowserClient;
  authenticators: LoadedControls<Authenticator[]>;
}) {
  const { state, retry, refresh } = authenticators;
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Authenticator | null>(null);

  if (state.status === "loading") return <RowSkeleton />;
  if (state.status === "error") return <LoadError what="your two-factor status" onRetry={retry} />;

  const list = state.data;
  const isOn = list.length > 0;

  return (
    <>
      <SettingRow
        icon={<ShieldCheck />}
        title="Two-factor sign-in"
        badge={isOn ? <Pill tone="good">On</Pill> : <Pill tone="warn">Off</Pill>}
        value={
          isOn
            ? list.length === 1
              ? "Add a backup on another device, so losing this one doesn't lock you out."
              : "You enter a code from any of these apps when you sign in."
            : "Ask for a code from your phone when you sign in, so a stolen password isn't enough."
        }
        action={
          <Button
            type="button"
            size="sm"
            variant={isOn ? "outline" : "default"}
            onClick={() => setAdding(true)}
            className="rounded-full text-xs font-semibold cursor-pointer"
          >
            {isOn ? <Plus className="mr-1 size-3.5" /> : <ShieldCheck className="mr-1 size-3.5" />}
            {isOn ? "Add a backup" : "Set up"}
          </Button>
        }
      >
        {isOn && (
          <ul className="mt-4 space-y-2 sm:pl-[46px]">
            {list.map((factor) => (
              <li key={factor.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-foreground">{factor.name}</div>
                    <div className="text-[11px] text-muted-foreground">Added {formatDay(factor.createdAt)}</div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${factor.name}`}
                  onClick={() => setRemoving(factor)}
                  className="rounded-full text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingRow>

      {adding && (
        <AddAuthenticatorDialog supabase={supabase} isBackup={isOn} onClose={() => setAdding(false)} onAdded={refresh} />
      )}
      {removing && (
        <RemoveAuthenticatorDialog
          supabase={supabase}
          target={removing}
          all={list}
          onClose={() => setRemoving(null)}
          onRemoved={refresh}
        />
      )}
    </>
  );
}

function CodeInput({ id, value, onChange, disabled }: { id: string; value: string; onChange: (code: string) => void; disabled?: boolean }) {
  return (
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      placeholder="123456"
      value={value}
      disabled={disabled}
      autoFocus
      onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
      className="mx-auto block h-11 max-w-[220px] rounded-xl border-white/15 bg-white/5 text-center text-lg tracking-[0.4em] text-white tabular-nums placeholder:text-white/30 md:text-lg"
    />
  );
}

function AddAuthenticatorDialog({
  supabase,
  isBackup,
  onClose,
  onAdded,
}: {
  supabase: BrowserClient;
  isBackup: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState(isBackup ? "Backup device" : "My phone");
  const [setup, setSetup] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await clearUnfinished(supabase);
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        issuer: "CineSpace",
        friendlyName: name.trim().slice(0, 40),
      });
      if (enrollError) throw enrollError;
      setSetup({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    } catch (err) {
      setError(messageOf(err, "Couldn't start the setup. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!setup) return;
    setBusy(true);
    setError(null);
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
      if (verifyError) throw verifyError;
      toast.success(isBackup ? "Backup authenticator added." : "Two-factor sign-in is on.");
      onAdded();
      onClose();
    } catch (err) {
      setCode("");
      setError(messageOf(err, "Couldn't check the code. Please try again."));
      setBusy(false);
    }
  };

  const cancel = () => {
    if (busy) return;
    // Don't leave a half-finished authenticator behind. If this fails, the next setup clears it.
    if (setup) void supabase.auth.mfa.unenroll({ factorId: setup.factorId }).catch(() => undefined);
    onClose();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!setup) {
      if (name.trim()) void start();
    } else if (code.length === 6) void finish();
  };

  return (
    <UniversalDialog
      open
      onOpenChange={(open) => !open && cancel()}
      size="md"
      icon={<ShieldCheck className="size-5" />}
      title={isBackup ? "Add a backup authenticator" : "Set up two-factor sign-in"}
      description={
        setup
          ? "Scan this with your authenticator app, then enter the 6-digit code it shows."
          : "You need an authenticator app: Google Authenticator, Apple Passwords, 1Password or similar."
      }
      footer={
        <>
          <UniversalDialogAction intent="secondary" onClick={cancel} disabled={busy}>
            Cancel
          </UniversalDialogAction>
          <UniversalDialogAction
            intent="primary"
            type="submit"
            form="add-authenticator"
            disabled={setup ? code.length !== 6 : !name.trim()}
            loading={busy}
            icon={setup ? <Check /> : undefined}
          >
            {setup ? "Turn on" : "Continue"}
          </UniversalDialogAction>
        </>
      }
    >
      <form id="add-authenticator" onSubmit={submit} className="space-y-5">
        {!setup ? (
          <div className="space-y-1.5">
            <label htmlFor="authenticator-name" className="block text-xs font-semibold text-white">
              Name this device
            </label>
            <Input
              id="authenticator-name"
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              className="h-10 rounded-xl border-white/15 bg-white/5 px-3.5 text-white"
            />
            <p className="text-[11px] text-[#aeaeb4]">
              {isBackup
                ? "Use a different device from your first one, such as a tablet or a second phone."
                : "So you can tell your devices apart later."}
            </p>
          </div>
        ) : (
          <>
            <div className="mx-auto w-fit rounded-2xl border border-white/15 bg-white p-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL from Supabase */}
              <img src={setup.qrCode} alt="QR code for your authenticator app" className="size-44 object-contain" />
            </div>
            <div className="space-y-1.5 text-center">
              <div className="text-[11px] font-semibold text-[#aeaeb4]">Can&apos;t scan it? Enter this key in the app:</div>
              <div className="flex items-center justify-center gap-2">
                <code className="select-all break-all rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-xs font-bold tracking-wider text-white">
                  {setup.secret}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Copy the key"
                  onClick={async () => {
                    if (!(await copyToClipboard(setup.secret, "the key", COPY_BY_HAND))) return;
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  className="text-[#aeaeb4] hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2 border-t border-white/10 pt-4">
              <label htmlFor="authenticator-code" className="block text-center text-xs font-semibold text-white">
                6-digit code
              </label>
              <CodeInput id="authenticator-code" value={code} onChange={setCode} disabled={busy} />
            </div>
          </>
        )}
        <FormError message={error} />
      </form>
    </UniversalDialog>
  );
}

function RemoveAuthenticatorDialog({
  supabase,
  target,
  all,
  onClose,
  onRemoved,
}: {
  supabase: BrowserClient;
  target: Authenticator;
  all: Authenticator[];
  onClose: () => void;
  onRemoved: () => void;
}) {
  // Someone removing a lost phone has the code on the other device.
  const [codeFrom, setCodeFrom] = useState((all.find((factor) => factor.id !== target.id) ?? target).id);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isLast = all.length === 1;

  const remove = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: codeFrom, code });
      if (verifyError) throw verifyError;
      const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: target.id });
      if (removeError) throw removeError;
      // The access token says whether the account has two-factor: get one that's up to date.
      await supabase.auth.refreshSession().catch(() => undefined);
      toast.success(isLast ? "Two-factor sign-in is off." : `${target.name} removed.`);
      onRemoved();
      onClose();
    } catch (err) {
      setCode("");
      setError(messageOf(err, "Couldn't remove it. Please try again."));
      setBusy(false);
    }
  };

  return (
    <UniversalDialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      size="md"
      variant="destructive"
      icon={<ShieldCheck className="size-5" />}
      title={isLast ? "Turn off two-factor sign-in?" : `Remove ${target.name}?`}
      description={
        isLast
          ? "Anyone with your password could then sign in. To confirm it's you, enter a code."
          : "Its codes stop working at once. To confirm it's you, enter a code."
      }
      footer={
        <>
          <UniversalDialogAction intent="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </UniversalDialogAction>
          <UniversalDialogAction intent="danger" type="submit" form="remove-authenticator" disabled={code.length !== 6} loading={busy}>
            {isLast ? "Turn off" : "Remove"}
          </UniversalDialogAction>
        </>
      }
    >
      <form id="remove-authenticator" onSubmit={remove} className="space-y-4">
        {all.length > 1 && (
          <div className="space-y-1.5">
            <label htmlFor="code-from" className="block text-xs font-semibold text-white">
              Use the code from
            </label>
            <select
              id="code-from"
              value={codeFrom}
              disabled={busy}
              onChange={(event) => setCodeFrom(event.target.value)}
              className="h-10 w-full cursor-pointer rounded-xl border border-white/15 bg-[#1c1c20] px-3.5 text-base text-white md:text-sm"
            >
              {all.map((factor) => (
                <option key={factor.id} value={factor.id}>
                  {factor.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-2">
          <label htmlFor="remove-code" className="block text-center text-xs font-semibold text-white">
            6-digit code
          </label>
          <CodeInput id="remove-code" value={code} onChange={setCode} disabled={busy} />
        </div>
        <FormError message={error} />
      </form>
    </UniversalDialog>
  );
}
