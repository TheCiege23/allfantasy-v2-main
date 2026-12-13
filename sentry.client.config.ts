/**
 * Sentry client-side SDK initialization (Next.js App Router).
 * Loaded automatically by @sentry/nextjs when withSentryConfig wraps next.config.js — and, in
 * @sentry/nextjs 10, it is the ONLY `sentry.*.config.ts` file the SDK injects. The server is set
 * up by `initSentryServer()` via `instrumentation.ts`, not by a config file.
 *
 * This is the ONLY client init. `initSentryClient()` was removed on 2026-11-14: it loaded
 * `@sentry/nextjs` through a bare-specifier dynamic `import()` built with `new Function`, which a
 * browser cannot resolve (so it never initialised anything) and which the CSP now refuses as eval.
 * The init now lives in `lib/observability/sentryClientInit.ts`, reached by a plain `import()` the
 * bundler resolves at build time into its own chunk: no bare specifier, no eval.
 *
 * Sampling, span attributes and the resource-span filter live in
 * `lib/observability/clientTelemetry.ts`, with the reasoning and the measurements behind them.
 *
 * 2026-12-12: the SDK now starts after the page loads (lib/observability/sentryClientStart.ts),
 * so this file must stay tiny: it is in every page's entry chunk. Do not import `@sentry/nextjs` here;
 * a static import puts the whole SDK back in front of the first paint.
 */
import { startSentryClientWhenIdle } from '@/lib/observability/sentryClientStart'

/*
 * ⚠ FAIL OPEN. A throw here would be every page's JavaScript failing, and no CI build exercises this
 * file: withSentryConfig only wraps the build when a DSN is present, which is production alone.
 */
try {
  if (typeof window !== 'undefined') startSentryClientWhenIdle()
} catch (error) {
  console.error('[Sentry] client start failed; tracing and error reporting are off for this page load', error)
}
