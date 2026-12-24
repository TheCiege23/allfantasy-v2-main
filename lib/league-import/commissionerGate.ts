/**
 * Membership gate for external league imports. Any authenticated user who is a
 * member of the source league (or can access its data via their linked account)
 * may import it into AF.
 *
 * Per-provider strategy:
 *   - sleeper: hit /league/{id}/users and require the user is a league member.
 *   - espn / yahoo: require a linked account that can fetch the league (proves membership).
 *   - fantrax / mfl / fleaflicker: pass through — public APIs allow any user to read.
 */

import { prisma } from '@/lib/prisma'
import { getDecryptedAuth } from '@/lib/league-sync-core'
import type { ImportProvider } from './types'
import { getImportProviderLabel } from './provider-ui-config'
import { fetchEspnLeagueForImport, EspnImportLeagueNotFoundError } from './espn/EspnLeagueFetchService'
import {
  fetchYahooLeagueForImport,
  YahooApiResponseError,
  YahooImportLeagueNotFoundError,
} from './yahoo/YahooLeagueFetchService'
import { describeYahooRejection } from './yahoo/yahooRejection'
import { yahooManagerKey } from './yahoo/yahooManagerIdentity'
import { isYahooSnapshotSourceId, parseYahooSnapshotSourceId } from './yahoo/snapshot/yahooSnapshotModel'
import { loadYahooSnapshot } from './yahoo/snapshot/yahooSnapshotStore'
import { fetchMflUserLeagues, parseMflSourceInput, MflImportLeagueNotFoundError } from './mfl/MflLeagueFetchService'
import { MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER } from './attestationProviders'

/**
 * Re-exported (not redefined) so every existing caller of
 * `MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER` from this module keeps
 * working unchanged. The real definition lives in `attestationProviders.ts`
 * — a dependency-free file safe to import from client components, which
 * this module (server-only: `@/lib/prisma`, decrypted-auth lookups) is not.
 */
export { MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER }

export interface CommissionerGateResult {
  ok: boolean
  reason?: string
  /** Source manager id belonging to the requesting user (when we can resolve it). */
  sourceManagerId?: string | null
  /**
   * How the check passed — lets the persistence layer stamp an audit trail.
   *
   * `'api'`         commissioner status proven by the provider.
   * `'member'`      membership proven by the provider; commissioner status is
   *                 false or undeterminable, and NOT claimed.
   * `'attestation'` the user personally claimed commissioner status.
   *
   * ⚠ `'member'` EXISTS SO WE STOP ASKING PEOPLE TO ATTEST TO SOMETHING THEY
   * ARE NOT. It records exactly what happened, which the old flow could not:
   * a verified member either clicked a confirmation that overstated their role,
   * or was blocked. Neither was true or useful.
   */
  verification?: 'api' | 'member' | 'attestation'
  /** True when the provider can't be API-verified and caller must resubmit with attestation. */
  requiresAttestation?: boolean
  /**
   * Whether the requesting user is the source-league commissioner/owner. Set only for
   * providers we can determine it for (Sleeper today). `undefined` = not determined for
   * this provider — a caller requiring a commissioner fails closed only when this is
   * explicitly `false` (Phase 2.2: Sleeper full-league import is commissioner-only).
   */
  isCommissioner?: boolean
  /** True when the source league itself doesn't exist/isn't reachable — maps to 404, not 403. */
  notFound?: boolean
  /**
   * The provider's own HTTP status, when this check made a request and got one back.
   * `null`/`undefined` for everything that isn't a distinguishable provider response —
   * a network timeout, a provider whose client throws a bare typed error with no status
   * attached (Yahoo/ESPN/MFL today; see checkYahoo/checkEspn/checkMfl), or a check that
   * never reaches the network at all (e.g. "no linked account").
   *
   * 🛑 THIS EXISTS BECAUSE `notFound` COLLAPSES EVERY OTHER FAILURE INTO ONE BUCKET. A 404
   * ("this league does not exist, retrying will never help") and a 429 ("Sleeper is
   * rate-limiting us, retrying in a minute will work") were BOTH just `notFound: false` —
   * indistinguishable to anything reading the gate result, including the route that turns
   * this into an HTTP response (see the commit route's own comment on why it used to
   * hardcode 403 for both). A caller doing a BULK run over many leagues needs this most:
   * one league 429ing is a signal to slow the whole run down, not evidence the league is
   * gone.
   */
  status?: number | null
  /**
   * Set ONLY beside `ok: false`, and only by `checkEspn`, when the league was read successfully but
   * the caller's membership could not be proven — no SWID cookie, so no `viewerTeamId`. That is the
   * shape of a PUBLIC ESPN league previewed by someone who has not connected ESPN.
   *
   * 🛑 IT IS NOT AUTHORIZATION, AND NOTHING THAT WRITES MAY READ IT. `ok` stays `false`, so every
   * commit path keeps refusing exactly as before. One caller reads it: the unified preview route,
   * and only when the client opts in with `allowPreviewOnly`, to show what the league contains with
   * Import disabled. Anyone holding a public league id can SEE that league — ESPN shows them the
   * same thing — and still cannot import it. (Owner decision "A1", 2026-09-12.)
   */
  leagueReadable?: boolean
}

