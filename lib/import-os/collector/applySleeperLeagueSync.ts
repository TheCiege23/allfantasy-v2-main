/**
 * Fantasy OS — idempotent canonical updater for the durable Sleeper read-model sync (Batch 2).
 *
 * Applies one fresh, normalized Sleeper payload to ONE existing canonical `League` row, per scope.
 * It never creates a league (the initial import owns creation; the sync only refreshes existing rows,
 * preserving the AllFantasy `League.id`). It REUSES the canonical import persistence primitives —
 * `bootstrapLeagueFromNormalizedImport` (claim-preserving LeagueTeam/Roster upsert + lineup_sections),
 * `persistTradedPicks`, and the shared settings builders — so import and sync can never drift, and
 * adds only what sync additionally requires:
 *   - change classification (imported vs unchanged) so an identical re-sync reports no-ops, not dupes,
 *   - removal reconciliation, GATED on a *complete authoritative* provider response
 *     (`coverage.currentRosters.state === 'full'` and a non-empty roster set),
 *   - empty/failed-response protection so a provider hiccup NEVER erases valid stored data.
 *
 * Read-only against Sleeper. Preserves `League.id`, `LeagueTeam.claimedByUserId`, and canonical
 * `lineup_sections`. Identity contract: `LeagueTeam.platformUserId` retains the RAW Sleeper manager id,
 * while `Roster.platformUserId` may hold the RESOLVED AllFantasy AppUser id (when the manager is linked
 * to an AF account) — the raw Sleeper manager id always remains in `Roster.playerData.source_manager_id`.
 */
import type { Prisma } from '@prisma/client'
import { resolveSeasonPlacement, seasonPlacementTeamIds, seasonPlacementUpdate } from '@/lib/league-import/seasonPlacement'
import { championTeamLink } from '@/lib/league-import/championTeamLink'
import { completedImportSeasonFields } from '@/lib/season-recap/importedSeasonFields'
import { prisma } from '@/lib/prisma'
import { syncFantraxRedraftLineups } from './syncFantraxRedraftLineups'
import { syncImportedLineupSlots } from './syncImportedLineupSlots'
import { planSupersededTeams, SUPERSEDED_ARCHIVE_REASON, type LiveTeam, type SupersedePlan } from './supersededTeams'
import type { NormalizedImportResult } from '@/lib/league-import/types'
import {
  bootstrapLeagueFromNormalizedImport,
} from '@/lib/league-import/sleeper/SleeperLeagueCreationBootstrapService'
import {
  buildTier0LeagueColumnPatch,
  buildImportedLeagueSettings,
  persistTradedPicks,
  clearReturnedTradedPicks,
  refreshKeepsStoredScoring,
  republishCanonicalSettingsForRefresh,
} from '@/lib/league-import/ImportedLeagueCommitService'
import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import { guillotinePlayoffColumnPatch } from '@/lib/league-import/guillotineNoPlayoffs'
import { isDynastyForWrite } from '@/lib/league-import/leagueTypeWrite'
import { trySaveIdentityMappings } from '@/lib/league-import/identityMappingStore'
import type { ApplyScopeResult, SleeperSyncScope } from './types'
import { persistLiveTrades } from './persistLiveTrades'
import { planImportedChops } from './importedChops'
import { emptyApplyResult } from './types'
import { loadTeamsRunOnAllFantasy } from '@/lib/league/switching/switchedTeamsServer'

export interface ApplyLeagueSyncOptions {
  /** Reconcile removals only when the provider returns a complete authoritative collection. Default true. */
  reconcileRemovals?: boolean
}

const AF_MANAGED_SETTINGS_KEYS = [
  'historicalBackfillStatus',
  'historicalBackfillStartedAt',
  'historicalBackfillCompletedAt',
  'historicalBackfillError',
  'importCanonical',
  'snapshotVersion',
] as const

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function seasonYearOf(normalized: NormalizedImportResult): number {
  const s = normalized.league.season
  return typeof s === 'number' && Number.isFinite(s) ? s : new Date().getFullYear()
}

/** Stable per-team fingerprint (excludes updatedAt) — differs iff the mirror actually changed. */
function fingerprintTeam(t: {
  teamName: string
  ownerName: string
  wins: number
  losses: number
  ties: number
  pointsFor: number
  pointsAgainst: number
  currentRank: number | null
  role: string
  isCommissioner: boolean
  isCoCommissioner: boolean
  claimedByUserId: string | null
  platformUserId: string | null
}): string {
  return JSON.stringify([
    t.teamName, t.ownerName, t.wins, t.losses, t.ties, t.pointsFor, t.pointsAgainst,
    t.currentRank, t.role, t.isCommissioner, t.isCoCommissioner, t.claimedByUserId, t.platformUserId,
  ])
}

