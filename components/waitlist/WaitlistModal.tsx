"use client";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { WaitlistForm } from "./WaitlistForm";

/** The waitlist form over the landing page, for visitors who came through a referral link. */
export function WaitlistModal({
  isOpen,
  onClose,
  initialReferralCode = "",
}: {
  isOpen: boolean;
  onClose: () => void;
  initialReferralCode?: string;
}) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" className="max-h-[calc(100dvh-2rem)] overflow-y-auto border border-white/10 bg-[#0e0e12] p-6 text-[#f6f3ec]">
        <DialogTitle className="pr-10 text-2xl font-bold">Join the CineSpace waitlist</DialogTitle>
        <DialogDescription className="text-sm text-white/60">
          We&apos;re opening in small groups. Join and we&apos;ll email you when it&apos;s your turn.
        </DialogDescription>
        <div className="cs-wait-form">
          <WaitlistForm referralCode={initialReferralCode} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
