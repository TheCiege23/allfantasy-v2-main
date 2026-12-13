/**
 * The browser Sentry init. Only ever reached through a dynamic import from `sentryClientStart.ts`,
 * so `@sentry/nextjs` lives in a chunk of its own instead of the code every page runs before
 * it can draw (see that file for why and the measurement).
 *
 * Sampling, span attributes and the resource-span filter live in `clientTelemetry.ts`, with the
 * reasoning and the measurements behind them.
 */
import * as Sentry from '@sentry/nextjs'

import { CLIENT_IGNORED_RESOURCE_OPS, beforeStartClientSpan, clientTracesSampler } from './clientTelemetry'
import { enrichAndScrubEvent } from './eventProcessing'
import { scrubBreadcrumb, scrubSpanJson } from './redaction'

export type SentryBrowser = typeof Sentry

export function initSentryClient(dsn: string): SentryBrowser {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,

    // Per-surface page-load/navigation rates (/core traced far more than marketing pages).
    tracesSampler: clientTracesSampler,

    integrations: [
      // Started after the page loads, it still reports this page load: the span is backdated to the
      // navigation start, and LCP, CLS, FCP and TTFB are read from buffered performance entries.
      Sentry.browserTracingIntegration({
        // One span per fetched file was most of what the browser sent; web vitals are unaffected.
        ignoreResourceSpans: CLIENT_IGNORED_RESOURCE_OPS,
        // Screen, device class and network type, stamped when the span starts.
        beforeStartSpan: beforeStartClientSpan,
      }),
    ],

    // Same classify-then-scrub pass as the server: tokens in URLs (reset links, OAuth callbacks,
    // invite codes) never leave the browser.
    beforeSend: enrichAndScrubEvent,
    beforeSendTransaction: enrichAndScrubEvent,
    beforeSendSpan: scrubSpanJson,
    beforeBreadcrumb: scrubBreadcrumb,

    // 100 % of sessions that already have an error get a replay recorded.
    replaysOnErrorSampleRate: 1.0,
    // 1 % of all sessions get a replay (baseline).
    replaysSessionSampleRate: 0.01,

    // Don't flood the console in development.
    debug: false,
  })
  return Sentry
}
