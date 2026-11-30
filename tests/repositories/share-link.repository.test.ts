import { describe, it, expect } from "vitest";
import { SupabaseShareLinkRepository } from "@/core/repositories/share-link.repository";

/**
 * A Supabase client that answers every query with one fixed result and records each call the
 * query makes (from, select, eq, maybeSingle...), so tests can check what was asked for.
 */
function recordingRepository(answer: { data?: unknown; error?: { message: string } }) {
  const calls: unknown[][] = [];
  const builder: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (value: unknown) => unknown) =>
            resolve({ data: answer.error ? null : (answer.data ?? null), error: answer.error ?? null });
        }
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
          return builder;
        };
      },
    }
  );
  const client = {
    from: (table: string) => {
      calls.push(["from", table]);
      return builder;
    },
  };
  return { repo: new SupabaseShareLinkRepository(client as any), calls };
}

const CODE = "Xk7pQ2mA9d";
const NO_COLUMN = { message: "column share_links.short_code does not exist" };
const DELIVERY_ROW = { id: "d1", workspace_id: "w1", title: "Spring launch", share_token: "token-d1", status: "in_review" };
const LINK_ROW = {
  id: "l1",
  workspace_id: "w1",
  delivery_id: "d1",
  token: "token-l1",
  short_code: CODE,
  label: "Agency",
  deleted_at: null,
  created_at: "2026-11-28T09:00:00+00:00",
  updated_at: "2026-11-28T09:00:00+00:00",
};

describe("finding a link by its short code", () => {
  it("matches the short_code column and returns the link with its delivery", async () => {
    const { repo, calls } = recordingRepository({ data: { ...LINK_ROW, delivery: DELIVERY_ROW } });
    const found = await repo.findByShortCodeWithDelivery(CODE);
    expect(calls).toContainEqual(["from", "share_links"]);
    expect(calls).toContainEqual(["eq", "short_code", CODE]);
    expect(calls.at(-1)?.[0]).toBe("maybeSingle");
    expect(found?.link).toMatchObject({ id: "l1", token: "token-l1", shortCode: CODE });
    expect(found?.delivery).toMatchObject({ id: "d1", shareToken: "token-d1" });
  });

  it("finds nothing for a deleted link, a link without its delivery, or no link", async () => {
    const deleted = { ...LINK_ROW, deleted_at: "2026-11-27T10:00:00+00:00", delivery: DELIVERY_ROW };
    expect(await recordingRepository({ data: deleted }).repo.findByShortCodeWithDelivery(CODE)).toBeNull();
    const orphan = { ...LINK_ROW, delivery: null };
    expect(await recordingRepository({ data: orphan }).repo.findByShortCodeWithDelivery(CODE)).toBeNull();
    expect(await recordingRepository({ data: null }).repo.findByShortCodeWithDelivery(CODE)).toBeNull();
  });

  it("throws when the code can't be looked up, as before the migration", async () => {
    const { repo } = recordingRepository({ error: NO_COLUMN });
    await expect(repo.findByShortCodeWithDelivery(CODE)).rejects.toThrow("short_code does not exist");
  });

  it("leaves the token lookup as it was", async () => {
    const { repo, calls } = recordingRepository({ data: { ...LINK_ROW, delivery: DELIVERY_ROW } });
    expect((await repo.findByTokenWithDelivery("token-l1"))?.link.id).toBe("l1");
    expect(calls).toContainEqual(["eq", "token", "token-l1"]);
    await expect(
      recordingRepository({ error: { message: "boom" } }).repo.findByTokenWithDelivery("token-l1")
    ).rejects.toThrow("Error fetching share link by token: boom");
  });
});

describe("primary links' short codes", () => {
  it("are listed by delivery for one workspace, leaving out links without one", async () => {
    const { repo, calls } = recordingRepository({
      data: [
        { delivery_id: "d1", short_code: CODE },
        { delivery_id: "d2", short_code: null },
        { delivery_id: "d3", short_code: "Hn4tR8wZ2c" },
      ],
    });
    const codes = await repo.listPrimaryShortCodes("w1");
    expect([...codes]).toEqual([
      ["d1", CODE],
      ["d3", "Hn4tR8wZ2c"],
    ]);
    expect(calls).toContainEqual(["select", "delivery_id, short_code"]);
    expect(calls).toContainEqual(["eq", "workspace_id", "w1"]);
    expect(calls).toContainEqual(["eq", "is_primary", true]);
  });

  it("can be read for one delivery", async () => {
    const { repo, calls } = recordingRepository({ data: { short_code: CODE } });
    expect(await repo.findPrimaryShortCode("d1")).toBe(CODE);
    expect(calls).toContainEqual(["eq", "delivery_id", "d1"]);
    expect(calls).toContainEqual(["eq", "is_primary", true]);
    expect(await recordingRepository({ data: null }).repo.findPrimaryShortCode("d1")).toBeNull();
  });

  it("throw before the migration, so callers can fall back to long links", async () => {
    await expect(recordingRepository({ error: NO_COLUMN }).repo.listPrimaryShortCodes("w1")).rejects.toThrow(
      "does not exist"
    );
    await expect(recordingRepository({ error: NO_COLUMN }).repo.findPrimaryShortCode("d1")).rejects.toThrow(
      "does not exist"
    );
  });
});
