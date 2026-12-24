/**
 * POST /api/leagues/import/commit
 *
 * Unified import commit: deterministic (no AI). Accepts provider + sourceId,
 * runs same normalization as preview, creates League and bootstraps rosters,
 * scoring (in settings), draft/waiver/playoff/schedule. Returns new league id/name/sport.
 *
 * Body: { provider: 'sleeper', sourceId: string }
 * Returns: { leagueId: string, name: string, sport: string }
 */

import { prisma } from '@/lib/prisma'
import { importCanary, tick } from '@/lib/league-import/backgroundBatch'
import { constantTimeEqual } from '@/lib/http/machineCredential'
import { NextRequest, NextResponse } from 'next/server'
import {
  applyImportReviewOverrides,
  parseImportReviewOverrides,
} from '@/lib/league-import/review/importReviewOverrides'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { recordImportCompleted } from '@/lib/analytics/importFunnel'

/**
 * Give a week, get a week (lib/referral/proWeek.ts): a referred friend's import earns them and their
 * referrer a week of AF Pro. Fire-and-forget after the import succeeded — never awaited, never throws,
 * and safe to fire on every commit because the award claims once per friend.
 */
function rewardReferredImport(userId: string): void {
  void import('@/lib/referral/proWeekGrant')
    .then((m) => m.awardReferralProWeekOnImport(userId))
    .catch(() => undefined)
}

/**
 * Link the confirm screen's "other half" to the league just built. A failure is reported, not thrown:
 * the import itself succeeded, and the two can still be linked from Connect leagues.
 */
async function linkImportedHalf(
  leagueId: string,
  otherLeagueId: string,
  userId: string,
): Promise<{ ok: true; otherLeagueId: string; otherName: string | null } | { ok: false; error: string }> {
  try {
    const [{ prisma }, { linkHalves }] = await Promise.all([
      import('@/lib/prisma'),
      import('@/lib/league/collegePro/linkHalves'),
    ])
    const result = await linkHalves({ leagueId, otherLeagueId, userId })
    if (!result.ok) return result
    const other = await prisma.league.findUnique({ where: { id: otherLeagueId }, select: { name: true } }).catch(() => null)
    return { ok: true, otherLeagueId, otherName: other?.name ?? null }
  } catch (e) {
    console.warn('[import commit] other half not linked', { leagueId, error: e instanceof Error ? e.message : 'unknown' })
    return { ok: false, error: 'Could not link the other half.' }
  }
}

/**
 * Save "had this season's rookie draft?" onto the league (lib/dynasty-core/rookieDraftDone.ts). The
 * league's own commissioner only, and never fails the import: unanswered is how every league was before.
 */
async function saveImportedRookieDraftDone(leagueId: string, userId: string, done: boolean): Promise<void> {
  try {
    const [{ prisma }, { ROOKIE_DRAFT_DONE_KEY, buildRookieDraftDoneRecord }] = await Promise.all([
      import('@/lib/prisma'),
      import('@/lib/dynasty-core/rookieDraftDone'),
    ])
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true, season: true, settings: true } })
    if (!league || league.userId !== userId || league.season == null) return
    const settings = league.settings && typeof league.settings === 'object' ? (league.settings as Record<string, unknown>) : {}
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...settings,
          [ROOKIE_DRAFT_DONE_KEY]: buildRookieDraftDoneRecord({ season: league.season, done, userId }),
        } as never,
      },
    })
  } catch (e) {
    console.warn('[import commit] rookie draft answer not saved', { leagueId, error: e instanceof Error ? e.message : 'unknown' })
  }
}

/**
 * Save the confirm screen's league type. Never fails the import: the league is already built, and the
 * type can still be set from League format afterwards.
 *
 * ⚠ THE LEAGUE'S MAIN COMMISSIONER ONLY. The League format picker lets a co-commissioner set a type the
 * main commissioner has not, but never change one they have (`league-type/handler.ts`). A re-import is
 * not a way around that, so this path is narrower still: only the league's owner saves a type here.
 */
