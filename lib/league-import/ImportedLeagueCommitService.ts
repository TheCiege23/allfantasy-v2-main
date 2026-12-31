import { IMPORTED_POINTS_AGAINST_KEY, importedPointsAgainstSnapshot } from './importedPointsAgainst'
import { clearPlayoffFieldForGuillotine } from './guillotineNoPlayoffs'
import { randomUUID } from 'crypto'
import { Prisma, type LeagueSport } from '@prisma/client'
import { waitUntil } from '@vercel/functions'
import { prisma } from '@/lib/prisma'
import { calculateAndSaveRank } from '@/lib/rank/calculateRank'
import { importSleeperSurvivalById } from '@/lib/league-import/sleeper/importSurvival'
import { deriveImportStatsFromNormalized } from '@/lib/rank/deriveImportStatsFromNormalized'
import { SETTINGS_SNAPSHOT_VERSION } from '@/lib/league-contract/types'
import { readBackfillOutcome, backfillSettingsPatch } from '@/lib/league-import/backfillOutcome'
import { holdStoredConceptWhenUnconfident, isDynastyForWrite, leagueTypeForUpdate } from '@/lib/league-import/leagueTypeWrite'
import { resolveSeasonPlacement, seasonPlacementTeamIds, seasonPlacementUpdate } from '@/lib/league-import/seasonPlacement'
import { championTeamLink } from '@/lib/league-import/championTeamLink'
import { completedImportSeasonFields } from '@/lib/season-recap/importedSeasonFields'
import { IMPORT_COVERAGE_SETTINGS_KEY } from '@/lib/league-import/importCoverageSummary'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { clearLeagueTombstone, tombstoneKeyFor } from '@/lib/league-delete/leagueTombstones'
import { convertedLeagueMessage, findConvertedLeague } from '@/lib/league/nativeConversionLookup'
import { espnCommitTransactionRows } from './espn/espnTransactionFacts'
import { persistProviderTransactionFacts, type ProviderTransactionFactInput } from '@/lib/league-import/persistProviderTransactionFacts'
import type { ImportWarningRecord } from '@/lib/league-import/types'
import { carryAfOwnedLeagueSettings } from '@/lib/league/afOwnedLeagueSettings'
import { withLastSeasonsSkin } from '@/lib/league/leagueSkinNextSeason'
import { hasIdpRosterSlot } from './idpRosterSlots'
import { IMPORT_CO_COMMISSIONERS_KEY, importCoCommissionerIds } from '@/lib/league/tournamentCoCommissioners'
import { notifyCommissionerOfJoin, notifyLeagueMatesOfJoin } from '@/lib/league-join/notifyCommissionerOfJoin'
import { joinExistingLeagueAsLeagueMate, otherAccountsCopy, type OtherAccountsLeague } from './joinExistingLeagueAsLeagueMate'
import { equivalentPlatformLeagueIds } from './samePlatformLeague'
import { trySaveIdentityMappings } from './identityMappingStore'
import { planOtherPastedYahooCopies } from './yahoo/pastedYahooCopies'
import { yahooAnsweredForPastedLeague } from './yahoo/pastedLeagueGoesLive'
import { pastedPagesReadAt } from './yahoo/pastedYahooLeague'
import { releaseSeasonRosterKeys } from '@/lib/league-runtime/releaseSeasonRosterKeys'
import { isPastedYahooLeagueSettings, isYahooSnapshotYahooSettings } from './yahoo/snapshot/yahooSnapshotModel'
import type {
  CanonicalImportBundle,
  ImportProvider,
  NormalizedImportResult,
  NormalizedReturnedPick,
  NormalizedTradedPick,
} from './types'

export class ImportedLeagueConflictError extends Error {}

/**
 * The provider league was switched to AllFantasy in place (lib/league/nativeConversionLookup.ts). A conflict, so every
 * route that already answers ImportedLeagueConflictError with a 409 refuses it too; routes that know it name the league.
 */
export class ImportedLeagueConvertedError extends ImportedLeagueConflictError {
  constructor(readonly leagueId: string, leagueName: string) {
    super(convertedLeagueMessage(leagueName))
  }
}

/**
 * Another account already holds this league, and this importer could not be placed in it (the provider
 * did not vouch for them). No second copy is made; they join through the commissioner's invite link.
 */
export class ImportedLeagueAlreadyHereError extends Error {}

/**
 * Pages were pasted for a league this account already has and Yahoo already keeps up to date. Never written,
 * not even with "Update my existing league": a paste is older than what is there and names its teams by where
 * they stood that day. Its own error, because "update it instead" is the one answer that must not be offered.
 */
export class ImportedLeagueAlreadyLiveError extends Error {
  constructor(readonly leagueId: string) {
    super("You already have this league, and it updates from Yahoo by itself. There's nothing to paste.")
  }
}

/**
 * The user previously DELETED this league and has not confirmed they want it
 * back. Distinct from `ImportedLeagueConflictError`, which means the opposite
 * (the league is already here) — conflating them would send the UI to a "you
 * already have this" message for a league the user cannot currently see.
 *
 * Carries the identity so the route can echo it back and the import page can
 * put a specific league in its confirmation prompt.
 */
export class ImportedLeagueTombstonedError extends Error {
  constructor(
    message: string,
    readonly tombstone: {
      platform: string
      platformLeagueId: string
      leagueName: string | null
      deletedAt: Date | null
    },
  ) {
    super(message)
  }
}

export interface PersistImportedLeagueOptions {
  userId: string
  provider: ImportProvider
  normalized: NormalizedImportResult
  allowUpdateExisting?: boolean
  /**
   * The user has seen "you deleted this before" and said yes anyway.
   *
   * ⚠ Default false, and it must stay a default-false OPT-IN. Defaulting this
   * to true would make every existing caller silently bypass the tombstone and
   * turn the whole feature off without a single call site changing.
   */
  confirmReimportOfDeleted?: boolean
  /** When set, merges canonical `SettingsSnapshot` + concept rules into `League.settings` and top-level league fields. */
  canonicalBundle?: CanonicalImportBundle
  /**
   * The importing user's manager id on the source platform, from the
   * commissioner gate. Used to claim their own team — see the note on
   * `bootstrapLeagueFromNormalizedImport`. Optional so the callers that do not
   * run the gate (the legacy per-provider routes) behave exactly as before.
   */
  importerSourceManagerId?: string | null
  /**
   * The team the importer SAID is theirs (`source_team_id`), for a provider that cannot tell us.
   * Already validated by the caller against this league's own rosters.
   *
   * 🛑 NOT A SECOND SPELLING OF `importerSourceManagerId`, AND IT MUST NEVER BECOME ONE. That field
   * is provider-proven and also drives `claimExistingLeagueForMember`, which attaches the caller to
   * ANOTHER account's league. This one is a person's own say-so, so it reaches exactly one place:
   * the bootstrap's claim on the league row THIS request writes — and even there it never takes a
   * team somebody already holds.
   */
  importerSourceTeamId?: string | null
  /**
   * True only when the commissioner gate PROVED, from the provider's own API, that the importer is
   * the source league's commissioner (`isCommissioner === true && verification === 'api'`). Never a
   * self-attestation. It lets a commissioner with no team of their own join a league another account
   * already imported, as a co-commissioner, instead of creating a duplicate copy of it.
   */
  importerIsProvenCommissioner?: boolean
  /**
   * Refuse to create this league when another account already holds it and this importer could not be
   * placed in it. Set by the import route; other callers (a commissioner's own tools) keep creating.
   */
  refuseSecondCopy?: boolean
  /**
   * Bring this one league up to date from a read ANOTHER account made, as `userId`'s league. Nothing else is
   * done in that person's name: no league is created if theirs has gone in the meantime, and the reader's own
   * record is not filed as theirs. Set only for a pasted Yahoo copy; see `planOtherPastedYahooCopies`.
   */
  refreshLeagueId?: string
}

export interface PersistImportedLeagueResult {
  league: {
    id: string
    name: string
    sport: string
  }
  historicalBackfill: unknown
  existed: boolean
  /**
   * True when this call attached the caller to a League ANOTHER account already imported,
   * rather than creating a new one. See `claimExistingLeagueForMember`. The UI must not say
   * "your league has been imported" for this case — nothing of theirs was imported, they were
   * recognised as an existing member of a league that was already on AllFantasy.
   */
  joinedExisting: boolean
  /** How a team-less league mate joined an existing copy; unset for a team claim or a commissioner. */
  joinedAs?: 'co_owner' | 'viewer'
  /** This import turned the account's own pasted copy of the league into one that updates from the provider. */
  pastedCopyNowLive?: boolean
  /**
   * Post-create steps that did not complete.
   *
   * 🛑 EVERY ONE OF THESE USED TO BE `try { } catch { console.warn }` AND NOTHING ELSE, SO AN
   * IMPORT COULD RETURN 200 WITH A LEAGUE ID AND NO ROSTERS IN IT. `bootstrapLeagueFromImport`
   * is the step that writes every LeagueTeam and Roster row; when it threw, the league row
   * still existed, the route still answered `{ leagueId, name, sport }`, and the screen still
   * said "Imported". The only trace was a server console line no user can reach — the same
   * shape as the bulk-import failure that started this whole piece of work.
   *
   * Empty means every step completed. Non-empty is NOT a failed import: the league is real
   * and usable, and re-running the affected step is cheap. It is a statement of what is
   * missing, which is the thing the product could not previously make.
   */
  incompleteSteps: ImportWarningRecord[]
}

function resolveImportedLeagueSport(normalized: NormalizedImportResult): LeagueSport {
  return normalizeToSupportedSport(normalized.league.sport)
}

/**
 * Tier 0 (Block C) — extract League row columns from `normalized.league.*`
 * (populated by the provider mapper's Tier 0 block). Only defined values are
 * emitted, so any absent field preserves its Prisma column default. Numeric
 * types coerce integers; boolean types accept the mapper's normalized booleans.
 *
 * IMPORTANT: additive by design. Callers spread this last into `leaguePayload`
 * so any value the mapper populated wins over the defaults, but a mapper that
 * doesn't populate a field is fully backward-compatible.
 */
