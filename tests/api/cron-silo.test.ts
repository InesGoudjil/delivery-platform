import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/cron/silo/route";
import * as serverModule from "@/core/server";
import { env } from "@/lib/env";

const SECRET = "s".repeat(40);
const saved = { isSiloEnabled: env.isSiloEnabled, CRON_SECRET: env.CRON_SECRET };
let services: any;
const call = (secret?: string) =>
  GET(new NextRequest("http://localhost/api/cron/silo", { headers: secret ? { authorization: `Bearer ${secret}` } : {} }));

beforeEach(() => {
  vi.restoreAllMocks();
  Object.assign(env, { isSiloEnabled: true, CRON_SECRET: SECRET });
  services = {
    silo: { run: vi.fn().mockResolvedValue({ steps: 1, failed: 0, deleted: 0 }), problems: vi.fn().mockResolvedValue([]),
      compare: vi.fn().mockResolvedValue(undefined), checkStatus: vi.fn().mockResolvedValue(null), checkTold: vi.fn().mockResolvedValue(undefined) },
    billing: { siloAlert: vi.fn().mockResolvedValue(true), siloCheckAlert: vi.fn().mockResolvedValue(true) },
    heartbeat: { started: vi.fn().mockResolvedValue(undefined), finished: vi.fn().mockResolvedValue(undefined) },
  };
  vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(services);
});
afterEach(() => void Object.assign(env, saved));

it.each([undefined, "", "wrong", SECRET.slice(1)])("refuses the secret %s", async (secret) => {
  expect((await call(secret)).status).toBe(401);
  expect(services.silo.run).not.toHaveBeenCalled();
});
it("refuses to run without a real secret", async () => {
  env.CRON_SECRET = "short";
  expect((await call("short")).status).toBe(503);
});
it("does nothing while The Silo is off", async () => {
  env.isSiloEnabled = false;
  expect(await (await call(SECRET)).json()).toEqual({ ok: true, off: true });
  expect(services.silo.run).not.toHaveBeenCalled();
});
it("runs, and records it", async () => {
  expect((await call(SECRET)).status).toBe(200);
  expect(services.heartbeat.finished).toHaveBeenCalledWith("silo", "ok", expect.anything(), null);
});
it("records a failed step, and runs even when the heartbeat can't be written", async () => {
  services.heartbeat.started.mockRejectedValue(new Error("down"));
  services.silo.run.mockResolvedValue({ steps: 1, failed: 1, deleted: 0 });
  await call(SECRET);
  expect(services.heartbeat.finished).toHaveBeenCalledWith("silo", "failed", expect.anything(), expect.any(String));
});
it("tells us about jobs that need a person, and stays red until they're gone", async () => {
  services.silo.problems.mockResolvedValue([{ job_id: "a" }, { job_id: "b" }]);
  services.billing.siloAlert.mockRejectedValueOnce(new Error("mail down"));
  expect(await (await call(SECRET)).json()).toMatchObject({ ok: false, problems: 2 });
  expect(services.billing.siloAlert).toHaveBeenCalledTimes(2);
  expect(services.heartbeat.finished).toHaveBeenCalledWith("silo", "failed", expect.anything(), "2 Silo job(s) need a look");
});
it("tells us once what differs from AWS, and stays red while it does", async () => {
  services.silo.checkStatus.mockResolvedValue({ open: 2, untold: 2, error: null, sample: [] });
  services.billing.siloCheckAlert.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("mail down"));
  await call(SECRET);
  await call(SECRET);
  expect(services.silo.checkTold).not.toHaveBeenCalled();
  await call(SECRET);
  expect(services.silo.checkTold).toHaveBeenCalledTimes(1);
  expect(services.heartbeat.finished).toHaveBeenLastCalledWith("silo", "failed", expect.anything(), "2 file(s) differ between AWS and the database");
  services.silo.checkStatus.mockResolvedValue({ open: 2, untold: 0, error: null, sample: [] });
  await call(SECRET);
  expect(services.billing.siloCheckAlert).toHaveBeenCalledTimes(3);
  services.silo.checkStatus.mockResolvedValue({ open: 0, untold: 0, error: "AccessDenied", sample: [] });
  expect(await (await call(SECRET)).json()).toMatchObject({ ok: false });
});
it("leaves the comparison to the next run after a long one", async () => {
  const time = vi.spyOn(Date, "now").mockReturnValue(0);
  services.silo.run.mockImplementation(async () => (time.mockReturnValue(250_000), { steps: 1, failed: 0, deleted: 0 }));
  await call(SECRET);
  expect(services.silo.compare).not.toHaveBeenCalled();
});
