import { createHash, createHmac } from "crypto";
import { createScopedLogger } from "@/lib/logger";
import { clientIpFromHeaders } from "@/lib/security/client-ip";
import { derivedKey } from "@/lib/security/derived-key";
import { getLimiterForPolicy } from "@/lib/upstash/assert-rate-limit";
import { parseDurationMs } from "@/lib/upstash/ratelimit";
import { RATELIMIT_POLICIES, type RatelimitPolicy } from "@/lib/upstash/ratelimit-policies";
import { isRedisConfigured } from "@/lib/upstash/redis";

/**
 * Rate limits for short links (/r/<code>, app/(public)/r/[code]/route.ts). A code is 10 random
 * characters, so guessing one is already hopeless. These limits keep guessers and floods off the
 * database, and make an attack visible.
 *
 * - Every request counts against the visitor (shortLinkRequest).
 * - A code that opens nothing is a miss. It counts for the visitor (shortLinkMiss: past the
 *   limit, they're turned away before any database query) and for the whole site
 *   (shortLinkMissGlobal: an error-level alert only, so nobody can lock real clients out).
 * - A visitor is an IPv4 address, or the IPv6 /64 network an address belongs to (one connection
 *   usually holds a whole /64), as a keyed hash: raw addresses never reach Upstash.
 * - When the limiter can't answer (Upstash down or slow), the visitor goes through and a warning
 *   is logged. Blocking would take every client link down, and the codes' length keeps guessing
 *   hopeless in the meantime.
 *
 * Nothing here logs a code or a visitor.
 */

const log = createScopedLogger({ module: "short-link-limits" });

const { shortLinkRequest, shortLinkMiss, shortLinkMissGlobal } = RATELIMIT_POLICIES;

/** How long one limiter call may take before the visitor is let through. */
const LIMITER_TIMEOUT_MS = 1500;
/** Each warning at most once a minute per server process, so an outage can't flood the logs. */
const WARNING_INTERVAL_MS = 60_000;
const SITE = "site";

const lastWrittenAt = new Map<string, number>();

function writeAtMostEvery(key: string, intervalMs: number, write: () => void): void {
  const now = Date.now();
  const last = lastWrittenAt.get(key);
  if (last !== undefined && now - last < intervalMs) return;
  lastWrittenAt.set(key, now);
  write();
}

/** Test hook: forget which warnings were written. */
export function resetShortLinkLimitWarnings(): void {
  lastWrittenAt.clear();
}

function limiterUnavailable(policy: RatelimitPolicy, reason: string): void {
  writeAtMostEvery(`unavailable:${policy.keyPrefix}`, WARNING_INTERVAL_MS, () =>
    log.warn({ policy: policy.keyPrefix, reason }, "Short-link rate limit unavailable: visitors are let through")
  );
}

const TIMED_OUT = Symbol("timed out");

