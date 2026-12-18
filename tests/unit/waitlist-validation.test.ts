import { describe, expect, it } from "vitest";
import { joinWaitlistSchema } from "@/lib/validations/waitlist";
import { firstName, renderBroadcast } from "@/core/services/waitlist-email.service";

const join = (name: string) => joinWaitlistSchema.safeParse({ email: "a@b.co", name });

describe("waitlist name validation", () => {
  it.each(["Ann Lee", "Jean-Luc", "Zoë O'Neil", "Mary Jr."])("accepts %s", (name) => {
    expect(join(name).success).toBe(true);
  });

  it.each(["https://evil.example", "visit www.evil", "evil.com", "a@b.co", "Ann\u0007", "Ann\nLee", "go to x.io now"])(
    "refuses %j",
    (name) => {
      const result = join(name);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues[0].message).toMatch(/just your name/);
    }
  );
});

describe("firstName", () => {
  it("takes the first word, and says 'there' for anything link-like or empty", () => {
    expect(firstName("Ann Lee")).toBe("Ann");
    expect(firstName("")).toBe("there");
    expect(firstName(null)).toBe("there");
    expect(firstName("https://evil.example")).toBe("there");
    expect(firstName("evil.com")).toBe("there");
    expect(firstName("a@b.co")).toBe("there");
  });
});

describe("renderBroadcast", () => {
  const values = { first_name: "https://evil.example", signup_link: "https://cinespace.pro/signup?i=1" };
  const out = renderBroadcast("Hi {{first_name}}", "Hello {{first_name}},\n\nJoin: {{signup_link}}\nSee https://cinespace.pro/blog.", values, "https://x.test/u");

  it("never turns a placeholder value into a link", () => {
    expect(out.html).not.toContain('href="https://evil.example"');
    expect(out.html).toContain("Hello https://evil.example,");
  });

  it("still links the signup link and the author's own addresses", () => {
    expect(out.html).toContain('<a href="https://cinespace.pro/signup?i=1"');
    expect(out.html).toContain('<a href="https://cinespace.pro/blog"');
  });

  it("escapes values", () => {
    const html = renderBroadcast("s", "Hi {{first_name}}", { ...values, first_name: "<b>x</b>" }, "https://x.test/u").html;
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});
