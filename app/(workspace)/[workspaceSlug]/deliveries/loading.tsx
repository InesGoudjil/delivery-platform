import React from "react";
import { Skeleton, SkeletonLine } from "@/components/ui/skeleton";
import { Card, CardHeader, CardContent, CardFooter } from "@/components/ui/card";
import { ViewModeSlot } from "@/components/providers/view-preferences-provider";
import { cn } from "@/lib/utils";
import { SKELETON_TEXT } from "../_components/skeleton-text";
import { DELIVERY_LIST_COLUMNS } from "./_components/delivery-list-columns";

/**
 * The Client Deliveries list while it loads, in deliveries-client.tsx's order: header, then the
 * toolbar (status tabs, search, sort and the grid/list switch), then the rooms as cards or rows,
 * whichever view the studio picked.
 */
const TAB_WIDTHS = ["w-[4.5rem]", "w-[7.75rem]", "w-[7rem]", "w-[6.5rem]", "w-[6.5rem]"];

/** Header label widths in the list view, by column. */
const HEADER_WIDTHS: Record<string, string> = {
  name: "w-12",
  client: "w-12",
  status: "w-12",
  notes: "w-16",
  files: "w-8",
  activity: "w-24",
  created: "w-14",
};

/** Room cards (delivery-card-grid.tsx). */
function CardsSkeleton() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <Card
          key={i}
          className={`rounded-2xl border border-border justify-between shadow-sm hover:translate-y-0 hover:shadow-sm ${
            i > 3 ? "hidden md:flex" : ""
          }`}
        >
          <div>
            <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
              <Skeleton className="h-[21px] w-[5.5rem] rounded-full" />
            </CardHeader>
            <CardContent className="space-y-3 pt-1">
              <SkeletonLine className={`${SKELETON_TEXT.cardTitleXl} w-4/5`} />
              <SkeletonLine className="h-4 w-1/2" />
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Skeleton className="h-[26px] w-24 rounded-md" />
                <Skeleton className="h-[26px] w-28 rounded-md" />
                <Skeleton className="h-[26px] w-20 rounded-md" />
              </div>
              <div className="h-4 flex items-center gap-1.5">
                <Skeleton className="size-3.5 rounded-full shrink-0" />
                <Skeleton className="h-3 w-40 rounded" />
              </div>
            </CardContent>
          </div>
          <CardFooter className="pt-4 mt-6 border-t border-border flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-24 rounded" />
            <div className="flex items-center gap-2">
              <Skeleton className="size-8 rounded-xl" />
              <Skeleton className="size-8 rounded-xl" />
              <Skeleton className="size-8 rounded-xl" />
            </div>
          </CardFooter>
        </Card>
      ))}
    </div>
  );
}

