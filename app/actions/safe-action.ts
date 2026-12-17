import { z } from "zod";
import { IN_SILO_MESSAGE } from "@/core/entities/delivery";
import { headers } from "next/headers";
import * as Sentry from "@sentry/nextjs";
import { formatZodError, safeValidate } from "@/lib/validations";
import { createScopedLogger, runWithLogContext, type LogContext } from "@/lib/logger";
import { getPlatformAdminServices, type PlatformAdminContext } from "@/core/admin/context";
import type { AdminAuditChanges } from "@/core/admin/types";
import { checkRateLimit, getClientIp } from "@/lib/upstash/assert-rate-limit";
import { RATELIMIT_POLICIES } from "@/lib/upstash/ratelimit-policies";
import {
  requireUser,
  requireWorkspaceMember,
  requireDeliveryAccess,
  type AuthContext,
  type WorkspaceAuthContext,
  type DeliveryAuthContext,
  type WorkspaceRoleLevel,
} from "@/core/security/guards";

const defaultLog = createScopedLogger({ actionGroup: "safe-action" });

async function readRequestId(): Promise<string | undefined> {
  try {
    return (await headers()).get("x-request-id") ?? undefined;
  } catch {
    return undefined;
  }
}

async function runActionWithContext<T>(
  actionName: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const requestId = await readRequestId();
  const baseContext: LogContext = {
    ...(requestId ? { requestId } : {}),
    ...(actionName ? { action: actionName } : {}),
  };

  return Sentry.startSpan(
    {
      name: actionName ? `action:${actionName}` : "server-action",
      op: "function.nextjs.action",
      attributes: {
        ...(actionName ? { "action.name": actionName } : {}),
        ...(requestId ? { "request.id": requestId } : {}),
      },
    },
    (span) => {
      const spanCtx = span?.spanContext();
      const ctx: LogContext = spanCtx
        ? { ...baseContext, traceId: spanCtx.traceId, spanId: spanCtx.spanId }
        : baseContext;
      return runWithLogContext(ctx, fn);
    }
  );
}

/** Errors the database raises by name, in words. */
function plainMessage(message: string): string {
  return message.includes("delivery_in_silo") ? IN_SILO_MESSAGE : message;
}

/**
 * Normalizes any thrown error into a clean user-facing string.
 */
export function normalizeActionError(
  error: unknown,
  fallback = "An unexpected error occurred. Please try again."
): string {
  if (error instanceof Error) {
    return plainMessage(error.message);
  }
  if (typeof error === "string") {
    return plainMessage(error);
  }
  return fallback;
}

/**
 * Base action wrapper: validates input schema, catches errors, and logs them.
 */
export function createSafeAction<TInput, TOutput>(
  schema: z.ZodType<TInput>,
  handler: (input: TInput) => Promise<TOutput>,
  options?: { actionName?: string }
) {
  return async (rawInput: unknown): Promise<TOutput | { success: false; error: string }> =>
    runActionWithContext(options?.actionName, async () => {
      try {
        const validation = safeValidate(schema, rawInput);
        if (!validation.success) {
          return { success: false, error: validation.error } as any;
        }
        return await handler(validation.data);
      } catch (err: unknown) {
        const errorMsg = normalizeActionError(err);
        defaultLog.error({ err, actionName: options?.actionName }, `Action execution failed: ${errorMsg}`);
        return { success: false, error: errorMsg } as any;
      }
    });
}

/**
 * Authenticated user action: ensures caller is logged in, validates input schema.
 */
export function createAuthUserAction<TInput, TOutput>(
  schema: z.ZodType<TInput>,
  handler: (input: TInput, ctx: AuthContext) => Promise<TOutput>,
  options?: { actionName?: string }
) {
  return async (rawInput: unknown): Promise<TOutput | { success: false; error: string }> =>
    runActionWithContext(options?.actionName, async () => {
      try {
        const ctx = await requireUser();
        const validation = safeValidate(schema, rawInput);
        if (!validation.success) {
          return { success: false, error: validation.error } as any;
        }
        return await runWithLogContext({ userId: ctx.user.id }, () => handler(validation.data, ctx));
      } catch (err: unknown) {
        const errorMsg = normalizeActionError(err);
        defaultLog.error({ err, actionName: options?.actionName }, `Auth action failed: ${errorMsg}`);
        return { success: false, error: errorMsg } as any;
      }
    });
}

