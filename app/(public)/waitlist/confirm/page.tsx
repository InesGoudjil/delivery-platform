import type { Metadata } from "next";
import { ConfirmForm } from "@/components/waitlist/ConfirmForm";

export const metadata: Metadata = {
  title: "Confirm your spot",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Opening it changes nothing (email scanners follow links): the button does. */
export default async function ConfirmWaitlistPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#070709] p-4 text-[#f6f3ec]">
      <ConfirmForm token={typeof token === "string" ? token : ""} />
    </main>
  );
}
