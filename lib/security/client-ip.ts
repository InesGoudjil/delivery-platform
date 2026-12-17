/**
 * The visitor's IP address, read from the request headers. Rate limits and device rows use it.
 *
 * On Vercel, `x-vercel-forwarded-for`, `x-real-ip` and `x-forwarded-for` all carry the client's
 * address. Vercel's own header is read first. Behind any other proxy, the first
 * `x-forwarded-for` entry is whatever the client sent.
 *
 * Edge-safe.
 */
export function clientIpFromHeaders(headers: Pick<Headers, "get">, fallback = "127.0.0.1"): string {
  const first = (name: string) => headers.get(name)?.split(",")[0]?.trim() || null;
  return first("x-vercel-forwarded-for") || first("x-real-ip") || first("x-forwarded-for") || fallback;
}

/**
 * The part of an IP address a rate limit counts: IPv4 as is, IPv6 as its /64 (one household or
 * hosting plan holds a whole /64, so counting full addresses lets one visitor rotate freely).
 * IPv4-mapped IPv6 (`::ffff:203.0.113.7`) counts as the IPv4 address. Anything else comes back as is.
 *
 * Edge-safe.
 */
export function rateLimitIpKey(ip: string): string {
  const value = ip.trim().toLowerCase().split("%")[0];
  if (!value.includes(":")) return ip;

  const dotted = value.match(/^(?:::|(?:0{1,4}:){5})ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) return dotted[1];

  let groups: string[];
  const halves = value.split("::");
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(":") : [];
  if (halves.length === 2) {
    const tail = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return ip;
    groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8 || !groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return ip;
  if (groups.slice(0, 5).every((group) => /^0+$/.test(group)) && groups[5] === "ffff") {
    const high = parseInt(groups[6], 16);
    const low = parseInt(groups[7], 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
