import type { Metadata } from "next";
import { UnsubscribeForm } from "@/components/waitlist/UnsubscribeForm";

export const metadata: Metadata = {
  title: "Unsubscribe | CineSpace",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Opening it changes nothing (email scanners follow links): the button does. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const { t } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#070709] p-4 text-[#f6f3ec]">
      <UnsubscribeForm token={typeof t === "string" ? t : ""} />
    </main>
  );
}
