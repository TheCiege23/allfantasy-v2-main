/**
 * lib/observability/reportBoundaryError.ts — the crash screens used to log only to the viewer's own
 * browser console, so a crash left no record (owner report, 2026-11-28).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ sentry: vi.fn(), posthog: vi.fn() }))
// Sentry now starts after page load; a crash starts it through loadSentryClient and waits for it.
vi.mock('@/lib/observability/sentryClientStart', () => ({ loadSentryClient: () => Promise.resolve({ captureException: h.sentry }) }))
vi.mock('posthog-js', () => ({ default: { captureException: h.posthog } }))

import { reportBoundaryError } from '@/lib/observability/reportBoundaryError'

beforeEach(() => vi.clearAllMocks())

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('reportBoundaryError', () => {
  it('sends a crash to Sentry and PostHog with its boundary and digest', async () => {
    const err = Object.assign(new Error('boom'), { digest: 'abc123' })
    reportBoundaryError(err, 'global')
    await flush()
    expect(h.sentry).toHaveBeenCalledWith(err, { tags: { 'af.boundary': 'global' }, contexts: { react: { digest: 'abc123' } } })
    expect(h.posthog).toHaveBeenCalledWith(err, { digest: 'abc123', 'af.boundary': 'global' })
  })

  it('does not report a redirect or notFound, which are not crashes', async () => {
    reportBoundaryError(Object.assign(new Error('r'), { digest: 'NEXT_REDIRECT;replace;/login;307;' }), 'app')
    reportBoundaryError(Object.assign(new Error('n'), { digest: 'NEXT_NOT_FOUND' }), 'app')
    await flush()
    expect(h.sentry).not.toHaveBeenCalled()
  })

  it('never throws when a reporter does', async () => {
    h.sentry.mockImplementationOnce(() => { throw new Error('sentry down') })
    expect(() => reportBoundaryError(new Error('boom'), 'league-route')).not.toThrow()
    await flush()
    expect(h.posthog).toHaveBeenCalledTimes(1)
  })
})