async function confirmImportedLeagueType(leagueId: string, userId: string, type: string): Promise<void> {
  try {
    const [{ prisma }, { confirmLeagueType }] = await Promise.all([
      import('@/lib/prisma'),
      import('@/lib/career/leagueTypeConfirmation'),
    ])
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
    if (league?.userId !== userId) return
    const result = await confirmLeagueType({ leagueId, userId, type })
    if (!result.ok) console.warn('[import commit] league type not saved', { leagueId, reason: result.reason })
  } catch (e) {
    console.warn('[import commit] league type not saved', { leagueId, error: e instanceof Error ? e.message : 'unknown' })
  }
}
import { runImportedLeagueNormalizationPipeline } from '@/lib/league-import/ImportedLeagueNormalizationPipeline'
import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import {
  ImportedLeagueAlreadyHereError,
  ImportedLeagueAlreadyLiveError,
  ImportedLeagueConflictError,
  ImportedLeagueConvertedError,
  ImportedLeagueTombstonedError,
} from '@/lib/league-import/ImportedLeagueCommitService'
import { ImportRunInFlightError, persistImportWithCanonicalAudit } from '@/lib/league-import/importPersistenceService'
import { resolveProvider } from '@/lib/league-import/ImportProviderResolver'
import { importComingSoonMessage } from '@/lib/league-import/provider-ui-config'
import { isYahooSnapshotSourceId } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotModel'
import { isImportProviderOpenForUser, isYahooSnapshotImportOpenFor } from '@/lib/yahoo/yahooAvailability'
import {
  applyAttestedCommissioner,
  assertImportCommissioner,
  attestationFromRequestBody,
  OPEN_READ_PROVIDERS,
  recordImportAttestation,
} from '@/lib/league-import/commissionerGate'
import { commissionerGateFailureResponse } from '@/lib/league-import/commissionerGateResponse'
import { importerManagerIdForRosters } from '@/lib/league-import/importerManagerId'
import { redactAndCap } from '@/lib/security/redactSecrets'
import {
  importPublicEspnLeagueAsMember,
  parseEspnLeagueRunBy,
  type PublicMemberPlatform,
} from '@/lib/league-import/espn/espnPublicMemberImport'

/**
 * What the caller sees when something we did not anticipate throws.
 *
 * 🛑 AN UNCAUGHT THROW HERE USED TO BECOME AN EMPTY-BODY 500, and the import screen then showed
 * the browser's own parse error — "Failed to execute 'json' on 'Response': Unexpected end of JSON
 * input" — as if it were an explanation. Every branch of this route answers JSON; this makes the
 * unexpected one do the same, with a sentence a person can act on.
 *
 * "nothing was changed" is true of the source platform in every case (import never writes there),
 * and true of AllFantasy for any throw before the league row is created; after it, the idempotent
 * run record means pressing Import again resumes rather than duplicates.
 */
const IMPORT_FAILED_MESSAGE =
  'Import failed on our side — nothing was changed. Try again in a minute.'

