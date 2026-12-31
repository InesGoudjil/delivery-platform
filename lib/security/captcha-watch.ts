/**
 * Notices a Turnstile check that fails or never answers (components/security/turnstile-widget.tsx).
 * Without it, a blocked or stalled check leaves the form's button disabled with no explanation.
 */

/** How long a check may run without a token or a visible challenge. */
export const CAPTCHA_WAIT_MS = 10_000;

export interface CaptchaWatch {
  /** A check started: begins the wait again. */
  start(): void;
  /** A token arrived, the person is solving a challenge, or the widget is gone. */
  stop(): void;
  /** The check reported an error itself. */
  fail(reason: string): void;
}

export function createCaptchaWatch(onFail: (reason: string) => void, waitMs = CAPTCHA_WAIT_MS): CaptchaWatch {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const fail = (reason: string) => {
    stop();
    onFail(reason);
  };
  return {
    start() {
      stop();
      timer = setTimeout(() => fail("timeout"), waitMs);
    },
    stop,
    fail,
  };
}
