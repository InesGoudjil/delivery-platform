"use client";

import { passwordStrength } from "@/lib/security/password-strength";
import { PASSWORD_MIN_LENGTH } from "@/lib/validations/auth";
import { cn } from "@/lib/utils";

const STRENGTH_BARS = ["bg-destructive", "bg-amber-500", "bg-emerald-500/70", "bg-emerald-500"] as const;

/** Under a new-password field: the length rule, then how strong the typed password looks. */
export function PasswordStrengthHint({ password }: { password: string }) {
  if (!password) {
    return (
      <p className="text-xs text-muted-foreground">
        At least {PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.
      </p>
    );
  }
  const { level, label } = passwordStrength(password);
  return (
    <div className="space-y-1">
      <div className="flex gap-1" aria-hidden>
        {[1, 2, 3].map((bar) => (
          <span key={bar} className={cn("h-1 flex-1 rounded-full", bar <= Math.max(level, 1) ? STRENGTH_BARS[level] : "bg-muted")} />
        ))}
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {label}
        {level === 0 && `: use at least ${PASSWORD_MIN_LENGTH} characters`}
        {level === 1 && ": add more words or characters"}
      </p>
    </div>
  );
}
