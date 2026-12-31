import { Skeleton, SkeletonLine } from "@/components/ui/skeleton";
import { SKELETON_TEXT } from "../_components/skeleton-text";
import { RowSkeleton } from "./_components/section-shell";

/** The page's own layout, with the placeholders it shows while each section loads. */
export default function AccountSecurityLoading() {
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-5">
        <div>
          <SkeletonLine className={`${SKELETON_TEXT.pageTitle} w-72 max-w-full`} />
          <SkeletonLine className={`${SKELETON_TEXT.leadLine} mt-1 w-80 max-w-full`} />
        </div>
        <Skeleton className="h-[42px] w-80 max-w-full rounded-full" />
      </div>
      <div className="glass-card grid grid-cols-1 gap-px overflow-hidden rounded-2xl sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3 p-4 sm:block sm:space-y-1.5 sm:p-5">
            <SkeletonLine className="h-4 w-24" />
            <Skeleton className="h-5 w-20 rounded" />
          </div>
        ))}
      </div>
      {[2, 4, 2].map((rows, i) => (
        <div key={i} className="space-y-3">
          <div className="space-y-0.5">
            <SkeletonLine className="h-7 w-28" />
            <SkeletonLine className="h-4 w-72 max-w-full" />
          </div>
          <div className="glass-card divide-y divide-border overflow-hidden rounded-2xl">
            <RowSkeleton rows={rows} />
          </div>
        </div>
      ))}
    </div>
  );
}
