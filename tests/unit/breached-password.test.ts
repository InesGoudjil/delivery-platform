import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.unmock("@/lib/security/breached-password");
import { BREACHED_PASSWORD_MESSAGE, breachedPasswordProblem } from "@/lib/security/breached-password";

const PASSWORD = "correct horse battery";
const HASH = createHash("sha1").update(PASSWORD).digest("hex").toUpperCase();

function answer(body: string, status = 200) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body, { status }));
}

describe("lib/security/breached-password", () => {
  afterEach(() => vi.restoreAllMocks());

  it("refuses a password found in a leak", async () => {
    answer(`0000000000000000000000000000000000A:4\r\n${HASH.slice(5)}:12`);
    expect(await breachedPasswordProblem(PASSWORD)).toBe(BREACHED_PASSWORD_MESSAGE);
  });

  it("sends only the first 5 characters of the hash", async () => {
    const fetchSpy = answer("");
    await breachedPasswordProblem(PASSWORD);
    const sent = JSON.stringify(fetchSpy.mock.calls);
    expect(fetchSpy.mock.calls[0][0]).toBe(`https://api.pwnedpasswords.com/range/${HASH.slice(0, 5)}`);
    expect(sent).not.toContain(HASH.slice(5));
    expect(sent).not.toContain(PASSWORD);
  });

  it("allows passwords that aren't listed, and the padding rows (count 0)", async () => {
    answer(`${HASH.slice(5)}:0`);
    expect(await breachedPasswordProblem(PASSWORD)).toBeNull();
  });

  it("allows the password when the service fails or answers with an error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));
    expect(await breachedPasswordProblem(PASSWORD)).toBeNull();
    answer("busy", 503);
    expect(await breachedPasswordProblem(PASSWORD)).toBeNull();
  });
});