/**
 * The provider's name as a person reads it, in every gate message.
 *
 * 🛑 THIS WAS A THREE-ENTRY MAP (mfl, espn, yahoo) WITH `?? provider` AS THE FALLBACK, so the
 * three providers it forgot rendered as their internal ids: "fantrax cannot verify commissioner
 * status automatically". The label set already exists in `provider-ui-config` (client-safe, one
 * source for the whole import screen); the one override kept is MFL's short form, which reads
 * better mid-sentence than "MyFantasyLeague (MFL)".
 */
function gateProviderLabel(provider: ImportProvider): string {
  if (provider === 'mfl') return 'MFL'
  return getImportProviderLabel(provider)
}

interface AttestationInput {
  /** User explicitly confirmed they are the commissioner/co-commissioner. */
  accepted: boolean
  /** Their free-text statement, stored in the audit trail. */
  statement?: string
  /**
   * Commissioner Import Attestation UI phase — the provider/league the
   * client UI displayed when the user checked the box, echoed back for a
   * consistency check. Never trusted as authoritative on its own (identity,
   * provider, and league are always re-derived server-side from the
   * enclosing request/session) — this only catches a stale UI state (e.g.
   * the user switched leagues without the checkbox resetting, or a
   * malformed/replayed client payload) so it fails closed instead of
   * silently applying one league's attestation to another. Optional: when
   * omitted, only the enclosing request's own `provider`/`sourceLeagueId`
   * govern (unchanged pre-phase behavior for any caller that hasn't
   * upgraded yet).
   */
  confirmedProvider?: ImportProvider
  confirmedSourceLeagueId?: string
}

async function resolveSleeperUserId(appUserId: string): Promise<string | null> {
  const profile = await prisma.userProfile.findFirst({
    where: { userId: appUserId },
    select: { sleeperUserId: true, sleeperUsername: true },
  })
  if (profile?.sleeperUserId) return profile.sleeperUserId
  if (!profile?.sleeperUsername) return null
  try {
    const r = await fetch(`https://api.sleeper.app/v1/user/${encodeURIComponent(profile.sleeperUsername)}`)
    if (!r.ok) return null
    const body = (await r.json()) as { user_id?: string }
    return body?.user_id ?? null
  } catch {
    return null
  }
}

async function checkSleeper(appUserId: string, sourceLeagueId: string): Promise<CommissionerGateResult> {
  const sleeperUserId = await resolveSleeperUserId(appUserId)
  if (!sleeperUserId) {
    return {
      ok: false,
      /*
       * In the user's terms: WHERE the link happens and what to do when it cannot. Typing the
       * username into the Sleeper box and pressing "Find my leagues" is what links it (discover
       * stamps the handle); the only case that cannot is a handle held by another login.
       */
      reason:
        'Link your Sleeper account first: pick Sleeper above, type your Sleeper username and press "Find my leagues". If that Sleeper account is already linked to a different AllFantasy login, sign in with that login instead.',
    }
  }
  try {
    const r = await fetch(
      `https://api.sleeper.app/v1/league/${encodeURIComponent(sourceLeagueId)}/users`,
    )
    if (!r.ok) {
      /*
       * 🛑 404 AND 429 ARE NOT THE SAME FAILURE, AND USED TO PRODUCE THE SAME RESULT.
       * A 404 means this league does not exist — retrying changes nothing. A 429 means
       * Sleeper is rate-limiting us RIGHT NOW — the league is fine, and a bulk run should
       * back off rather than barrel into more of them. Both used to fall into the same
       * `notFound: false, reason: "not reachable"` branch, which is exactly the ambiguity
       * `status` (added alongside `notFound`) exists to remove. Mirrors the reason wording
       * `describeSleeperUnavailable` already uses in SleeperLeagueFetchService.ts for the
       * SAME distinction, made during a real fetch rather than a gate check — kept as two
       * call sites rather than one shared helper because this one has no retry loop to
       * hook into (see the file-level note on why retry was not added here too).
       */
      return {
        ok: false,
        notFound: r.status === 404,
        status: r.status,
        reason:
          r.status === 404
            ? `Sleeper league ${sourceLeagueId} does not exist.`
            : r.status === 429
              ? 'Sleeper is rate-limiting us right now — this league is fine. Wait about a minute and retry.'
              : r.status >= 500
                ? `Sleeper's API is having trouble (HTTP ${r.status}). That is on their side — retry shortly.`
                : `Sleeper league ${sourceLeagueId} not reachable (HTTP ${r.status}).`,
      }
    }
    const users = (await r.json()) as Array<{
      user_id: string
      is_owner?: boolean
      metadata?: { is_commissioner?: string | boolean; co_owner?: string | boolean }
    }>
    const me = users.find((u) => u.user_id === sleeperUserId)
    if (!me) {
      return { ok: false, reason: 'You are not a member of that Sleeper league.' }
    }
    // Sleeper marks commissioners with `is_owner: true` (co-commissioners allowed).
    // `metadata.is_commissioner` is unreliable — verified null on real leagues — so it
    // is only a secondary signal, never the sole basis. Fails closed: a member who is
    // neither owner-flagged nor commissioner-flagged resolves to isCommissioner=false.
    const metaCommish = me.metadata?.is_commissioner
    const isCommissioner =
      me.is_owner === true || metaCommish === true || metaCommish === 'true'
    return { ok: true, sourceManagerId: sleeperUserId, verification: 'api', isCommissioner }
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Sleeper commissioner check failed.',
    }
  }
}