/** Stable lineup fingerprint from a roster's playerData JSON (order-insensitive per section). */
function fingerprintRoster(playerData: unknown): string {
  const pd = asRecord(playerData)
  const sec = asRecord(pd.lineup_sections)
  const norm = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).sort() : [])
  return JSON.stringify({
    starters: norm(pd.starters),
    players: norm(pd.players),
    reserve: norm(pd.reserve),
    taxi: norm(pd.taxi),
    ls_starters: norm(sec.starters),
    ls_bench: norm(sec.bench),
    ls_ir: norm(sec.ir),
    ls_taxi: norm(sec.taxi),
  })
}

/** Read the current team/roster fingerprints keyed by source_team_id. */
async function snapshotTeamsRosters(
  leagueId: string,
): Promise<{ teams: Map<string, string>; rosters: Map<string, string> }> {
  const [teams, rosters] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: {
        externalId: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true,
        pointsFor: true, pointsAgainst: true, currentRank: true, role: true, isCommissioner: true,
        isCoCommissioner: true, claimedByUserId: true, platformUserId: true,
      },
    }),
    prisma.roster.findMany({ where: { leagueId }, select: { playerData: true } }),
  ])
  const teamMap = new Map<string, string>()
  for (const t of teams) teamMap.set(t.externalId, fingerprintTeam(t))
  const rosterMap = new Map<string, string>()
  for (const r of rosters) {
    const sourceTeamId = String(asRecord(r.playerData).source_team_id ?? '')
    if (sourceTeamId) rosterMap.set(sourceTeamId, fingerprintRoster(r.playerData))
  }
  return { teams: teamMap, rosters: rosterMap }
}

/**
 * `league_state` — refresh the League row scalar columns + `settings` + the current-season
 * `LeagueSeason`. Existing settings are merged first so AF-managed keys (backfill status, import
 * canonical) survive; fresh Sleeper-derived keys overlay. Absent provider fields never overwrite.
 */