/**
 * Authenticated workspace action: ensures user is member of workspace with required role.
 */
export function createAuthWorkspaceAction<TInput, TOutput>(
  schema: z.ZodType<TInput>,
  getWorkspaceId: (input: TInput) => string,
  handler: (input: TInput, ctx: WorkspaceAuthContext) => Promise<TOutput>,
  options?: { minRole?: WorkspaceRoleLevel; actionName?: string }
) {
  return async (rawInput: unknown): Promise<TOutput | { success: false; error: string }> =>
    runActionWithContext(options?.actionName, async () => {
      try {
        const validation = safeValidate(schema, rawInput);
        if (!validation.success) {
          return { success: false, error: validation.error } as any;
        }
        const workspaceId = getWorkspaceId(validation.data);
        if (!workspaceId) {
          return { success: false, error: "Workspace ID is required." } as any;
        }
        const ctx = await requireWorkspaceMember(workspaceId, options?.minRole || "editor");
        return await runWithLogContext({ userId: ctx.user.id, workspaceId }, () =>
          handler(validation.data, ctx)
        );
      } catch (err: unknown) {
        const errorMsg = normalizeActionError(err);
        defaultLog.error({ err, actionName: options?.actionName }, `Workspace action failed: ${errorMsg}`);
        return { success: false, error: errorMsg } as any;
      }
    });
}

/**
 * Authenticated delivery action: ensures user has access to delivery with required role.
 */
export function createAuthDeliveryAction<TInput, TOutput>(
  schema: z.ZodType<TInput>,
  getDeliveryId: (input: TInput) => string,
  handler: (input: TInput, ctx: DeliveryAuthContext) => Promise<TOutput>,
  options?: { minRole?: WorkspaceRoleLevel; actionName?: string }
) {
  return async (rawInput: unknown): Promise<TOutput | { success: false; error: string }> =>
    runActionWithContext(options?.actionName, async () => {
      try {
        const validation = safeValidate(schema, rawInput);
        if (!validation.success) {
          return { success: false, error: validation.error } as any;
        }
        const deliveryId = getDeliveryId(validation.data);
        if (!deliveryId) {
          return { success: false, error: "Delivery ID is required." } as any;
        }
        const ctx = await requireDeliveryAccess(deliveryId, options?.minRole || "editor");
        return await runWithLogContext(
          { userId: ctx.user.id, workspaceId: ctx.workspace.id },
          () => handler(validation.data, ctx)
        );
      } catch (err: unknown) {
        const errorMsg = normalizeActionError(err);
        defaultLog.error({ err, actionName: options?.actionName }, `Delivery action failed: ${errorMsg}`);
        return { success: false, error: errorMsg } as any;
      }
    });
}

// ---------------------------------------------------------------------------
// Platform-admin actions
// ---------------------------------------------------------------------------

/** Why an admin made a change. Required for every admin write and kept in the audit log. */
export const adminReasonSchema = z
  .string({ error: "Say briefly why you're making this change." })
  .trim()
  .min(5, "Say briefly why you're making this change (at least 5 characters).")
  .max(500, "Keep the reason under 500 characters.");

export interface AdminActionTarget {
  type: string;
  id?: string | null;
  label?: string | null;
}

export interface AdminActionContext extends PlatformAdminContext {
  /** What the action changed, stored as the audit event's before and after. */
  recordChanges(changes: AdminAuditChanges): void;
  /** A readable name for the target once the handler has looked it up, e.g. a brand name. */
  setTargetLabel(label: string | null | undefined): void;
  /** The target's id once the handler knows it, e.g. a record the action created. */
  setTargetId(id: string | null | undefined): void;
}

