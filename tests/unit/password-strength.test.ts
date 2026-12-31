import { describe, expect, it } from "vitest";
import { passwordStrength } from "@/lib/security/password-strength";

describe("lib/security/password-strength", () => {
  it("asks for the minimum length first", () => {
    expect(passwordStrength("Ab1!")).toMatchObject({ level: 0, label: "Too short" });
  });
  it("rates repeated, sequential and common passwords as weak", () => {
    for (const weak of ["aaaaaaaaaaaa", "1234567890", "password123", "cinespace2026"]) {
      expect(passwordStrength(weak).label, weak).toBe("Weak");
    }
  });
  it("rates long phrases as strong without needing symbols", () => {
    expect(passwordStrength("amber lens quiet harbour").label).toBe("Strong");
    expect(passwordStrength("gT7!vq2#Lp9z").label).not.toBe("Weak");
  });
});