/**
 * A league the user PASTED (`yahoo-snapshot:<id>`). There is no Yahoo account to ask, so nothing
 * about membership or commissioner status is provable — exactly the open-read situation. It resolves
 * the way OPEN_READ_PROVIDERS do: `ok` with `verification: 'api'` and commissioner unknown, which
 * sends a full-league commit through the recorded commissioner ATTESTATION below and never past it.
 * The snapshot itself is per-user (its cache key carries the user id), so this also proves the
 * caller is the one who pasted it; anyone else's `yahoo-snapshot:<id>` resolves to not-found.
 */
async function checkYahooSnapshot(appUserId: string, sourceLeagueId: string): Promise<CommissionerGateResult> {
  const leagueId = parseYahooSnapshotSourceId(sourceLeagueId)
  const snapshot = leagueId ? await loadYahooSnapshot(appUserId, leagueId).catch(() => null) : null
  if (!snapshot) {
    return { ok: false, notFound: true, reason: 'That pasted Yahoo league was not found — paste your league pages again.' }
  }
  return { ok: true, verification: 'api' }
}

async function checkYahoo(appUserId: string, sourceLeagueId: string): Promise<CommissionerGateResult> {
  if (isYahooSnapshotSourceId(sourceLeagueId)) return checkYahooSnapshot(appUserId, sourceLeagueId)
  try {
    const payload = await fetchYahooLeagueForImport(appUserId, sourceLeagueId)
    const viewerTeamKey = payload.viewerTeamKey?.trim() || null
    if (!viewerTeamKey) {
      /*
       * Yahoo did not say which team is this account's, so nothing here vouches that the caller is in
       * the league at all: a public Yahoo league is readable by any signed-in Yahoo account. Refused,
       * never guessed. See `resolveYahooViewer` and lib/league-import/yahoo/yahooManagerIdentity.ts.
       */
      return {
        ok: false,
        reason:
          "We couldn't find your team in this Yahoo league. Connect the Yahoo account that has a team in it, then try again.",
      }
    }
    const commissionerTeamKeys = (payload.commissionerTeamKeys ?? []).filter(Boolean)
    const viewerTeam = payload.teams.find((team) => team.teamKey === viewerTeamKey)
    // Use Yahoo's own commissioner list (see checkEspn for semantics).
    const isCommissioner = commissionerTeamKeys.includes(viewerTeamKey) ? true : undefined
    return {
      ok: true,
      // The same key the imported rosters and `LeagueTeam.platformUserId` carry, so the claim lands
      // on this team and on no other. Never Yahoo's hidden guid, which every manager shares.
      sourceManagerId: yahooManagerKey({ teamKey: viewerTeamKey, managerGuid: viewerTeam?.managerGuid }),
      verification: 'api',
      isCommissioner,
    }
  } catch (err) {
    /*
     * 🛑 YAHOO'S RAW JSON STILL REACHED THE SCREEN THROUGH HERE AFTER 2c57df34d FIXED IT ELSEWHERE.
     * The message on a `YahooApiResponseError` IS Yahoo's response body. That commit routed the
     * import pipeline and discovery through `describeYahooRejection`, but every import route runs
     * this gate FIRST and returns `gate.reason` to the client. So a refused league never reached the
     * pipeline's mapping. Measured 2026-09-13 on a pasted league URL, the screen showed
     * `{ "error": { "xml:lang": "en-us", "yahoo:uri": "\/fantasy\/v2\/league\/nfl.l.1361311…`:
     * our own API path, and no hint that the fix is an app-permission re-approval.
     *
     * Status in, sentence out — the same mapper, so the gate, discovery and the pipeline cannot say
     * three different things. The body stays out of the log too; the status is the diagnosis.
     */
    if (err instanceof YahooApiResponseError) {
      console.warn('[Yahoo gate] user=%s REJECTED yahoo_status=%d', appUserId.slice(0, 8), err.status)
      return {
        ok: false,
        notFound: err.status === 404,
        status: err.status,
        reason: describeYahooRejection(err.status),
      }
    }
    return {
      ok: false,
      // Yahoo Commissioner Import Certification phase — shared provider
      // hardening (Part 8): both fetch services already threw a dedicated
      // not-found error class; only Sleeper's gate mapped it to `notFound`
      // (-> real 404) before this fix. Same normalization applied to ESPN below.
      notFound: err instanceof YahooImportLeagueNotFoundError,
      reason: err instanceof Error ? err.message : 'Yahoo commissioner check failed.',
    }
  }
}