/** Log line for an unexpected failure: the error's name and message, credentials and URLs removed. */
function describeUnexpectedImportError(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  /* A provider fetch failure can carry the full request URL — and Rolling Insights puts its
     token in the query string. Drop URLs outright, then run the shared redactor. */
  return redactAndCap(raw.replace(/https?:\/\/[^\s"'<>]+/gi, '[url]'), 500)
}

function mapImportCommitErrorStatus(code: string): number {
  if (code === 'LEAGUE_NOT_FOUND') return 404
  /* The provider never answered — a retry is worth making, so this must not read as
     404 ("no such league", permanent) or 500 ("we are broken"). */
  if (code === 'PROVIDER_UNAVAILABLE') return 503
  if (code === 'UNAUTHORIZED') return 401
  if (code === 'CONNECTION_REQUIRED') return 400
  /* A sport this provider's import does not support: understood, and a retry will not change it. */
  if (code === 'UNSUPPORTED_SPORT') return 422
  return 500
}

/**
 * The member import of a public ESPN league (no cookies) or a PASTED Yahoo league (no attestation).
 * The league is owned by the AllFantasy system account and the caller's team claim is recorded
 * UNCONFIRMED — see `espnPublicMemberImport.ts` for why that combination is what keeps a picked team
 * from turning into control of the league.
 */
async function commitPublicLeagueAsMember(args: {
  provider: PublicMemberPlatform
  userId: string
  sourceId: string
  claimSourceTeamId: string
  /** "Update my existing league" — see `refreshExisting` in espnPublicMemberImport.ts. */
  refreshExisting?: boolean
}): Promise<Response> {
  const provider = args.provider
  const result = await runImportedLeagueNormalizationPipeline({
    provider,
    sourceId: args.sourceId,
    userId: args.userId,
  })
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: mapImportCommitErrorStatus(result.code) })
  }
  try {
    const outcome = await importPublicEspnLeagueAsMember({
      userId: args.userId,
      normalized: result.normalized,
      claimSourceTeamId: args.claimSourceTeamId,
      ...(provider === 'espn' ? {} : { platform: provider }),
      ...(args.refreshExisting ? { refreshExisting: true } : {}),
      persistAsOwner: async (ownerUserId, opts) => {
        const { persisted } = await persistImportWithCanonicalAudit({
          userId: ownerUserId,
          provider,
          normalized: result.normalized,
          canonical: buildCanonicalImportBundle(result.normalized),
          allowUpdateExisting: opts?.allowUpdateExisting === true,
          importerSourceManagerId: null,
          importerSourceTeamId: null,
        })
        return persisted
      },
    })
    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error, code: outcome.code }, { status: outcome.status })
    }
    await recordImportCompleted(args.userId, provider, { existed: outcome.existed === true, joinedExisting: outcome.joinedExisting === true })
    rewardReferredImport(args.userId)
    return NextResponse.json({
      leagueId: outcome.league.id,
      name: outcome.league.name,
      sport: outcome.league.sport,
      league: outcome.league,
      historicalBackfill: null,
      importRunId: null,
      existed: outcome.existed,
      joinedExisting: outcome.joinedExisting,
      incompleteSteps: [],
      skipped: false,
      /* The team is the caller's on AllFantasy, but nothing proved it on ESPN / Yahoo. */
      claimUnconfirmed: true,
    })
  } catch (error) {
    // Two people importing the same public league at once: the second retries into a join.
    if (error instanceof ImportRunInFlightError || error instanceof ImportedLeagueConflictError) {
      return NextResponse.json(
        { error: 'Someone is importing this league right now. Try again in a moment.', code: 'IMPORT_IN_PROGRESS' },
        { status: 409 },
      )
    }
    throw error
  }
}

/* The gate-refusal status mapping (404 / 429 / 503 / 403) lives in
   `lib/league-import/commissionerGateResponse.ts`, shared with the two legacy import routes. */

export async function POST(req: NextRequest) {
  try {
    return await handleImportCommit(req)
  } catch (error) {
    console.error('[api/leagues/import/commit] unexpected failure:', describeUnexpectedImportError(error))
    return NextResponse.json({ error: IMPORT_FAILED_MESSAGE, code: 'IMPORT_FAILED' }, { status: 500 })
  }
}

// The worker supplies no account or import parameters. Only the server's leased
// batch can provide these. Both entry points share the provider/commissioner gate.
export async function PATCH(req: NextRequest) {
  const secret = process.env.IMPORT_WORKER_SECRET?.trim()
  const scope = importCanary()
  if ((process.env.AF_BACKGROUND_IMPORTS !== '1' && !scope) || !secret ||
      !constantTimeEqual(req.headers.get('authorization') ?? '', 'Bearer ' + secret)) {
    return new NextResponse(null, { status: 403 })
  }
  const worked = await tick(async (userId, provider, item) => {
    const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { ageConfirmedAt: true } })
    if (!profile?.ageConfirmedAt) return NextResponse.json({}, { status: 403 })
    return commitForOwner(userId, { json: async () => ({
      provider, sourceId: item.sourceId, confirmReimportOfDeleted: item.previouslyDeleted === true,
    }) })
  }, scope)
  return NextResponse.json({ worked })
}

async function handleImportCommit(req: NextRequest): Promise<Response> {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) return auth.response
  return commitForOwner(auth.userId, req)
}

/**
 * Wall-clock time of each phase of one commit, logged as one line so a slow import says where its
 * time went (measured 2026-12-15: a 12-team Sleeper import spent its time on database round trips,
 * not database work). Phase names and milliseconds only: no league, user or provider data.
 */
function importPhaseTimer() {
  const started = Date.now()
  let last = started
  const parts: string[] = []
  return {
    mark(phase: string) {
      const now = Date.now()
      parts.push(`${phase}=${now - last}`)
      last = now
    },
    log(provider: string) {
      console.info(`[import-timing] commit provider=${provider} ${parts.join(' ')} total=${Date.now() - started}`)
    },
  }
}

