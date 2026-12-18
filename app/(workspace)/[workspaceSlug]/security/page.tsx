"use client";

import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import {
  Lock,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Check,
  Smartphone,
  Laptop,
  Tablet,
  Globe,
  Clock,
  AlertCircle,
  Loader2,
  Copy,
  LogOut,
  Calendar,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UniversalDialog, UniversalDialogAction } from "@/components/ui/universal-dialog";
import {
  TypographyH1,
  TypographyH3,
  TypographyLead,
  TypographyMuted,
  TypographyKicker,
  TypographySmall,
} from "@/components/ui/typography";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { COPY_BY_HAND, copyToClipboard } from "@/lib/clipboard";
import { useOptionalEntitlements } from "@/components/providers/entitlements-provider";
import { EXTENDED_LINK_EXPIRY_MESSAGE, isExtendedDefaultLinkDays } from "@/lib/security/link-expiry";
import { AccountCredentials } from "./_components/account-credentials";
import {
  getWorkspaceSettingsAction,
  updateWorkspaceSecuritySettingsAction,
} from "@/app/actions/settings";
import {
  getActiveSessionsAction,
  revokeSessionAction,
  revokeAllOtherSessionsAction,
  type DeviceSession,
} from "@/app/actions/sessions";

interface TOTPEnrollData {
  id: string;
  type: string;
  totp: {
    qr_code: string;
    secret: string;
    uri: string;
  };
}

const EXPIRATION_OPTIONS = [
  { value: 7, label: "7 Days" },
  { value: 14, label: "14 Days" },
  { value: 30, label: "30 Days (Standard)" },
  { value: 90, label: "90 Days" },
  { value: null, label: "Never Expire" },
];

