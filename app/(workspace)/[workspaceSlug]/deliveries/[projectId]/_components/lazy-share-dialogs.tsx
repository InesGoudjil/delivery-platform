"use client";

import type { ComponentProps } from "react";
import { lazyWhenOpen } from "@/lib/lazy-when-open";
import type { ShareLinkDialog as ShareLinkDialogType } from "./share-link-dialog";
import type { ShareLinksDialog as ShareLinksDialogType } from "./share-links/share-links-dialog";

/** The share dialogs (about 1,800 lines together), loaded the first time one opens. */
export const ShareLinkDialog = lazyWhenOpen<ComponentProps<typeof ShareLinkDialogType>>(
  () => import("./share-link-dialog").then((m) => m.ShareLinkDialog),
  (props) => props.isOpen,
  "ShareLinkDialog"
);

export const ShareLinksDialog = lazyWhenOpen<ComponentProps<typeof ShareLinksDialogType>>(
  () => import("./share-links/share-links-dialog").then((m) => m.ShareLinksDialog),
  (props) => props.isOpen,
  "ShareLinksDialog"
);