async function applyLeagueState(
  leagueId: string,
  normalized: NormalizedImportResult,
): Promise<ApplyScopeResult> {
  const out = emptyApplyResult()
  const existing = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      settings: true, name: true, avatarUrl: true, scoring: true, status: true,
      leagueSize: true, isDynasty: true, rosterSize: true,
    },
  })
  if (!existing) {
    out.notes.push('league_state: league row not found (skipped)')
    return out
  }
  // Empty-response protection: a valid normalized result always carries a real league name.
  if (typeof normalized.league.name !== 'string' || normalized.league.name.trim().length === 0) {
    out.notes.push('league_state: empty/invalid league payload — kept existing data')
    return out
  }

  const freshSettings = buildImportedLeagueSettings(normalized)
  const existingSettings = asRecord(existing.settings)

  /*
   * 🛑 IMP-02 — REBUILD THE CANONICAL SLICES, DO NOT INHERIT THEM.
   *
   * This used to be a plain `{ ...existing, ...fresh }`, and `importCanonical` sat in
   * AF_MANAGED_SETTINGS_KEYS below — so the canonical `scoringSettings` / `rosterSettings` /
   * `playoffSettings` written at IMPORT time were re-asserted on every refresh and could
   * never change. Raw imported values moved; the canonical snapshot every rules consumer
   * reads did not. A league that switched to full PPR in September was still graded on its
   * import-day scoring, silently and indefinitely.
   *
   * ⚠ A THROW HERE MUST NOT COST THE WHOLE REFRESH. The rest of this writer (name, roster
   * size, dynasty flag, lastSyncedAt) is still correct and worth persisting, so a failure to
   * rebuild the bundle degrades to the previous merge rather than dropping the sync.
   */
  let mergedSettings: Record<string, unknown>
  let refreshedScoringPresetId: string | undefined
  try {
    const bundle = buildCanonicalImportBundle(normalized)
    mergedSettings = republishCanonicalSettingsForRefresh(existingSettings, freshSettings, bundle)
    /* A refresh that kept the stored scoring keeps the stored preset too, instead of a guess. */
    refreshedScoringPresetId = refreshKeepsStoredScoring(existingSettings, bundle)
      ? undefined
      : bundle.scoringPresetId
  } catch (e) {
    mergedSettings = { ...existingSettings, ...freshSettings }
    out.notes.push(
      `league_state: canonical settings rebuild failed (${
        e instanceof Error ? e.message : String(e)
      }) — kept previous canonical slices`,
    )
  }

  // Re-assert AF-managed keys the fresh settings don't carry (belt-and-suspenders over the merge order).
  for (const k of AF_MANAGED_SETTINGS_KEYS) {
    if (k in existingSettings && !(k in mergedSettings)) mergedSettings[k] = existingSettings[k]
  }

  // A current-season poll has no evidence about the linked seasons already backfilled.
  const savedCoverage = asRecord(existingSettings.import_coverage)
  if (asRecord(savedCoverage.historicalRosterSnapshots).state === 'full') {
    const coverage = { ...asRecord(mergedSettings.import_coverage) }
    for (const key of ['historicalRosterSnapshots', 'previousSeasons', 'tradeHistory']) {
      if (key in savedCoverage) coverage[key] = savedCoverage[key]
    }
    mergedSettings.import_coverage = coverage
  }

  const rosterPositions = (normalized.league as Record<string, unknown>).roster_positions
  const tier0 = buildTier0LeagueColumnPatch(normalized)
  const data: Prisma.LeagueUpdateInput = {
    name: normalized.league.name,
    avatarUrl: normalized.league_branding?.avatar_url ?? undefined,
    scoring: normalized.league.scoring ?? undefined,
    scoringPresetId: refreshedScoringPresetId,
    status: normalized.league.status ?? undefined,
    leagueSize: typeof normalized.league.leagueSize === 'number' ? normalized.league.leagueSize : undefined,
    // A person's confirmed dynasty type keeps the flag on; without this every sync rewrote Fantrax's
    // `false` over it (Fantrax cannot say dynasty). See `isDynastyForWrite`.
    isDynasty: isDynastyForWrite({ providerIsDynasty: normalized.league.isDynasty, existingSettings }),
    rosterSize: normalized.league.rosterSize ?? undefined,
    starters: (rosterPositions ?? undefined) as Prisma.InputJsonValue | undefined,
    settings: mergedSettings as Prisma.InputJsonValue,
    /*
     * ⚠ NOTHING WAS WRITING THIS COLUMN. Grepped every write across lib/ and
     * app/api: League.lastSyncedAt had no writer anywhere, so it was null on all
     * 98 production leagues — and every surface that reads it ("never synced",
     * the sync-age chip, the dashboard's account-wide notice) reported a sync
     * that had never happened even while this collector ran every 30 minutes.
     * The banner was not describing a broken sync; it was describing a column
     * nobody stamped.
     *
     * Stamped on every successful apply, not only when something CHANGED. "When
     * did we last read this league" and "when did this league last differ" are
     * different questions, and the freshness chip asks the first one — a league
     * that has genuinely not changed in a week is still freshly read.
     *
     * Deliberately NOT part of the change-detection fingerprint below, which
     * compares data-bearing columns only. Including it would make every run look
     * like an import and destroy the unchanged/imported split.
     */
    lastSyncedAt: new Date(),
    ...(tier0 as Prisma.LeagueUpdateInput),
    // After the host's own columns: a guillotine league keeps no playoff teams or playoff start week.
    ...guillotinePlayoffColumnPatch(mergedSettings),
  }

  // Change detection: compare only the data-bearing columns (not updatedAt).
  const beforeFp = JSON.stringify([
    existing.name, existing.avatarUrl, existing.scoring, existing.status,
    existing.leagueSize, existing.isDynasty, existing.rosterSize, JSON.stringify(existingSettings),
  ])
  // Refresh the imported rule mirror as well as the League column. Bootstrap
  // only fills null fields, so it cannot repair an earlier incorrect enum.
  // The provider does not expose every processing rule: leave those untouched.
  if (normalized.league.waiver_type !== undefined) {
    await prisma.leagueWaiverSettings.updateMany({
      where: { leagueId },
      data: {
        waiverType: normalized.league.waiver_type,
        ...(typeof normalized.league.faab_budget === 'number'
          ? { faabBudget: normalized.league.faab_budget } : {}),
      },
    })
  }
  await prisma.league.update({ where: { id: leagueId }, data })
  // Players added since the import. This used to refresh only the copy in `settings`, so the table fell behind.
  if (!(await trySaveIdentityMappings(leagueId, normalized.identity_mappings))) {
    out.notes.push('league_state: identity mappings not saved; the next refresh sends them again')
  }
  const after = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      settings: true, name: true, avatarUrl: true, scoring: true, status: true,
      leagueSize: true, isDynasty: true, rosterSize: true,
    },
  })
  const afterFp = JSON.stringify([
    after?.name, after?.avatarUrl, after?.scoring, after?.status,
    after?.leagueSize, after?.isDynasty, after?.rosterSize, JSON.stringify(asRecord(after?.settings)),
  ])
  if (afterFp === beforeFp) out.unchanged += 1
  else out.imported += 1

  // Current-season LeagueSeason (per-[leagueId,season] — never clobbers a different season row).
  try {
    const seasonYear = seasonYearOf(normalized)
    /*
     * A Sleeper finish comes from the winners bracket, never from standings rank — this
     * sync used to write the regular-season #1 and #2 as champion and runner-up on every
     * run once a season completed. See seasonPlacement.ts.
     */
    const placementIds = seasonPlacementTeamIds(normalized)
    const nameForTeamId = (id: string | undefined): string | null => {
      if (!id) return null
      const r = normalized.rosters.find((row) => row.source_team_id === id)
      return r?.team_name?.trim() || r?.owner_name?.trim() || null
    }
    /*
     * Rank 1 of the CURRENT table is not the champion until the season is over —
     * see lib/league-import/seasonPlacement.ts. Spread into BOTH branches: writing
     * null on update is what clears the rows this cron already fabricated.
     */
    const placement = resolveSeasonPlacement({
      leagueStatus: normalized.league.status,
      championName: nameForTeamId(placementIds.championTeamId ?? undefined),
      runnerUpName: nameForTeamId(placementIds.runnerUpTeamId ?? undefined),
    })
    const completed = {
      ...completedImportSeasonFields(normalized, placementIds),
      ...(await championTeamLink(leagueId, normalized)),
    }
    await prisma.leagueSeason.upsert({
      where: { leagueId_season: { leagueId, season: seasonYear } } as never,
      create: {
        leagueId, season: seasonYear,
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
    }).catch(() => { /* unique-key name varies by schema — best-effort */ })
  } catch {
    /* non-fatal */
  }

  return out
}

