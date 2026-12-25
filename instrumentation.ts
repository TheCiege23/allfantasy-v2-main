/**
 * PROMPT 151 — Startup: log provider config status (safe, no secrets).
 * Runs when Next.js server boots.
 *
 * Next 15 always calls this (instrumentation left `experimental`). Under 14 it was
 * gated in next.config.js to production, or dev with AF_ENABLE_DEV_INSTRUMENTATION=1;
 * that gate now lives here so dev behaves exactly as before.
 */

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production" && process.env.AF_ENABLE_DEV_INSTRUMENTATION !== "1") return;
  if (
    process.env.DISABLE_INSTRUMENTATION_DURING_BUILD === "1" &&
    process.env.NODE_ENV === "production"
  ) {
    return;
  }

  // ── Required env validation (runs before any request is served) ────────────
  // Throws in production when DATABASE_URL / NEXTAUTH_SECRET / NEXTAUTH_URL are
  // missing or invalid.  In dev/test it only logs — never blocks startup.
  try {
    const { assertProductionEnv } = await import("./lib/env/validateProductionEnv");
    assertProductionEnv();
  } catch (err) {
    if (process.env.NODE_ENV === "production") {
      // Re-throw so the Next.js process exits with a clear diagnostic message
      // rather than silently serving requests with a broken configuration.
      throw err;
    }
    // Non-fatal in development — local env may legitimately omit prod vars.
    console.error(
      "[EnvValidation] Startup validation failed (non-fatal in dev):",
      err instanceof Error ? err.message : err
    );
  }

  try {
    const { logProviderStatus, logProviderStartupValidation } = await import("./lib/provider-config");
    logProviderStatus();
    logProviderStartupValidation();
  } catch {
    // Non-fatal; do not block startup
  }
  /*
   * ⚠ THIS CATCH USED TO BE EMPTY, AND AN EMPTY CATCH AROUND YOUR ERROR
   * REPORTER IS THE ONE PLACE IT COSTS MOST. If wiring up error reporting
   * fails silently, every later failure is invisible too — you lose the
   * incident AND the ability to see that you lost it. On 2026-09-02 a
   * production 500 on /admin had no Sentry issue at all, and the newest
   * server-side error in the project was 14 days old.
   *
   * Still non-fatal — observability must not take down the server — but it now
   * says so. Note this catch only sees a synchronous throw from the import or
   * the call; the interesting failures (no DSN, module missing, init throwing
   * inside a detached async IIFE) are reported by initSentryServer itself.
   */
  try {
    const { initSentryServer } = await import("./lib/error-tracking");
    initSentryServer();
  } catch (err) {
    console.error(
      "[Sentry] server error reporting NOT active — initialisation failed at startup:",
      err instanceof Error ? err.message : err
    );
  }
  // Memory breakdown every 5 min (`[mem]` in the deploy logs) — separates a JS heap leak
  // from native/allocator growth, which Railway's RSS graph cannot. See lib/observability/memoryLog.ts.
  try {
    const { startMemoryLog } = await import("./lib/observability/memoryLog");
    await startMemoryLog();
  } catch {
    // Non-fatal; observability must not block startup.
  }
  // How busy the thread is each minute, and which code was running when it froze (`[loop]` and
  // `[loop-profile]` in the deploy logs). See lib/observability/freezeRecorder.ts.
  try {
    const { startFreezeRecorder } = await import("./lib/observability/freezeRecorder");
    startFreezeRecorder();
  } catch {
    // Non-fatal; observability must not block startup.
  }

  // NOTE: a Decision OS parity telemetry sink was registered here and has been REMOVED.
  // It never took effect. Next.js bundles instrumentation.ts separately from route handlers,
  // so the module-level sink in core/telemetry.ts was set on THIS bundle's copy while routes
  // imported a different instance; module state does not cross bundles. Verified in
  // production: [ProviderConfig] proves register() runs on every cold start, yet the cron
  // route still took emitDecisionTelemetry's console.log fallback, which only happens when
  // sink is null.
  //
  // It was also harmful: emitDecisionTelemetry is `if (sink) sink(p) else console.log(p)`, so a
  // sink handling only parity silently deleted decision.issued / adopted / resolved /
  // live_enrichment from the production log drain.
  //
  // Parity is now persisted directly from core/parity/telemetry.ts, in the same module graph
  // as the emitters, with no registration to lose.

  // Do not import BullMQ workers here — webpack bundles instrumentation.ts and would pull
  // bullmq/ioredis (Node-only: path, child_process, …) into the build and fail.
  // Run workers via `scripts/start-worker.ts` or a dedicated Node process:
  //   START_INTEGRITY_WORKER_WITH_NEXT / START_AUTOCOACH_STATUS_WORKER_WITH_NEXT
  // are honored only when the worker entrypoint is used, not from Next instrumentation.
}