async function commitForOwner(userId: string, req: Pick<NextRequest, 'json'>): Promise<Response> {

  let body: {
    provider?: string
    sourceId?: string
    attestation?: unknown
    /** When true, re-import over an existing league instead of returning 409. */
    force?: boolean
    /**
     * When true, import a league this user previously DELETED, instead of
     * returning 409 `LEAGUE_PREVIOUSLY_DELETED`.
     *
     * ⚠ Deliberately not folded into `force`. `force` overwrites a league they
     * still have; this undoes a deletion. A client setting `force` for its own
     * reasons must not silently resurrect something the user threw away.
     */
    confirmReimportOfDeleted?: boolean
    /**
     * The team the importer says is theirs, for a provider that cannot tell us (Fleaflicker, and
     * Fantrax without a stored Secret ID). A `source_team_id` from the preview's `managers`.
     *
     * 🛑 DELIBERATELY NOT `importerSourceManagerId`. That value is PROVIDER-PROVEN and also lets
     * `claimExistingLeagueForMember` attach the caller to ANOTHER account's league. A team someone
     * picked from a list proves nothing, so it is validated against this league's own rosters and
     * only ever claims a team in the league row this request creates or already owns.
     */
    claimSourceTeamId?: string
    /**
     * ESPN only — the answer to "Who's the commissioner of this league on ESPN?": `espn` (ESPN runs
     * it), `member` (someone else in the league) or `me`. With `espn`/`member` and a picked team, a
     * PUBLIC league imports without cookies as a member — see `espnPublicMemberImport.ts`.
     */
    espnLeagueRunBy?: string
    /**
     * PASTED Yahoo league only — `me` (I'm the commissioner: attest, today's path) or `member`
     * (someone else runs it: pick your team, NO attestation). Same values and parser as
     * `espnLeagueRunBy`; `member` imports exactly like ESPN's public member path.
     */
    yahooLeagueRunBy?: string
    /** Commissioner edits from the review screen — see `lib/league-import/review/importReviewOverrides.ts`. */
    reviewOverrides?: unknown
    /** The league type picked on the confirm screen (`LEAGUE_CONCEPT_OPTIONS` id); omitted keeps the detected one. */
    leagueType?: unknown
    /** The other half of a college + pro league, picked on the confirm screen (an AF League id). */
    pairWithLeagueId?: unknown
    /** "Have you had this season's rookie draft?" from the confirm screen; omitted when not asked. */
    rookieDraftDone?: unknown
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
    provider === 'yahoo' && isYahooSnapshotSourceId(sourceId) && isYahooSnapshotImportOpenFor(userId)
  if (!isImportProviderOpenForUser(provider, userId) && !yahooSnapshotAllowed) {
    return NextResponse.json(
      { error: importComingSoonMessage(provider), code: 'coming_soon' },
      { status: 400 }
    )
  }

  /*
   * A PASTED Yahoo league whose importer says they are a MEMBER, not its commissioner (a public league
   * Yahoo created, owner report 2026-11-26). Any attestation in the body is dropped before the gate —
   * a member choice must never be stamped as a commissioner claim, nor turn into the `C`.
   */
  const yahooMember = yahooSnapshotAllowed && parseEspnLeagueRunBy(body.yahooLeagueRunBy) === 'member'
  const attestation = yahooMember ? undefined : attestationFromRequestBody(body.attestation)
  // Only the commissioner/co-commissioner of the source league may import.
  const timer = importPhaseTimer()
  const gate = await assertImportCommissioner({
    appUserId: userId,
    provider,
    sourceLeagueId: sourceId,
    // Phase 2.2: committing a full (playable) league is commissioner-only. Enforced for
    // providers where commissioner status is determinable (Sleeper); no-op for others.
    requireCommissioner: true,
    attestation,
  })

  /*
   * A PUBLIC ESPN league with no proof of membership: the gate read it fine (`leagueReadable`) but
   * could not tell which team is the caller's. If they said they are NOT the commissioner, they join
   * as a member by picking their team — no cookies. "I am the commissioner" still needs proof, so it
   * falls through to the gate's refusal, which tells them to connect ESPN.
   */
  const espnRunBy = provider === 'espn' ? parseEspnLeagueRunBy(body.espnLeagueRunBy) : null
  if (!gate.ok && provider === 'espn' && gate.leagueReadable === true && (espnRunBy === 'espn' || espnRunBy === 'member')) {
    const picked = typeof body.claimSourceTeamId === 'string' ? body.claimSourceTeamId.trim() : ''
    if (!picked) {
      return NextResponse.json(
        { error: 'Pick your team from the list first.', code: 'PICK_TEAM_REQUIRED' },
        { status: 400 },
      )
    }
    return commitPublicLeagueAsMember({ provider: 'espn', userId, sourceId, claimSourceTeamId: picked })
  }

  if (yahooMember) {
    /* Not-found (someone else's paste) and the like still refuse. The only failure this path moves
       past is the one asking for a commissioner attestation, which a member must not give. */
    if (!gate.ok && gate.requiresAttestation !== true) {
      return commissionerGateFailureResponse(gate)
    }
    const picked = typeof body.claimSourceTeamId === 'string' ? body.claimSourceTeamId.trim() : ''
    if (!picked) {
      return NextResponse.json(
        { error: 'Pick your team from the list first — a league member imports with their team.', code: 'PICK_TEAM_REQUIRED' },
        { status: 400 },
      )
    }
    return commitPublicLeagueAsMember({
      provider: 'yahoo',
      userId,
      sourceId,
      claimSourceTeamId: picked,
      refreshExisting: Boolean(body.force),
    })
  }

  if (!gate.ok) {
    return commissionerGateFailureResponse(gate)
  }
  timer.mark('gate')

  const result = await runImportedLeagueNormalizationPipeline({
    provider,
    sourceId,
    userId,
  })
  timer.mark('fetch_normalize')
  if (!result.success) {
    return NextResponse.json(
      { error: result.error },
      { status: mapImportCommitErrorStatus(result.code) }
    )
  }

  /*
   * The self-identified team, accepted only where nothing better exists: an OPEN_READ provider
   * whose gate proved no identity of its own. Where the provider DID say which team is the
   * caller's, a client-picked one must not compete with it.
   */
  const claimSourceTeamId =
    typeof body.claimSourceTeamId === 'string' ? body.claimSourceTeamId.trim() : ''
  if (claimSourceTeamId) {
    /*
     * A PASTED Yahoo league is in the same position as an open-read provider: the pages carry no
     * Yahoo ids, so nothing can say which team is the importer's — only they can. Without this the
     * league imported with every team unclaimed, which hides it from Portfolio and leaves the
     * attested commissioner's `C` with no team to land on (production, 2026-11-25).
     */
    const pickable = OPEN_READ_PROVIDERS.includes(provider) || yahooSnapshotAllowed
    if (!pickable || gate.sourceManagerId) {
      return NextResponse.json(
        {
          error: 'Choosing your team is not needed for this league — we already know which team is yours.',
          code: 'CLAIM_TEAM_NOT_ACCEPTED',
        },
        { status: 400 },
      )
    }
    const known = result.normalized.rosters.some(
      (r) => String(r.source_team_id) === claimSourceTeamId,
    )
    if (!known) {
      return NextResponse.json(
        {
          error: 'That team is not in this league. Go back and pick your team again.',
          code: 'CLAIM_TEAM_NOT_IN_LEAGUE',
        },
        { status: 400 },
      )
    }
  }

  try {
    /*
     * Edits the commissioner made on the "Review your import" screen. Keyed on SOURCE ids and
     * applied to this fresh fetch — commit never trusts the preview's copy of the league.
     */
    const normalized = applyImportReviewOverrides(
      result.normalized,
      parseImportReviewOverrides(body.reviewOverrides),
    )
    const canonical = buildCanonicalImportBundle(normalized)
    const { persisted, runId, skipped } = await persistImportWithCanonicalAudit({
      userId,
      provider,
      normalized,
      canonical,
      allowUpdateExisting: Boolean(body.force),
      /*
       * The user saw "you deleted this before" and said yes.
       *
       * ⚠ NOT folded into `body.force`. `force` means "overwrite the league I
       * already have"; this means "bring back one I threw away". They are
       * different questions with different prompts, and a client that set
       * `force` for an unrelated reason must not silently also undo a deletion.
       */
      confirmReimportOfDeleted: Boolean(body.confirmReimportOfDeleted),
      /*
       * The gate resolved this on the way in — it has to, to decide whether this
       * caller may import at all — and it was dropped here. That is why every
       * non-Sleeper import landed with no claimed team and went invisible.
       */
      // ⚠ Translated into the rosters' key space: MFL's gate answers with a FRANCHISE id, its
      // rosters key managers on owner_id. See lib/league-import/importerManagerId.ts.
      importerSourceManagerId: importerManagerIdForRosters(
        provider,
        gate.sourceManagerId,
        result.normalized.rosters,
      ),
      /* Validated above against this league's rosters; feeds ONLY the bootstrap's claim on the
         importer's own league row — never the cross-account join. */
      importerSourceTeamId: claimSourceTeamId || null,
      /* Provider-proven only: a self-attested commissioner never joins another account's league. */
      importerIsProvenCommissioner: gate.ok && gate.isCommissioner === true && gate.verification === 'api',
      /* One copy per league: an importer who cannot be placed in another account's copy gets the invite pointer, not a duplicate. */
      refuseSecondCopy: true,
    })
    timer.mark('persist')

    // Stamp the attestation on the new league so the gate is auditable.
    if (gate.verification === 'attestation' && attestation) {
      void recordImportAttestation({
        leagueId: persisted.league.id,
        appUserId: userId,
        provider,
        sourceLeagueId: sourceId,
        attestation: { accepted: true, statement: attestation.statement },
      }).catch(() => {})
      // Awaited: the response's league is what the client opens next, and it must already show
      // the C. Not for a cross-account join — that league row belongs to someone else.
      if (persisted.joinedExisting !== true) {
        await applyAttestedCommissioner({ leagueId: persisted.league.id, appUserId: userId })
      }
    }

    /*
     * The type the commissioner picked on the confirm screen, saved as a CONFIRMED type — the same
     * record the after-import picker writes — so a later re-sync cannot overwrite it with a guess.
     * Only for the league's own commissioner, and never on another account's league.
     */
    if (typeof body.leagueType === 'string' && body.leagueType && persisted.joinedExisting !== true) {
      await confirmImportedLeagueType(persisted.league.id, userId, body.leagueType)
    }

    /*
     * The other half, picked on the same screen. Linked AFTER the league exists, through the same
     * `linkHalves` the Connect leagues page uses, so the pair is the league's for every manager when
     * the importer may decide that. Never on another account's league, and never fails the import.
     */
    const pairWithLeagueId =
      typeof body.pairWithLeagueId === 'string' ? body.pairWithLeagueId.trim() : ''
    const pairLink =
      pairWithLeagueId && persisted.joinedExisting !== true
        ? await linkImportedHalf(persisted.league.id, pairWithLeagueId, userId)
        : null

    /* The rookie-draft answer, for a platform that cannot report it. Same owner-only rule as the type. */
    if (typeof body.rookieDraftDone === 'boolean' && persisted.joinedExisting !== true) {
      await saveImportedRookieDraftDone(persisted.league.id, userId, body.rookieDraftDone)
    }

    /*
     * ⚠ `existed` WAS COMPUTED AND THEN DROPPED HERE, AND IT IS THE WHOLE ANSWER
     * TO "WHY DID MY IMPORT DO NOTHING". `persistImportWithCanonicalAudit`
     * short-circuits on the import idempotency key: a previously-completed run
     * for (user, provider, sourceLeagueId, season) returns `existed: true` and
     * never reaches `persistImportedLeagueFromNormalization`, so it never throws
     * `ImportedLeagueConflictError` and never 409s. The route then answered 200
     * with no way to tell the two apart, and the bulk importer maps any `res.ok`
     * to "Imported".
     *
     * Measured on production 2026-08-20: a bulk run over 55 discovered Sleeper
     * leagues reported "33 imported", every one of which was already present —
     * the account's league count did not move, because nothing was imported.
     * The 409/"Already imported" path is unreachable for anything imported once
     * before, which is precisely the case a re-run hits.
     */
    await recordImportCompleted(userId, provider, { existed: persisted.existed === true, joinedExisting: persisted.joinedExisting === true })
    rewardReferredImport(userId)
    timer.mark('after_persist')
    timer.log(provider)
    return NextResponse.json({
      leagueId: persisted.league.id,
      name: persisted.league.name,
      sport: persisted.league.sport,
      league: persisted.league,
      historicalBackfill: persisted.historicalBackfill,
      importRunId: runId,
      existed: persisted.existed === true,
      /*
       * ⚠ NOT THE SAME QUESTION AS `existed`. `existed` means this account already ran this
       * exact import before. `joinedExisting` means a DIFFERENT account did, and this request
       * proved real membership (the commissioner gate's own manager id, not a claim the user
       * typed in) and was attached to that league's own team rather than getting a duplicate.
       * The UI must not say "your league has been imported" for this case — see
       * `claimExistingLeagueForMember` in ImportedLeagueCommitService.
       */
      joinedExisting: persisted.joinedExisting === true,
      /* The account's own pasted copy, which updates from the provider from now on. */
      pastedCopyNowLive: persisted.pastedCopyNowLive === true,
      /* A team-less league mate: 'co_owner' of a shared team, or a 'viewer'. Unset for a team claim. */
      joinedAs: persisted.joinedAs ?? null,
      /*
       * ⚠ WHAT DID NOT FINISH, SO "Imported" STOPS BEING AN UNQUALIFIED CLAIM.
       *
       * Every post-create bootstrap step is deliberately non-fatal — failing a whole import
       * because a playoff default could not be written would throw away a league that is
       * otherwise fine. But the swallow used to be total: a run where
       * `bootstrapLeagueFromImport` threw still answered 200 with a league id, and the user
       * got an empty league with no rosters and no explanation.
       *
       * Empty array = every step completed. Non-empty is NOT a failed import — the league is
       * real and the affected step is cheap to re-run — it is the statement of what is
       * missing that this response could not previously make.
       */
      incompleteSteps: persisted.incompleteSteps ?? [],
      /* Whether this request actually re-read the provider, or matched a completed run
         and returned it untouched. `existed` cannot answer that — see the persistence
         service. */
      skipped: skipped === true,
      /* Null when no other half was picked; otherwise whether linking it worked. */
      pairLink,
    })
  } catch (error) {
    if (error instanceof ImportRunInFlightError) {
      return NextResponse.json(
        {
          error: error.message,
          code: 'IMPORT_IN_PROGRESS',
          hint: 'Wait a moment and try again.',
        },
        { status: 409 },
      )
    }
    if (error instanceof ImportedLeagueConvertedError) {
      return NextResponse.json(
        { error: error.message, code: 'LEAGUE_NOW_ON_ALLFANTASY', leagueId: error.leagueId, hint: 'The commissioner can copy the invite link from the league page.' },
        { status: 409 },
      )
    }
    if (error instanceof ImportedLeagueAlreadyHereError) {
      return NextResponse.json(
        { error: error.message, code: 'LEAGUE_ALREADY_HERE', hint: 'The commissioner can copy the invite link from the league page.' },
        { status: 409 },
      )
    }
    /* ⚠ Its own code: `LEAGUE_ALREADY_IMPORTED` makes the screen offer "Update my existing league", and pasted
       pages can never update a league Yahoo already keeps current. */
    if (error instanceof ImportedLeagueAlreadyLiveError) {
      return NextResponse.json(
        { error: error.message, code: 'LEAGUE_ALREADY_LIVE', leagueId: error.leagueId },
        { status: 409 },
      )
    }
    if (error instanceof ImportedLeagueConflictError) {
      return NextResponse.json(
        {
          error: error.message,
          code: 'LEAGUE_ALREADY_IMPORTED',
          hint: 'Open the existing league or use League Sync to refresh it instead of re-importing.',
        },
        { status: 409 },
      )
    }
    /*
     * The user deleted this league before. Not an error state to recover from —
     * an offer, which is why it carries the identity and the original name back
     * so the client can name the league in its confirmation prompt.
     *
     * ⚠ A SEPARATE CODE FROM `LEAGUE_ALREADY_IMPORTED`, and the two must not be
     * merged. They are opposites: one means the league is already on the
     * dashboard, the other means it is deliberately absent. A client that showed
     * "you already have this league" for a tombstone would be telling the user
     * to go open something they cannot see.
     */
    if (error instanceof ImportedLeagueTombstonedError) {
      return NextResponse.json(
        {
          error: error.message,
          code: 'LEAGUE_PREVIOUSLY_DELETED',
          hint: 'Re-send this import with confirmReimportOfDeleted: true to bring it back.',
          tombstone: {
            platform: error.tombstone.platform,
            platformLeagueId: error.tombstone.platformLeagueId,
            leagueName: error.tombstone.leagueName,
            deletedAt: error.tombstone.deletedAt?.toISOString() ?? null,
          },
        },
        { status: 409 },
      )
    }
    throw error
  }
}