/**
 * `teams_rosters` — refresh LeagueTeam + Roster (+ TeamPerformance) via the canonical, claim-preserving
 * bootstrap, then reconcile removals ONLY from a complete authoritative response. Reports created/changed
 * as `imported` and identical rows as `unchanged`.
 */
async function applyTeamsRosters(
  leagueId: string,
  normalized: NormalizedImportResult,
  reconcileRemovals: boolean,
): Promise<ApplyScopeResult> {
  const out = emptyApplyResult()

  // Empty-response protection: never let a provider hiccup wipe a populated league. `bootstrap` upserts
  // only the incoming rosters, so an empty incoming set is already a no-op for existing rows — but we
  // also skip removal reconciliation below unless the response is authoritatively complete.
  if (!Array.isArray(normalized.rosters) || normalized.rosters.length === 0) {
    out.notes.push('teams_rosters: empty roster response — kept existing data, no reconciliation')
    return out
  }

  const before = await snapshotTeamsRosters(leagueId)

  // REUSE the canonical, claim-preserving upsert (LeagueTeam by [leagueId,externalId] never nulls a
  // claim; Roster keyed by platformUserId with rebuilt lineup_sections; TeamPerformance by [teamId,season,week]).
  await bootstrapLeagueFromNormalizedImport(leagueId, normalized)
  // Switched teams in an official league are AllFantasy's: no record, lineup or removal below touches them.
  const runOnAllFantasy = await loadTeamsRunOnAllFantasy(leagueId)
  if (runOnAllFantasy.teamIds.size > 0) {
    out.notes.push(`teams_rosters: left ${runOnAllFantasy.teamIds.size} switched team(s) to AllFantasy`)
  }
  if (normalized.source?.source_provider === 'fantrax') {
    const updated = await syncFantraxRedraftLineups(leagueId)
    out.notes.push(`teams_rosters: synchronized ${updated} Fantrax scoring lineup slot(s)`)
  } else {
    // Best-effort: a failed write leaves the season copy as it was, never costs the roster sync.
    try {
      const moved = await syncImportedLineupSlots(leagueId)
      if (moved > 0) out.notes.push(`teams_rosters: moved ${moved} player(s) to the slot the platform has them in`)
    } catch (err) {
      out.notes.push(`teams_rosters: lineup slot sync failed — ${err instanceof Error ? err.message.slice(0, 120) : 'unknown'}`)
    }
  }

  /*
   * ⚠ WRITE THE RESULTS BACK ONTO LeagueTeam. Nothing did, so LeagueTeam carried
   * a result on 0 of 893 production rows — which is why the dashboard has no
   * records, no standings and no "today's record", and why every surface that
   * reads them omits itself. The standings were already being fetched and
   * normalized on every sync; they were written into LeagueSeason and never back
   * onto the teams the app actually reads.
   *
   * Matched on [leagueId, externalId] <- source_team_id, which is the table's own
   * unique key, so a result can never land on the wrong team.
   *
   * Empty-response protection, same rule the roster path above follows: a
   * provider hiccup that returns no standings must not zero a populated league.
   * Absent standings means "we did not learn anything", not "everyone is 0-0".
   */
  const standings = Array.isArray(normalized.standings) ? normalized.standings : []
  if (runOnAllFantasy.official) {
    // Rule 3 of a switching league: AllFantasy keeps the records once the league is official (its
    // standings engine writes them), so the platform's are not copied over them for any team.
    out.notes.push('teams_rosters: league is official on AllFantasy — records kept, platform standings not copied')
  } else if (standings.length === 0) {
    out.notes.push('teams_rosters: no standings in response — left existing records untouched')
  } else {
    let written = 0
    for (const row of standings) {
      const externalId = String(row.source_team_id ?? '').trim()
      if (!externalId || runOnAllFantasy.externalIds.has(externalId)) continue
      const res = await prisma.leagueTeam
        .updateMany({
          where: { leagueId, externalId },
          data: {
            wins: row.wins,
            losses: row.losses,
            ties: row.ties,
            pointsFor: row.points_for,
            // points_against is optional on the normalized entry; leave the
            // stored value alone rather than writing 0 over a real number.
            ...(typeof row.points_against === 'number'
              ? { pointsAgainst: row.points_against }
              : {}),
          },
        })
        .catch(() => ({ count: 0 }))
      written += res.count
    }
    out.notes.push(`teams_rosters: wrote records onto ${written} team row(s)`)
  }

  /*
   * ⚠ MIRROR THE PROVIDER'S CHOPS (2026-11-29). Nothing marked a chopped team eliminated on an
   * imported league, so every chopped team read as alive. Sleeper's own `settings.eliminated` week is
   * the evidence; see ./importedChops.ts for why it is not gated on full coverage. Best-effort: a
   * failed write costs this flag, never the roster sync.
   */
  try {
    const linked = await prisma.roster.findMany({
      where: { leagueId, redraftRosterId: { not: null } },
      select: { playerData: true, redraftRosterId: true },
    })
    const stored = linked.map((r) => ({
      sourceTeamId: String(asRecord(r.playerData).source_team_id ?? ''),
      redraftRosterId: r.redraftRosterId,
    }))
    const redraftIds = stored.map((r) => r.redraftRosterId).filter((id): id is string => Boolean(id))
    const eliminated = redraftIds.length
      ? await prisma.redraftRoster.findMany({
          where: { id: { in: redraftIds }, isEliminated: true },
          select: { id: true },
        })
      : []
    const plan = planImportedChops({
      rosters: normalized.rosters,
      stored,
      alreadyEliminated: new Set(eliminated.map((r) => r.id)),
      skipSourceTeamIds: runOnAllFantasy.externalIds,
    })
    if (plan.redraftRosterIdsToMark.length > 0) {
      const marked = await prisma.redraftRoster.updateMany({
        where: { id: { in: plan.redraftRosterIdsToMark }, isEliminated: false },
        data: { isEliminated: true },
      })
      out.notes.push(`teams_rosters: marked ${marked.count} provider-chopped team(s) eliminated`)
    }
    if (plan.unlinkedSourceTeamIds.length > 0) {
      out.notes.push(
        `teams_rosters: ${plan.unlinkedSourceTeamIds.length} chopped team(s) have no redraft roster to mark yet`,
      )
    }
    // A league chopped by hand sends no such week: its chops are the emptied rosters the scores prove.
    const { markProvenImportedChops } = await import('@/lib/guillotine/importedLikelyChopsLoad')
    const proven = await markProvenImportedChops(leagueId)
    if (proven.marked || proven.returned) {
      out.notes.push(`teams_rosters: ${proven.marked} hand-run chop(s) marked from the scores, ${proven.returned} team(s) back in`)
    }
  } catch (err) {
    out.notes.push(`teams_rosters: chop mirror failed — ${err instanceof Error ? err.message.slice(0, 120) : 'unknown'}`)
  }

  const after = await snapshotTeamsRosters(leagueId)

  for (const r of normalized.rosters) {
    const teamId = r.source_team_id
    const beforeTeamFp = before.teams.get(teamId)
    const afterTeamFp = after.teams.get(teamId)
    const beforeRosterFp = before.rosters.get(teamId)
    const afterRosterFp = after.rosters.get(teamId)
    const existedBefore = beforeTeamFp !== undefined || beforeRosterFp !== undefined
    const changed =
      beforeTeamFp !== afterTeamFp || beforeRosterFp !== afterRosterFp
    if (!existedBefore || changed) out.imported += 1
    else out.unchanged += 1
  }

  // Removal reconciliation — ONLY when the provider returned an authoritative *complete* current-roster
  // collection. Preserve claimed teams (never delete a user's claimed roster on a mirror refresh); mark
  // a vanished claimed team as orphaned instead so the claim + data survive.
  const authoritative =
    reconcileRemovals &&
    normalized.coverage?.currentRosters?.state === 'full' &&
    normalized.rosters.length > 0
  if (authoritative) {
    const liveTeamIds = new Set(normalized.rosters.map((r) => r.source_team_id))
    // A switched team in an official league is never archived, orphaned or deleted by the old platform
    // dropping it: its manager plays it here.
    const staleTeams = (await prisma.leagueTeam.findMany({
      where: { leagueId, externalId: { notIn: Array.from(liveTeamIds) } },
      select: {
        id: true,
        externalId: true,
        platformUserId: true,
        claimedByUserId: true,
        isOrphan: true,
        // Needed so an already-archived team is skipped rather than re-stamped every sync.
        archivedAt: true,
      },
    })).filter((t) => !runOnAllFantasy.teamIds.has(t.id))
    // Index the league's rosters by their canonical source team id (stable across the raw→resolved
    // platformUserId change) so a removed team's roster is found even when Roster.platformUserId holds
    // a RESOLVED AllFantasy id rather than the raw Sleeper manager id.
    const leagueRosters = await prisma.roster.findMany({
      where: { leagueId },
      select: { id: true, platformUserId: true, playerData: true },
    })
    const rosterIdBySourceTeam = new Map<string, string>()
    for (const r of leagueRosters) {
      const st = String(asRecord(r.playerData).source_team_id ?? '')
      if (st) rosterIdBySourceTeam.set(st, r.id)
    }

    /*
     * 🛑 WHICH VANISHED TEAMS CARRY HISTORY A DELETE WOULD DESTROY IRREVERSIBLY.
     *
     * Two foreign keys make `leagueTeam.delete` lossy in a way nothing surfaces:
     *   `TeamPerformance.team`  onDelete: Cascade  — every week this franchise played, gone.
     *   `LeagueSeason.championTeam` is OPTIONAL with no onDelete, so Prisma's default is SetNull —
     *   deleting a past champion blanks `championTeamId` and the league forgets who won that year.
     *
     * Neither failure is visible: no error, no counter, no conflict. Measured on the test database
     * 2026-09-19 — 2,492 of the 2,944 unclaimed teams carry `team_performances` rows, across 49,260
     * rows total. Any one of them is one absent provider response away from being erased.
     *
     * Two round trips for the whole stale set, not one per team.
     */
    const unclaimedStaleIds = staleTeams.filter((t) => !t.claimedByUserId && !t.archivedAt).map((t) => t.id)
    const carriesHistory = new Set<string>()
    if (unclaimedStaleIds.length > 0) {
      const played = await prisma.teamPerformance
        .findMany({ where: { teamId: { in: unclaimedStaleIds } }, select: { teamId: true }, distinct: ['teamId'] })
        .catch(() => [] as Array<{ teamId: string }>)
      for (const p of played) carriesHistory.add(p.teamId)

      const champions = await prisma.leagueSeason
        .findMany({ where: { championTeamId: { in: unclaimedStaleIds } }, select: { championTeamId: true } })
        .catch(() => [] as Array<{ championTeamId: string | null }>)
      for (const c of champions) if (c.championTeamId) carriesHistory.add(c.championTeamId)
    }

    /*
     * 🛑 A CLAIMED TEAM THAT VANISHED MAY BE THE SAME SEAT UNDER A NEW ID (2026-10-08). A provider that
     * re-keys its teams (Fantrax: `fantrax-team:<slug>` -> numeric) leaves the old row claimed and
     * CURRENT beside the new one forever, because the branch below only ever marks a claimed team
     * orphan. When a live team in THIS complete response is the same seat, the old row is a
     * duplicate: archive it (never delete — history keys hang off it) and make sure exactly one row
     * holds the claim. A claim held by someone ELSE on the live row is a conflict and is left alone.
     * See ./supersededTeams.ts for the rule; a team with no live counterpart is a real departure.
     */
    const claimedStale = staleTeams.filter(
      (t): t is typeof t & { claimedByUserId: string } => Boolean(t.claimedByUserId) && !t.archivedAt,
    )
    const supersedeById = new Map<string, SupersedePlan>()
    if (claimedStale.length > 0) {
      const liveTeams = await prisma.leagueTeam
        .findMany({
          where: { leagueId, externalId: { in: Array.from(liveTeamIds) } },
          select: { id: true, externalId: true, platformUserId: true, claimedByUserId: true },
        })
        .catch(() => [] as LiveTeam[])
      for (const plan of planSupersededTeams(claimedStale, liveTeams)) supersedeById.set(plan.staleId, plan)
    }

    for (const t of staleTeams) {
      const supersede = supersedeById.get(t.id)
      if (supersede && (supersede.kind === 'archive' || supersede.kind === 'move_claim_and_archive')) {
        const done = await prisma
          .$transaction(async (tx) => {
            if (supersede.kind === 'move_claim_and_archive') {
              // Only onto a row that is still unclaimed — a claim made since the read wins.
              const moved = await tx.leagueTeam.updateMany({
                where: { id: supersede.liveId, claimedByUserId: null },
                data: { claimedByUserId: supersede.userId },
              })
              if (moved.count !== 1) throw new Error('live team claimed since read')
            }
            await tx.leagueTeam.update({
              where: { id: t.id },
              data: {
                lifecycleState: 'ARCHIVED',
                archivedAt: new Date(),
                archiveReason: SUPERSEDED_ARCHIVE_REASON,
                isOrphan: true,
                claimedByUserId: null,
              },
            })
          })
          .then(() => true)
          .catch(() => false)
        if (done) {
          out.removed += 1
          out.notes.push(
            `teams_rosters: claimed team ${t.externalId} is the same seat as live team ${supersede.liveExternalId} — archived as superseded${supersede.kind === 'move_claim_and_archive' ? ', claim moved' : ''}`,
          )
          continue
        }
        // A failed supersede falls through to the orphan rule below: the claim and data survive.
      }
      if (supersede?.kind === 'conflict') {
        out.notes.push(
          `teams_rosters: claimed team ${t.externalId} matches live team ${supersede.liveExternalId}, which another user has claimed — left for review`,
        )
      }
      if (t.claimedByUserId) {
        // A claimed team (and its roster) is NEVER deleted by reconciliation — the user's claim + data
        // survive. If it truly vanished upstream, mark it orphaned so the surface can disclose that.
        if (!t.isOrphan) {
          await prisma.leagueTeam.update({ where: { id: t.id }, data: { isOrphan: true } })
          out.notes.push(`teams_rosters: claimed team ${t.externalId} vanished upstream — marked orphan (preserved, not deleted)`)
        }
        continue
      }
      /*
       * ⚠ ALREADY ARCHIVED — NOTHING TO DO, AND THAT IS DELIBERATE RATHER THAN AN OPTIMISATION.
       * A team that left stays absent from every later authoritative response, so it is found here
       * on every single sync. Re-stamping would turn `archivedAt` into "the last time we noticed"
       * instead of "when it left", and would re-emit the note forever. It is also not re-counted:
       * `removed` records a transition, and this one already happened.
       */
      if (t.archivedAt) continue

      // Unclaimed + absent from a complete authoritative response → reconcile away.
      // The ROSTER still goes: it holds the CURRENT player list, which for a departed franchise is
      // stale by definition, and nothing keys off it for history. Deliberately unchanged here.
      const rosterId = rosterIdBySourceTeam.get(t.externalId)
      if (rosterId) {
        await prisma.roster.delete({ where: { id: rosterId } }).catch(() => undefined)
      } else if (t.platformUserId) {
        await prisma.roster.deleteMany({ where: { leagueId, platformUserId: t.platformUserId } }).catch(() => undefined)
      }

      if (carriesHistory.has(t.id)) {
        /*
         * ARCHIVE, DO NOT DELETE. The row survives so the history foreign keys above keep resolving.
         *
         * ⚠ `isOrphan` IS SET ALONGSIDE, AND THAT IS NOT REDEFINING IT. The schema comment lists
         * "absent from the provider's roster set, set by Sleeper reconciliation" as one of the
         * seven meanings it ALREADY carries, and the claimed-team branch above sets it here for
         * exactly that. Setting it keeps an archived team as visible — or invisible — as a vanished
         * claimed team already is today, so this change adds NO new rows to the 144 enumerations
         * that read `leagueTeam.findMany` without any notion of lifecycle.
         *
         * ⚠ `managerKind` IS LEFT ALONE ON PURPOSE. This transition is evidence about the LIFECYCLE
         * axis — the provider stopped listing the franchise — and says nothing about who managed it.
         * VACANT would be a guess, and the schema's own instruction is one meaning at a time.
         */
        const archived = await prisma.leagueTeam
          .update({
            where: { id: t.id },
            data: {
              lifecycleState: 'ARCHIVED',
              archivedAt: new Date(),
              archiveReason: 'provider_absent',
              isOrphan: true,
            },
          })
          .then(() => true)
          .catch(() => false)
        if (archived) {
          out.removed += 1
          out.notes.push(
            `teams_rosters: team ${t.externalId} vanished upstream and carries history — archived, not deleted`,
          )
        } else {
          out.notes.push(`teams_rosters: team ${t.externalId} could not be archived (left in place)`)
        }
        continue
      }

      /*
       * No history to lose — a husk. Deleting it keeps the table honest and avoids parking rows in
       * front of 144 readers for nothing.
       *
       * ⚠ THE COUNTER USED TO LIE HERE. `delete(...).catch(() => undefined)` swallows a failure and
       * the old code incremented `removed` regardless, so a restricted or already-gone row reported
       * as reconciled. `removed` now counts what actually happened.
       */
      const deleted = await prisma.leagueTeam
        .delete({ where: { id: t.id } })
        .then(() => true)
        .catch(() => false)
      if (deleted) out.removed += 1
      else out.notes.push(`teams_rosters: team ${t.externalId} could not be removed (left in place)`)
    }
  }

  return out
}