/** Room rows (delivery-list-view.tsx), with the same columns at the same widths. */
function RowsSkeleton() {
  return (
    <div className="@container">
      <div className="liquid-glass overflow-clip rounded-2xl">
        <table className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr>
              {DELIVERY_LIST_COLUMNS.map((column) => (
                <th
                  key={column.id}
                  className={cn(
                    "h-10 border-b border-border bg-[#17151b] px-3 align-middle first:pl-4 last:pr-2",
                    column.show,
                    column.width
                  )}
                >
                  {column.id !== "actions" && (
                    <SkeletonLine
                      className={cn("h-4", HEADER_WIDTHS[column.id], column.align === "right" && "ml-auto")}
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((row) => (
              <tr key={row} className="border-b border-border/60 last:border-b-0">
                {DELIVERY_LIST_COLUMNS.map((column) => (
                  <td
                    key={column.id}
                    className={cn("px-3 py-2.5 align-middle first:pl-4 last:pr-2", column.show)}
                  >
                    {column.id === "name" && (
                      <div className="flex min-w-0 items-center gap-3">
                        <Skeleton className="size-8 shrink-0 rounded-lg" />
                        <div className="min-w-0 flex-1">
                          <SkeletonLine className={cn("h-5", row % 3 === 0 ? "w-1/2" : row % 2 ? "w-3/4" : "w-2/3")} />
                          {/* The client and activity line under the name, while those columns are hidden */}
                          <SkeletonLine className="@3xl:hidden mt-0.5 h-4 w-2/5" />
                        </div>
                      </div>
                    )}
                    {column.id === "client" && <SkeletonLine className="h-4 w-24" />}
                    {column.id === "status" && <Skeleton className="h-[21px] w-[5.5rem] rounded-full" />}
                    {column.id === "notes" && <SkeletonLine className="ml-auto h-4 w-4" />}
                    {column.id === "files" && <SkeletonLine className="ml-auto h-4 w-4" />}
                    {column.id === "activity" && (
                      <div className="flex h-4 items-center gap-1.5">
                        <Skeleton className="size-3.5 shrink-0 rounded-full" />
                        <Skeleton className="h-3 w-28 rounded" />
                      </div>
                    )}
                    {column.id === "created" && <SkeletonLine className="h-4 w-12" />}
                    {column.id === "actions" && <Skeleton className="ml-auto size-8 rounded-lg" />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function DeliveriesLoading() {
  return (
    <div className="w-full space-y-8 animate-in fade-in duration-200">
      {/* Header (deliveries-header.tsx) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-border">
        <div className="min-w-0 flex-1">
          <SkeletonLine className="h-4 w-40 mb-1" />
          <SkeletonLine className={`${SKELETON_TEXT.pageTitle} w-72 max-w-full`} />
          <SkeletonLine className={`${SKELETON_TEXT.leadLine} w-[40rem] max-w-full mt-1`} />
          {/* The subtitle wraps to three lines on phones */}
          <SkeletonLine className="h-5 w-full sm:hidden" />
          <SkeletonLine className="h-5 w-1/2 sm:hidden" />
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Skeleton className="h-[30px] w-32 rounded-full hidden sm:block" />
          <Skeleton className="h-[38px] w-44 rounded-full" />
        </div>
      </div>

      {/* Toolbar: status tabs, then search, sort and the grid/list switch, which sit beside the
          tabs when the row has room and wrap onto their own line otherwise (on phones, the search
          takes a line of its own) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="glass-pill max-w-full rounded-[1.25rem] p-1 flex flex-wrap items-center gap-1">
          {TAB_WIDTHS.map((width, i) => (
            <Skeleton
              key={i}
              className={`h-7 rounded-full ${width} ${i === 0 ? "bg-primary/25" : "bg-foreground/[0.05]"}`}
            />
          ))}
        </div>
        <div className="flex grow basis-[22.75rem] max-w-full sm:max-w-[32rem] flex-wrap sm:flex-nowrap items-center gap-2">
          <div className="glass-pill relative flex items-center rounded-full h-9 flex-1 basis-full sm:basis-0 min-w-0 overflow-hidden gap-2 px-3.5">
            <Skeleton className="size-3.5 rounded-full shrink-0" />
            <Skeleton className="h-3 w-40 max-w-full rounded" />
          </div>
          <div className="glass-pill rounded-full h-9 flex-1 sm:flex-none sm:w-[9.75rem] shrink-0 flex items-center px-3.5">
            <Skeleton className="h-3 w-20 rounded" />
          </div>
          {/* Grid / list switch (view-mode-switch.tsx) */}
          <div className="glass-pill rounded-full h-9 shrink-0 inline-flex items-center gap-0.5 p-1">
            <Skeleton className="size-7 rounded-full" />
            <Skeleton className="size-7 rounded-full" />
          </div>
        </div>
      </div>

      {/* The rooms, as cards or rows */}
      <ViewModeSlot screen="deliveries" grid={<CardsSkeleton />} list={<RowsSkeleton />} />
    </div>
  );
}