async function checkEspn(appUserId: string, sourceLeagueId: string): Promise<CommissionerGateResult> {
  try {
    const payload = await fetchEspnLeagueForImport(appUserId, sourceLeagueId, {
      includePreviousSeasons: false,
    })
    const viewerTeamId = payload.viewerTeamId?.trim() || null
    /*
     * ⚠ CONNECTED IS A DIFFERENT FAILURE. The saved cookies belong to an ESPN account with no
     * team here, so "connect your ESPN account" contradicts the "ESPN connected" badge and sends
     * the user to redo a step they already did. Name the wrong account instead.
     */
    if (!viewerTeamId && payload.viewerEspnConnected) {
      return {
        ok: false,
        leagueReadable: true,
        reason:
          'Your connected ESPN account has no team in this league. Reconnect ESPN with the ' +
          'account that has a team here — that step needs a desktop browser.',
      }
    }
    if (!viewerTeamId) {
      return {
        ok: false,
        // Read fine, membership unproven. See `leagueReadable` on CommissionerGateResult.
        leagueReadable: true,
        /*
         * 🛑 THE ONE MESSAGE MOST LIKELY TO REACH SOMEONE ON A PHONE, AND IT USED TO NAME NO
         * DEVICE. This branch is where a PUBLIC ESPN league lands when no cookies are stored:
         * `loadEspnLeagueRaw` reads it fine uncredentialed, and then `viewerTeamId` — resolved
         * from the SWID cookie — is null, so membership cannot be proven and the import stops
         * here. The league being readable is exactly why the old wording confused: nothing had
         * visibly failed, and "link the account that manages this league" reads as an accusation
         * about the wrong account rather than a missing credential.
         *
         * ⚠ NAMING THE DEVICE IS THE WHOLE FIX. Connecting ESPN needs the browser extension or a
         * cookie paste out of devtools, and neither works on a mobile browser — so a phone user
         * given only "link your account" retries on the phone, fails identically, and has no way
         * to learn why. One clause turns an unbounded loop into a known errand.
         *
         * It does NOT promise the desktop trip is avoidable. It is not: ownership verification
         * needs that cookie, and saying otherwise would send people to find a league id for an
         * import that cannot complete.
         */
        reason:
          'We could read this league, but not prove you have a team in it — that needs your ESPN ' +
          'account connected. Connect ESPN in Settings → Connected Accounts. That step needs a ' +
          'desktop browser once (it reads a cookie, and mobile browsers cannot); after that this ' +
          'league imports from any device.',
      }
    }
    const commissionerTeamIds = (payload.commissionerTeamIds ?? []).filter(Boolean)
    const viewerTeam = payload.teams.find((team) => team.teamId === viewerTeamId)
    // Use ESPN's own commissioner list: viewer in it → API-verified commissioner
    // (skips the attestation checkbox). Otherwise leave undefined so the caller
    // still requires the attestation — never hard-blocks a possibly-mis-detected
    // commissioner. (Change `: undefined` to `: false` if you want to hard-block
    // verified NON-commissioners instead.)
    const isCommissioner = commissionerTeamIds.includes(viewerTeamId) ? true : undefined
    return {
      ok: true,
      sourceManagerId: viewerTeam?.managerId ?? viewerTeamId,
      verification: 'api',
      isCommissioner,
    }
  } catch (err) {
    return {
      ok: false,
      notFound: err instanceof EspnImportLeagueNotFoundError,
      reason: err instanceof Error ? err.message : 'ESPN commissioner check failed.',
    }
  }
}

/**
 * Import Security Closure phase — real membership verification via MFL's
 * `TYPE=myleagues` export (see `fetchMflUserLeagues`). Proves the caller's
 * own linked API key is actually associated with the target league —
 * closes the "any authenticated user with any valid key can import any
 * MFL league" gap. Deliberately leaves `isCommissioner` undefined (not
 * `false`): MFL's real API has no commissioner/admin flag, confirmed
 * absent from every real response shape this codebase parses. A caller
 * requiring commissioner status must fall through to the attestation path
 * in `assertImportCommissioner` below — never silently treated as proven.
 */
async function checkMfl(appUserId: string, sourceLeagueId: string): Promise<CommissionerGateResult> {
  const auth = await getDecryptedAuth(appUserId, 'mfl')
  if (!auth?.apiKey) {
    return {
      ok: false,
      reason: 'Save your MFL API key under Settings → Connected Accounts before importing from MyFantasyLeague.',
    }
  }
  const { leagueId, season } = parseMflSourceInput(sourceLeagueId)
  try {
    const leagues = await fetchMflUserLeagues(auth.apiKey, season)
    const membership = leagues.find((l) => l.leagueId === leagueId)
    if (!membership) {
      return {
        ok: false,
        reason: 'You are not a member of that MFL league according to your linked API key.',
      }
    }
    return {
      ok: true,
      sourceManagerId: membership.franchiseId,
      verification: 'api',
      // Explicitly undefined, not false — MFL cannot determine this.
      isCommissioner: undefined,
    }
  } catch (err) {
    return {
      ok: false,
      notFound: err instanceof MflImportLeagueNotFoundError,
      reason: err instanceof Error ? err.message : 'MFL commissioner check failed.',
    }
  }
}

/**
 * Providers whose public APIs allow anyone to read league data, so any
 * authenticated user may import them — no membership token required.
 */