/** `traded_picks` — refresh future_draft_picks via the canonical idempotent upsert. */
async function applyTradedPicks(
  leagueId: string,
  normalized: NormalizedImportResult,
): Promise<ApplyScopeResult> {
  const out = emptyApplyResult()
  const picks = normalized.traded_picks
  // Absent = provider doesn't expose them; empty = none traded. Neither erases anything by itself.
  if (Array.isArray(picks) && picks.length > 0) {
    const res = await persistTradedPicks(leagueId, picks)
    out.imported += res.written
    out.rejected += res.skipped
    /*
     * ⚠ A PICK THE SAVE LEFT ALONE IS IN NEITHER COUNT ABOVE. The save does not update a pick
     * AllFantasy has settled (an in-app trade moved it, or it has been used or forfeited): that
     * is not a write and not a refusal. Without this line a protected pick is invisible in the
     * run record, and "the guard held" reads the same as "the provider sent fewer picks".
     */
    if (res.leftAlone > 0) {
      out.notes.push(
        `traded_picks: ${res.leftAlone} pick(s) left as stored (settled in AllFantasy: traded in the app, used or forfeited)`,
      )
    }
  }
  /*
   * The one erasure this scope performs, and only on a positive statement: a provider that
   * lists every pick (Fantrax, MFL) names the ones that are home, and a stored "traded" row
   * for one of those is stale. Runs even when nothing is currently traded — a league whose
   * last traded pick just came back has an empty `traded_picks` and one row to clear.
   */
  const returned = normalized.returned_picks
  if (Array.isArray(returned) && returned.length > 0) {
    const res = await clearReturnedTradedPicks(leagueId, returned)
    out.removed += res.cleared
    out.rejected += res.skipped
  }
  return out
}

