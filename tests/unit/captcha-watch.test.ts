import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCaptchaWatch } from "@/lib/security/captcha-watch";

/** A bot check that never answers must be reported, or the form's button stays disabled for good. */

describe("createCaptchaWatch", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("reports a check that never answers, once", () => {
    const onFail = vi.fn();
    createCaptchaWatch(onFail, 10_000).start();
    vi.advanceTimersByTime(9_999);
    expect(onFail).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(onFail).toHaveBeenCalledExactlyOnceWith("timeout");
  });

  it("reports Cloudflare's error code straight away, and not again as a timeout", () => {
    const onFail = vi.fn();
    const watch = createCaptchaWatch(onFail, 10_000);
    watch.start();
    watch.fail("110200");
    vi.advanceTimersByTime(60_000);
    expect(onFail).toHaveBeenCalledExactlyOnceWith("110200");
  });

  it("stays quiet once a token arrives or the widget goes away", () => {
    const onFail = vi.fn();
    const watch = createCaptchaWatch(onFail, 10_000);
    watch.start();
    watch.stop();
    vi.advanceTimersByTime(60_000);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("starts the wait again on a new check", () => {
    const onFail = vi.fn();
    const watch = createCaptchaWatch(onFail, 10_000);
    watch.start();
    vi.advanceTimersByTime(8_000);
    watch.start();
    vi.advanceTimersByTime(8_000);
    expect(onFail).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(onFail).toHaveBeenCalledOnce();
  });
});