export const OPEN_READ_PROVIDERS: readonly ImportProvider[] = [
  'fantrax',
  'fleaflicker',
]

/**
 * Providers a full-league (playable) commit must have a commissioner ATTESTATION for
 * when commissioner status can't be API-verified. Union of:
 *  - MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER (mfl, espn, yahoo): real membership
 *    proven, commissioner unknowable → attest.
 *    ESPN and a connected Yahoo account are let through before this applies: see `membershipProven`.
 *  - OPEN_READ_PROVIDERS (fantrax, fleaflicker): public read, NO membership proof at all
 *    → attest. Closes the "any authenticated user can import" hole.
 */
const ATTESTATION_REQUIRED_PROVIDERS: readonly ImportProvider[] = [
  ...MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER,
  ...OPEN_READ_PROVIDERS,
]

export async function assertImportCommissioner(args: {
  appUserId: string
  provider: ImportProvider
  sourceLeagueId: string
  /** Optional self-attestation payload. Recorded when present; not required. */
  attestation?: AttestationInput
  /**
   * Phase 2.2 — when true, a full-league (playable) import is being requested and the
   * requester must be the source-league commissioner.
   *
   * Three real outcomes, per provider:
   *   - `isCommissioner === false` (Sleeper): fails closed immediately — the
   *     provider proved the requester is a member but NOT the commissioner.
   *   - `isCommissioner === undefined` with real membership proven (MFL, from
   *     the Import Security Closure phase): the provider cannot determine
   *     commissioner status at all. Real membership alone is not enough for a
   *     full-league commit — require an explicit, recorded attestation
   *     (`args.attestation.accepted === true`) before proceeding. This is a
   *     genuinely weaker guarantee than API-verified commissioner status and
   *     is always stamped `verification:'attestation'`, never `'api'`, so the
   *     audit trail never overstates what was actually proven.
   *   - `isCommissioner === true` (Sleeper only today): passes through.
   */
  requireCommissioner?: boolean
}): Promise<CommissionerGateResult> {
  const base = await resolveImportGate(args)
  if (!args.requireCommissioner || !base.ok) return base

  if (base.isCommissioner === false) {
    /*
     * ⚠ A VERIFIED MEMBER IS NOT ASKED TO CONFIRM ANYTHING.
     *
     * This used to return `requiresAttestation` and show "Needs your
     * confirmation", which was wrong twice over. It blocked the ordinary case —
     * most people are not commissioner of most leagues they play in — and the
     * thing it asked them to confirm was a claim they could not truthfully
     * make. Answering it did not add a fact; it added a click.
     *
     * The safety this gate exists for is already enforced ABOVE, by
     * `resolveImportGate`: a non-member never reaches this branch. Membership
     * was proven by the provider. Importing a league you are demonstrably in is
     * the product working, not a risk to mitigate.
     *
     * Stamped `verification: 'member'` — a NEW level that says precisely what
     * was established. That is a more honest audit trail than the attestation
     * it replaces, which recorded a commissioner claim from someone who had
     * just been told they were not the commissioner.
     */
    if (args.attestation?.accepted === true) {
      /*
       * A claim that does not match THIS request is a replayed one, and it is
       * still refused — passing it through as a member import would quietly
       * retire a guard that exists for a reason. The refusal is explicit so the
       * mismatch is visible rather than silently downgraded.
       */
      if (!attestationMatchesThisRequest(args.attestation, args)) {
        return {
          ...base,
          ok: false,
          isCommissioner: false,
          reason: 'That confirmation was for a different league or provider.',
        }
      }
      return { ...base, verification: 'attestation' }
    }
    return { ...base, ok: true, isCommissioner: false, verification: 'member' }
  }

  // Scoped explicitly to providers that went through REAL, active membership
  // verification but have no way to determine commissioner status. This
  // phase's own audit found the identical gap in ESPN and Yahoo, not just
  // MFL: `checkEspn`/`checkYahoo` already prove a real linked-account
  // membership but never set `isCommissioner`, and — before this fix — a
  // real member of ANY of these three providers could complete a
  // full-league commit with no commissioner claim at all. Deliberately NOT
  // applied to true open-read providers (Fantrax, Fleaflicker), which never
  // attempt any verification and must keep their existing "any
  // authenticated user" behavior unchanged — extending it there would
  // silently regress a working import path, exactly what this phase's hard
  // guardrails warn against.
  /*
   * ESPN: PROVEN MEMBERSHIP IS ENOUGH. BEING THE COMMISSIONER IS NOT THE BAR.
   *
   * `checkEspn` only reaches `ok: true` when the league payload carries a
   * `viewerTeamId` — the caller's own linked ESPN account holds a team in THIS
   * league. That is real, active membership verification, the same strength
   * Sleeper proves, and it is reported as `verification: 'api'`.
   *
   * What ESPN cannot report is commissioner status for a viewer who is not on its
   * commissioner list, so `isCommissioner` comes back `undefined` and the request
   * used to fall into the attestation branch below — asking an ordinary manager to
   * swear they are the commissioner in order to import a league they demonstrably
   * play in. Sleeper's equivalent case does not do that: an established
   * non-commissioner member returns `verification: 'member'` and is allowed
   * through, a few lines above. ESPN now matches it.
   *
   * ⚠ THIS DOES NOT REOPEN WHAT THE ATTESTATION BRANCH CLOSED. That hole was "any
   * authenticated user can import any league", and it belongs to the OPEN_READ
   * providers, which attempt no verification at all. ESPN still requires a linked
   * account owning a team in this specific league; without one, `checkEspn`
   * returns `ok: false` ("Link the ESPN account that manages this league…") long
   * before control reaches here. A stranger with only a league ID still cannot
   * import it.
   */
  /*
   * YAHOO THE SAME WAY (owner's decision, 2026-12-24): `checkYahoo` answers `ok` only when Yahoo names a team in
   * this league as the connected account's own.
   *
   * 🛑 A PASTED YAHOO LEAGUE IS NOT THAT, and must stay below. It carries the same provider and the same
   * `verification: 'api'`, but only proves this account pasted the pages, which anyone who can see them can do.
   */
  const membershipProven =
    args.provider === 'espn' || (args.provider === 'yahoo' && !isYahooSnapshotSourceId(args.sourceLeagueId))
  if (membershipProven && base.isCommissioner === undefined && base.verification === 'api') {
    /*
     * ⚠ NOT REQUIRING AN ATTESTATION IS NOT THE SAME AS IGNORING A BAD ONE.
     * This returned `member` unconditionally, which quietly retired the replay
     * guard for ESPN: a payload claiming it was confirmed for Yahoo, or for a
     * different league, was accepted without comment. It grants no access that
     * proven membership had not already granted — but a mismatched claim is a
     * client bug or a replayed one, and swallowing it hides both. The sibling
     * branch below refuses exactly this and says why; ESPN now matches it.
     */
    if (args.attestation?.accepted === true && !attestationMatchesThisRequest(args.attestation, args)) {
      return {
        ...base,
        ok: false,
        isCommissioner: false,
        reason: 'That confirmation was for a different league or provider.',
      }
    }
    /*
     * Stamped `member`, not `attestation`, even when one was supplied: the
     * audit trail should record what was PROVEN — membership — rather than a
     * commissioner claim that played no part in the decision.
     */
    return { ...base, ok: true, verification: 'member' }
  }

  if (
    base.isCommissioner === undefined &&
    base.verification === 'api' &&
    ATTESTATION_REQUIRED_PROVIDERS.includes(args.provider)
  ) {
    if (args.attestation?.accepted === true && attestationMatchesThisRequest(args.attestation, args)) {
      return { ...base, verification: 'attestation' }
    }
    /*
     * ⚠ LEFT ALONE ON PURPOSE, AND NOT THE CASE THE FOUNDER HIT.
     *
     * This branch is `isCommissioner === undefined` — the provider could not
     * tell us either way. That is a genuinely different situation from Sleeper's
     * definite "member, not commissioner", and one of these providers is
     * open-read, where this gate is what closed the "any authenticated user"
     * hole. Removing the attestation here would reopen it.
     */
    return {
      ...base,
      ok: false,
      requiresAttestation: true,
      reason: `${gateProviderLabel(args.provider)} cannot verify commissioner status automatically — confirm you are the league commissioner to continue.`,
    }
  }

  /*
   * A Fantrax member proven by their own Secret ID (`checkFantrax`) passes as `member` and is
   * never asked to attest — correct, most members are not the commissioner. But one who IS, and
   * sends an accepted attestation anyway, must not have it ignored: Fantrax reports no commissioner
   * at all, so the attestation is the only way that role can ever be recorded.
   */
  if (
    base.verification === 'member' &&
    base.isCommissioner === undefined &&
    OPEN_READ_PROVIDERS.includes(args.provider) &&
    args.attestation?.accepted === true &&
    attestationMatchesThisRequest(args.attestation, args)
  ) {
    return { ...base, verification: 'attestation' }
  }

  return base
}

