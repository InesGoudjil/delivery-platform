import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getServerAdminServices } from "@/core/server";
import { parseSiloArchiveKey } from "@/core/services/silo.service";
import { env } from "@/lib/env";
import { createScopedLogger } from "@/lib/logger";

const log = createScopedLogger({ route: "api/silo/restore-webhook" });

const MIN_SECRET_LENGTH = 32;
const PLACEHOLDER_SECRET = "your-silo-webhook-secret";
/** Upper bound on objects per call; AWS sends one event per object. */
const MAX_OBJECTS_PER_EVENT = 25;

/** SILO_WEBHOOK_SECRET, or null while it is unset, the .env.example placeholder, or too short to be safe. */
function configuredSecret(): string | null {
  const secret = env.SILO_WEBHOOK_SECRET.trim();
  if (secret.length < MIN_SECRET_LENGTH || secret === PLACEHOLDER_SECRET) return null;
  return secret;
}

/**
 * The secret presented in a header: "Authorization: Bearer <secret>", "X-Silo-Secret: <secret>",
 * or HTTP Basic auth with the secret as the password (AWS SNS sends the credentials of an
 * https://user:secret@host/... subscription URL that way). Never read from the query string.
 */
function presentedSecret(req: NextRequest): string | null {
  const authorization = req.headers.get("authorization")?.trim();
  if (authorization) {
    const bearer = authorization.match(/^Bearer\s+(.+)$/i);
    if (bearer) return bearer[1].trim();

    const basic = authorization.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
    if (basic) {
      const decoded = Buffer.from(basic[1], "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      return separator >= 0 ? decoded.slice(separator + 1) : null;
    }
  }
  return req.headers.get("x-silo-secret")?.trim() || null;
}

/** Constant-time comparison; hashing first makes it independent of the inputs' lengths. */
function secretsMatch(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function decodeS3Key(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    // S3 event keys are URL-encoded, with "+" for spaces.
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

/**
 * Keys of the archive objects in an S3 "ObjectRestore:Completed"
 * notification (direct or through SNS) or an EventBridge "Object Restore Completed" event.
 * Only keys under The Silo's own prefix, in the configured archive bucket, count.
 */
function restoreTargets(payload: any): string[] {
  const targets = new Set<string>();
  const add = (bucket: unknown, rawKey: unknown) => {
    if (typeof bucket === "string" && bucket && bucket !== env.AWS_S3_SILO_BUCKET) return;
    const parsed = parseSiloArchiveKey(decodeS3Key(rawKey));
    if (parsed) targets.add(parsed.key);
  };

  if (Array.isArray(payload?.Records)) {
    for (const record of payload.Records) {
      if (typeof record?.eventName === "string" && !record.eventName.startsWith("ObjectRestore:Completed")) {
        continue;
      }
      add(record?.s3?.bucket?.name, record?.s3?.object?.key);
    }
  }

  if (payload?.["detail-type"] === "Object Restore Completed") {
    add(payload.detail?.bucket?.name, payload.detail?.object?.key);
  }

  return Array.from(targets);
}

export async function POST(req: NextRequest) {
  // The Silo kill switch: while it is off, this endpoint does not exist.
  if (!env.isSiloEnabled) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const secret = configuredSecret();
  if (!secret) {
    log.error("SILO_WEBHOOK_SECRET is missing or too weak; refusing Silo restore events");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  }

  const presented = presentedSecret(req);
  if (!presented || !secretsMatch(presented, secret)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": 'Basic realm="silo-restore-webhook"' } }
    );
  }

  try {
    const rawBody = await req.text();
    let body: any;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    // Handle AWS SNS Subscription Confirmation with strict SSRF mitigation
    if (body?.Type === "SubscriptionConfirmation" && body.SubscribeURL) {
      try {
        const parsedUrl = new URL(body.SubscribeURL);

        // Strict protocol check: HTTPS only
        if (parsedUrl.protocol !== "https:") {
          log.error({ subscribeUrl: body.SubscribeURL }, "SSRF attempt blocked: non-https SubscribeURL");
          return NextResponse.json({ error: "Invalid SubscribeURL protocol" }, { status: 400 });
        }

        // Strict hostname validation: strictly match AWS SNS domain pattern
        const isAwsSns = /^sns\.[a-z0-9-]+\.amazonaws\.com$/i.test(parsedUrl.hostname);
        if (!isAwsSns) {
          log.error({ hostname: parsedUrl.hostname }, "SSRF attempt blocked: untrusted hostname");
          return NextResponse.json({ error: "Untrusted SubscribeURL host" }, { status: 400 });
        }

        log.info({ href: parsedUrl.href }, "Confirming AWS SNS Subscription");
        await fetch(parsedUrl.href);
        return NextResponse.json({ success: true, message: "Subscription confirmed" });
      } catch (subErr: unknown) {
        log.error({ err: subErr }, "Failed to confirm SNS subscription");
        return NextResponse.json({ error: "Subscription confirmation failed" }, { status: 500 });
      }
    }

    // Unwrap SNS Notification payload if wrapped
    let eventPayload = body;
    if (body?.Type === "Notification" && typeof body.Message === "string") {
      try {
        eventPayload = JSON.parse(body.Message);
      } catch {
        eventPayload = null;
      }
    }

    // Delivery ids come only from archive object keys in the event, never from a free-form
    // field, and each one is re-checked against the database before anything runs.
    const targets = restoreTargets(eventPayload);
    if (targets.length === 0) {
      return NextResponse.json({
        success: true,
        message: "No Silo archive objects matched in the restore event payload.",
      });
    }
    if (targets.length > MAX_OBJECTS_PER_EVENT) {
      log.warn({ count: targets.length }, "Silo restore event names more objects than one call handles");
    }

    // The event is only a hint: the next run asks Glacier itself. Answering at once keeps SNS and
    // EventBridge from sending it again.
    const services = await getServerAdminServices();
    let woken = 0;
    for (const target of targets.slice(0, MAX_OBJECTS_PER_EVENT)) {
      if (await services.silo.wake(target)) woken += 1;
    }
    return NextResponse.json({ success: true, woken });
  } catch (err: unknown) {
    log.error({ err }, "Unexpected error handling restore event");
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