/** `error` is on both branches so callers can read it without strict null checks narrowing the union. */
export type AdminActionResult<TOutput> =
  | ({ success: true; error?: undefined } & TOutput)
  | { success: false; error: string };

const adminLog = createScopedLogger({ actionGroup: "platform-admin" });

async function requestMetadata(): Promise<{ requestId: string | null; ipAddress: string | null; userAgent: string | null }> {
  try {
    const headerList = await headers();
    return {
      requestId: headerList.get("x-request-id"),
      ipAddress: await getClientIp(),
      userAgent: headerList.get("user-agent")?.slice(0, 500) ?? null,
    };
  } catch {
    return { requestId: null, ipAddress: null, userAgent: null };
  }
}

/**
 * Platform-admin action. In order, it:
 *   1. checks the caller is a platform admin with a two-factor session (getPlatformAdminServices);
 *   2. validates the input, which must include a `reason`;
 *   3. applies the adminWrite rate limit, per admin;
 *   4. runs the handler on service-role services;
 *   5. writes an audit event (public.admin_audit_events), for failures too.
 * The handler gets the admin context plus recordChanges() and setTargetLabel() for the audit event.
 */
export function createPlatformAdminAction<TSchema extends z.ZodObject, TOutput extends object>(
  config: {
    /** Dotted audit name, e.g. "workspace.change_plan". */
    action: string;
    schema: TSchema;
    target: (input: z.infer<TSchema>) => AdminActionTarget;
  },
  handler: (input: z.infer<TSchema> & { reason: string }, ctx: AdminActionContext) => Promise<TOutput>
) {
  const schema = config.schema.extend({ reason: adminReasonSchema }) as unknown as z.ZodType<
    z.infer<TSchema> & { reason: string }
  >;

  return async (rawInput: unknown): Promise<AdminActionResult<TOutput>> => {
    let admin: PlatformAdminContext;
    try {
      admin = await getPlatformAdminServices();
    } catch (err: unknown) {
      return { success: false, error: normalizeActionError(err) };
    }

    const validation = safeValidate(schema, rawInput);
    if (!validation.success) {
      return { success: false, error: validation.error };
    }
    const input = validation.data;

    try {
      const limit = await checkRateLimit({ policy: RATELIMIT_POLICIES.adminWrite, identifier: admin.user.id });
      if (!limit.success) {
        return { success: false, error: limit.error || "Too many admin changes. Please try again shortly." };
      }
    } catch (err: unknown) {
      adminLog.warn({ err, action: config.action }, "Admin rate limiter unavailable; letting the request through");
    }

    const target = config.target(input);
    let targetId = target.id ?? null;
    let targetLabel = target.label ?? null;
    let changes: AdminAuditChanges | null = null;
    const metadata = await requestMetadata();

    const recordAudit = async (outcome: "succeeded" | "failed", errorMessage?: string) => {
      const event = {
        actorId: admin.user.id,
        actorEmail: admin.user.email ?? null,
        action: config.action,
        targetType: target.type,
        targetId,
        targetLabel,
        reason: input.reason,
        outcome,
        errorMessage: errorMessage ?? null,
        changes,
        ...metadata,
      };
      try {
        await admin.audit.record(event);
      } catch (err: unknown) {
        // The change itself has already happened (or failed); keep the event in the logs at least.
        adminLog.error({ err, auditEvent: event }, "Couldn't write the admin audit event");
      }
    };

    try {
      const output = await handler(input, {
        ...admin,
        recordChanges: (recorded) => {
          changes = recorded;
        },
        setTargetLabel: (label) => {
          targetLabel = label ?? targetLabel;
        },
        setTargetId: (id) => {
          targetId = id ?? targetId;
        },
      });
      await recordAudit("succeeded");
      return { success: true, ...output };
    } catch (err: unknown) {
      const errorMsg = normalizeActionError(err);
      adminLog.error({ err, action: config.action, targetId }, `Admin action failed: ${errorMsg}`);
      await recordAudit("failed", errorMsg);
      return { success: false, error: errorMsg };
    }
  };
}
