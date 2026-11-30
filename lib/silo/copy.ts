import type { SiloBlocker, SiloRestoreStart } from "@/core/repositories/silo.repository";

export const TB = 1024 ** 4;

export function formatBytes(bytes: number): string {
  for (const [unit, size] of [["TB", TB], ["GB", 1024 ** 3], ["MB", 1024 ** 2]] as const) {
    if (bytes >= size) return `${Number((bytes / size).toFixed(1))} ${unit}`;
  }
  return bytes > 0 ? "less than 1 MB" : "0 MB";
}

const files = (n = 0) => `${n} file${n === 1 ? "" : "s"}`;

/** Why a project can't go into The Silo, for the person trying. */
export function blockerText(b: SiloBlocker): string {
  switch (b.code) {
    case "not_found": return "This project no longer exists.";
    case "busy": return "This project is already in The Silo, or on its way.";
    case "recovery": return "Recovered files can't be archived. Move them into a project first.";
    case "empty": return "There are no finished files to archive.";
    case "uploading": return `${files(b.count)} still uploading or processing. Try again when they're ready.`;
    case "no_master": return `${files(b.count)} can't be archived because there's no original to keep. Upload them again or remove them.`;
    case "shared": return "Some files share the same original, so they can't be archived. Contact us and we'll sort it out.";
    case "portfolio": return `${files(b.count)} on your portfolio. Remove them from it first, or they would disappear from it.`;
    case "no_capacity": return "You have no Silo storage yet.";
    case "capacity": return `Not enough Silo storage: ${formatBytes(b.free ?? 0)} left.`;
  }
}

export function restoreErrorText(r: SiloRestoreStart): string {
  switch (r.error) {
    case "allowance":
      return `This project is ${formatBytes(r.bytes ?? 0)}, and you have ${formatBytes(r.left ?? 0)} of free restores left this year. Contact us to restore more ($15 per 100 GB).`;
    case "storage": return `You need ${formatBytes(r.needed ?? 0)} more free storage to bring this project back.`;
    case "locked": return "Your Silo storage has ended. Renew it to restore this project; your files are kept.";
    case "missing": return "Some of this project's files can't be found. Contact us before doing anything else.";
    case "not_found": return "This project no longer exists.";
    default: return "This project can't be restored right now.";
  }
}
