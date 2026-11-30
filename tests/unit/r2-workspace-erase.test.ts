import { describe, expect, it, vi } from "vitest";
import { CloudflareR2StorageProvider } from "@/core/providers/storage/cloudflare-r2.provider";

const W = "10000000-0000-4000-8000-000000000001";

function provider(objects: Record<string, string[]>, errors: unknown[] = []) {
  const r2 = new CloudflareR2StorageProvider({
    endpoint: "https://r2.test", accessKeyId: "x", secretAccessKey: "y", publicBucket: "pub", privateBucket: "priv", publicDomain: "https://cdn.test",
  } as any);
  const send = vi.fn(async (command: any) => {
    const { Bucket, Prefix, Delete, ContinuationToken } = command.input;
    if (Delete) return { Errors: errors };
    const all = (objects[Bucket] ?? []).filter((key) => key.startsWith(Prefix));
    const start = Number(ContinuationToken ?? 0);
    return { Contents: all.slice(start, start + 2).map((Key) => ({ Key })), IsTruncated: all.length > start + 2, NextContinuationToken: String(start + 2) };
  });
  (r2 as any).s3Client = { send };
  const erased = () => send.mock.calls.flatMap(([c]: any) => (c.input.Delete?.Objects ?? []).map((o: any) => `${c.input.Bucket}:${o.Key}`));
  return { r2, erased };
}

describe("erasing a workspace's objects", () => {
  it("takes every page of its own prefixes in both buckets, and nothing else", async () => {
    const own = [1, 2, 3, 4, 5].map((n) => `private/workspaces/${W}/deliveries/${n}`);
    const { r2, erased } = provider({
      priv: [...own, `private/workspaces/${W}0/other`, "private/workspaces/other/x"],
      pub: [`public/workspaces/${W}/logo.png`, `workspaces/${W}/legacy.mp4`, "public/workspaces/other/logo.png"],
    });
    expect(await r2.deleteWorkspaceObjects(W)).toBe(7);
    expect(erased().sort()).toEqual(
      [...own.map((k) => `priv:${k}`), `pub:public/workspaces/${W}/logo.png`, `pub:workspaces/${W}/legacy.mp4`].sort()
    );
  });

  it.each(["", "*", "..", W.slice(0, 8), `${W}/`, "undefined"])("refuses %j", async (id) => {
    const { r2, erased } = provider({ priv: ["private/workspaces/x"] });
    await expect(r2.deleteWorkspaceObjects(id)).rejects.toThrow();
    expect(erased()).toEqual([]);
  });

  it("fails when an object couldn't be erased", async () => {
    const { r2 } = provider({ priv: [`private/workspaces/${W}/a`] }, [{ Key: "a" }]);
    await expect(r2.deleteWorkspaceObjects(W)).rejects.toThrow(/erase 1/);
  });
});
