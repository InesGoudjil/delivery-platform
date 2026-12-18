"use client";

import type { ComponentProps } from "react";
import { lazyWhenOpen } from "@/lib/lazy-when-open";
import type { UploadFilmModal as UploadFilmModalType } from "./upload-film-modal";
import type { UploadProjectModal as UploadProjectModalType } from "./upload-project-modal";

/** The portfolio's upload modals (about 1,000 lines each), loaded the first time one opens. */
export const UploadFilmModal = lazyWhenOpen<ComponentProps<typeof UploadFilmModalType>>(
  () => import("./upload-film-modal").then((m) => m.UploadFilmModal),
  (props) => props.isOpen,
  "UploadFilmModal"
);

export const UploadProjectModal = lazyWhenOpen<ComponentProps<typeof UploadProjectModalType>>(
  () => import("./upload-project-modal").then((m) => m.UploadProjectModal),
  (props) => props.isOpen,
  "UploadProjectModal"
);