/**
 * The attestation an import route passes to the gate, read from its request body. It keeps the
 * client's `confirmedProvider` / `confirmedSourceLeagueId`: the routes used to rebuild the object
 * from `accepted` and `statement` only, so `attestationMatchesThisRequest` never had anything to
 * compare and a confirmation made for one league was accepted for any other.
 */
export function attestationFromRequestBody(raw: unknown): AttestationInput | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const a = raw as Record<string, unknown>
  if (a.accepted !== true) return undefined
  return {
    accepted: true,
    ...(typeof a.statement === 'string' ? { statement: a.statement } : {}),
    ...(typeof a.confirmedProvider === 'string'
      ? { confirmedProvider: a.confirmedProvider as ImportProvider }
      : {}),
    ...(typeof a.confirmedSourceLeagueId === 'string'
      ? { confirmedSourceLeagueId: a.confirmedSourceLeagueId.trim() }
      : {}),
  }
}

/**
 * True when a passed gate leaves commissioner status UNKNOWN and an attestation would settle it:
 * a proven member (Fantrax Secret ID) of a provider that reports no commissioner. The preview
 * tells the import screen so it can offer "I'm the commissioner" — without it the user is never
 * asked, the commit never carries an attestation, and the role can never be recorded.
 */
export function gateAllowsCommissionerConfirm(
  gate: CommissionerGateResult,
  provider: ImportProvider,
): boolean {
  return (
    gate.ok &&
    gate.verification === 'member' &&
    gate.isCommissioner === undefined &&
    OPEN_READ_PROVIDERS.includes(provider)
  )
}