/**
 * Apply one scope's fresh normalized data to one canonical League row. Dispatches to the scope handler.
 * `imported` counts new/changed records; `unchanged` counts confirmed no-ops (idempotency proof).
 */
/**
 * `transactions` — write completed trades to `LeagueTrade` so they appear without a manual Sync.
 *
 * ⚠ THE PAYLOAD IS ALREADY IN HAND; THIS ADDS NO PROVIDER CALL. `SleeperLeagueFetchService`
 * fetches the transaction weeks this refresh asked for regardless, and until this scope existed
 * every one of them was discarded. See `persistLiveTrades.ts` for why the scope did not exist
 * before. (That sweep was 18 weeks when this was written; the live path now asks for a window
 * around the current week — see `resolveTransactionWeekWindow`. The "already in hand" property is
 * what matters here and is unchanged.)
 *
 * ⚠ `removed` STAYS 0 AND THAT IS DELIBERATE. Every other scope here reconciles: a row the
 * provider stops returning is retired. A trade is an EVENT, not current state — Sleeper only
 * serves the weeks this sync asked for, so an older trade being absent from the payload means
 * "not in range", never "undone". Reconciling here would delete real history on every sync.
 */
async function applyTransactions(
  normalized: NormalizedImportResult,
): Promise<ApplyScopeResult> {
  const out = emptyApplyResult()
  const platformLeagueId = normalized.source?.source_league_id
  if (!platformLeagueId) {
    out.notes.push('transactions: no source_league_id on payload (skipped)')
    return out
  }

  const result = await persistLiveTrades({
    platformLeagueId,
    season: seasonYearOf(normalized),
    normalized,
  })

  out.imported = result.rowsWritten
  out.rejected = result.skippedNoOwner
  if (result.tradesSeen > 0) {
    out.notes.push(
      `transactions: ${result.tradesSeen} completed trade(s) -> ${result.rowsWritten} row(s)`,
    )
  }
  if (result.skippedNoOwner > 0) {
    out.notes.push(
      `transactions: ${result.skippedNoOwner} trade(s) had no roster matching a known owner`,
    )
  }
  return out
}

export async function applySleeperScopeToLeague(input: {
  leagueId: string
  scope: SleeperSyncScope
  normalized: NormalizedImportResult
  options?: ApplyLeagueSyncOptions
}): Promise<ApplyScopeResult> {
  const reconcileRemovals = input.options?.reconcileRemovals ?? true
  switch (input.scope) {
    case 'league_state':
      return applyLeagueState(input.leagueId, input.normalized)
    case 'teams_rosters':
      return applyTeamsRosters(input.leagueId, input.normalized, reconcileRemovals)
    case 'traded_picks':
      return applyTradedPicks(input.leagueId, input.normalized)
    case 'transactions':
      return applyTransactions(input.normalized)
    default:
      return emptyApplyResult()
  }
}