export default function SecurityPage() {
  const { canAdmin } = useWorkspaceRole();
  const params = useParams();
  const workspaceSlug = (params?.workspaceSlug as string) || "studio";
  const supabase = createClient();
  // Defaults longer than 30 days, or "never", need extended link expiry (Pro and up).
  const canExtendExpiry = useOptionalEntitlements()?.can.extendedLinkExpiry ?? false;

  // 2FA State
  const [is2FAEnabled, setIs2FAEnabled] = useState(false);
  const [activeFactorId, setActiveFactorId] = useState<string | null>(null);
  const [isLoading2FA, setIsLoading2FA] = useState(true);
  const [isEnrolling, setIsEnrolling] = useState(false);
  const [enrollData, setEnrollData] = useState<TOTPEnrollData | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isSubmittingCode, setIsSubmittingCode] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Link Expiration State
  const [expirationDays, setExpirationDays] = useState<number | null>(30);
  const [isLoadingExpiration, setIsLoadingExpiration] = useState(true);
  const [isSavingExpiration, setIsSavingExpiration] = useState(false);

  // Session state
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [isSigningOutOthers, setIsSigningOutOthers] = useState(false);

  // Load 2FA status, user session info, and workspace settings. The three don't depend on each
  // other, so they start together and each card fills in when its own data arrives (one failing
  // no longer leaves the others loading).
  useEffect(() => {
    let mounted = true;

    async function loadTwoFactor() {
      try {
        const { data: factorsData } = await supabase.auth.mfa.listFactors();
        const verifiedFactor = factorsData?.totp?.find((f) => f.status === "verified");
        if (mounted) {
          setIs2FAEnabled(Boolean(verifiedFactor));
          setActiveFactorId(verifiedFactor?.id ?? null);
        }
      } catch (err) {
        console.warn("Error loading 2FA status:", err);
      } finally {
        if (mounted) setIsLoading2FA(false);
      }
    }

    async function loadSessions() {
      try {
        const sessionsRes = await getActiveSessionsAction();
        if (mounted && sessionsRes.success && sessionsRes.data) {
          setSessions(sessionsRes.data);
        }
      } catch (err) {
        console.warn("Error loading active sessions:", err);
      } finally {
        if (mounted) setIsLoadingSessions(false);
      }
    }

    async function loadLinkExpiry() {
      try {
        const settingsRes = await getWorkspaceSettingsAction(workspaceSlug);
        if (mounted && settingsRes.success && settingsRes.data) {
          setExpirationDays(settingsRes.data.defaultLinkExpirationDays ?? null);
        }
      } catch (err) {
        console.warn("Error loading the default link expiry:", err);
      } finally {
        if (mounted) setIsLoadingExpiration(false);
      }
    }

    loadTwoFactor();
    loadSessions();
    loadLinkExpiry();
    return () => {
      mounted = false;
    };
  }, [workspaceSlug, supabase]);

  // Start 2FA Enrollment Flow
  const handleStart2FAEnrollment = async () => {
    try {
      setIsEnrolling(true);
      setVerifyError(null);
      setVerifyCode("");

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        issuer: "CineSpace",
      });

      if (error) {
        toast.error(error.message || "Failed to initialize 2FA enrollment");
        setIsEnrolling(false);
        return;
      }

      setEnrollData(data as TOTPEnrollData);
    } catch (err: any) {
      toast.error(err.message || "Failed to initialize 2FA enrollment");
      setIsEnrolling(false);
    }
  };

  // Verify code and complete 2FA activation
  const handleVerify2FACode = async () => {
    if (!enrollData || !verifyCode.trim()) {
      setVerifyError("Please enter the 6-digit verification code.");
      return;
    }

    setIsSubmittingCode(true);
    setVerifyError(null);

    try {
      const { data, error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrollData.id,
        code: verifyCode.trim(),
      });

      if (error) {
        setVerifyError(error.message || "Invalid verification code. Please try again.");
        setIsSubmittingCode(false);
        return;
      }

      toast.success("Two-Factor Authentication is now enabled on your account.");
      setIs2FAEnabled(true);
      setActiveFactorId(enrollData.id);
      setIsEnrolling(false);
      setEnrollData(null);
      setVerifyCode("");
    } catch (err: any) {
      setVerifyError(err.message || "Failed to verify code.");
    } finally {
      setIsSubmittingCode(false);
    }
  };

  // Disable 2FA
  const handleDisable2FA = async () => {
    if (!activeFactorId) return;

    if (!confirm("Are you sure you want to disable Two-Factor Authentication? Your account will be less secure.")) {
      return;
    }

    try {
      const { error } = await supabase.auth.mfa.unenroll({
        factorId: activeFactorId,
      });

      if (error) {
        toast.error(error.message || "Failed to disable 2FA");
        return;
      }

      toast.success("Two-Factor Authentication has been disabled.");
      setIs2FAEnabled(false);
      setActiveFactorId(null);
    } catch (err: any) {
      toast.error(err.message || "Failed to disable 2FA");
    }
  };

  const handleCopySecret = async () => {
    if (!enrollData?.totp?.secret) return;
    if (!(await copyToClipboard(enrollData.totp.secret, "the secret", COPY_BY_HAND))) return;
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
    toast.success("Secret copied to clipboard");
  };

  // Update Link Expiration
  const handleSelectExpiration = async (days: number | null) => {
    if (!canExtendExpiry && isExtendedDefaultLinkDays(days)) {
      toast.error(`${EXTENDED_LINK_EXPIRY_MESSAGE} Upgrade to unlock.`);
      return;
    }
    const previousDays = expirationDays;
    setExpirationDays(days);
    setIsSavingExpiration(true);

    const res = await updateWorkspaceSecuritySettingsAction(workspaceSlug, {
      defaultLinkExpirationDays: days,
    });

    setIsSavingExpiration(false);
    if (res.success) {
      toast.success("Default link expiration policy updated");
    } else {
      setExpirationDays(previousDays);
      toast.error(res.error || "Failed to save link expiration policy");
    }
  };

  // Sign out other sessions
  const handleSignOutOtherSessions = async () => {
    setIsSigningOutOthers(true);
    try {
      const res = await revokeAllOtherSessionsAction();
      if (res.success) {
        setSessions((prev) => prev.filter((s) => s.isCurrent));
        toast.success("All other active sessions have been signed out.");
      } else {
        toast.error(res.error || "Failed to sign out other sessions");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to sign out other sessions");
    } finally {
      setIsSigningOutOthers(false);
    }
  };

  // Revoke a specific session
  const handleRevokeSession = async (sessionId: string) => {
    setRevokingSessionId(sessionId);
    try {
      const res = await revokeSessionAction(sessionId);
      if (res.success) {
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        toast.success("Device session signed out successfully");
      } else {
        toast.error(res.error || "Failed to sign out device");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to sign out device");
    } finally {
      setRevokingSessionId(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-border">
        <TypographyKicker className="text-xs text-primary uppercase tracking-wider mb-1 block">
          Studio Settings
        </TypographyKicker>
        <TypographyH1 className="text-3xl font-bold font-heading text-foreground">
          Security &amp; Access Governance
        </TypographyH1>
        <TypographyLead className="text-sm text-muted-foreground mt-1">
          Manage your authentication credentials, active sessions, and studio delivery link defaults.
        </TypographyLead>
      </div>

      {/* 1. Account Authentication (2FA & Password) */}
      <div className="rounded-2xl bg-card border border-border p-6 sm:p-8 space-y-8 shadow-sm">
        {/* 2FA Section */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-border">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-muted border border-border text-foreground">
                <Smartphone className="size-4 text-primary" />
              </div>
              <TypographyH3 className="text-base font-bold font-heading text-card-foreground">
                Two-Factor Authentication (2FA)
              </TypographyH3>
              {is2FAEnabled && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Active
                </span>
              )}
            </div>
            <TypographyMuted className="text-xs text-muted-foreground max-w-md">
              Secure your account using an authenticator app (Google Authenticator, Apple Passwords, or 1Password) with time-based one-time codes (TOTP).
            </TypographyMuted>
          </div>

          <div>
            {isLoading2FA ? (
              <Skeleton className="h-8 w-28 rounded-xl" />
            ) : is2FAEnabled ? (
              <Button
                variant="outline"
                size="sm"
                onClick={handleDisable2FA}
                className="rounded-xl text-xs font-semibold border-destructive/30 text-destructive hover:bg-destructive/10 cursor-pointer"
              >
                Disable 2FA
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={handleStart2FAEnrollment}
                className="rounded-xl text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
              >
                <ShieldCheck className="size-3.5 mr-1.5" /> Setup 2FA
              </Button>
            )}
          </div>
        </div>

        {/* Email address and password (Google-only accounts set a password here) */}
        <AccountCredentials />
      </div>

      {/* 2. Studio Link Governance: Default Link Lifespan */}
      <div className="rounded-2xl bg-card border border-border p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-muted border border-border text-foreground">
            <Calendar className="size-4 text-primary" />
          </div>
          <div>
            <TypographyH3 className="font-heading text-base font-bold text-card-foreground">
              Default Delivery Link Lifespan
            </TypographyH3>
            <TypographyMuted className="text-xs text-muted-foreground">
              Automatically assigns an expiration date to newly created review links to prevent stale links from lingering.
            </TypographyMuted>
          </div>
        </div>

        <div className="pt-2">
          <div className="flex flex-wrap gap-2.5">
            {EXPIRATION_OPTIONS.map((opt) => {
              // Until the saved default arrives, each option is a placeholder of its own size, so
              // no option shows as picked and then jumps to another.
              if (isLoadingExpiration) {
                return (
                  <Skeleton
                    key={opt.label}
                    aria-hidden
                    className="px-3.5 py-2 rounded-xl border border-transparent text-xs font-semibold text-transparent select-none"
                  >
                    {opt.label}
                  </Skeleton>
                );
              }
              const isSelected = expirationDays === opt.value;
              const isLocked = !canExtendExpiry && isExtendedDefaultLinkDays(opt.value);
              return (
                <button
                  key={opt.label}
                  type="button"
                  disabled={isSavingExpiration || !canAdmin}
                  onClick={() => handleSelectExpiration(opt.value)}
                  title={isLocked ? "Needs a higher plan" : undefined}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                    isSelected
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-muted border-border text-muted-foreground hover:text-foreground hover:border-primary/50"
                  } ${isLocked ? "opacity-70" : ""}`}
                >
                  {opt.label}
                  {isLocked && <Lock className="size-3 text-amber-500" />}
                </button>
              );
            })}
          </div>
          {!isLoadingExpiration && !canExtendExpiry && isExtendedDefaultLinkDays(expirationDays) && (
            <TypographyMuted className="text-[11px] text-amber-600 dark:text-amber-400 mt-2.5 block">
              Your plan gives links 30 days at most, so new links get 30 days.
            </TypographyMuted>
          )}
          <TypographyMuted className="text-[11px] text-muted-foreground mt-2.5 block">
            {canAdmin
              ? "You can change a link's expiry in its Share dialog."
              : "Only workspace owners and admins can change this."}
            {!canExtendExpiry && (
              <>
                {" "}Links longer than 30 days, or that never expire, need a higher plan.{" "}
                <Link href={`/${workspaceSlug}/subscription`} className="text-primary hover:underline">
                  Upgrade
                </Link>
              </>
            )}
          </TypographyMuted>
        </div>
      </div>

      {/* 3. Active Sessions & Connected Devices */}
      <div className="rounded-2xl bg-card border border-border p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-muted border border-border text-foreground">
              <Laptop className="size-4 text-primary" />
            </div>
            <div>
              <TypographyH3 className="font-heading text-base font-bold text-card-foreground">
                Active Sessions &amp; Connected Devices
              </TypographyH3>
              <TypographyMuted className="text-xs text-muted-foreground">
                Manage your active logins across different browsers and edit suites.
              </TypographyMuted>
            </div>
          </div>

          {sessions.filter((s) => !s.isCurrent).length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSigningOutOthers}
              onClick={handleSignOutOtherSessions}
              className="rounded-xl text-xs font-semibold border-border text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
            >
              {isSigningOutOthers ? (
                <>
                  <Loader2 className="size-3 mr-1.5 animate-spin" /> Signing out...
                </>
              ) : (
                <>
                  <LogOut className="size-3 mr-1.5" /> Sign Out Other Devices
                </>
              )}
            </Button>
          )}
        </div>

        {/* Sessions List */}
        {isLoadingSessions ? (
          // Same rows as the list below: this device first, then one other.
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div
                key={i}
                className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  i === 0 ? "bg-primary/5 border-primary/20" : "bg-muted/40 border-border"
                }`}
              >
                <div className="flex items-start sm:items-center gap-3">
                  <Skeleton className="size-[34px] rounded-xl shrink-0" />
                  <div className="space-y-1.5">
                    <Skeleton className="h-3.5 w-36 rounded" />
                    <Skeleton className="h-3 w-56 max-w-full rounded" />
                  </div>
                </div>
                {i > 0 && <Skeleton className="h-8 w-16 rounded-xl self-end sm:self-auto shrink-0" />}
              </div>
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-4 rounded-xl bg-muted/60 border border-border text-xs text-muted-foreground">
            No active sessions found.
          </div>
        ) : (
          <div className="space-y-3">
            {sessions.map((sess) => {
              const DeviceIcon =
                sess.deviceType === "mobile"
                  ? Smartphone
                  : sess.deviceType === "tablet"
                  ? Tablet
                  : Laptop;

              return (
                <div
                  key={sess.id}
                  className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-colors ${
                    sess.isCurrent
                      ? "bg-primary/5 border-primary/20"
                      : "bg-muted/40 border-border hover:bg-muted/70"
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <div
                      className={`p-2 rounded-xl border shrink-0 ${
                        sess.isCurrent
                          ? "bg-primary/10 border-primary/20 text-primary"
                          : "bg-muted border-border text-muted-foreground"
                      }`}
                    >
                      <DeviceIcon className="size-4" />
                    </div>

                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-foreground">
                          {sess.browser} on {sess.os}
                        </span>
                        {sess.isCurrent && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            <span className="size-1.5 rounded-full bg-emerald-400" />
                            This Device
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
                        {sess.city && (
                          <span className="flex items-center gap-1">
                            <Globe className="size-3" />
                            {sess.city}
                            {sess.country ? `, ${sess.country}` : ""}
                          </span>
                        )}
                        {sess.ipAddress && <span>IP: {sess.ipAddress}</span>}
                        <span className="flex items-center gap-1">
                          <Clock className="size-3" />
                          {sess.isCurrent
                            ? "Active now"
                            : `Last active ${new Date(sess.lastActiveAt).toLocaleDateString()} ${new Date(
                                sess.lastActiveAt
                              ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!sess.isCurrent && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={revokingSessionId === sess.id}
                      onClick={() => handleRevokeSession(sess.id)}
                      className="rounded-xl text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer h-8 px-3 shrink-0 self-end sm:self-center"
                    >
                      {revokingSessionId === sess.id ? (
                        <>
                          <Loader2 className="size-3 mr-1 animate-spin" /> Revoking...
                        </>
                      ) : (
                        "Revoke"
                      )}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2FA Enrollment Modal */}
      <UniversalDialog
        open={isEnrolling}
        onOpenChange={(open) => !open && setIsEnrolling(false)}
        size="md"
        icon={<ShieldCheck className="size-5" />}
        title="Set Up Two-Factor Authentication"
        description="Scan the QR code with your authenticator app (Google Authenticator, Apple Passwords, 1Password, Authy), then enter the 6-digit code."
        footer={
          <>
            <UniversalDialogAction intent="secondary" onClick={() => setIsEnrolling(false)}>
              Cancel
            </UniversalDialogAction>
            <UniversalDialogAction
              intent="primary"
              disabled={verifyCode.trim().length !== 6}
              loading={isSubmittingCode}
              loadingText="Verifying..."
              icon={<Check />}
              onClick={handleVerify2FACode}
            >
              Verify &amp; Activate
            </UniversalDialogAction>
          </>
        }
      >
        {enrollData && (
          <div className="space-y-5">
            {/* QR Code Container */}
            <div className="flex flex-col items-center justify-center p-4 bg-white rounded-2xl border border-white/15 w-fit mx-auto shadow-inner">
              {enrollData.totp.qr_code ? (
                <img
                  src={enrollData.totp.qr_code}
                  alt="2FA QR Code"
                  className="size-48 object-contain"
                />
              ) : (
                <div className="size-48 flex items-center justify-center text-xs text-neutral-500">
                  Generating QR Code...
                </div>
              )}
            </div>

            {/* Secret key for manual entry */}
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-[#aeaeb4] block text-center">
                Cannot scan? Enter this key manually:
              </label>
              <div className="flex items-center justify-center gap-2">
                <code className="px-3 py-1 bg-white/5 border border-white/15 rounded-lg text-xs font-mono text-white font-bold tracking-wider select-all">
                  {enrollData.totp.secret}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={handleCopySecret}
                  className="text-[#aeaeb4] hover:text-white hover:bg-white/10 cursor-pointer"
                  title="Copy Secret"
                >
                  {copiedSecret ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                </Button>
              </div>
            </div>

            {/* 6-Digit Code Input */}
            <div className="space-y-2 pt-4 border-t border-white/10">
              <label className="text-xs font-semibold text-white block text-center">
                Enter the 6-digit confirmation code:
              </label>
              <div className="max-w-[220px] mx-auto">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="123456"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ""))}
                  autoFocus
                  className="w-full text-center text-lg tracking-[0.4em] font-mono bg-white/5 border border-white/15 rounded-xl px-3 py-2 text-white placeholder:text-white/30 focus:outline-none focus:border-white/40"
                />
              </div>

              {verifyError && (
                <div className="text-center text-xs text-red-400 flex items-center justify-center gap-1 mt-1">
                  <AlertCircle className="size-3.5 shrink-0" />
                  <span>{verifyError}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </UniversalDialog>
    </div>
  );
}