/** One limiter call. Null when it failed or took too long: the visitor goes through. */
async function ask<T>(policy: RatelimitPolicy, call: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), LIMITER_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([call(), timeout]);
    if (result === TIMED_OUT) {
      limiterUnavailable(policy, "timeout");
      return null;
    }
    return result;
  } catch (err) {
    limiterUnavailable(policy, err instanceof Error ? err.message : String(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A short link that couldn't be looked up (the database is down, or the short-codes migration
 * isn't applied yet). Logged at most once a minute per server process, so neither can flood the
 * logs. Its message names the failing query, never the code.
 */
export function reportShortLinkLookupFailure(err: unknown): void {
  writeAtMostEvery("lookup-failed", WARNING_INTERVAL_MS, () =>
    log.error({ err }, "Short links couldn't be looked up: visitors are asked to try again")
  );
}

function secondsUntil(reset: number): number {
  return Math.max(1, Math.ceil((reset - Date.now()) / 1000));
}

function warnIfCountedPerInstance(): void {
  if (isRedisConfigured || process.env.NODE_ENV !== "production") return;
  writeAtMostEvery("in-memory", 60 * 60_000, () =>
    log.warn({}, "Upstash isn't configured, so short-link limits only count per server instance")
  );
}

export interface ShortLinkAdmission {
  allowed: boolean;
  /** For a visitor turned away: when to try again (Retry-After), in seconds. */
  retryAfterSeconds: number;
}

/**
 * Whether the visitor may look a code up now. Counts the request. A visitor past either limit
 * is turned away before any database query.
 */
export async function admitShortLinkVisitor(visitor: string): Promise<ShortLinkAdmission> {
  warnIfCountedPerInstance();
  const [request, missesLeft] = await Promise.all([
    ask(shortLinkRequest, () => getLimiterForPolicy(shortLinkRequest).limit(visitor)),
    ask(shortLinkMiss, () => getLimiterForPolicy(shortLinkMiss).getRemaining(visitor)),
  ]);
  // Upstash lets a request through when Redis is slow, and says so.
  if (request?.reason === "timeout") limiterUnavailable(shortLinkRequest, "timeout");
  if (request && !request.success) return { allowed: false, retryAfterSeconds: secondsUntil(request.reset) };
  if (missesLeft && missesLeft.remaining <= 0) {
    return { allowed: false, retryAfterSeconds: secondsUntil(missesLeft.reset) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Counts a code that opened nothing: for the visitor, and for the whole site (an alert). */
export async function recordShortLinkMiss(visitor: string): Promise<void> {
  const [, site] = await Promise.all([
    ask(shortLinkMiss, () => getLimiterForPolicy(shortLinkMiss).limit(visitor)),
    ask(shortLinkMissGlobal, () => getLimiterForPolicy(shortLinkMissGlobal).limit(SITE)),
  ]);
  if (site && !site.success) {
    writeAtMostEvery("guessing", parseDurationMs(shortLinkMissGlobal.window), () =>
      log.error(
        { policy: shortLinkMissGlobal.keyPrefix, misses: shortLinkMissGlobal.attempts, window: shortLinkMissGlobal.window },
        "Many short-link codes opened nothing across the site: someone may be guessing codes"
      )
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Who the visitor is, as far as the limits need
// ---------------------------------------------------------------------------------------------

function parseIpv4(value: string): string | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) ? octets.join(".") : null;
}

/** The address's eight groups, four hex digits each, or null when it isn't IPv6. */
function parseIpv6(value: string): string[] | null {
  let address = value.replace(/^\[|\]$/g, "");
  const zone = address.indexOf("%");
  if (zone >= 0) address = address.slice(0, zone);
  if (!address.includes(":")) return null;

  // An IPv4 tail (::ffff:192.0.2.1) is the last two groups.
  const tail = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (tail) {
    const v4 = parseIpv4(tail[2]);
    if (!v4) return null;
    const [a, b, c, d] = v4.split(".").map(Number);
    address = `${tail[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const halves = address.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...rest];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.map((group) => group.toLowerCase().padStart(4, "0"));
}

/** What a rate limit counts: an IPv4 address, or the /64 network of an IPv6 address. */
export function rateLimitNetwork(ip: string): string {
  const value = ip.trim();
  const v4 = parseIpv4(value);
  if (v4) return `v4:${v4}`;
  const v6 = parseIpv6(value);
  if (v6) {
    // IPv4-mapped (::ffff:a.b.c.d): the IPv4 address inside.
    if (v6.slice(0, 5).every((group) => group === "0000") && v6[5] === "ffff") {
      const high = parseInt(v6[6], 16);
      const low = parseInt(v6[7], 16);
      return `v4:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
    }
    return `v6:${v6.slice(0, 4).join(":")}::/64`;
  }
  return `other:${value.toLowerCase()}`;
}

/** The visitor's rate-limit key: a keyed hash of their network. */
export function shortLinkVisitorKey(headers: Pick<Headers, "get">): string {
  const network = rateLimitNetwork(clientIpFromHeaders(headers));
  try {
    return createHmac("sha256", derivedKey("cut:short-link-visitor:v1")).update(network).digest("base64url").slice(0, 24);
  } catch {
    // No secret to key the hash with (development): a plain hash still keeps the address out.
    return createHash("sha256").update(`cut:short-link-visitor:${network}`).digest("base64url").slice(0, 24);
  }
}