export function buildTier0LeagueColumnPatch(
  normalized: NormalizedImportResult,
): Record<string, unknown> {
  const l = normalized.league
  const out: Record<string, unknown> = {}
  const setIfNum = (key: string, v: unknown): void => {
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v
  }
  const setIfBool = (key: string, v: unknown): void => {
    if (typeof v === 'boolean') out[key] = v
  }
  const setIfStr = (key: string, v: unknown): void => {
    if (typeof v === 'string' && v.length > 0) out[key] = v
  }

  setIfBool('bestBallMode', l.best_ball)

  // Waiver + trade window
  setIfStr('waiverType', l.waiver_type)
  setIfNum('waiverBudget', l.faab_budget ?? undefined)
  setIfNum('waiverMinBid', l.waiver_bid_min)
  setIfNum('tradeDeadlineWeek', l.trade_deadline_week)
  // Sleeper `trade_review_days` in DAYS → AF `tradeReviewHours` in HOURS.
  if (typeof l.trade_review_days === 'number' && Number.isFinite(l.trade_review_days)) {
    out.tradeReviewHours = Math.max(0, l.trade_review_days * 24)
  }
  setIfBool('draftPickTrading', l.pick_trading)

  // Playoffs
  setIfNum('playoffStartWeek', l.playoff_start_week)
  setIfNum('playoffTeams', l.playoff_teams)

  // Reserve + taxi
  setIfNum('irSlots', l.reserve_slots)
  setIfNum('taxiSlots', l.taxi_slots)
  setIfNum('taxiYearsLimit', l.taxi_years)
  setIfBool('taxiAllowNonRookies', l.taxi_allow_vets)
  setIfNum('taxiDeadlineWeek', l.taxi_deadline_week)
  setIfNum('keeperCount', l.max_keepers)

  // IR eligibility flags
  setIfBool('irAllowCovid', l.reserve_allow_cov)
  setIfBool('irAllowSuspended', l.reserve_allow_sus)
  setIfBool('irAllowOut', l.reserve_allow_out)
  setIfBool('irAllowNA', l.reserve_allow_na)
  setIfBool('irAllowDNR', l.reserve_allow_dnr)
  setIfBool('irAllowDoubtful', l.reserve_allow_doubtful)

  /*
   * Best ball — the provider's own flag (Sleeper `settings.best_ball`), so every surface that
   * already reads `League.bestBallMode` (portfolio facet, the Chimmy lineup check, autocoach,
   * start/sit, the league shell's Best Ball tab) agrees with the game-day list. Guap's decision,
   * 2026-09-27. Absent flag → no key → the column keeps its value.
   *
   * ⚠ THE SLEEPER MAPPER WRITES 1 / 0, NOT A BOOLEAN (#1371), so `setIfBool` alone would never fire.
   *
   * ⚠ ONE CONSUMER READ IT AS "TRADES OFF": `resolveLeagueTradeSettings` blocked every trade in a
   * best-ball league, which is AllFantasy's native best-ball default — not Sleeper's, where best-ball
   * leagues trade. That rule is now scoped to native leagues (tradeSettingsResolver.ts), or this
   * line would have made Chimmy refuse trade cards in every imported best-ball league.
   */
  const bestBall = l.best_ball
  if (bestBall === 1 || bestBall === true) out.bestBallMode = true
  else if (bestBall === 0 || bestBall === false) out.bestBallMode = false

  return out
}

/**
 * Block F — persist normalized future traded draft picks into `future_draft_picks`.
 *
 * Uses a parameterized bulk INSERT keyed on the composite unique
 * `(leagueId, pickSeason, round, originalRosterId)`. The conflict update keeps
 * re-imports idempotent while reducing a full league's pick inventory to one
 * database round trip per bounded batch.
 *
 * Schema limitation acknowledged: Sleeper's `previous_owner_id` has no dedicated
 * column on `future_draft_picks`. It's dropped here with an inline comment; a
 * future schema addition can wire it up from the already-normalized field on
 * `NormalizedTradedPick` without a mapper rewrite.
 *
 * Exported for testability; not part of the public import API.
 */
export async function persistTradedPicks(
  leagueId: string,
  picks: NormalizedTradedPick[],
): Promise<{ written: number; skipped: number; leftAlone: number }> {
  if (!Array.isArray(picks) || picks.length === 0) {
    return { written: 0, skipped: 0, leftAlone: 0 }
  }
  let skipped = 0
  const deduplicated = new Map<string, { pick: NormalizedTradedPick; inputCount: number }>()
  for (const pick of picks) {
    // Defensive: mapper already filters these, but guard the persistence layer
    // too so a malformed row can never crash the whole loop.
    if (
      !pick ||
      typeof pick.season !== 'number' ||
      typeof pick.round !== 'number' ||
      typeof pick.original_roster_id !== 'string' ||
      typeof pick.current_owner_roster_id !== 'string'
    ) {
      skipped++
      continue
    }
    const key = `${pick.season}\u0000${pick.round}\u0000${pick.original_roster_id}`
    const previous = deduplicated.get(key)
    // Last ownership wins, matching the old sequential upsert behavior. Keep the
    // input count so the public result remains compatible when a provider repeats a row.
    deduplicated.set(key, { pick, inputCount: (previous?.inputCount ?? 0) + 1 })
  }

  const rows = [...deduplicated.values()]
  const keyOf = (season: number, round: number, original: string) => `${season}\u0000${round}\u0000${original}`
  const writeBatch = async (
    batch: typeof rows,
  ): Promise<{ written: number; skipped: number; leftAlone: number }> => {
    if (batch.length === 0) return { written: 0, skipped: 0, leftAlone: 0 }
    try {
      const values = batch.map(({ pick }) => Prisma.sql`(
        ${randomUUID()}, ${leagueId}, ${pick.season}, ${pick.round},
        ${pick.original_roster_id}, ${pick.current_owner_roster_id}, ${pick.traded !== false}, NOW(), NOW()
      )`)
      /*
       * 🛑 A PROVIDER NEVER OVERRULES WHAT HAPPENED IN THE APP. An existing row is updated only
       * when BOTH hold:
       *   - no AllFantasy trade moved it (`sourceTradeId` is null). An in-app trade, or a pick
       *     term that rolled a protected pick over, stamps the trade's id; the provider knows
       *     nothing about either, and a sync would silently hand the pick back.
       *   - it is still active. A pick used in a draft or forfeited is settled history.
       * The same two conditions `clearReturnedTradedPicks` below has always applied to its delete.
       * A new row (no conflict) is always inserted.
       *
       * ⚠ `RETURNING` IS HOW THE COUNT STAYS TRUE. A row the conflict clause declines is not an
       * error and is not returned, so counting the batch would report it as written. Only the
       * keys that come back were stored; the rest are `leftAlone`.
       */
      const stored = await prisma.$queryRaw<Array<{ pickSeason: number; round: number; originalRosterId: string }>>`
        INSERT INTO "future_draft_picks" (
          "id", "leagueId", "pickSeason", "round", "originalRosterId",
          "currentOwnerId", "traded", "createdAt", "updatedAt"
        )
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("leagueId", "pickSeason", "round", "originalRosterId")
        DO UPDATE SET
          "currentOwnerId" = EXCLUDED."currentOwnerId",
          "traded" = EXCLUDED."traded",
          "updatedAt" = NOW()
        WHERE "future_draft_picks"."sourceTradeId" IS NULL
          AND "future_draft_picks"."status" = 'active'
        RETURNING "pickSeason", "round", "originalRosterId"
      `
      const storedKeys = new Set(
        (Array.isArray(stored) ? stored : []).map((row) =>
          keyOf(Number(row.pickSeason), Number(row.round), String(row.originalRosterId)),
        ),
      )
      let written = 0
      let leftAlone = 0
      for (const row of batch) {
        if (storedKeys.has(keyOf(row.pick.season, row.pick.round, row.pick.original_roster_id))) {
          written += row.inputCount
        } else {
          leftAlone += row.inputCount
        }
      }
      return { written, skipped: 0, leftAlone }
    } catch {
      // Keep the old partial-success contract: isolate a bad record instead of
      // discarding the whole provider response. Healthy imports take one call;
      // only a failed batch pays the recursive split cost.
      if (batch.length === 1) {
        return { written: 0, skipped: batch[0].inputCount, leftAlone: 0 }
      }
      const midpoint = Math.ceil(batch.length / 2)
      const left = await writeBatch(batch.slice(0, midpoint))
      const right = await writeBatch(batch.slice(midpoint))
      return {
        written: left.written + right.written,
        skipped: left.skipped + right.skipped,
        leftAlone: left.leftAlone + right.leftAlone,
      }
    }
  }

  const FUTURE_PICK_BATCH_SIZE = 250
  let written = 0
  let leftAlone = 0
  for (let offset = 0; offset < rows.length; offset += FUTURE_PICK_BATCH_SIZE) {
    const result = await writeBatch(rows.slice(offset, offset + FUTURE_PICK_BATCH_SIZE))
    written += result.written
    skipped += result.skipped
    leftAlone += result.leftAlone
  }
  return { written, skipped, leftAlone }
}

/**
 * Remove stored traded-pick rows for picks the provider now reports as home.
 *
 * 🛑 WITHOUT THIS A TRADED-BACK PICK NEVER COMES BACK. `persistTradedPicks` only
 * ever upserts picks that are currently away from their original team. A pick
 * traded A -> B and later B -> A drops out of that list, so its row was left
 * saying B holds it — permanently, with nothing red anywhere.
 *
 * ⚠ DELETE, NOT "SET OWNER BACK". For an imported league this table holds a row
 * only for a pick that has moved; a team's own pick is the absence of a row
 * (see `futurePickInventory.ts`). Removing the row restores exactly that state.
 *
 * ⚠ NARROW ON PURPOSE. A row is removed only when ALL of these hold:
 *   - the provider named that exact pick (league, season, round, original team)
 *   - it is marked traded and its holder differs from its original team
 *   - no AllFantasy trade moved it (`sourceTradeId` is null) — a trade made in
 *     the app is not the provider's to undo
 *   - it is still active (not used in a draft, not forfeited)
 * So an empty or wrong `picks` list can only ever remove nothing.
 *
 * Exported for testability; not part of the public import API.
 */
export async function clearReturnedTradedPicks(
  leagueId: string,
  picks: NormalizedReturnedPick[],
): Promise<{ cleared: number; skipped: number }> {
  if (!Array.isArray(picks) || picks.length === 0) return { cleared: 0, skipped: 0 }

  let skipped = 0
  const unique = new Map<string, NormalizedReturnedPick>()
  for (const pick of picks) {
    if (
      !pick ||
      typeof pick.season !== 'number' || !Number.isFinite(pick.season) ||
      typeof pick.round !== 'number' || !Number.isFinite(pick.round) ||
      typeof pick.original_roster_id !== 'string' || !pick.original_roster_id
    ) {
      skipped++
      continue
    }
    unique.set(`${pick.season}\u0000${pick.round}\u0000${pick.original_roster_id}`, pick)
  }

  const rows = [...unique.values()]
  const RETURNED_PICK_BATCH_SIZE = 500
  let cleared = 0
  for (let offset = 0; offset < rows.length; offset += RETURNED_PICK_BATCH_SIZE) {
    const values = rows
      .slice(offset, offset + RETURNED_PICK_BATCH_SIZE)
      .map((pick) => Prisma.sql`(${pick.season}::int, ${pick.round}::int, ${pick.original_roster_id}::text)`)
    cleared += await prisma.$executeRaw`
      DELETE FROM "future_draft_picks" AS f
      USING (VALUES ${Prisma.join(values)}) AS home("pickSeason", "round", "originalRosterId")
      WHERE f."leagueId" = ${leagueId}
        AND f."pickSeason" = home."pickSeason"
        AND f."round" = home."round"
        AND f."originalRosterId" = home."originalRosterId"
        AND f."traded" = TRUE
        AND f."currentOwnerId" <> f."originalRosterId"
        AND f."sourceTradeId" IS NULL
        AND f."status" = 'active'
    `
  }
  return { cleared, skipped }
}

