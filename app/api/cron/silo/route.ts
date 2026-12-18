import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getServerAdminServices } from "@/core/server";
import { HEARTBEAT_JOBS } from "@/core/repositories/system-heartbeat.repository";
import { env } from "@/lib/env";
import { createScopedLogger } from "@/lib/logger";
import { withApiContext, flushObservability } from "@/lib/observability/request-context";

/**
 * The Silo's worker, run every minute by a scheduler with "Authorization: Bearer <CRON_SECRET>".
 * A run starts new steps for two minutes and finishes the ones it's on. A step moves one big file or a
 * batch of small ones, so the largest file (5 GB) must fit in maxDuration (docs/silo-operations.md).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const log = createScopedLogger({ route: "api/cron/silo" });

function authorized(req: NextRequest): boolean {
  const presented = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  const hash = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(hash(presented), hash(env.CRON_SECRET.trim()));
}

async function run(req: NextRequest) {
  return withApiContext(
    req,
    { name: "CRON /api/cron/silo", op: "cron.silo", route: "api/cron/silo" },
    async () => {
      if (env.CRON_SECRET.trim().length < 32) {
        return NextResponse.json({ error: "Scheduled jobs aren't configured (CRON_SECRET)." }, { status: 503 });
      }
      if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      if (!env.isSiloEnabled) return NextResponse.json({ ok: true, off: true });

      const services = await getServerAdminServices();
      const beat = (record: Promise<void>) => record.catch((err) => log.warn({ err }, "Couldn't record the scheduler heartbeat"));
      await beat(services.heartbeat.started(HEARTBEAT_JOBS.silo));
      try {
    const started = Date.now();
    const result = await services.silo.run();
    // Jobs that need a person are told once each, and keep this job's heartbeat red.
    const problems = await services.silo.problems();
    for (const problem of problems) {
      await services.billing.siloAlert(problem).catch((err) => log.error({ err, problem }, "A Silo alert couldn't be sent"));
    }
    // A run that took long leaves the comparison with AWS to the next one.
    if (Date.now() - started < 200_000) await services.silo.compare();
    const check = await services.silo.checkStatus();
    if (check && check.untold > 0 && (await services.billing.siloCheckAlert(check).catch((err) => (log.error({ err }, "The Silo check's alert couldn't be sent"), false)))) {
      await services.silo.checkTold();
    }
    const needed = problems.length > 0 ? `${problems.length} Silo job(s) need a look` : null;
    const wrong = check?.error
      ? "The comparison with AWS failed; see the server logs."
      : check?.open
        ? `${check.open} file(s) differ between AWS and the database`
        : null;
    const ok = result.failed === 0 && !needed && !wrong;
    await beat(services.heartbeat.finished(HEARTBEAT_JOBS.silo, ok ? "ok" : "failed", result, ok ? null : ([needed, wrong].filter(Boolean).join(". ") || "A step failed; see the server logs.")));
    return NextResponse.json({ ok, ...result, problems: problems.length });
      } catch (err) {
        log.error({ err }, "The Silo's run failed");
        await beat(services.heartbeat.finished(HEARTBEAT_JOBS.silo, "failed", null, "The run failed; see the server logs."));
        return NextResponse.json({ error: "The run failed." }, { status: 500 });
      } finally {
        await flushObservability();
      }
    }
  );
}

export const GET = run;
export const POST = run;
