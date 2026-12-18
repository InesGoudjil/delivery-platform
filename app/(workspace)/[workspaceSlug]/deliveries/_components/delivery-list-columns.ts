import type { DeliverySortKey } from "@/lib/deliveries/list-view";

/** The list view's columns, shared by the table and its loading skeleton so the two line up. */
export interface DeliveryListColumn {
  id: "name" | "client" | "status" | "notes" | "files" | "activity" | "created" | "actions";
  label: string;
  /** Clicking the header sorts by this. */
  sort?: DeliverySortKey;
  /**
   * When the column shows, by the list's own width (a container query: the sidebar takes its
   * share of the page, so the viewport says little). Goes on the header and on every cell.
   */
  show: string;
  /** The header's width. The name takes what's left. */
  width: string;
  align?: "right";
}

export const DELIVERY_LIST_COLUMNS: ReadonlyArray<DeliveryListColumn> = [
  { id: "name", label: "Name", sort: "name", show: "", width: "" },
  { id: "client", label: "Client", sort: "client", show: "hidden @3xl:table-cell", width: "w-40" },
  { id: "status", label: "Status", show: "hidden @4xl:table-cell", width: "w-[6.75rem]" },
  { id: "notes", label: "Open notes", sort: "notes", show: "hidden @xl:table-cell", width: "w-28", align: "right" },
  { id: "files", label: "Files", sort: "files", show: "hidden @5xl:table-cell", width: "w-[4.75rem]", align: "right" },
  { id: "activity", label: "Latest activity", sort: "activity", show: "hidden @xl:table-cell", width: "w-[13rem]" },
  { id: "created", label: "Created", sort: "created", show: "hidden @5xl:table-cell", width: "w-[6.5rem]" },
  { id: "actions", label: "Actions", show: "", width: "w-14", align: "right" },
];
