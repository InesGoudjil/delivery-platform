"use client";

import { useRef, useState, useTransition } from "react";
import { Eye, EyeOff, KeyRound, LogIn, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordStrengthHint } from "@/components/security/password-strength-hint";
import { TurnstileWidget, isCaptchaEnabled, type TurnstileHandle } from "@/components/security/turnstile-widget";
import { changePasswordAction } from "@/app/actions/auth";
import { changeEmailAction, setPasswordAction, type Account } from "@/app/actions/account";
import { PASSWORD_MIN_LENGTH } from "@/lib/validations/auth";
import { FIELD_CLASS, FormError, LoadError, Pill, RowSkeleton, SettingRow } from "./section-shell";
import type { LoadedControls } from "./use-loaded";

/** Email address, password and ways in. Each form stays closed until it's asked for. */
export function SignInDetails({ account }: { account: LoadedControls<Account> }) {
  const { state, update } = account;
  if (state.status === "loading") return <RowSkeleton rows={3} />;
  if (state.status === "error") return <LoadError what="your sign-in details" onRetry={account.retry} />;
  const { data } = state;

  return (
    <>
      <EmailRow data={data} onRequested={(pendingEmail) => update((current) => ({ ...current, pendingEmail }))} />
      <PasswordRow
        // Unknown counts as "has one": asking for the current password is the safe side.
        hasPassword={data.hasPassword ?? true}
        unknown={data.hasPassword === null}
        onPasswordSet={() => update((current) => ({ ...current, hasPassword: true }))}
      />
      <SettingRow
        icon={<LogIn />}
        title="Ways to sign in"
        value={
          <span className="mt-1 flex flex-wrap gap-1.5">
            <Pill tone={data.hasGoogle ? "good" : "plain"}>{data.hasGoogle ? "Google: connected" : "Google: not connected"}</Pill>
            {data.hasPassword !== null && (
              <Pill tone={data.hasPassword ? "good" : "plain"}>
                {data.hasPassword ? "Email and password: on" : "Email and password: off"}
              </Pill>
            )}
          </span>
        }
      />
    </>
  );
}

/** Checking the current password is a sign-in, so it needs the bot check when that's on. */
function useBotCheck(needed: boolean) {
  const ref = useRef<TurnstileHandle>(null);
  const [token, setToken] = useState<string | null>(null);
  // A check that can't run doesn't lock the form: Supabase decides whether it needs the token.
  const [unavailable, setUnavailable] = useState(false);
  return {
    waiting: needed && isCaptchaEnabled() && !token && !unavailable,
    reset: () => ref.current?.reset(),
    widget: (action: string) =>
      needed ? <TurnstileWidget ref={ref} action={action} onToken={setToken} onUnavailable={setUnavailable} /> : null,
  };
}

function ToggleButton({ open, label, controls, onClick }: { open: boolean; label: string; controls: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onClick}
      className="rounded-full text-xs font-semibold cursor-pointer"
    >
      {open ? "Close" : label}
    </Button>
  );
}

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-semibold text-foreground">
        {label}
      </label>
      <Input id={id} {...props} className={FIELD_CLASS} />
    </div>
  );
}