/**
 * Commissioner Import Attestation UI phase — Part 4 server enforcement.
 * An attestation that echoes a `confirmedProvider`/`confirmedSourceLeagueId`
 * not matching THIS request's own server-derived `provider`/`sourceLeagueId`
 * is rejected outright (fails closed, same as no attestation at all) — this
 * is what makes "attestation for a different provider/league" a real,
 * testable rejection rather than a structurally-impossible no-op. Fields
 * left `undefined` by the caller are not compared (backward compatible with
 * any caller that hasn't been upgraded to send them).
 */
function attestationMatchesThisRequest(
  attestation: AttestationInput,
  args: { provider: ImportProvider; sourceLeagueId: string },
): boolean {
  if (attestation.confirmedProvider !== undefined && attestation.confirmedProvider !== args.provider) {
    return false
  }
  if (
    attestation.confirmedSourceLeagueId !== undefined &&
    attestation.confirmedSourceLeagueId !== args.sourceLeagueId
  ) {
    return false
  }
  return true
}

/**
 * Fantrax: the Secret ID is the only real identity this provider offers.
 *
 * Fantrax is an OPEN_READ provider — a league id is public, anyone can read any league,
 * and the attestation branch is exactly what stops "any authenticated user imports any
 * league". That remains true, unchanged, for a caller with no credential stored.
 *
 * But `getFantraxLeagues` is keyed on the caller's OWN Secret ID and names the teams it
 * owns. When it confirms the team being imported is theirs, that is real membership
 * verification — the same strength `checkEspn` and `checkSleeper` provide — and asking
 * them to additionally swear they are the commissioner is the same wrong question ESPN
 * was asking. Observed live: a verified league member, importing their own team, was
 * shown "fantrax cannot verify commissioner status automatically".
 *
 * ⚠ FAILS BACK, NEVER OPEN. A missing credential, an API failure, a malformed sourceId,
 * a league the caller does not appear in, or any throw — every one returns the plain
 * open-read result, leaving the attestation exactly as strict as it is today. This can
 * only ever UPGRADE a caller to verified, and only on a positive answer from Fantrax.
 */
async function checkFantrax(
  appUserId: string,
  sourceLeagueId: string,
): Promise<CommissionerGateResult> {
  /* What an OPEN_READ provider resolves to today — the fallback for every path below. */
  const openRead: CommissionerGateResult = { ok: true, verification: 'api' }
  try {
    const native = sourceLeagueId.trim().match(/^fantrax-league:([^|]+)\|(.+)$/i)
    if (!native?.[1] || !native[2]) return openRead
    const leagueId = native[1].trim()
    const teamName = native[2].trim()

    const auth = await getDecryptedAuth(appUserId, 'fantrax')
    const secretId = auth?.apiKey?.trim()
    if (!secretId) return openRead

    const { getFantraxLeagues } = await import('./fantrax/fantraxApi')
    const res = await getFantraxLeagues(secretId)
    if (!res.ok) return openRead

    const wanted = teamName.toLowerCase()
    const owns = res.data.some(
      (league) =>
        league.leagueId === leagueId &&
        league.teamNames.some((name) => name.trim().toLowerCase() === wanted),
    )
    if (!owns) return openRead

    return { ok: true, sourceManagerId: teamName, verification: 'member' }
  } catch {
    return openRead
  }
}

async function resolveImportGate(args: {
  appUserId: string
  provider: ImportProvider
  sourceLeagueId: string
}): Promise<CommissionerGateResult> {
  if (args.provider === 'sleeper') {
    return checkSleeper(args.appUserId, args.sourceLeagueId)
  }
  if (args.provider === 'yahoo') {
    return checkYahoo(args.appUserId, args.sourceLeagueId)
  }
  if (args.provider === 'espn') {
    return checkEspn(args.appUserId, args.sourceLeagueId)
  }
  if (args.provider === 'mfl') {
    return checkMfl(args.appUserId, args.sourceLeagueId)
  }
  /* Before the open-read fallback: a stored Secret ID can prove real membership, and a
     proven member should not be asked to attest to being the commissioner. */
  if (args.provider === 'fantrax') {
    return checkFantrax(args.appUserId, args.sourceLeagueId)
  }
  if (OPEN_READ_PROVIDERS.includes(args.provider)) {
    // Public-read providers: any authenticated user can import.
    return { ok: true, verification: 'api' }
  }
  return {
    ok: false,
    reason: `${gateProviderLabel(args.provider)} imports are not yet supported.`,
  }
}