function resolveImportedLeagueVariant(normalized: NormalizedImportResult): string | null {
  const leagueData = normalized.league as Record<string, unknown>
  const explicit =
    leagueData.league_variant ??
    leagueData.leagueVariant ??
    leagueData.variant
  if (typeof explicit === 'string' && explicit.trim()) {
    return explicit.trim()
  }

  const sport = resolveImportedLeagueSport(normalized)
  if (sport !== 'NFL') return null

  const scoringFormat = String(
    normalized.league.scoring ??
      normalized.scoring?.scoring_format ??
      ''
  ).toUpperCase()
  /* ESPN and Fantrax store `SLOT:COUNT` pairs; `DL:2` is a DL slot. One slot list for every import path. */
  const hasIdpSignal =
    scoringFormat.includes('IDP') ||
    hasIdpRosterSlot(Array.isArray(leagueData.roster_positions) ? (leagueData.roster_positions as unknown[]) : [])

  if (!hasIdpSignal) return null
  return normalized.league.isDynasty ? 'DYNASTY_IDP' : 'IDP'
}

/** Exported for the durable read-model sync (Launch Batch 2) so a scheduled refresh writes the
 *  IDENTICAL `League.settings` shape the initial import does — no drift between import and sync. */
export function buildImportedLeagueSettings(normalized: NormalizedImportResult): Record<string, unknown> {
  const sportType = resolveImportedLeagueSport(normalized)
  const leagueVariant = resolveImportedLeagueVariant(normalized)
  return {
    ...(normalized.league as Record<string, unknown>),
    playoff_team_count: normalized.league.playoff_team_count,
    roster_positions: (normalized.league as Record<string, unknown>).roster_positions,
    scoring_settings: (normalized.league as Record<string, unknown>).scoring_settings,
    sport_type: sportType,
    league_variant: leagueVariant,
    [IMPORTED_POINTS_AGAINST_KEY]: importedPointsAgainstSnapshot(normalized),
    source_tracking: {
      ...normalized.source,
    },
    /*
     * ⚠ COMPUTED BY EVERY ADAPTER SINCE THE BEGINNING AND PERSISTED BY NOBODY.
     *
     * `normalized.coverage` is an eleven-bucket report of what this provider actually
     * returned — state, count and a human note per bucket. It reached the preview
     * response and died there, so the product could not distinguish a ten-year Sleeper
     * dynasty from a Fleaflicker league with no scoring, schedule, draft, trades or
     * history. Both said "Imported" and both got the same tabs.
     *
     * ⚠ IT IS SPREAD FROM `normalized`, NOT FROM `normalized.league`. The block sits at
     * the top level of the normalized result; the spread above only covers
     * `normalized.league`, which is why this needs its own line and why it was easy to
     * miss for as long as it was.
     *
     * Read back through `resolveImportCoverageSummary` — never inline, so the banner
     * and the nav gating cannot drift apart.
     */
    [IMPORT_COVERAGE_SETTINGS_KEY]: normalized.coverage,
  }
}

/** Merges canonical snapshot slices + `importCanonical` into arbitrary league `settings` JSON (e.g. existing-league import). */
export function mergeCanonicalBundleIntoLeagueSettingsJson(
  base: Record<string, unknown>,
  bundle: CanonicalImportBundle,
): Record<string, unknown> {
  const snap = bundle.settingsSnapshot
  return clearPlayoffFieldForGuillotine({
    ...base,
    snapshotVersion: SETTINGS_SNAPSHOT_VERSION,
    rosterSettings: snap.rosterSettings ?? (base as { rosterSettings?: unknown }).rosterSettings,
    scoringSettings: snap.scoringSettings ?? (base as { scoringSettings?: unknown }).scoringSettings,
    draftSettings: snap.draftSettings ?? (base as { draftSettings?: unknown }).draftSettings,
    waiverSettings: snap.waiverSettings ?? (base as { waiverSettings?: unknown }).waiverSettings,
    playoffSettings: snap.playoffSettings ?? (base as { playoffSettings?: unknown }).playoffSettings,
    conceptRules: snap.conceptRules ?? (base as { conceptRules?: unknown }).conceptRules,
    commissionerSettings: snap.commissionerSettings ?? (base as { commissionerSettings?: unknown }).commissionerSettings,
    mediaSettings: snap.mediaSettings ?? (base as { mediaSettings?: unknown }).mediaSettings,
    visualTheme: snap.visualTheme ?? (base as { visualTheme?: unknown }).visualTheme,
    importCanonical: {
      presetKey: bundle.presetKey,
      scoringPresetId: bundle.scoringPresetId,
      draftType: bundle.draftType,
      inferredConcept: bundle.inferredConcept,
    },
  })
}

/**
 * Republish the canonical settings slices on a SCHEDULED REFRESH — IMP-02.
 *
 * 🛑 THE DEFECT: initial import merged a full `CanonicalImportBundle` into `League.settings`,
 * but the scheduled `league_state` writer merged only `buildImportedLeagueSettings(normalized)`
 * and then RE-ASSERTED `importCanonical` and `snapshotVersion` from the existing row. So the
 * raw imported values tracked the source while the canonical slices — `scoringSettings`,
 * `rosterSettings`, `waiverSettings`, `playoffSettings`, `conceptRules` — stayed frozen at
 * import time, forever. Commissioner rule intelligence reads exactly those slices.
 *
 * The visible result is the one the audit names: a league whose roster is current and whose
 * SCORING is whatever it was on import day. Nothing errors; the numbers are simply wrong, and
 * they get more wrong the longer the league is connected.
 *
 * ⚠ SOURCE-DERIVED SLICES ARE REPUBLISHED; ALLFANTASY'S OWN ARE NOT. `scoringSettings` and
 * friends are FACTS ABOUT THE HOST LEAGUE and must track it. `visualTheme` and `mediaSettings`
 * are AllFantasy-side presentation that a user may have set in-app, and the source has no
 * opinion about them — republishing those would silently revert a user's own customisation on
 * the next 30-minute tick. That asymmetry is the whole reason this is a separate function from
 * `mergeCanonicalBundleIntoLeagueSettingsJson` rather than a reuse of it.
 */
export function republishCanonicalSettingsForRefresh(
  existingSettings: Record<string, unknown>,
  freshSettings: Record<string, unknown>,
  bundle: CanonicalImportBundle,
): Record<string, unknown> {
  const snap = bundle.settingsSnapshot
  const merged: Record<string, unknown> = { ...existingSettings, ...freshSettings }
  const keepStoredScoring = refreshKeepsStoredScoring(existingSettings, bundle)

  /* Source-derived: the host league owns these, so a refresh must reflect what it now says. */
  merged.snapshotVersion = SETTINGS_SNAPSHOT_VERSION
  if (snap.rosterSettings !== undefined) merged.rosterSettings = snap.rosterSettings
  if (keepStoredScoring) {
    merged.scoringSettings = existingSettings.scoringSettings
    if (merged.scoring_settings === undefined && existingSettings.scoring_settings !== undefined) {
      merged.scoring_settings = existingSettings.scoring_settings
    }
  } else if (snap.scoringSettings !== undefined) {
    merged.scoringSettings = snap.scoringSettings
  }
  if (snap.draftSettings !== undefined) merged.draftSettings = snap.draftSettings
  if (snap.waiverSettings !== undefined) merged.waiverSettings = snap.waiverSettings
  if (snap.playoffSettings !== undefined) merged.playoffSettings = snap.playoffSettings
  if (snap.conceptRules !== undefined) merged.conceptRules = snap.conceptRules
  // The concept follows the `leagueType` column's rule: an unconfident refresh, or one over a
  // person's confirmation, keeps the stored concept (see `holdStoredConceptWhenUnconfident`).
  const held = holdStoredConceptWhenUnconfident({
    existing: true,
    merged,
    existingSettings,
    leagueTypeConfident: bundle.leagueTypeConfident,
  })
  if (held !== merged) merged.conceptRules = held.conceptRules

  merged.importCanonical = {
    presetKey: bundle.presetKey,
    scoringPresetId: keepStoredScoring
      ? ((asSettingsRecord(existingSettings.importCanonical).scoringPresetId as string | undefined) ??
        bundle.scoringPresetId)
      : bundle.scoringPresetId,
    draftType: bundle.draftType,
    inferredConcept: bundle.inferredConcept,
    /*
     * When the effective rules were last republished from the source. A consumer that
     * caches anything derived from these slices can invalidate on this changing, which is
     * the "recompute affected values when the effective rules version changes" half of the
     * repair — without it the slices are correct and every cache of them still is not.
     */
    republishedAt: new Date().toISOString(),
  }

  // After the concept is settled above: a guillotine league keeps no playoff field, whatever the host reports.
  return clearPlayoffFieldForGuillotine(merged)
}

function asSettingsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function scoringRuleCount(scoringSettings: unknown): number {
  const detail = asSettingsRecord(scoringSettings).rulesDetail
  return Array.isArray(detail) ? detail.length : 0
}

/**
 * A refresh whose source returned NO scoring rules must not replace stored rules with an
 * empty list. The snapshot always carries a `scoringSettings` object, so "the source said
 * nothing" (a Fantrax read whose scoring did not parse, a snapshot-only refresh) looked
 * identical to "the source has no rules" and erased the league's scoring. A refresh that
 * does carry rules still replaces them, so a real scoring change is still picked up.
 */
export function refreshKeepsStoredScoring(
  existingSettings: Record<string, unknown>,
  bundle: CanonicalImportBundle,
): boolean {
  return (
    scoringRuleCount(bundle.settingsSnapshot.scoringSettings) === 0 &&
    scoringRuleCount(existingSettings.scoringSettings) > 0
  )
}

function mergeCanonicalBundleIntoSettings(
  normalized: NormalizedImportResult,
  bundle: CanonicalImportBundle,
): Record<string, unknown> {
  return mergeCanonicalBundleIntoLeagueSettingsJson(buildImportedLeagueSettings(normalized), bundle)
}

async function runHistoricalBackfill(args: {
  provider: ImportProvider
  leagueId: string
  userId: string
  normalized: NormalizedImportResult
}): Promise<unknown> {
  if (args.provider === 'sleeper') {
    const { syncSleeperHistoricalBackfillAfterImport } = await import(
      '@/lib/league-import/sleeper/SleeperHistoricalBackfillService'
    )
    return syncSleeperHistoricalBackfillAfterImport({
      leagueId: args.leagueId,
      isDynasty: args.normalized.league.isDynasty,
    })
  }

  if (args.provider === 'yahoo') {
    /* A pasted league has no Yahoo access behind it: the backfill reads past seasons through the
       Yahoo API and could only fail. Skipped, and said so, rather than attempted. */
    if (isYahooSnapshotYahooSettings(args.normalized.league.yahoo_settings)) {
      return { attempted: false, skipped: true, reason: 'Pasted Yahoo league: no Yahoo API access to backfill past seasons from.' }
    }
    const { syncYahooHistoricalBackfillAfterImport } = await import(
      '@/lib/league-import/yahoo/YahooHistoricalBackfillService'
    )
    return syncYahooHistoricalBackfillAfterImport({
      leagueId: args.leagueId,
      // The account whose Yahoo connection read the league. It is not always the league's owner: a league
      // mate's read can bring somebody else's pasted copy up to date, and the owner may have no connection.
      userId: args.normalized.read_as_user_id?.trim() || args.userId,
    })
  }

  if (args.provider === 'espn') {
    const { syncEspnHistoricalBackfillAfterImport } = await import(
      '@/lib/league-import/espn/EspnHistoricalBackfillService'
    )
    return syncEspnHistoricalBackfillAfterImport({
      leagueId: args.leagueId,
      userId: args.userId,
    })
  }

  if (args.provider === 'mfl') {
    const { syncMflHistoricalBackfillAfterImport } = await import(
      '@/lib/league-import/mfl/MflHistoricalBackfillService'
    )
    return syncMflHistoricalBackfillAfterImport({
      leagueId: args.leagueId,
      userId: args.userId,
    })
  }

  if (args.provider === 'fantrax') {
    const { syncFantraxHistoricalBackfillAfterImport } = await import(
      '@/lib/league-import/fantrax/FantraxHistoricalBackfillService'
    )
    return syncFantraxHistoricalBackfillAfterImport({
      leagueId: args.leagueId,
      userId: args.userId,
    })
  }

  return null
}

