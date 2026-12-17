import { describe, expect, it } from "vitest";
import { rateLimitIpKey } from "@/lib/security/client-ip";

describe("rateLimitIpKey", () => {
  it("leaves IPv4 alone", () => {
    expect(rateLimitIpKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitIpKey("127.0.0.1")).toBe("127.0.0.1");
  });

  it("collapses IPv6 to its /64, however it is written", () => {
    const key = "2001:db8:1:2::/64";
    expect(rateLimitIpKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(key);
    expect(rateLimitIpKey("2001:0db8:0001:0002::1")).toBe(key);
    expect(rateLimitIpKey("2001:DB8:1:2::")).toBe(key);
    expect(rateLimitIpKey("2001:db8:1:3::1")).not.toBe(key);
  });

  it("handles :: compression at the start and in the first 64 bits", () => {
    expect(rateLimitIpKey("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitIpKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitIpKey("2001:db8:0:0:1:2:3:4")).toBe("2001:db8:0:0::/64");
  });

  it("treats IPv4-mapped IPv6 as the IPv4 address", () => {
    expect(rateLimitIpKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitIpKey("::ffff:cb00:7107")).toBe("203.0.113.7");
  });

  it("returns what it can't read as is", () => {
    expect(rateLimitIpKey("unknown")).toBe("unknown");
    expect(rateLimitIpKey("1::2::3")).toBe("1::2::3");
  });
});
