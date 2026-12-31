import { PASSWORD_MIN_LENGTH } from "@/lib/validations/auth";

export interface PasswordStrength {
  /** 0: too short · 1: weak · 2: good · 3: strong. */
  level: 0 | 1 | 2 | 3;
  label: "Too short" | "Weak" | "Good" | "Strong";
}

const COMMON = /password|passw0rd|qwerty|azerty|letmein|welcome|cinespace|1234|abcd/i;

/**
 * A hint while someone types a new password. It never blocks: the length rule (lib/validations/auth.ts)
 * and the leaked-password check (lib/security/breached-password.ts) decide.
 */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length < PASSWORD_MIN_LENGTH) return { level: 0, label: "Too short" };

  const variety = new Set(password.toLowerCase()).size;
  if (variety < 6 || (COMMON.test(password) && password.length < 18)) return { level: 1, label: "Weak" };

  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) => kind.test(password)).length;
  if (password.length >= 16 || (password.length >= 13 && kinds >= 3)) return { level: 3, label: "Strong" };
  return kinds >= 2 ? { level: 2, label: "Good" } : { level: 1, label: "Weak" };
}