/** ESPN wraps the SWID in braces in some payloads and not others; compare on the bare value. */
function normalizeSwid(value: string): string {
  return value.trim().replace(/^\{|\}$/g, '').toLowerCase()
}

/**
 * Which `source_manager_id` belongs to the importing user, per provider.
 *
 * Returns null whenever it cannot be established — a missing credential, a provider
 * with no self-marker, an unreadable payload. Null means "claim nothing", which
 * leaves behaviour exactly as it was rather than guessing at a team; claiming the
 * wrong one would attribute a stranger's roster to this account.
 */
async function resolveSelfManagerId(
  userId: string,
  provider: ImportProvider,
  normalized: NormalizedImportResult,
): Promise<string | null> {
  if (provider === 'fantrax') {
    const own = normalized.rosters.find((r) =>
      String(r.source_manager_id ?? '').startsWith('fantrax-user:'),
    )
    return own?.source_manager_id ?? null
  }

  if (provider === 'espn') {
    const { getDecryptedAuth } = await import('@/lib/league-sync-core')
    const auth = await getDecryptedAuth(userId, 'espn').catch(() => null)
    const swid = auth?.espnSwid?.trim()
    if (!swid) return null
    const wanted = normalizeSwid(swid)
    const own = normalized.rosters.find(
      (r) => normalizeSwid(String(r.source_manager_id ?? '')) === wanted,
    )
    return own?.source_manager_id ?? null
  }

  /* Sleeper already claims through resolveImportedManagerUserIds; everyone else has
     no self-marker to read, and a guess is worse than leaving it unclaimed. */
  return null
}

/** What kind of error it was, for a log line that may carry no data: the database's code, else the error's name. */
function errorKind(err: unknown): string {
  const code = (err as { code?: unknown } | null | undefined)?.code
  if (typeof code === 'string' && /^\w{1,40}$/.test(code)) return code
  return err instanceof Error ? err.name : typeof err
}

/**
 * Run one post-create bootstrap step, recording a failure instead of only logging it.
 *
 * 🛑 THE STEPS BELOW ARE ALL "NON-FATAL", AND THAT WAS THE RIGHT CALL FOR THE WRONG REASON.
 * Failing the whole import because a playoff default could not be written would throw away a
 * league that is otherwise fine — so swallowing was correct. What was wrong is that the
 * swallow was total: the reason went to a server console and the caller was told nothing, so
 * "imported" and "imported with no rosters" were the same 200 response with the same
 * `{ leagueId, name, sport }` body.
 *
 * This keeps the non-fatal behaviour exactly and adds the missing half — the outcome travels
 * out with the result, becomes an `ImportWarning` row on the run, and reaches the screen.
 *
 * ⚠ THE CONSOLE LINE STAYS. It is what an operator greps during an incident, and the caller
 * receiving a record is not a substitute for that.
 */
export async function runBootstrapStep(
  code: string,
  message: string,
  severity: ImportWarningRecord['severity'],
  into: ImportWarningRecord[],
  fn: () => Promise<void>,
): Promise<void> {
  const startedAt = Date.now()
  let failure: string | null = null
  try {
    await fn()
  } catch (err) {
    failure = errorKind(err)
    const detail = err instanceof Error ? err.message : String(err)
    console.warn(`[ImportedLeagueCommitService] ${code} non-fatal:`, err)
    into.push({
      code,
      message: `${message} (${detail})`,
      severity,
      metadata: { step: code },
    })
  } finally {
    /*
     * One line per step so an import's time can be read from the logs. No league, user or provider data goes in
     * this line: a failure gives the kind of error only, and the full reason stays in the warning above.
     *
     * ⚠ A STEP THAT WORKED MUST NOT READ AS ONE THAT DID NOT. This line used to print the failure code and message
     * for every step, with "failed" added at the end only on a real failure, and 19 good imports were taken for
     * lost rosters (2026-12-24 to 2026-12-31). The code now appears in the logs only when the step really failed.
     */
    const step = `[import-timing] step=${code.replace(/_FAILED$/, '')}`
    const ms = Date.now() - startedAt
    console.info(
      failure === null
        ? `${step} result=ok ms=${ms}`
        : `${step} result=failed ms=${ms} error=${failure} what="${message.slice(0, 60)}"`,
    )
  }
}

/**
 * One person holds one team per league (`@@unique([leagueId, afUserId])`), so a team this caller only PICKED
 * from a list is let go before the one the provider proves is theirs can be claimed. A confirmed team is
 * never given up: that throws, and the caller's transaction claims nothing.
 */
async function releaseOwnUnprovenPick(tx: any, args: { leagueId: string; userId: string }): Promise<void> {
  const { leagueId, userId } = args
  const ownPick = await tx.leagueManagerClaim.findFirst({
    where: { leagueId, afUserId: userId },
    select: { id: true, teamExternalId: true, isConfirmed: true },
  })
  if (!ownPick) return
  if (ownPick.isConfirmed) throw new Error('caller already holds a confirmed team in this league')
  await tx.leagueManagerClaim.delete({ where: { id: ownPick.id } })
  await tx.leagueTeam.updateMany({
    where: { leagueId, externalId: ownPick.teamExternalId, claimedByUserId: userId },
    data: { claimedByUserId: null },
  })
  await releaseSeasonRosterKeys(tx, { leagueId, userId, teamExternalIds: [ownPick.teamExternalId] })
}

/**
 * The provider has proven `userId` manages `sourceManagerId` in this league. If that team is held by
 * an UNCONFIRMED claim (picked from a list, never proven), make it this caller's confirmed team:
 *
 *   - held unconfirmed by THIS caller → the claim is upgraded to confirmed ('confirmed-own');
 *   - held unconfirmed by someone else → it moves to this caller, and any other unconfirmed team this
 *     caller held in the league is released so they keep exactly one ('took-over').
 *
 * Returns null when the team is unclaimed, held by a confirmed claim, or has no claim row at all —
 * every such case keeps its existing behaviour.
 */
export async function confirmOrTakeOverUnprovenClaim(args: {
  leagueId: string
  userId: string
  sourceManagerId: string
}): Promise<'confirmed-own' | 'took-over' | null> {
  const { leagueId, userId, sourceManagerId } = args
  /*
   * ⚠ FAILS SOFT. This is an add-on to the cross-account join: when it cannot read or write, the join
   * must carry on exactly as it did before this existed (null = "no unproven claim to resolve").
   */
  let held: { id: string; externalId: string; claimedByUserId: string } | null
  let holderClaim: { id: string; teamExternalId: string } | null
  try {
    held = (await (prisma as any).leagueTeam.findFirst({
      where: { leagueId, platformUserId: sourceManagerId, claimedByUserId: { not: null } },
      select: { id: true, externalId: true, claimedByUserId: true },
    })) as { id: string; externalId: string; claimedByUserId: string } | null
    if (!held) return null
    holderClaim = (await (prisma as any).leagueManagerClaim.findFirst({
      where: { leagueId, afUserId: held.claimedByUserId, isConfirmed: false },
      select: { id: true, teamExternalId: true },
    })) as { id: string; teamExternalId: string } | null
  } catch {
    return null
  }
  if (!holderClaim || holderClaim.teamExternalId !== held.externalId) return null

  if (held.claimedByUserId === userId) {
    try {
      await (prisma as any).leagueManagerClaim.update({
        where: { id: holderClaim.id },
        data: { isConfirmed: true, platformUserId: sourceManagerId },
      })
    } catch {
      return null
    }
    return 'confirmed-own'
  }

  const displacedUserId = held.claimedByUserId
  try {
    await prisma.$transaction(async (tx: any) => {
      await releaseOwnUnprovenPick(tx, { leagueId, userId })
      await tx.leagueManagerClaim.delete({ where: { id: holderClaim.id } })
      const moved = await tx.leagueTeam.updateMany({
        where: { id: held.id, claimedByUserId: displacedUserId },
        data: { claimedByUserId: userId, isOrphan: false },
      })
      if (moved.count !== 1) throw new Error('team changed hands during takeover')
      // The season roster may be keyed to the account that only picked the team; it is no longer theirs to open.
      await releaseSeasonRosterKeys(tx, { leagueId, userId: displacedUserId, teamExternalIds: [held.externalId] })
      await tx.leagueManagerClaim.create({
        data: {
          leagueId,
          afUserId: userId,
          teamExternalId: held.externalId,
          platformUserId: sourceManagerId,
          isConfirmed: true,
        },
      })
    })
  } catch (err) {
    console.warn('[ImportedLeagueCommitService] unproven-claim takeover skipped:', err instanceof Error ? err.message : 'unknown')
    return null
  }
  console.warn('[ImportedLeagueCommitService] a proven member took over a team held by an unconfirmed claim', {
    leagueId,
    teamExternalId: held.externalId,
  })
  return 'took-over'
}

/**
 * Attach a real, provider-verified member to a League someone else already imported,
 * instead of creating a second copy of the same real-world league.
 *
 * Mirrors `app/api/league/invite/claim/route.ts` deliberately rather than introducing a
 * second definition of "claim a team" — same target column (`LeagueTeam.claimedByUserId`),
 * same audit row (`LeagueManagerClaim`), same uniqueness the invite path already relies on
 * (`@@unique([leagueId, afUserId])`, `@@unique([leagueId, teamExternalId])`). Two definitions
 * of what a claim means would drift, and the one difference that matters — invite requires a
 * token, this requires a provider-proven manager id — is upstream of this function, not in it.
 *
 * Returns null on every path that should fall through to an ordinary import: no existing
 * league, no matching team, or the matching team already claimed by someone else. This can
 * only ever ADD a shortcut for a case we are confident about; it never blocks or downgrades
 * the import that would have happened anyway.
 */
