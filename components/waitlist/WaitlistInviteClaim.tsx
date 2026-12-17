"use client";

import { useTransition } from "react";
import Link from "next/link";
import { Sparkles, ArrowRight, CheckCircle2, LogOut, Loader2 } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";

interface WaitlistInviteClaimProps {
  token: string;
  email: string;
  currentUserEmail?: string | null;
}

export function WaitlistInviteClaim({ token, email, currentUserEmail = null }: WaitlistInviteClaimProps) {
  const [isSigningOut, startSignOut] = useTransition();
  const signedIn = Boolean(currentUserEmail);
  const sameAccount =
    signedIn && currentUserEmail!.trim().toLowerCase() === email.trim().toLowerCase();

  const handleSignOut = () => {
    startSignOut(async () => {
      await signOutAction();
    });
  };

  return (
    <Card className="max-w-md w-full border border-primary/30 bg-[#0e0e12] text-[#f6f3ec] shadow-2xl">
      <CardHeader className="text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary border border-primary/20 mb-3">
          <Sparkles className="size-7" />
        </div>
        <CardTitle className="text-2xl font-bold font-heading">
          You&apos;re in. Welcome to CineSpace.
        </CardTitle>
        <CardDescription className="text-sm text-white/60">
          Your waitlist spot has been unlocked for:
          <br />
          <strong className="text-white ">{email}</strong>
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-xl bg-white/5 border border-white/10 p-4 text-xs text-white/70 space-y-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-primary" />
            <span>Priority access to high-bitrate video delivery</span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-primary" />
            <span>Dedicated client review workspace</span>
          </div>
        </div>

        {signedIn && !sameAccount && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-xs text-amber-100/90 leading-relaxed">
            You&apos;re currently signed in as <strong className="text-white">{currentUserEmail}</strong>. Sign out first, then reopen this link to activate <strong className="text-white">{email}</strong>.
          </div>
        )}

        {sameAccount && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-100/90 leading-relaxed">
            You&apos;re already signed in as <strong className="text-white">{email}</strong>.
          </div>
        )}
      </CardContent>

      <CardFooter className="flex flex-col gap-3">
        {sameAccount ? (
          <Button
            asChild
            className="w-full rounded-full py-6 text-sm font-bold uppercase tracking-wider bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/20"
          >
            <Link href="/">
              <span>Go to your workspace</span>
              <ArrowRight className="size-4 ml-2" />
            </Link>
          </Button>
        ) : signedIn ? (
          <Button
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
            variant="outline"
            className="w-full rounded-full py-6 text-sm font-bold uppercase tracking-wider border-white/20 bg-white/5 hover:bg-white/10 text-white"
          >
            {isSigningOut ? (
              <Loader2 className="size-4 mr-2 animate-spin" />
            ) : (
              <LogOut className="size-4 mr-2" />
            )}
            <span>Sign out to continue</span>
          </Button>
        ) : (
          <Button
            asChild
            className="w-full rounded-full py-6 text-sm font-bold uppercase tracking-wider bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/20"
          >
            <Link href={`/signup?email=${encodeURIComponent(email)}&waitlist_token=${encodeURIComponent(token)}`}>
              <span>Activate Account</span>
              <ArrowRight className="size-4 ml-2" />
            </Link>
          </Button>
        )}
        <p className="text-[11px] text-center text-white/40">
          This invite only works with this email address.
        </p>
      </CardFooter>
    </Card>
  );
}
