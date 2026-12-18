import Link from "next/link";
import { Archive } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ArchiveManagerButton({ workspaceSlug }: { workspaceSlug: string }) {
  return (
    <Button asChild variant="outline" className="w-full sm:w-auto justify-center rounded-full text-xs font-semibold shrink-0">
      <Link href={`/${workspaceSlug}/storage/silo`}>
        <Archive className="size-3.5 mr-1.5" /> Open The Silo
      </Link>
    </Button>
  );
}