/** Exported for testability; not part of the public import API. */
export async function claimExistingLeagueForMember(args: OtherAccountsLeague & {
  provider: ImportProvider
  sourceManagerId: string
}): Promise<PersistImportedLeagueResult | null> {
  const { userId, provider, sourceManagerId } = args

  const otherLeague = (await otherAccountsCopy(args)) as PersistImportedLeagueResult['league'] | null
  if (!otherLeague) return null

  /*
   * `platformUserId` is the column every provider's roster mapper already writes with the
   * team's real external manager id — the same column the same-account self-claim above
   * matches on, and the same one the invite-claim route matches on. One identity column,
   * three callers; matching anything else here would be a second, driftable definition.
   *
   * `claimedByUserId: null` — never take a team from whoever already holds it. If the id
   * genuinely maps to two different AF accounts (stale data, a shared login, a prior partial
   * import), that is a real conflict for a person to resolve, not something to silently
   * reassign or silently duplicate past.
   */
  const team = await (prisma as any).leagueTeam.findFirst({
    where: { leagueId: otherLeague.id, platformUserId: sourceManagerId, claimedByUserId: null },
    select: { id: true, externalId: true },
  })

  /*
   * PROOF BEATS A PICK. A public ESPN league can be joined without cookies by choosing a team from
   * the list (`espn/espnPublicMemberImport.ts`), recorded as an UNCONFIRMED claim. The provider has
   * just proven this caller manages that team, so an unconfirmed holder — someone else, or this
   * caller's own earlier pick — gives way. A CONFIRMED holder is still never displaced.
   */
  if (!team) {
    const proven = await confirmOrTakeOverUnprovenClaim({
      leagueId: otherLeague.id,
      userId,
      sourceManagerId,
    })
    if (proven) {
      return {
        league: { id: otherLeague.id, name: otherLeague.name, sport: otherLeague.sport },
        historicalBackfill: null,
        existed: proven === 'confirmed-own',
        joinedExisting: true,
        incompleteSteps: [],
      }
    }
  }

  if (!team) {
    /*
     * 🛑 NOT FOUND IS NOT ALWAYS "SOMEONE ELSE HOLDS IT" — IT IS ALSO WHAT A SECOND CLICK BY
     * THE SAME NOW-JOINED USER LOOKS LIKE. The query above filters `claimedByUserId: null`,
     * so once this exact user's first call succeeds, their own team no longer matches it —
     * re-import, "Import another", or a bulk retry over the same discovered list would find
     * nothing here and fall through to CREATING THE DUPLICATE this function exists to avoid.
     * Same shape as the self-claim "zero is not failure" case above: ask whether the team is
     * already held by THIS user before concluding it belongs to someone else.
     */
    const mine = await (prisma as any).leagueTeam.findFirst({
      where: { leagueId: otherLeague.id, platformUserId: sourceManagerId, claimedByUserId: userId },
      select: { id: true, externalId: true },
    })
    if (!mine) return null
    return {
      league: { id: otherLeague.id, name: otherLeague.name, sport: otherLeague.sport },
      historicalBackfill: null,
      existed: true,
      joinedExisting: true,
      incompleteSteps: [],
    }
  }

  try {
    await prisma.$transaction(async (tx: any) => {
      // They may have picked the wrong team here before they could prove theirs. Left in place, that pick
      // failed this claim on the unique key and they joined their own league as a viewer.
      await releaseOwnUnprovenPick(tx, { leagueId: otherLeague.id, userId })
      await tx.leagueTeam.update({
        where: { id: team.id },
        data: { claimedByUserId: userId, isOrphan: false },
      })
      await tx.leagueManagerClaim.create({
        data: {
          leagueId: otherLeague.id,
          afUserId: userId,
          teamExternalId: team.externalId,
          platformUserId: sourceManagerId,
          isConfirmed: true,
        },
      })
    })
  } catch (err) {
    /*
     * `@@unique([leagueId, afUserId])` / `@@unique([leagueId, teamExternalId])` on
     * LeagueManagerClaim can lose a genuine CONCURRENT race — this request and the invite
     * path (or two of these) both passing the `team` lookup above before either commits. A
     * simple repeat click by the same user is handled above, before this transaction ever
     * runs; this catch is only for two different in-flight requests landing at once. Falling
     * through to an ordinary import is still correct here: worst case is the duplicate this
     * function exists to avoid, not a crash or a claim taken from its rightful holder.
     */
    console.warn(`[ImportedLeagueCommitService] ${provider}: cross-account claim lost a race:`, err)
    return null
  }

  return {
    league: { id: otherLeague.id, name: otherLeague.name, sport: otherLeague.sport },
    historicalBackfill: null,
    existed: false,
    joinedExisting: true,
    incompleteSteps: [],
  }
}

/**
 * A provider-proven commissioner who has NO team in a league another account already imported joins
 * that league as a co-commissioner, instead of creating a second copy of it.
 *
 * 🛑 THE GAP THIS CLOSES, MEASURED 2026-11-17: `claimExistingLeagueForMember` can only join someone by
 * claiming their own team, so a commissioner who runs a league without playing in it fell through
 * to `league.create` every time. One KBI commissioner had a team in 1 of 29 conference leagues and
 * so made a second copy of the other 28 — each with its own rosters, draft session and chat, none of
 * them the copy the managers were actually drafting in.
 *
 * Recorded in `League.settings[IMPORT_CO_COMMISSIONERS_KEY]`, which `isTournamentCoCommissioner`
 * reads as co-commissioner — NOT the tournament key, which the tournament sync rewrites wholesale.
 */
export async function joinExistingLeagueAsCoCommissioner(args: OtherAccountsLeague): Promise<PersistImportedLeagueResult | null> {
  const { userId } = args
  const otherLeague = (await otherAccountsCopy(args)) as PersistImportedLeagueResult['league'] | null
  if (!otherLeague) return null

  const alreadyCo = await prisma.$transaction(async (tx) => {
    const row = await (tx as any).league.findUnique({ where: { id: otherLeague.id }, select: { settings: true } })
    const settings =
      row?.settings && typeof row.settings === 'object' && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : {}
    const current = importCoCommissionerIds(settings)
    if (current.includes(userId)) return true
    await (tx as any).league.update({
      where: { id: otherLeague.id },
      data: { settings: { ...settings, [IMPORT_CO_COMMISSIONERS_KEY]: [...current, userId].sort() } },
    })
    return false
  })

  return {
    league: { id: otherLeague.id, name: otherLeague.name, sport: otherLeague.sport },
    historicalBackfill: null,
    existed: alreadyCo,
    joinedExisting: true,
    incompleteSteps: [],
  }
}

