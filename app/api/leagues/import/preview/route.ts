/**
 * POST /api/leagues/import/preview
 *
 * Unified import preview: deterministic (no AI). Accepts provider + sourceId,
 * runs normalization pipeline, returns preview (league name, structure, rosters,
 * draft picks, scoring) for display before commit.
 *
 * Body: { provider: 'sleeper', sourceId: string }
 * Returns: ImportPreviewResponse (league, managers, dataQuality, draftPickCount, etc.)
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { recordImportStarted } from '@/lib/analytics/importFunnel'
import { orchestrateImportPreview } from '@/lib/league-import/importOrchestrator'
import { resolveProvider } from '@/lib/league-import/ImportProviderResolver'
import { importComingSoonMessage } from '@/lib/league-import/provider-ui-config'
import { isYahooSnapshotSourceId } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotModel'
import { isImportProviderOpenForUser, isYahooSnapshotImportOpenFor } from '@/lib/yahoo/yahooAvailability'
import { getSleeperImportPreview } from '@/lib/league-import/sleeper/SleeperImportPreviewService'
import { buildServerImportReview } from '@/lib/league-import/review/attachImportReview'
import {
  assertImportCommissioner,
  attestationFromRequestBody,
  gateAllowsCommissionerConfirm,
} from '@/lib/league-import/commissionerGate'

function mapImportPreviewErrorStatus(code: string): number {
  if (code === 'LEAGUE_NOT_FOUND') return 404
  /* See the commit route's mapper — a throttled provider is retryable, not missing. */
  if (code === 'PROVIDER_UNAVAILABLE') return 503
  if (code === 'UNAUTHORIZED') return 401
  if (code === 'CONNECTION_REQUIRED') return 400
  /* A sport this provider's import does not support: understood, and a retry will not change it. */
  if (code === 'UNSUPPORTED_SPORT') return 422
  return 500
}

export async function POST(req: NextRequest) {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) {
    return auth.response
  }

  let body: {
    provider?: string
    sourceId?: string
    attestation?: unknown
    /** Opt-in: accept a preview of a league the caller can read but not yet import. */
    allowPreviewOnly?: boolean
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const provider = resolveProvider(body.provider ?? '')
  const sourceId = typeof body.sourceId === 'string' ? body.sourceId.trim() : ''

  if (!sourceId) {
    return NextResponse.json({ error: 'sourceId is required' }, { status: 400 })
  }

  if (!provider) {
    return NextResponse.json({ error: 'Unsupported import provider' }, { status: 400 })
  }

  /*
   * A PASTED Yahoo league (yahoo-snapshot:<id>) needs no Yahoo API access, so it is not held to
   * Yahoo's coming-soon state — only to the snapshot rollout (lib/yahoo/yahooAvailability.ts).
   * The API path is open only to owner-preview accounts until Yahoo is live.
   */
  const yahooSnapshotAllowed =
    provider === 'yahoo' && isYahooSnapshotSourceId(sourceId) && isYahooSnapshotImportOpenFor(auth.userId)
  if (!isImportProviderOpenForUser(provider, auth.userId) && !yahooSnapshotAllowed) {
    return NextResponse.json(
      { error: importComingSoonMessage(provider), code: 'coming_soon' },
      { status: 400 }
    )
  }

  // The funnel's "import started" — a pasted league id skips discovery, so preview counts too.
  void recordImportStarted(auth.userId, provider, 'preview')

  // Gate at preview too — no reason to surface data to someone who can't commit.
  const gate = await assertImportCommissioner({
    appUserId: auth.userId,
    provider,
    sourceLeagueId: sourceId,
    attestation: attestationFromRequestBody(body.attestation),
  })
  /*
   * Preview-only (owner decision "A1", 2026-09-12). A public ESPN league reads fine without cookies,
   * but membership cannot be proven without them, so the gate refuses. Refusing the PREVIEW too
   * meant a phone user saw nothing at all about a league anyone can open on espn.com.
   *
   * All three conditions, deliberately:
   *   - `provider === 'espn'`       the only provider whose gate sets the flag; checked anyway so a
   *                                 future setter cannot widen this silently.
   *   - `gate.leagueReadable`       the league was actually read. A private league, a miss, or a
   *                                 thrown fetch never carries it.
   *   - `body.allowPreviewOnly`     the caller can render "you can see this, you cannot import it".
   *                                 Surfaces that treat any 200 as ready-to-import keep their 403.
   * `gate.ok` is still false. The commit routes never read `leagueReadable`, so this changes what
   * someone can SEE and nothing about what they can import.
   */
  const previewOnly =
    !gate.ok &&
    provider === 'espn' &&
    gate.leagueReadable === true &&
    body.allowPreviewOnly === true
  if (!gate.ok && !previewOnly) {
    return NextResponse.json(
      {
        error: gate.reason ?? 'Commissioner verification failed.',
        code: gate.requiresAttestation ? 'ATTESTATION_REQUIRED' : 'NOT_COMMISSIONER',
        requiresAttestation: gate.requiresAttestation ?? false,
      },
      { status: 403 },
    )
  }

  if (provider === 'sleeper') {
    const sleeperPreview = await getSleeperImportPreview({
      sourceId,
      userId: auth.userId,
    })
    if (!sleeperPreview.success) {
      return NextResponse.json(
        { error: sleeperPreview.error },
        { status: mapImportPreviewErrorStatus(sleeperPreview.code) }
      )
    }
    const sleeperReview = await buildServerImportReview({
      provider,
      userId: auth.userId,
      sourceLeagueId: sourceId,
      preview: sleeperPreview.preview,
      canonical: sleeperPreview.canonical,
    })
    return NextResponse.json({
      ...sleeperPreview.preview,
      canonical: sleeperPreview.canonical,
      // Omitted, not null, when there is no review: older clients see the response unchanged.
      ...(sleeperReview ? { review: sleeperReview } : {}),
    })
  }

  const result = await orchestrateImportPreview({
    provider,
    sourceId,
    userId: auth.userId,
  })
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: mapImportPreviewErrorStatus(result.code ?? 'NORMALIZATION_FAILED') }
    )
  }

  const review = await buildServerImportReview({
    provider,
    userId: auth.userId,
    sourceLeagueId: sourceId,
    preview: result.preview,
    canonical: result.canonicalPreview,
  })
  return NextResponse.json({
    ...result.preview,
    canonical: result.canonicalPreview,
    ...(review ? { review } : {}),
    /* A Secret-ID Fantrax member: the screen offers "I'm the commissioner" so the commit can say so. */
    ...(gateAllowsCommissionerConfirm(gate, provider) ? { commissionerConfirmable: true } : {}),
    ...(previewOnly
      ? {
          importable: false,
          importBlockedReason: gate.reason ?? 'Connect this account before importing this league.',
        }
      : {}),
  })
}
