/**
 * True only while serving traffic in production — false in development, tests,
 * and during `next build` (where CI builds with placeholder env vars).
 */
export function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  );
}