export async function persistImportedLeagueFromNormalization(
  options: PersistImportedLeagueOptions
): Promise<PersistImportedLeagueResult> {
  const { userId, provider, normalized, allowUpdateExisting = false, canonicalBundle } = options
  const platformLeagueId = normalized.source.source_league_id
  const seasonYear =
    typeof normalized.league.season === 'number' && Number.isFinite(normalized.league.season)
      ? normalized.league.season
      : new Date().getFullYear()
  const resolvedSport = resolveImportedLeagueSport(normalized)
  const thisLeague: OtherAccountsLeague = { userId, provider, platformLeagueId, seasonYear, sport: resolvedSport }
  /* Yahoo only, and read before the checks below: a pasted league and a connected one spell the same id two ways. */
  const yahooIds = provider === 'yahoo'
    ? await equivalentPlatformLeagueIds(provider, platformLeagueId, { season: seasonYear, sport: resolvedSport })
    : []
  const isPaste = provider === 'yahoo' && isYahooSnapshotYahooSettings(normalized.league.yahoo_settings)

  /*
   * 🛑 A league already switched to AllFantasy is not imported again beside itself (IN_PLACE_NATIVE_CONVERSION_PLAN.md
   * step 5). Checked against the league's whole provider chain: a Sleeper renewal is a new id whose previous seasons
   * include the switched one, and that season now belongs to the AllFantasy league.
   */
  const converted = await findConvertedLeague({
    platform: provider,
    platformLeagueIds: [platformLeagueId, ...yahooIds, ...(normalized.previous_seasons ?? []).map((s) => s.source_league_id)],
  })
  if (converted) throw new ImportedLeagueConvertedError(converted.leagueId, converted.leagueName)

  const exact = await (prisma as any).league.findFirst({
    where: {
      userId,
      platform: provider,
      platformLeagueId,
      season: seasonYear,
    },
  })
  /*
   * The same account importing the same Fantrax league again (a different "which team is yours?"
   * choice makes a new snapshot, so a new id) refreshes its league instead of adding a copy. The
   * exact id wins when it exists; otherwise the oldest league stored under a sibling id. The same goes for
   * a Yahoo league this account pasted before it connected Yahoo.
   */
  const siblingIds = exact
    ? []
    : (provider === 'yahoo' ? yahooIds : await equivalentPlatformLeagueIds(provider, platformLeagueId)).filter((id) => id !== platformLeagueId)
  const underSiblingId = !exact && siblingIds.length
    ? await (prisma as any).league.findFirst({
        where: { userId, platform: provider, platformLeagueId: { in: siblingIds }, season: seasonYear },
        orderBy: { createdAt: 'asc' },
      })
    : null
  /*
   * A paste is filed under the number its owner typed. When Yahoo's league with that number has other teams, the
   * paste is a different league filed under this one's number: it stays as it is, and this one is imported on
   * its own rather than written over it.
   */
  const pasteOfAnotherLeague = provider === 'yahoo' && !isPaste && isPastedYahooLeagueSettings(underSiblingId?.settings) &&
    !(await yahooAnsweredForPastedLeague(underSiblingId.id, normalized))
  const existing = exact ?? (pasteOfAnotherLeague ? null : underSiblingId)

  if (options.refreshLeagueId && existing?.id !== options.refreshLeagueId) {
    throw new Error('The league to bring up to date is no longer in that account')
  }
  const existingIsPaste = provider === 'yahoo' && isPastedYahooLeagueSettings(existing?.settings)
  // Yahoo already keeps this account's copy up to date, so pasted pages can only take it backwards.
  if (existing && isPaste && !existingIsPaste) throw new ImportedLeagueAlreadyLiveError(existing.id)
  /*
   * They pasted this league, and now Yahoo itself has answered for it. That is the paste coming to life, not
   * a second import, so it is not a conflict to confirm: the same row is written, under Yahoo's own id, and
   * keeps its teams, chat, invites and settings (`rekeyPastedYahooTeams` moves the teams to Yahoo's keys).
   */
  const pastedCopyNowLive = Boolean(existing) && existingIsPaste && !isPaste
  if (existing && !allowUpdateExisting && !pastedCopyNowLive) {
    throw new ImportedLeagueConflictError('This league already exists in your account')
  }

  /*
   * 🛑 THE USER DELETED THIS LEAGUE. Do not silently bring it back.
   *
   * Checked only when there is no `existing` row: if a live League row is
   * already here then whatever the tombstone says is stale (they re-imported at
   * some point without going through this path), and blocking an update to a
   * league sitting on their dashboard right now would be nonsense.
   *
   * ⚠ THE ORDER MATTERS. This sits AFTER the `existing` conflict check and
   * BEFORE `claimExistingLeagueForMember`, because joining another account's
   * league is still a way for a league the user deleted to reappear on their
   * dashboard — arguably the most confusing one, since it arrives without them
   * importing anything of their own.
   */
  if (!existing && !options.confirmReimportOfDeleted) {
    const key = tombstoneKeyFor(provider, platformLeagueId)
    const tombstone = await prisma.deletedLeagueTombstone.findUnique({
      where: {
        userId_platform_platformLeagueId: {
          userId,
          platform: key.platform,
          platformLeagueId: key.platformLeagueId,
        },
      },
      select: { platform: true, platformLeagueId: true, leagueName: true, deletedAt: true },
    })

    if (tombstone) {
      throw new ImportedLeagueTombstonedError(
        'You previously removed this league. Confirm you want to import it again.',
        {
          platform: tombstone.platform,
          platformLeagueId: tombstone.platformLeagueId,
          leagueName: tombstone.leagueName,
          deletedAt: tombstone.deletedAt,
        },
      )
    }
  }

  /*
   * Another account may hold this Yahoo league as a paste. When Yahoo backs that copy up, this read brings it
   * up to date as its owner's league and the importer joins it below, on the team Yahoo names as theirs. When
   * it does not, the copy is left alone and none of the joins below may use it. The rule, and why it is not
   * simply "join it", is `planOtherPastedYahooCopies`'s.
   */
  if (!existing && provider === 'yahoo' && !isPaste && options.importerSourceManagerId) {
    const others = await planOtherPastedYahooCopies({
      userId, platformLeagueId, seasonYear, sport: resolvedSport, rosters: normalized.rosters,
    })
    thisLeague.notJoinable = others.notJoinable
    if (others.refresh) {
      await persistImportedLeagueFromNormalization({
        userId: others.refresh.ownerUserId,
        provider,
        normalized,
        canonicalBundle,
        refreshLeagueId: others.refresh.leagueId,
      })
    }
  }

  /*
   * 🛑 A SECOND REAL MEMBER OF THE SAME LEAGUE MUST JOIN THE EXISTING ROW, NOT CREATE A
   * DUPLICATE ONE. `League` is unique on `(userId, platform, platformLeagueId, season)` —
   * userId included — so this check above only ever catches the SAME account re-importing.
   * Two different AF accounts, both real members of one Sleeper league, each hitting Import
   * today get two entirely separate League rows: two independent syncs, two copies of every
   * roster, and no relationship between them. A trade the commissioner's copy sees never
   * appears on a teammate's, because they are not the same row.
   *
   * The membership model to attach a second real member to an EXISTING League already exists
   * and is already used — `app/api/league/invite/claim/route.ts` does exactly this for the
   * explicit invite-link flow: it claims a `LeagueTeam` by matching `platformUserId` and
   * writes a `LeagueManagerClaim` row. Import never checked whether that target already
   * existed before creating one. This is the same claim, reached from the other door: a real
   * member does not need an invite link if they can prove membership themselves, and the
   * commissioner gate upstream (`assertImportCommissioner`) already did — that is what
   * `importerSourceManagerId` IS: the caller's own manager id on the source platform, proven
   * by the provider, not typed in by the user.
   *
   * ⚠ ONLY WHEN THIS ACCOUNT HAS NO COPY OF ITS OWN (`!existing`). If they already have one,
   * silently redirecting a re-import into someone else's league is a bigger surprise than
   * the duplicate it would avoid — that is a merge decision for a person, not an import click.
   */
  if (!existing && options.importerSourceManagerId) {
    const joined = await claimExistingLeagueForMember({
      ...thisLeague,
      provider,
      sourceManagerId: options.importerSourceManagerId,
    })
    if (joined) {
      if (provider === 'sleeper' && normalized.league.status === 'complete') {
        await importSleeperSurvivalById({ userId, platformLeagueId, season: seasonYear }, options.importerSourceManagerId)
      }
      /*
       * ⚠ THE JOIN RETURNS BEFORE THE ORDINARY PATH'S `calculateAndSaveRank` BELOW, so
       * without this a joiner is never ranked (measured: `rank_calculated_at` stayed null
       * after a successful join). The ledger counts their claimed team, so rank them here.
       * Non-fatal, like the call it mirrors — a failed rank must not undo a successful join.
       */
      try {
        await calculateAndSaveRank(userId)
      } catch (err) {
        console.warn('[ImportedLeagueCommitService] calculateAndSaveRank (join) non-fatal:', err)
      }
      /*
       * A league mate who imports a league already here joins that copy — and used to arrive in
       * silence. Tell the commissioner and the managers already in it, once (`existed` is a repeat
       * click by someone who had already joined). Never awaited: the join stands whatever these do.
       */
      if (!joined.existed) {
        const joinedLeagueId = joined.league.id
        void notifyCommissionerOfJoin({ leagueId: joinedLeagueId, joinerUserId: userId }).catch((err) => {
          console.warn('[ImportedLeagueCommitService] commissioner join alert failed:', err instanceof Error ? err.message : err)
        })
        void notifyLeagueMatesOfJoin({ leagueId: joinedLeagueId, joinerUserId: userId }).catch((err) => {
          console.warn('[ImportedLeagueCommitService] league mates join alert failed:', err instanceof Error ? err.message : err)
        })
      }
      return joined
    }
  }

  // A proven commissioner with no team to claim joins the existing copy rather than making another.
  if (!existing && options.importerIsProvenCommissioner) {
    const joinedAsCo = await joinExistingLeagueAsCoCommissioner(thisLeague)
    if (joinedAsCo) return joinedAsCo
  }

  /*
   * Everyone sees the same copy (owner's rule, 2026-11-21). A league mate the provider vouches for who
   * has no team of their own joins the copy that is already here: on the team they co-own, or as a
   * viewer (lib/league-import/joinExistingLeagueAsLeagueMate.ts). Someone the provider cannot vouch
   * for gets no second copy either: the caller that asks for it is refused and pointed at the invite.
   */
  if (!existing) {
    if (options.importerSourceManagerId) {
      const mate = await joinExistingLeagueAsLeagueMate({
        ...thisLeague,
        sourceManagerId: options.importerSourceManagerId,
        rosters: normalized.rosters,
      })
      if (mate) {
        if (!mate.alreadyJoined) {
          void notifyCommissionerOfJoin({ leagueId: mate.leagueId, joinerUserId: userId }).catch(() => {})
          void notifyLeagueMatesOfJoin({ leagueId: mate.leagueId, joinerUserId: userId }).catch(() => {})
        }
        return {
          league: { id: mate.leagueId, name: mate.name, sport: mate.sport },
          historicalBackfill: null,
          existed: mate.alreadyJoined,
          joinedExisting: true,
          joinedAs: mate.joinedAs,
          incompleteSteps: [],
        }
      }
    } else if (options.refuseSecondCopy && await otherAccountsCopy(thisLeague)) {
      throw new ImportedLeagueAlreadyHereError(
        isPaste
          ? "This league is already on AllFantasy. Ask its commissioner for the league invite link to join it. If you're the commissioner, connect your Yahoo account and import it that way."
          : 'This league is already on AllFantasy. Ask its commissioner for the league invite link to join it.',
      )
    }
  }

  const resolvedVariant = resolveImportedLeagueVariant(normalized)
  // The record on this row is its owner's own season, which a read by somebody else does not know.
  const derivedImport = options.refreshLeagueId ? null : deriveImportStatsFromNormalized(normalized)
  const importStatsPatch = derivedImport
    ? {
        importWins: derivedImport.importWins,
        importLosses: derivedImport.importLosses,
        importTies: derivedImport.importTies,
        importMadePlayoffs: derivedImport.importMadePlayoffs,
        importWonChampionship: derivedImport.importWonChampionship,
        importFinalStanding: derivedImport.importFinalStanding,
        importPointsFor: derivedImport.importPointsFor,
        importPointsAgainst: derivedImport.importPointsAgainst,
      }
    : {}

  /*
   * 🛑 A RE-IMPORT REPLACES `settings` WITH THE PLATFORM'S PAYLOAD — AND USED TO TAKE
   * ALLFANTASY'S OWN KEYS WITH IT. A published league went private, the dues tracker and
   * its payment link vanished, a human-confirmed league type reverted to a guess.
   * `carryAfOwnedLeagueSettings` carries exactly the AllFantasy-owned keys forward from the
   * existing row and nothing else, so a rule the platform has since removed still goes.
   */
  const settingsJson = holdStoredConceptWhenUnconfident({
    existing: Boolean(existing),
    merged: carryAfOwnedLeagueSettings(
      existing?.settings,
      canonicalBundle
        ? mergeCanonicalBundleIntoSettings(normalized, canonicalBundle)
        : buildImportedLeagueSettings(normalized),
    ),
    existingSettings: existing?.settings,
    leagueTypeConfident: canonicalBundle?.leagueTypeConfident,
  })

  // Tier 0 (Block C) — passthrough for League columns whose values used to be
  // silently dropped and replaced by Prisma defaults. Every value comes from
  // `normalized.league.*` (populated by the provider mapper's Tier 0 block).
  // Any `undefined` field is omitted so the existing default remains — safe for
  // legacy providers and older payloads that don't populate the new fields.
  const tier0LeaguePayload = buildTier0LeagueColumnPatch(normalized)

  const leaguePayload = {
    name: normalized.league.name,
    platform: provider,
    platformLeagueId,
    leagueSize: normalized.league.leagueSize,
    scoring: normalized.league.scoring ?? undefined,
    // A person's confirmed dynasty type keeps the flag on; see `isDynastyForWrite`.
    isDynasty: isDynastyForWrite({ providerIsDynasty: normalized.league.isDynasty, existingSettings: existing?.settings }),
    sport: resolvedSport,
    season: seasonYear,
    // Phase OS-C5: previously omitted entirely — `League.status` has no DB default, so every
    // imported league silently ended up with status: null, which `leagueListFilter.ts` then
    // misread as "incomplete legacy import" and hid. `?? undefined` (not `?? null`) so this write
    // stays a no-op — same as every other optional field here — when the provider genuinely
    // didn't report a status, rather than forcing an explicit null overwrite on every update.
    status: normalized.league.status ?? undefined,
    rosterSize: normalized.league.rosterSize ?? undefined,
    starters: (normalized.league as Record<string, unknown>).roster_positions ?? undefined,
    avatarUrl: normalized.league_branding?.avatar_url ?? undefined,
    settings: await withLastSeasonsSkin(settingsJson, {
      existing, userId, platform: provider, platformLeagueId, sport: resolvedSport, season: seasonYear,
      previousIds: (normalized.previous_seasons ?? []).map((s) => s.source_league_id),
    }),
    /*
     * 'pending' means the background sync will read this league shortly. Nothing reads a pasted one until
     * somebody connects Yahoo, so it stayed "Syncing" for good, and with no `lastSyncedAt` it "never synced".
     * It is current as of the day its pages were read, and that is the date every screen should show.
     */
    ...(isPaste
      ? { syncStatus: 'synced', lastSyncedAt: pastedPagesReadAt(normalized.league.yahoo_settings) ?? undefined }
      : { syncStatus: 'pending' }),
    leagueVariant: resolvedVariant,
    /*
     * 🛑 A RE-IMPORT MUST NOT DOWNGRADE A CLASSIFICATION TO A SHRUG — and `?? undefined`
     * alone does NOT achieve that, which is what made this silent. The normalizer always
     * returns a string, so the key is always present and always overwrites. The rule lives
     * in `leagueTypeForUpdate` because the OTHER update path had the same bug.
     */
    leagueType: leagueTypeForUpdate({
      existing: Boolean(existing),
      leagueTypeColumn: canonicalBundle?.leagueTypeColumn,
      leagueTypeConfident: canonicalBundle?.leagueTypeConfident,
      existingSettings: existing?.settings,
    }),
    presetKey: canonicalBundle?.presetKey ?? undefined,
    scoringPresetId: canonicalBundle?.scoringPresetId ?? undefined,
    settingsSnapshotVersion: canonicalBundle ? SETTINGS_SNAPSHOT_VERSION : undefined,
    importBatchId: normalized.source.import_batch_id ?? undefined,
    importedAt: normalized.source.imported_at ? new Date(normalized.source.imported_at) : undefined,
    /*
     * The platform named the importer as a commissioner. Their team carries the same flag, but only a
     * commissioner with a team of their own has one: a co-owner, or a commissioner who does not play,
     * is recorded here or nowhere. Never written `false`: "not proven" is not "no", and an accepted
     * attestation (Fantrax, MFL) sets this too.
     */
    ...(options.importerIsProvenCommissioner === true ? { isCommissioner: true } : {}),
    ...importStatsPatch,
    ...tier0LeaguePayload,
  }

  const league = existing
    ? await (prisma as any).league.update({
        where: { id: existing.id },
        data: leaguePayload,
      })
    : await (prisma as any).league.create({
        data: {
          userId,
          ...leaguePayload,
        },
      })

  /*
   * The league is back by explicit request, so stop suppressing it.
   *
   * ⚠ CLEARED, not just bypassed. Leaving the tombstone in place would let the
   * import succeed and then have the very next sync suppress the league again —
   * the user confirms the re-import and watches it disappear anyway, which is
   * worse than the original bug because they took an action to prevent it.
   *
   * Unconditional rather than gated on `confirmReimportOfDeleted`: reaching
   * this line at all means a League row now exists for this identity, and a
   * tombstone alongside a live row is contradictory state regardless of which
   * door the import came through.
   */
  await clearLeagueTombstone({ userId, platform: provider, platformLeagueId }).catch(
    (tombstoneError: unknown) => {
      // Not fatal: the league imported. A stale tombstone costs one extra
      // confirmation later, which is far better than failing a good import.
      console.error(
        '[ImportedLeagueCommitService] failed to clear league tombstone',
        tombstoneError,
      )
    },
  )

  /* Here, not only in the audit wrapper: the MFL and ESPN import routes call this function directly. */
  await trySaveIdentityMappings(league.id, normalized.identity_mappings)

  /* Collected across every post-create step and returned; see `runBootstrapStep`. */
  const incompleteSteps: ImportWarningRecord[] = []
  if (provider === 'espn' && normalized.league.sport === 'MLB') {
    await runBootstrapStep('BOOTSTRAP_PLAYER_IDENTITIES_FAILED', 'Baseball player identities need review before native conversion', 'error', incompleteSteps, async () => {
      const { ingestMlbEspnImportIdentities } = await import('@/lib/player-identity/ingestMlbEspnImportIdentities')
      await ingestMlbEspnImportIdentities(normalized.player_map ?? {})
    })
  }
  if (provider === 'espn' && normalized.league.sport === 'NCAAF') {
    await runBootstrapStep('BOOTSTRAP_PLAYER_IDENTITIES_FAILED', 'College football player identities need review before grading', 'error', incompleteSteps, async () => {
      const { ingestNcaafEspnImportIdentities } = await import('@/lib/player-identity/ingestNcaafEspnImportIdentities')
      await ingestNcaafEspnImportIdentities(normalized.player_map ?? {})
    })
  }


  /*
   * ⚠ THE ONE THAT MATTERS MOST. This writes every LeagueTeam and Roster row. When it threw,
   * the league still existed and the import still reported success, so the user got an empty
   * league and no explanation. `error`, not `warn`: a league with no rosters is not a partial
   * success, it is a league that cannot be used.
   */
  await runBootstrapStep(
    'BOOTSTRAP_ROSTERS_FAILED',
    'Teams and rosters could not be written for this league',
    'error',
    incompleteSteps,
    async () => {
      const { bootstrapLeagueFromImport } = await import('@/lib/league-import/LeagueCreationBootstrapService')
      await bootstrapLeagueFromImport(league.id, normalized, {
        userId,
        sourceManagerId: options.importerSourceManagerId ?? null,
        sourceTeamId: options.importerSourceTeamId ?? null,
      })
    },
  )

  /*
   * ⚠ AN IMPORTED LEAGUE THAT NOBODY OWNS IS INVISIBLE ON /core/portfolio.
   *
   * `getPortfolio` does not list leagues — it lists `LeagueTeam` rows
   * `WHERE claimedByUserId = <you>` and derives the league from each. Only the Sleeper
   * bootstrap ever wrote that column, via `resolveImportedManagerUserIds`, which resolves
   * linked SLEEPER accounts and nothing else. So a Fantrax or ESPN import wrote every team
   * correctly and claimed none of them, and the league did not exist as far as Portfolio
   * was concerned. Measured on production 2026-08-27: a Fantrax league, 12 LeagueTeam rows,
   * zero claimed, absent from the screen. It is also why every row on that page is Sleeper.
   *
   * BOTH PROVIDERS ALREADY SAY WHICH TEAM IS THE CALLER'S. Nothing read it:
   *
   *   fantrax  FantraxLeagueFetchService stamps `managerId` as `fantrax-user:<username>`
   *            for the caller's own team and `fantrax-manager:<slug>` for everyone else.
   *   espn     `managerId` IS the owner's SWID (`uniqueOwners[0].id`), and the caller's
   *            own SWID is already stored in `leagueAuth` for the ESPN connection.
   *
   * Both reach `LeagueTeam.platformUserId` through their roster mappers untouched, so the
   * match is against a value the provider itself wrote.
   *
   * ⚠ NEVER OVERWRITES AN EXISTING CLAIM — scoped to `claimedByUserId: null`, so a
   * re-import cannot take a team from whoever already holds it. That is the same rule the
   * Sleeper path keeps by only setting the column when a manager resolves.
   *
   * ⚠ A ZERO MATCH IS LOGGED, NOT SWALLOWED. If the id spaces ever drift, the symptom is a
   * league that imports "successfully" and is invisible — precisely the bug this fixes, and
   * one that took a production query to see the first time.
   */
  try {
    const selfManagerId = await resolveSelfManagerId(userId, provider, normalized)
    if (selfManagerId) {
      const claimed = await (prisma as any).leagueTeam.updateMany({
        where: { leagueId: league.id, platformUserId: selfManagerId, claimedByUserId: null },
        data: { claimedByUserId: userId },
      })
      /*
       * ⚠ ZERO IS NOT FAILURE. A second claim path (`importerSourceManagerId`, f56a8407e)
       * runs INSIDE the bootstrap above and takes the team first, so by the time this
       * update runs there is legitimately nothing left unclaimed. Filtering on
       * `claimedByUserId: null` counted that success as zero and logged an alarming
       * warning about a claim that had already worked — confirmed on production, where
       * the row read `fantrax-team:ciege82=fantrax-user:Ciege82[claimed]` while this
       * warned the league would never appear.
       *
       * Ask the only question that matters: is the marker's team held by THIS user?
       */
      const alreadyMine =
        claimed.count === 0
          ? await (prisma as any).leagueTeam
              .count({
                where: { leagueId: league.id, platformUserId: selfManagerId, claimedByUserId: userId },
              })
              .catch(() => 0)
          : 0

      if (claimed.count === 0 && alreadyMine === 0) {
        /*
         * ⚠ THE COUNT ALONE COULD NOT SAY WHY, and there are two very different causes:
         * the rows carry a different `platformUserId` than the marker, or the team is
         * already claimed (possibly by the parallel `importerSourceManagerId` path) and
         * the zero is a false alarm. Guessing between them cost two round trips, so the
         * warning now carries the evidence needed to tell them apart on sight.
         *
         * Deliberately bounded and non-identifying: team ids only, the claim reported as
         * a boolean rather than a user id, and capped at 15 rows.
         */
        const actual = await (prisma as any).leagueTeam
          .findMany({
            where: { leagueId: league.id },
            select: { externalId: true, platformUserId: true, claimedByUserId: true },
            take: 15,
          })
          .catch(() => [] as Array<Record<string, unknown>>)
        const shape = (actual as Array<Record<string, unknown>>)
          .map(
            (t) =>
              `${String(t.externalId ?? '?')}=${String(t.platformUserId ?? 'null')}${t.claimedByUserId ? '[claimed]' : ''}`,
          )
          .join(' ')
        /* Distinguishes the two remaining causes by name: the marker matched a row held
           by SOMEONE ELSE (a real conflict a user must resolve), or matched nothing at
           all (an id-space mismatch, a bug on our side). */
        const heldByOther = (actual as Array<Record<string, unknown>>).some(
          (t) => t.platformUserId === selfManagerId && t.claimedByUserId && t.claimedByUserId !== userId,
        )
        console.warn(
          `[ImportedLeagueCommitService] ${provider}: self manager "${selfManagerId}" on ${league.id} — ${
            heldByOther
              ? 'that team is CLAIMED BY A DIFFERENT ACCOUNT, so it will not appear on Portfolio for this account'
              : 'matched no LeagueTeam at all (id-space mismatch)'
          }. Actual rows: ${shape || '(none)'}`,
        )
      }
    }
  } catch (err) {
    console.warn(`[ImportedLeagueCommitService] ${provider} self-claim non-fatal:`, err)
  }

  // Canonical imported-league lifecycle completion — provider-agnostic,
  // reads only the LeagueTeam rows the bootstrap above just wrote. Gives
  // every imported league (any provider) a real RedraftSeason/RedraftRoster
  // so Trade Decision OS and other RedraftSeason-scoped consumers work
  // without any provider-specific branch. Idempotent; never fails the import.
  await runBootstrapStep(
    'CANONICAL_SEASON_FAILED',
    'The canonical season that Trade Decision OS reads could not be created for this league',
    'warn',
    incompleteSteps,
    async () => {
      const { materializeRedraftSeasonForImportedLeague } = await import('@/lib/league-import/canonicalSeasonMaterialization')
      await materializeRedraftSeasonForImportedLeague(league.id)
    },
  )

  if ((normalized.transactions?.length ?? 0) > 0) {
    await runBootstrapStep(
      'TRANSACTION_FACTS_FAILED',
      'Provider trade history could not be saved',
      'warn',
      incompleteSteps,
      async () => {
        const rows: ProviderTransactionFactInput[] = []
        const validDate = (value: string) => {
          const parsed = new Date(value)
          return Number.isFinite(parsed.getTime()) ? parsed : undefined
        }
        for (const transaction of normalized.transactions ?? []) {
          if (provider === 'espn') {
            const entries = espnCommitTransactionRows(league.id, resolvedSport, normalized.league.season ?? null, transaction)
            if (entries) {
              rows.push(...entries)
              continue
            }
          }
          const assets = Object.entries(transaction.adds ?? {})
          const picks = Array.isArray(transaction.draft_picks) ? transaction.draft_picks : []
          const base = {
            provider,
            upstreamTransactionId: transaction.source_transaction_id,
            leagueId: league.id,
            sport: resolvedSport,
            type: transaction.type,
            season: seasonYear,
            occurredAt: validDate(transaction.created_at),
            lifecycleStage: transaction.status,
          }
          assets.forEach(([playerId, rosterId], entryIndex) => rows.push({
            ...base,
            entryIndex,
            playerId,
            rosterId,
            payload: { status: transaction.status, direction: 'obtained', providerTransactionId: transaction.source_transaction_id },
          }))
          picks.forEach((pick, pickIndex) => {
            const record = typeof pick === 'object' && pick !== null ? pick as Record<string, unknown> : {}
            rows.push({
              ...base,
              entryIndex: assets.length + pickIndex,
              rosterId: typeof record.toRosterId === 'string' ? record.toRosterId : null,
              payload: { ...record, status: transaction.status, assetType: 'draft_pick', providerTransactionId: transaction.source_transaction_id },
            })
          })
          if (assets.length === 0 && picks.length === 0) rows.push({
            ...base,
            entryIndex: 0,
            rosterId: transaction.roster_ids[0] ?? null,
            payload: { status: transaction.status, rosterIds: transaction.roster_ids, providerTransactionId: transaction.source_transaction_id },
          })
          for (const [eventIndex, event] of (transaction.lifecycle_events ?? []).entries()) rows.push({
            ...base,
            // Keep lifecycle identity independent of how many assets a later provider response exposes.
            entryIndex: 10_000 + eventIndex,
            lifecycleStage: event.stage,
            rosterId: event.team_id ?? null,
            occurredAt: validDate(event.occurred_at),
            payload: {
              status: event.stage,
              description: event.description ?? null,
              providerTransactionId: transaction.source_transaction_id,
              immutableLifecycleSnapshot: true,
            },
          })
        }
        await persistProviderTransactionFacts(rows)
      },
    )
  }

  // Block F — persist future traded draft picks into `future_draft_picks`. Runs
  // AFTER the bootstrap so anything the bootstrap writes (league_teams etc.)
  // is available. Non-fatal: a failure here logs a warning but never fails the
  // import — matches the existing gap-fill pattern above.
  if (normalized.traded_picks && normalized.traded_picks.length > 0) {
    /* Dynasty pick assets. A silent loss here is invisible until someone goes looking for a
       pick they know they own. */
    await runBootstrapStep(
      'TRADED_PICKS_FAILED',
      `${normalized.traded_picks.length} traded draft pick(s) could not be saved`,
      'warn',
      incompleteSteps,
      async () => {
        await persistTradedPicks(league.id, normalized.traded_picks!)
      },
    )
  }

  /*
   * And the other half: picks the provider says are back with their original
   * team. Independent of the block above on purpose — a league whose last traded
   * pick just came home has an EMPTY traded list, which is exactly when a stale
   * row most needs clearing.
   */
  if (normalized.returned_picks && normalized.returned_picks.length > 0) {
    await runBootstrapStep(
      'RETURNED_PICKS_FAILED',
      'traded-back draft picks could not be cleared',
      'warn',
      incompleteSteps,
      async () => {
        await clearReturnedTradedPicks(league.id, normalized.returned_picks!)
      },
    )
  }

  await runBootstrapStep(
    'DEFAULTS_GAPFILL_FAILED',
    'Draft, waiver, playoff or schedule defaults could not be written',
    'warn',
    incompleteSteps,
    async () => {
      const { bootstrapLeagueDraftConfig } = await import('@/lib/draft-defaults/LeagueDraftBootstrapService')
      const { bootstrapLeagueWaiverSettings } = await import('@/lib/waiver-defaults/LeagueWaiverBootstrapService')
      const { bootstrapLeaguePlayoffConfig } = await import('@/lib/playoff-defaults/LeaguePlayoffBootstrapService')
      const { bootstrapLeagueScheduleConfig } = await import('@/lib/schedule-defaults/LeagueScheduleBootstrapService')
      await Promise.all([
        bootstrapLeagueDraftConfig(league.id),
        bootstrapLeagueWaiverSettings(league.id),
        bootstrapLeaguePlayoffConfig(league.id),
        bootstrapLeagueScheduleConfig(league.id),
      ])
    },
  )

  // Layered import, tier 1 (synchronous): write a LeagueSeason row for the
  // CURRENT season from the normalized payload so the History tab shows a
  // real entry immediately. Older years come in via tier 2 (async backfill).
  try {
    const seasonYearForRow = typeof normalized.league.season === 'number' && Number.isFinite(normalized.league.season)
      ? normalized.league.season
      : new Date().getFullYear()
    // A Sleeper finish comes from the winners bracket, never from standings rank — see seasonPlacement.ts.
    const placementIds = seasonPlacementTeamIds(normalized)
    const nameForTeamId = (sourceTeamId: string | undefined): string | null => {
      if (!sourceTeamId) return null
      const r = normalized.rosters.find((row) => row.source_team_id === sourceTeamId)
      return r?.team_name?.trim() || r?.owner_name?.trim() || null
    }
    /*
     * The row exists so the History tab has an entry immediately — but "immediately"
     * must not mean "with a champion invented from an unplayed season". Rank 1 of the
     * current table is only the champion once the source says the season is over;
     * see lib/league-import/seasonPlacement.ts.
     */
    const placement = resolveSeasonPlacement({
      leagueStatus: normalized.league.status,
      championName: nameForTeamId(placementIds.championTeamId ?? undefined),
      runnerUpName: nameForTeamId(placementIds.runnerUpTeamId ?? undefined),
    })
    const completed = {
      ...completedImportSeasonFields(normalized, placementIds),
      ...(await championTeamLink(league.id, normalized)),
    }
    await prisma.leagueSeason.upsert({
      where: {
        leagueId_season: { leagueId: league.id, season: seasonYearForRow },
      } as never,
      create: {
        leagueId: league.id,
        season: seasonYearForRow,
        platformLeagueId: normalized.source.source_league_id,
        ...placement,
        teamCount: normalized.rosters.length || normalized.league.leagueSize,
        scoringFormat: normalized.scoring?.scoring_format ?? null,
        isDynasty: normalized.league.isDynasty,
        status: 'active',
        ...completed,
      },
      update: {
        platformLeagueId: normalized.source.source_league_id,
        ...seasonPlacementUpdate(normalized.league.status, placement),
        ...completed,
        teamCount: normalized.rosters.length || normalized.league.leagueSize,
        scoringFormat: normalized.scoring?.scoring_format ?? null,
        isDynasty: normalized.league.isDynasty,
      },
    }).catch(() => {
      /* unique-constraint key name varies by schema — best-effort write */
    })
  } catch (err) {
    console.warn('[ImportedLeagueCommitService] current-season LeagueSeason write non-fatal:', err)
  }

  // Fire-and-forget avatar mirror: external CDN URLs (Sleeper, ESPN, etc.)
  // can 404 later; mirror them to our storage. Pluggable — no-ops until
  // the storage adapter is wired.
  void (async () => {
    try {
      const { mirrorImportAvatars } = await import('./avatarMirror')
      await mirrorImportAvatars(league.id)
    } catch {
      /* non-fatal */
    }
  })()

  // Layered import, tier 2 (async): commit returns immediately; the
  // multi-year history backfill runs in the background. The History tab
  // polls /api/leagues/{id}/history and surfaces each year as it lands.
  const historicalBackfill: unknown = { status: 'pending', startedAt: new Date().toISOString() }
  try {
    const current = (await prisma.league.findUnique({
      where: { id: league.id },
      select: { settings: true },
    }))?.settings as Record<string, unknown> | null
    await prisma.league.update({
      where: { id: league.id },
      data: {
        settings: {
          ...(current ?? {}),
          historicalBackfillStatus: 'pending',
          historicalBackfillStartedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    })
  } catch {
    /* non-fatal settings stamp */
  }
  if (provider === 'sleeper' && normalized.league.status === 'complete' && options.importerSourceManagerId) {
    await importSleeperSurvivalById({ userId, platformLeagueId, season: seasonYear }, options.importerSourceManagerId)
  }
  try {
    await calculateAndSaveRank(userId)
  } catch (err) {
    console.warn('[ImportedLeagueCommitService] calculateAndSaveRank non-fatal:', err)
  }

  const historicalBackfillTask = runHistoricalBackfill({
    provider,
    leagueId: league.id,
    userId,
    normalized,
  })
    .then(async (result) => {
      /*
       * ⚠ THIS USED TO WRITE `'complete'` UNCONDITIONALLY AND DROP `result`.
       * `.then()` fires when the promise RESOLVES, which is not the same as
       * seasons having been imported — `runDynastyBackfill` resolves with
       * `success: false` and a `failureMessage` on every one of its bail-out
       * paths. Measured on production: 52 leagues reading `complete`, no errors
       * anywhere, and zero prior seasons in `/history` for a league whose 2025
       * season is finished on Sleeper with real scores and records.
       *
       * The counts matter as much as the status: `complete` alone cannot
       * distinguish "this league has no earlier seasons" from "three exist and
       * none of them landed".
       */
      const outcome = readBackfillOutcome(result)
      try {
        const current = (await prisma.league.findUnique({
          where: { id: league.id },
          select: { settings: true },
        }))?.settings as Record<string, unknown> | null
        await prisma.league.update({
          where: { id: league.id },
          data: {
            settings: {
              ...(current ?? {}),
              ...backfillSettingsPatch(outcome, new Date().toISOString()),
            } as Prisma.InputJsonValue,
          },
        })
      } catch {
        /* non-fatal */
      }
      if (outcome.status === 'failed' || outcome.seasonsImported === 0) {
        console.warn(
          `[ImportedLeagueCommitService] Historical ${provider} backfill for ${league.id} ` +
            `finished ${outcome.status}: discovered=${outcome.seasonsDiscovered ?? '?'} ` +
            `imported=${outcome.seasonsImported ?? '?'} skipped=${outcome.seasonsSkipped ?? '?'}` +
            (outcome.failureMessage ? ` — ${outcome.failureMessage}` : ''),
        )
      }
      if (outcome.seasonsImported && outcome.seasonsImported > 0) await calculateAndSaveRank(userId)
      return result
    })
    .catch(async (err) => {
      console.warn(`[ImportedLeagueCommitService] Historical ${provider} backfill non-fatal:`, err)
      try {
        const current = (await prisma.league.findUnique({
          where: { id: league.id },
          select: { settings: true },
        }))?.settings as Record<string, unknown> | null
        await prisma.league.update({
          where: { id: league.id },
          data: {
            settings: {
              ...(current ?? {}),
              historicalBackfillStatus: 'failed',
              historicalBackfillError: err instanceof Error ? err.message : 'unknown',
            } as Prisma.InputJsonValue,
          },
        })
      } catch {
        /* non-fatal */
      }
    })

  /*
   * 🛑 THIS WAS A BARE `void`, AND ON VERCEL THAT MEANS THE BACKFILL MAY NEVER RUN.
   *
   * A promise started but not registered with the platform is killed when the response
   * is returned — this repo already knows it, and says so in `app/api/leagues/import`:
   * "Vercel serverless drops fire-and-forget work after the response". That route wraps
   * its equivalent in `waitUntil`. This one did not.
   *
   * The failure mode is the worst kind, because the league is stamped
   * `historicalBackfillStatus: 'pending'` a few lines above BEFORE the work starts. A
   * killed backfill therefore leaves a league that says it is still working, forever,
   * and is indistinguishable from one that is genuinely slow. League history is what
   * the OS runs on, so this is the difference between an OS with ten years of context
   * and one with the current week.
   *
   * ⚠ THE PROMISE IS STARTED EXACTLY ONCE, ABOVE, AND THE SAME ONE IS HANDED OVER.
   * The obvious spelling — `try { waitUntil(run()) } catch { void run() }` — calls
   * `run()` a second time if `waitUntil` throws, because the first call already
   * happened while evaluating the argument. That would double every backfill outside a
   * request context.
   *
   * ⚠ AND IT MUST NOT THROW HERE. `waitUntil` is only valid inside a request; this
   * module is also reached from scripts and tests, where it raises. There the promise
   * is already running and settles on its own, which is exactly the old behaviour.
   */
  try {
    waitUntil(historicalBackfillTask)
  } catch {
    void historicalBackfillTask
  }



  return {
    league: {
      id: league.id,
      name: league.name,
      sport: league.sport,
    },
    historicalBackfill,
    existed: Boolean(existing),
    joinedExisting: false,
    ...(pastedCopyNowLive ? { pastedCopyNowLive } : {}),
    incompleteSteps,
  }
}