/**
 * Import Security Closure phase — Part 10 audit evidence. Records how
 * commissioner status was established for this import — `'api'`
 * (provider-verified, e.g. Sleeper's `is_owner`), `'attestation'`
 * (user-attested, e.g. MFL), or `'membership-only'` (no commissioner claim
 * required for this import, e.g. a preview or a non-full-league Fantrax
 * import) — so the League's own audit trail can always answer "was this
 * provider-verified or user-attested" without inferring it from other
 * fields. Additive: writes into the same `League.settings` JSON bag
 * `recordImportAttestation` already uses, no schema change, no PII/secret
 * values recorded.
 */
export async function recordCommissionerVerificationMethod(args: {
  leagueId: string
  appUserId: string
  provider: ImportProvider
  sourceLeagueId: string
  method: 'api' | 'attestation' | 'membership-only'
  sourceManagerId?: string | null
  /** Commissioner Import Attestation UI phase — the same commit's `runId` (`persistImportWithCanonicalAudit`), so this evidence is traceable to one specific import request. */
  importRunId?: string | null
}): Promise<void> {
  const { prisma } = await import('@/lib/prisma')
  try {
    const current = await prisma.league.findUnique({
      where: { id: args.leagueId },
      select: { settings: true },
    })
    const merged = {
      ...((current?.settings as Record<string, unknown> | null) ?? {}),
      commissionerVerification: {
        appUserId: args.appUserId,
        provider: args.provider,
        sourceLeagueId: args.sourceLeagueId,
        method: args.method,
        sourceManagerId: args.sourceManagerId ?? null,
        importRunId: args.importRunId ?? null,
        recordedAt: new Date().toISOString(),
      },
    }
    await prisma.league.update({
      where: { id: args.leagueId },
      data: { settings: merged as never },
    })
  } catch (err) {
    console.warn('[commissionerGate] commissioner-verification audit write failed:', err)
  }
}

/**
 * Record a commissioner attestation on the newly-imported league so the
 * claim is auditable. Also writes to console.warn for ops visibility.
 */
/**
 * Version tag for the attestation's required legal language
 * (`CommissionerAttestationPanel`'s checkbox label). Bump this whenever that
 * wording changes so a historical attestation record stays distinguishable
 * from what a user would agree to today — the record itself is immutable
 * audit evidence, not something rewritten in place when copy changes.
 */
const COMMISSIONER_ATTESTATION_TEXT_VERSION = 'v1'

export async function recordImportAttestation(args: {
  leagueId: string
  appUserId: string
  provider: ImportProvider
  sourceLeagueId: string
  attestation: AttestationInput
  /** Commissioner Import Attestation UI phase — same commit's `runId`, for audit traceability. */
  importRunId?: string | null
}): Promise<void> {
  const { leagueId, appUserId, provider, sourceLeagueId, attestation, importRunId } = args
  const { prisma } = await import('@/lib/prisma')
  try {
    const current = await prisma.league.findUnique({
      where: { id: leagueId },
      select: { settings: true },
    })
    const merged = {
      ...((current?.settings as Record<string, unknown> | null) ?? {}),
      commissionerAttestation: {
        appUserId,
        provider,
        sourceLeagueId,
        accepted: attestation.accepted,
        statement: (attestation.statement ?? '').slice(0, 500),
        textVersion: COMMISSIONER_ATTESTATION_TEXT_VERSION,
        importRunId: importRunId ?? null,
        recordedAt: new Date().toISOString(),
      },
    }
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: merged as never },
    })
  } catch (err) {
    console.warn('[commissionerGate] attestation audit write failed:', err)
  }
}

/**
 * Make an accepted attestation MEAN something: mark the importer's own team, and the league row
 * they own, as commissioner.
 *
 * 🛑 RECORDING THE CLAIM WAS NOT ENOUGH, AND FOR FANTRAX IT WAS EVERYTHING. The C badge
 * (`resolveViewerLeagueCommissioner`) and the commissioner hub (`leagueHome`) read only
 * `LeagueTeam.isCommissioner` / `League.isCommissioner`. Sleeper, ESPN and Yahoo fill those from
 * their own APIs; Fantrax has no commissioner field anywhere, so the attestation is the only
 * evidence there will ever be — and it landed in `settings` as an audit note and nowhere else.
 * Measured on production 2026-10-31: a 140-team Fantrax league, attestation accepted, zero
 * commissioner teams, so its commissioner had no C and no hub.
 *
 * Scoped to the league row THIS user owns and the team THIS user has claimed — never another
 * account's row (a cross-account join must not turn a checkbox into control of someone else's
 * league) and never a team they have not claimed.
 */
export async function applyAttestedCommissioner(args: {
  leagueId: string
  appUserId: string
}): Promise<{ teamsUpdated: number }> {
  const { prisma } = await import('@/lib/prisma')
  try {
    const league = await prisma.league.updateMany({
      where: { id: args.leagueId, userId: args.appUserId },
      data: { isCommissioner: true },
    })
    if (league.count === 0) return { teamsUpdated: 0 }
    const teams = await prisma.leagueTeam.updateMany({
      where: { leagueId: args.leagueId, claimedByUserId: args.appUserId },
      data: { isCommissioner: true },
    })
    return { teamsUpdated: teams.count }
  } catch (err) {
    console.warn('[commissionerGate] attested commissioner write failed:', err)
    return { teamsUpdated: 0 }
  }
}
