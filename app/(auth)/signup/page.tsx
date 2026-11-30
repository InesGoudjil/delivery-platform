import Link from "next/link";
import { Button } from "@/components/ui/button";
import { checkSignupGate } from "@/core/security/signup-gate";
import { SignupForm } from "@/components/signup/signup-form";
import { AmbientBackground } from "@/components/ui/ambient-background";
import { BrandLogo } from "@/components/ui/brand-logo";

function first(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // While waitlist mode is on, only people with an invite see the form. The action checks again.
  const gate = await checkSignupGate({
    waitlistToken: first(params.waitlist_token),
    returnTo: first(params.redirect) ?? first(params.next),
  });

  return (
    <div className="grid min-h-svh lg:grid-cols-2 relative overflow-hidden">
      <AmbientBackground variant="subtle" />
      <div className="flex flex-col gap-4 p-6 md:p-10 relative z-10">
        <div className="flex justify-center gap-2 md:justify-start">
          <BrandLogo href="/" size="md" />
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-sm">
            {gate.allowed ? (
              <SignupForm />
            ) : (
              <div className="space-y-5 text-center">
                <h1 className="text-2xl font-bold tracking-tight">Sign-up is by invitation</h1>
                <p className="text-sm text-muted-foreground">
                  We&apos;re opening CineSpace in small groups. Join the waitlist and we&apos;ll email you an invite. If
                  you have one already, open the link in that email: it may have expired or been used.
                </p>
                <Button asChild className="w-full">
                  <Link href="/waitlist">Join the waitlist</Link>
                </Button>
                <p className="text-sm text-muted-foreground">
                  Have an account?{" "}
                  <Link href="/login" className="underline underline-offset-4">
                    Sign in
                  </Link>
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="relative hidden bg-muted lg:block overflow-hidden">
        <img
          src="/images/hero.jpg"
          alt="CineSpace Studio"
          className="absolute inset-0 h-full w-full object-cover brightness-[0.7] dark:brightness-[0.4]"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
        <div className="relative z-10 flex h-full flex-col justify-between p-10 text-white">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-black/50 backdrop-blur-md px-3 py-1 text-xs  uppercase tracking-wider text-[#ff8a45] border border-white/10">
              Studio Delivery Platform
            </span>
          </div>
          <div className="space-y-2 max-w-lg">
            <p className="text-xl font-medium text-white/95 leading-snug">
              &ldquo;Join filmmakers worldwide delivering cinema-grade master
              packages with custom branding and instant client sign-off.&rdquo;
            </p>
            <p className="text-sm text-white/60 ">
              Deliver films like a studio.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
