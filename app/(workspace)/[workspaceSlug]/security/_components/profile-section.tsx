"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ImageCropEditorDialog, type ImageCropResult } from "@/components/ui/image-crop-editor-dialog";
import { Input } from "@/components/ui/input";
import { directUploadBrandingImage } from "@/components/workspaces/video-uploader";
import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import { removeProfilePhotoAction, updateProfileNameAction, type Account } from "@/app/actions/account";
import { FIELD_CLASS, FormError, LoadError, Pill, RowSkeleton, SectionShell, formatDay } from "./section-shell";
import type { LoadedControls } from "./use-loaded";

const ROLE_LABELS = { owner: "Owner", admin: "Admin", editor: "Editor", viewer: "Viewer" } as const;

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .map((word) => word[0] ?? "")
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  );
}

export function ProfileSection({ account, workspaceId }: { account: LoadedControls<Account>; workspaceId: string | null }) {
  const { state } = account;
  return (
    <SectionShell id="profile" title="Profile" description="How your team and clients see you, in every workspace you're in.">
      {state.status === "loading" ? (
        <RowSkeleton rows={2} />
      ) : state.status === "error" ? (
        <LoadError what="your profile" onRetry={account.retry} />
      ) : (
        <>
          <PhotoRow data={state.data} workspaceId={workspaceId} update={account.update} />
          <NameForm key={state.data.name} name={state.data.name} update={account.update} />
        </>
      )}
    </SectionShell>
  );
}

function PhotoRow({
  data,
  workspaceId,
  update,
}: {
  data: Account;
  workspaceId: string | null;
  update: LoadedControls<Account>["update"];
}) {
  const router = useRouter();
  const { role } = useWorkspaceRole();
  const fileInput = useRef<HTMLInputElement>(null);
  const [crop, setCrop] = useState<{ src: string; fileName: string } | null>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const since = formatDay(data.createdAt);

  const closeCrop = () => {
    if (crop) URL.revokeObjectURL(crop.src);
    setCrop(null);
  };

  const savePhoto = async (result: ImageCropResult) => {
    if (!workspaceId) return;
    setBusy("upload");
    try {
      const { url } = await directUploadBrandingImage({ workspaceId, kind: "avatar", file: result.file });
      update((current) => ({ ...current, photoUrl: url }));
      toast.success("Photo saved.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Couldn't save your photo.");
    } finally {
      setBusy(null);
    }
  };

  const removePhoto = async () => {
    setBusy("remove");
    const res = await removeProfilePhotoAction().catch(() => ({ error: "Couldn't remove your photo.", success: null }));
    setBusy(null);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    update((current) => ({ ...current, photoUrl: null }));
    toast.success("Photo removed.");
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex min-w-0 items-center gap-4">
        <Avatar className="size-16 shrink-0 ring-1 ring-border">
          {data.photoUrl && <AvatarImage src={data.photoUrl} alt="" />}
          <AvatarFallback className="bg-primary text-lg font-bold text-primary-foreground">{initialsOf(data.name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-bold font-heading text-foreground break-words">{data.name || "Add your name"}</span>
            <Pill>{ROLE_LABELS[role]}</Pill>
          </div>
          <div className="text-xs text-muted-foreground break-all">{data.email}</div>
          {since && <div className="text-xs text-muted-foreground">Member since {since}</div>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          aria-label="Choose a profile photo"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) setCrop({ src: URL.createObjectURL(file), fileName: file.name });
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy !== null || !workspaceId}
          onClick={() => fileInput.current?.click()}
          className="rounded-full text-xs font-semibold cursor-pointer"
        >
          {busy === "upload" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Camera className="mr-1 size-3.5" />}
          {busy === "upload" ? "Saving..." : data.photoUrl ? "Change photo" : "Add photo"}
        </Button>
        {data.photoUrl && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={removePhoto}
            className="rounded-full text-xs font-semibold text-muted-foreground hover:text-destructive cursor-pointer"
          >
            {busy === "remove" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Trash2 className="mr-1 size-3.5" />}
            Remove
          </Button>
        )}
      </div>

      <ImageCropEditorDialog
        isOpen={crop !== null}
        onClose={closeCrop}
        imageSrc={crop?.src ?? null}
        title="Edit your photo"
        subtitle="Drag to move it, then zoom until your face fills the circle."
        defaultAspectRatio="1:1"
        aspectRatioOptions={["1:1"]}
        lockAspectRatio
        circularGuide
        outputFileName={crop?.fileName}
        onApply={savePhoto}
      />
    </div>
  );
}

function NameForm({ name: saved, update }: { name: string; update: LoadedControls<Account>["update"] }) {
  const router = useRouter();
  const [name, setName] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const tidy = name.replace(/\s+/g, " ").trim();
  const changed = tidy !== saved;

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await updateProfileNameAction(name).catch(() => ({ error: "Couldn't save your name. Please try again." }));
      if (res.error) {
        setError(res.error);
        return;
      }
      update((current) => ({ ...current, name: tidy }));
      toast.success("Name saved.");
      router.refresh();
    });
  };

  return (
    <form onSubmit={save} className="space-y-3 p-5 sm:p-6">
      <label htmlFor="profile-name" className="block text-xs font-semibold text-foreground">
        Your name
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="profile-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={80}
          autoComplete="name"
          disabled={isPending}
          aria-invalid={Boolean(error)}
          aria-describedby="profile-name-help"
          className={`${FIELD_CLASS} sm:max-w-sm`}
        />
        <Button type="submit" disabled={!changed || isPending} className="h-10 rounded-full px-5 text-xs font-semibold cursor-pointer">
          {isPending ? "Saving..." : "Save name"}
        </Button>
      </div>
      <p id="profile-name-help" className="text-xs text-muted-foreground">
        Shown on your comments, so clients know who is writing. Your studio&apos;s name is in Settings.
      </p>
      <FormError message={error} />
    </form>
  );
}