function EmailRow({ data, onRequested }: { data: Account; onRequested: (email: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <SettingRow
      icon={<Mail />}
      title="Email address"
      value={data.email ?? "No address"}
      action={<ToggleButton open={open} label="Change" controls="email-form" onClick={() => setOpen(!open)} />}
    >
      {data.pendingEmail && (
        <div role="status" className="mt-4 rounded-xl border border-primary/30 bg-primary/10 p-3 text-xs text-foreground">
          Waiting for you to confirm <span className="font-semibold break-all">{data.pendingEmail}</span>. Open the links we
          sent to it and to your current address.
        </div>
      )}
      {open && (
        <EmailForm
          needsPassword={data.hasPassword !== false}
          onDone={(email) => {
            onRequested(email);
            setOpen(false);
          }}
        />
      )}
    </SettingRow>
  );
}

function EmailForm({ needsPassword, onDone }: { needsPassword: boolean; onDone: (email: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const botCheck = useBotCheck(needsPassword);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const res = await changeEmailAction(null, formData).catch(() => ({ error: "Couldn't start the change. Please try again.", success: null }));
      botCheck.reset();
      if (res.error) {
        setError(res.error);
        return;
      }
      toast.success(res.success);
      onDone(email.trim());
    });
  };

  return (
    <form id="email-form" onSubmit={submit} className="mt-5 max-w-md space-y-4 sm:pl-[46px]">
      <Field
        id="new-email"
        label="New email address"
        type="email"
        name="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="you@studio.com"
        autoComplete="email"
        autoFocus
        disabled={isPending}
        required
      />
      {needsPassword && (
        <Field
          id="email-current-password"
          label="Current password"
          type="password"
          name="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          disabled={isPending}
          required
        />
      )}
      {botCheck.widget("email-change")}
      <p className="text-xs text-muted-foreground">
        We&apos;ll send a link to both addresses. Nothing changes until you open them both.
      </p>
      <FormError message={error} />
      <Button type="submit" disabled={isPending || botCheck.waiting} className="h-10 rounded-full px-5 text-xs font-semibold cursor-pointer">
        {isPending ? "Sending..." : "Send confirmation links"}
      </Button>
    </form>
  );
}

function PasswordRow({
  hasPassword,
  unknown,
  onPasswordSet,
}: {
  hasPassword: boolean;
  unknown: boolean;
  onPasswordSet: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <SettingRow
      icon={<KeyRound />}
      title="Password"
      value={
        unknown
          ? "Couldn't check whether you have one."
          : hasPassword
            ? "Changing it signs out your other devices."
            : "You sign in with Google. Add a password to sign in with your email too."
      }
      action={
        <ToggleButton open={open} label={hasPassword ? "Change" : "Add"} controls="password-form" onClick={() => setOpen(!open)} />
      }
    >
      {open && (
        <PasswordForm
          hasPassword={hasPassword}
          onDone={() => {
            onPasswordSet();
            setOpen(false);
          }}
        />
      )}
    </SettingRow>
  );
}

function PasswordForm({ hasPassword, onDone }: { hasPassword: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const botCheck = useBotCheck(hasPassword);
  const type = visible ? "text" : "password";

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (next.length < PASSWORD_MIN_LENGTH) {
      setError(`Use at least ${PASSWORD_MIN_LENGTH} characters for the new password.`);
      return;
    }
    if (next !== confirm) {
      setError("The new passwords don't match.");
      return;
    }

    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const save = hasPassword ? changePasswordAction : setPasswordAction;
      const res = await save(null, formData).catch(() => ({ error: "Couldn't save the password. Please try again.", success: null }));
      botCheck.reset();
      if (res.error) {
        setError(res.error);
        return;
      }
      toast.success(res.success);
      onDone();
    });
  };

  return (
    <form id="password-form" onSubmit={submit} className="mt-5 max-w-md space-y-4 sm:pl-[46px]">
      {hasPassword && (
        <Field
          id="current-password"
          label="Current password"
          type={type}
          name="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          autoComplete="current-password"
          autoFocus
          disabled={isPending}
          required
        />
      )}
      <Field
        id="new-password"
        label="New password"
        type={type}
        name="new-password"
        value={next}
        onChange={(event) => setNext(event.target.value)}
        autoComplete="new-password"
        disabled={isPending}
        required
      />
      <PasswordStrengthHint password={next} />
      <Field
        id="confirm-password"
        label="Repeat new password"
        type={type}
        name="confirm-password"
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
        autoComplete="new-password"
        disabled={isPending}
        required
      />
      {botCheck.widget("password-change")}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={isPending || botCheck.waiting} className="h-10 rounded-full px-5 text-xs font-semibold cursor-pointer">
          {isPending ? "Saving..." : hasPassword ? "Change password" : "Add password"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
          className="rounded-full text-xs text-muted-foreground cursor-pointer"
        >
          {visible ? <EyeOff className="mr-1 size-3.5" /> : <Eye className="mr-1 size-3.5" />}
          {visible ? "Hide passwords" : "Show passwords"}
        </Button>
      </div>
    </form>
  );
}
