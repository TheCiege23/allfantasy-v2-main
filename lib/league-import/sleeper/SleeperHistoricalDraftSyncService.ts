import { readCoverage } from './historyHealth'
import { recoverDraftOrder, type DraftOrder } from './SleeperRecoveryEvidence'
import type { Prisma } from '@prisma/client'
import { sleeperDraftArchiveMetadata } from './draftArchiveMetadata'
import { normalizeSportForWarehouse } from '@/lib/data-warehouse/types'
import { runWithConcurrency } from '@/lib/async-utils'
import { prisma } from '@/lib/prisma'
import { getSleeperDraftDetail, getDraftPicks, getLeagueDrafts, getLeagueMatchups, getLeagueRosters } from '@/lib/sleeper-client'
import {
  SLEEPER_DRAFT_FETCH_CONCURRENCY,
  withSleeperHistoricalRequestLimit,
} from './SleeperFetchConcurrency'
import {
  canonicalIdsForSeason,
  currentSlotBySleeperOwner,
  draftTeamForOwners,
  formerSleeperManagerKey,
  formerSleeperSlotKey,
} from './historicalTeamIdentity'
import { getSleeperHistoricalLeagueChain } from './SleeperHistoricalLeagueChain'
import { shouldSkipImportedSeason } from '../seasonCompletion'
import { normalizePickNumber, sleeperOwnerByRosterId, sleeperPickOwnerId } from './sleeperDraftPickIdentity'
import { draftMayBeReseated, holdersOfDraftedPlayers, restoreDraftTeams, storedDraftNeedsTeams } from './draftTeams'

interface PendingSleeperDraftFact {
  sourceDraftId: string
  leagueId: string
  sport: string
  round: number
  pickNumber: number
  playerId: string
  managerId?: string
  season: number
  /**
   * `ownerSleeperId` — who owned the drafting team that season (see `sleeperPickOwnerId`).
   * `isKeeper` — Sleeper slotted this player into the draft as a KEEPER (`is_keeper`), so `round`
   * is what keeping him cost that season. Written only when true (2026-09-28): the sync fetched the
   * flag for years and discarded it, which left every keeper league with no keeper cost on file.
   */
  metadata?: Prisma.InputJsonObject
}

export interface SleeperHistoricalDraftSyncSummary {
  attempted: boolean
  refreshed: boolean
  skipped: boolean
  reason?: string
  seasonsImported?: number
  seasonsReplaced?: number
  importedDraftCount?: number
  unavailableSeasons?: number[]
  recoveredOrders?: DraftOrder[]
  importedPickCount?: number
  error?: string
  /** Completion-gate counters (P0-D). */
  seasonsConsidered?: number
  seasonsSkippedAlreadyComplete?: number
  providerCallsAvoided?: number
  /** Stored picks moved to another team because who holds which slot changed (no provider call). */
  picksRemapped?: number
  /** Seasons whose rosters, or the week 1 that says who drafted whom, could not be read: their picks are left as stored. */
  seasonsSkippedNoRosters?: number
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message
  }

  return 'Unknown error'
}

type StoredDraftRow = { draftId: string; managerId: string | null; metadata: unknown }

/**
 * Stored picks whose team no longer matches who holds which slot today — re-derived from the owner
 * stored on each pick (`ownerSleeperId`, `coOwnerSleeperIds`), so it needs no provider call. A pick
 * with no stored owner is left alone; `draftOwnerBackfill.ts` fills those in, and the next run maps them.
 */
export function planDraftTeamRemap(
  rows: ReadonlyArray<StoredDraftRow>,
  currentSlotByOwner: ReadonlyMap<string, string>,
): Array<{ draftId: string; managerId: string }> {
  const out: Array<{ draftId: string; managerId: string }> = []
  for (const row of rows) {
    const meta = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as { ownerSleeperId?: unknown; coOwnerSleeperIds?: unknown })
      : null
    const coOwners = Array.isArray(meta?.coOwnerSleeperIds) ? (meta!.coOwnerSleeperIds as unknown[]).map(String) : []
    const team = draftTeamForOwners([typeof meta?.ownerSleeperId === 'string' ? meta.ownerSleeperId : null, ...coOwners], currentSlotByOwner)
    if (team && team !== row.managerId) out.push({ draftId: row.draftId, managerId: team })
  }
  return out
}

async function applyDraftTeamRemap(updates: Array<{ draftId: string; managerId: string }>): Promise<void> {
  const byTeam = new Map<string, string[]>()
  for (const u of updates) {
    const list = byTeam.get(u.managerId)
    if (list) list.push(u.draftId)
    else byTeam.set(u.managerId, [u.draftId])
  }
  await prisma.$transaction(
    [...byTeam.entries()].map(([managerId, ids]) =>
      prisma.draftFact.updateMany({ where: { draftId: { in: ids } }, data: { managerId } }),
    ),
  )
}

async function collectSleeperDraftFacts(args: {
  internalLeagueId: string
  sport: string
  startingLeagueId: string
  maxPreviousSeasons: number
  verify?: boolean
  retryOrders?: { season: number; draftId: string }[]
  retryDrafts?: number[]
  force: boolean
  currentSlotByOwner: ReadonlyMap<string, string>
}): Promise<{
  rows: Array<Omit<PendingSleeperDraftFact, 'sourceDraftId'>>
  seasons: number[]
  importedDraftCount: number
  seasonsConsidered: number
  seasonsSkippedAlreadyComplete: number
  providerCallsAvoided: number
  picksRemapped: number
  recoveredOrders: DraftOrder[]
  missingDrafts: number[]
  seasonsSkippedNoRosters: number
}> {
  const historyChain = await getSleeperHistoricalLeagueChain(args.startingLeagueId, args.maxPreviousSeasons)

  /*
   * ⚠ WITHOUT THIS, A PICK BELONGS TO WHOEVER HOLDS THAT ROSTER SLOT TODAY.
   *
   * A pick carries its raw `roster_id` — a number that identifies
   * a slot within ONE season, not a person across seasons. Slots get reused: the
   * manager who was roster 4 in 2022 is very often not roster 4 now. Any reader that
   * filters DraftFact by a current team's `externalId` would therefore show one
   * manager another manager's draft, silently and plausibly.
   *
   * The matchup sync already resolves this — historical roster -> that season's owner
   * -> the owner's CURRENT `source_team_id`, which is what `LeagueTeam.externalId`
   * holds. This is the same resolution, against the same helper, so the two fact
   * tables agree on what a team id means.
   *
   * 🛑 AND THAT RESOLUTION ITSELF FELL BACK TO THE SLOT FOR A MANAGER WHO HAD LEFT, which put
   * them straight back on whoever took the slot. Both syncs now share `historicalTeamIdentity.ts`
   * (2026-10-01): a departed owner is `former:sleeper:<ownerId>`, owners are looked up by
   * `source_manager_id`, and stored picks are re-derived from the owner stored on each pick
   * whenever who holds which slot changes.
   */
  const { currentSlotByOwner } = args

  const pendingRows: PendingSleeperDraftFact[] = []
  const seasonsWithDrafts = new Set<number>()
  let importedDraftCount = 0
  let seasonsSkippedAlreadyComplete = 0
  let providerCallsAvoided = 0
  let picksRemapped = 0
  const recoveredOrders: DraftOrder[] = []
  const missingDrafts: number[] = []
  let seasonsSkippedNoRosters = 0

  for (const seasonLeague of historyChain) {
    /*
     * Completion gate (P0-D): a completed historical season's DraftFact rows are stable — don't
     * re-hit Sleeper's draft/pick endpoints for a season we already imported.
     *
     * 🛑 THIS USED TO TEST ONLY `!args.force`, SO IT SKIPPED ANY SEASON THAT HAD ROWS — INCLUDING
     * THE ONE BEING PLAYED. The chain starts at the CURRENT league and walks back, so its first
     * element is the in-progress season; importing mid-season wrote rows for it, and every later
     * run then skipped it. A user's live draft froze at the moment they imported, while a counter
     * named `seasonsSkippedAlreadyComplete` reported it as finished. See `seasonCompletion.ts`.
     */
    const isCurrentSeason = seasonLeague.externalLeagueId === args.startingLeagueId
    const retry = args.retryDrafts?.includes(seasonLeague.season)
    /** Set when a finished season is read again only to put its picks on the right teams: never fewer than this many. */
    let storedPicks = 0
    if (!retry && shouldSkipImportedSeason({ force: args.force, league: seasonLeague.league })) {
      const existing = await prisma.draftFact.findFirst({
        where: { leagueId: args.internalLeagueId, season: seasonLeague.season },
        select: { draftId: true, metadata: true },
      })
      const expected = (existing?.metadata as { seasonPickCount?: number } | null)?.seasonPickCount
      const imported = existing && (!args.verify || (expected && expected === await prisma.draftFact.count({
        where: { leagueId: args.internalLeagueId, season: seasonLeague.season },
      })))
      const stored = imported
        ? await prisma.draftFact.findMany({
            where: {
              leagueId: args.internalLeagueId, season: seasonLeague.season,
              // The current season's roster ids ARE its teams, so only its draft snapshots are looked at.
              ...(isCurrentSeason ? { metadata: { path: ['archiveDraft', 'status'], equals: 'complete' } } : {}),
            },
            select: { draftId: true, managerId: true, metadata: true },
          })
        : []
      /* ⚠ SAVED BEFORE 2026-12-24, a draft whose managers left holds the teams Sleeper dealt out again (./draftTeams.ts).
         Read once more, which marks it as checked; a read that fails leaves it exactly as stored. */
      if (imported && stored.some((row) => storedDraftNeedsTeams(row.metadata))) {
        storedPicks = await prisma.draftFact.count({ where: { leagueId: args.internalLeagueId, season: seasonLeague.season } })
      } else if (imported) {
        seasonsSkippedAlreadyComplete += 1
        providerCallsAvoided += 1
        /*
         * Finished picks never change, but which team they belong to does — a manager leaves and
         * someone else takes the slot. Re-derived here from the owner on each pick: a database
         * read, a write only where a pick moved.
         */
        if (!isCurrentSeason) {
          const updates = planDraftTeamRemap(stored, currentSlotByOwner)
          if (updates.length > 0) {
            await applyDraftTeamRemap(updates)
            picksRemapped += updates.length
          }
        }
        continue
      }
    }

    /*
     * That season's own rosters map its roster_id to an owner; the owner maps to the
     * current team. Fetched AFTER the completion gate above, so a season we already
     * imported still costs no provider call.
     */
    const seasonRosters = await getLeagueRosters(seasonLeague.externalLeagueId).catch(() => null)
    const canonicalByHistoricalRosterId = canonicalIdsForSeason({
      season: seasonLeague.season,
      rosters: (seasonRosters ?? []) as Array<{ roster_id: unknown; owner_id?: unknown; co_owners?: unknown }>,
      currentSlotByOwner,
      isCurrentSeason,
    })
    const coOwnersByRosterId = new Map<string, string[]>()
    for (const roster of seasonRosters ?? []) {
      const raw = (roster as { roster_id?: unknown; co_owners?: unknown } | null) ?? {}
      const ids = Array.isArray(raw.co_owners) ? raw.co_owners.filter((x): x is string => typeof x === 'string' && !!x) : []
      if (raw.roster_id != null && ids.length) coOwnersByRosterId.set(String(raw.roster_id), ids)
    }

    /*
     * The pick's team: its roster, through that season's owner, to the team they hold today.
     * A roster this season's payload does not list gets a key of its own — never the bare slot
     * number, which is someone else's team now. A commissioner may have
     * submitted a historical pick on behalf of an unnamed owner.
     */
    const canonicalManagerId = (pick: any): string | undefined => {
      if (pick?.provider_roster_id !== undefined && pick.roster_id == null) return undefined // no evidence of its team
      const rosterId = pick?.roster_id != null ? String(pick.roster_id) : ''
      if (rosterId) {
        return (
          canonicalByHistoricalRosterId.get(rosterId) ??
          (isCurrentSeason ? rosterId : formerSleeperSlotKey(seasonLeague.season, rosterId))
        )
      }
      const owner = typeof pick?.owner_id === 'string' && pick.owner_id.trim() ? pick.owner_id.trim() : ''
      if (owner) return currentSlotByOwner.get(owner) ?? formerSleeperManagerKey(owner)
      return isCurrentSeason && typeof pick?.picked_by === 'string' && pick.picked_by.trim() ? pick.picked_by.trim() : undefined
    }
    const ownerByRosterId = sleeperOwnerByRosterId(seasonRosters)
    /*
     * ⚠ NO ROSTERS, NO WRITE. `getLeagueRosters` answers `[]` for a failed request; without that
     * season's owners every pick would be stored unattributed — and the write replaces the season.
     */
    const rostersUnreadable = !seasonRosters || seasonRosters.length === 0

    /** A failed second look at a finished season costs that look, never the rest of the league's sync. */
    const orKeepStored = (error: unknown): null => {
      if (storedPicks > 0) return null
      throw error
    }
    const drafts = await getLeagueDrafts(seasonLeague.externalLeagueId, { strict: true }).catch(orKeepStored)
    if (storedPicks > 0 && !drafts) continue
    if (!Array.isArray(drafts)) throw new Error('Sleeper draft history returned an invalid payload')
    const sourceDraftIds = Array.from(
      new Set(
        (drafts ?? [])
          .map((draft) =>
            typeof draft?.draft_id === 'string' ? draft.draft_id.trim() : '',
          )
          .filter(Boolean),
      ),
    )
    const loadedDrafts: Array<{ sourceDraftId: string; picks: any[]; tradedPicks: any[] | null } | null> = await runWithConcurrency(
      sourceDraftIds,
      SLEEPER_DRAFT_FETCH_CONCURRENCY,
      async (sourceDraftId) => {
        const picks = await withSleeperHistoricalRequestLimit(() => getDraftPicks(sourceDraftId, { strict: true }))
        const sourceDraft = drafts.find((draft) => draft?.draft_id === sourceDraftId)
        if (!Array.isArray(picks)) throw new Error('Invalid Sleeper draft selections')
        if (sourceDraft?.status === 'complete' && picks.length === 0) {
          if (args.verify) {
            const detail = await withSleeperHistoricalRequestLimit(() =>
              getSleeperDraftDetail(sourceDraftId)).catch(() => null)
            const order = recoverDraftOrder(detail, seasonLeague.externalLeagueId, seasonLeague.season, sourceDraftId)
            if (order) recoveredOrders.push(order)
          }
          return null
        }
        const tradedPicks = Array.isArray(picks) && picks.length > 0
          ? await withSleeperHistoricalRequestLimit(() =>
              fetch(`https://api.sleeper.app/v1/draft/${sourceDraftId}/traded_picks`, {
                signal: AbortSignal.timeout(12_000),
              })
                .then(async (response) => {
                  if (!response.ok) return null
                  const payload = (await response.json()) as unknown
                  return Array.isArray(payload) ? payload : null
                })
                .catch(() => null),
            )
          : null
        return { sourceDraftId, picks, tradedPicks }
      },
    ).catch((error) => [orKeepStored(error)])
    const picksRead = loadedDrafts.reduce((n, d) => n + (d?.picks.length ?? 0), 0)
    if (storedPicks > 0 && (rostersUnreadable || loadedDrafts.includes(null) || picksRead < storedPicks)) continue

    // A shortened draft list is not proof the previously missing draft returned.
    const prior = args.retryOrders?.filter(o => o.season === seasonLeague.season) ?? []
    if (loadedDrafts.includes(null) || (retry && (!sourceDraftIds.length ||
        !drafts.some(d => d.status === 'complete') ||
        prior.some(o => !drafts.some(d => d.draft_id === o.draftId && d.status === 'complete'))))) {
      // Keep every draft in this season intact. Other seasons can still be repaired.
      missingDrafts.push(seasonLeague.season)
      continue
    }
    const validDrafts = loadedDrafts.filter((d): d is NonNullable<typeof d> => d !== null)
    if (rostersUnreadable && validDrafts.some(({ picks }) => Array.isArray(picks) && picks.length > 0)) {
      seasonsSkippedNoRosters += 1
      continue
    }

    /*
     * 🛑 A FINISHED DRAFT'S `roster_id` IS NOT WHO DRAFTED once managers have left: Sleeper deals their slots out again
     * among the teams left over. Week 1's rosters say whose they were (./draftTeams.ts). ⚠ NO WEEK 1, NO WRITE: the rows
     * stored may already be right, and writing Sleeper's answer over them would put every such pick back on a wrong team.
     */
    const seasonDraft = (sourceDraftId: string) => drafts.find((draft) => draft?.draft_id === sourceDraftId)
    const reseated = new Set(validDrafts.filter(({ sourceDraftId, picks }) => picks.length > 0 &&
      seasonDraft(sourceDraftId)?.status === 'complete' &&
      draftMayBeReseated(seasonDraft(sourceDraftId)?.draft_order, seasonRosters ?? [])))
    let heldBy: Map<string, string> = new Map()
    if (reseated.size > 0) {
      const startWeek = Number((seasonLeague.league as { settings?: { start_week?: unknown } | null }).settings?.start_week)
      const firstWeek = await withSleeperHistoricalRequestLimit(() =>
        getLeagueMatchups(seasonLeague.externalLeagueId, startWeek >= 1 ? startWeek : 1, { strict: true })).catch(() => null)
      if (!firstWeek || [...reseated].some((d) => !d.tradedPicks)) {
        if (storedPicks === 0) seasonsSkippedNoRosters += 1
        continue
      }
      heldBy = holdersOfDraftedPlayers(firstWeek, seasonRosters ?? [])
    }

    for (const loaded of validDrafts) {
      const { sourceDraftId, tradedPicks } = loaded
      if (!Array.isArray(loaded.picks) || loaded.picks.length === 0) {
        continue
      }

      const sourceDraft = seasonDraft(sourceDraftId)
      const teamsRestored = reseated.has(loaded)
      const picks = teamsRestored
        ? restoreDraftTeams({ draftOrder: sourceDraft?.draft_order, rosters: seasonRosters ?? [], picks: loaded.picks, tradedPicks: tradedPicks ?? [], heldBy })
        : loaded.picks
      let draftProducedRows = false
      for (const [index, pick] of picks.entries()) {
        const playerId = typeof pick?.player_id === 'string' ? pick.player_id.trim() : ''
        const round = Number(pick?.round)
        if (!playerId || !Number.isFinite(round) || round <= 0) {
          continue
        }

        const pickNumber = normalizePickNumber(pick, index + 1)
        if (!Number.isFinite(pickNumber) || pickNumber <= 0) {
          continue
        }

        const ownerSleeperId = sleeperPickOwnerId(pick, ownerByRosterId)
        const coOwnerSleeperIds = pick?.roster_id != null ? coOwnersByRosterId.get(String(pick.roster_id)) : undefined
        const isKeeper = pick?.is_keeper === true
        const metadata = {
          ...sleeperDraftArchiveMetadata({ sourceDraftId,
            sourceLeagueId: seasonLeague.externalLeagueId, season: seasonLeague.season,
            draft: sourceDraft, league: seasonLeague.league, pick, tradedPicks, rosters: seasonRosters,
            includeDraftSnapshot: !draftProducedRows, teamsRestored }),
          ...(ownerSleeperId ? { ownerSleeperId } : {}),
          ...(ownerSleeperId && coOwnerSleeperIds ? { coOwnerSleeperIds } : {}),
          ...(isKeeper ? { isKeeper: true as const } : {}),
        }
        pendingRows.push({
          sourceDraftId,
          leagueId: args.internalLeagueId,
          sport: args.sport,
          round,
          pickNumber,
          playerId,
          managerId: canonicalManagerId(pick),
          season: seasonLeague.season,
          ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        })
        draftProducedRows = true
      }

      if (draftProducedRows) {
        importedDraftCount += 1
        seasonsWithDrafts.add(seasonLeague.season)
      }
    }
  }

  const dedupedRows: Array<Omit<PendingSleeperDraftFact, 'sourceDraftId'>> = []
  const seenKeys = new Set<string>()
  for (const row of pendingRows) {
    const dedupeKey = [
      row.sourceDraftId,
      row.season,
      row.round,
      row.pickNumber,
      row.playerId,
      row.managerId ?? '',
    ].join(':')

    if (seenKeys.has(dedupeKey)) {
      continue
    }
    seenKeys.add(dedupeKey)

    const { sourceDraftId: _sourceDraftId, ...persistedRow } = row
    dedupedRows.push(persistedRow)
  }

  return {
    missingDrafts,
    recoveredOrders,
    rows: dedupedRows,
    seasons: Array.from(seasonsWithDrafts).sort((a, b) => b - a),
    importedDraftCount,
    seasonsConsidered: historyChain.length,
    seasonsSkippedAlreadyComplete,
    providerCallsAvoided,
    picksRemapped,
    seasonsSkippedNoRosters,
  }
}

export async function syncSleeperHistoricalDraftFactsAfterImport(args: {
  leagueId: string
  maxPreviousSeasons?: number
  /** Admin/internal-only escape hatch to force a full refetch of already-imported seasons. */
  verify?: boolean
  force?: boolean
}): Promise<SleeperHistoricalDraftSyncSummary> {
  const league = await prisma.league.findUnique({
    where: { id: args.leagueId },
    select: {
      id: true,
      platform: true,
      platformLeagueId: true,
      sport: true,
      settings: true,
    },
  })

  if (!league) {
    return {
      attempted: false,
      refreshed: false,
      skipped: true,
      reason: 'League not found.',
    }
  }

  if (league.platform !== 'sleeper' || !league.platformLeagueId) {
    return {
      attempted: false,
      refreshed: false,
      skipped: true,
      reason: 'Historical draft sync only applies to Sleeper leagues with a platformLeagueId.',
    }
  }

  try {
    const [currentRosters, currentTeams] = await Promise.all([
      prisma.roster.findMany({
        where: { leagueId: league.id },
        select: { platformUserId: true, playerData: true },
      }),
      prisma.leagueTeam.findMany({
        where: { leagueId: league.id },
        select: { externalId: true, platformUserId: true },
      }),
    ])
    const currentSlotByOwner = currentSlotBySleeperOwner({ rosters: currentRosters, teams: currentTeams })
    // ⚠ Nobody to map onto, so do not map: every past pick would read as a departed manager's.
    if (currentSlotByOwner.size === 0) {
      return {
        attempted: false,
        refreshed: false,
        skipped: true,
        reason: 'No current Sleeper managers on file to map draft history onto.',
      }
    }

    const previous = args.verify ? readCoverage((league.settings as { sleeperHistoryCoverage?: unknown } | null)
      ?.sleeperHistoryCoverage) : undefined
    const collected = await collectSleeperDraftFacts({
      internalLeagueId: league.id,
      sport: normalizeSportForWarehouse(league.sport),
      startingLeagueId: league.platformLeagueId,
      maxPreviousSeasons: args.maxPreviousSeasons ?? 10,
      force: args.force ?? false,
      retryDrafts: previous?.unavailableDraftSeasons,
      retryOrders: previous?.draftOrders,
      verify: args.verify && league.sport?.toLowerCase() === 'nfl',
      currentSlotByOwner,
    })

    const warning = collected.missingDrafts.length
      ? { recoveredOrders: collected.recoveredOrders, unavailableSeasons: collected.missingDrafts, error: 'Sleeper selections unavailable for ' + collected.missingDrafts.join(', ') } : {}
    if (args.verify) {
      const counts = new Map<number, number>()
      for (const row of collected.rows) counts.set(row.season, (counts.get(row.season) ?? 0) + 1)
      for (const row of collected.rows) row.metadata = { ...row.metadata, seasonPickCount: counts.get(row.season)! }
    }
    if (!collected.rows.length || !collected.seasons.length) {
      const allAlreadyComplete =
        collected.seasonsConsidered > 0 && collected.seasonsSkippedAlreadyComplete === collected.seasonsConsidered
      return {
        attempted: true,
        refreshed: false,
        skipped: true,
        reason: allAlreadyComplete
          ? 'All discovered seasons already have imported draft data; nothing to refetch.'
          : 'No historical Sleeper draft picks were available to import.',
        seasonsImported: 0,
        seasonsReplaced: 0,
        importedDraftCount: 0,
        importedPickCount: 0,
        seasonsConsidered: collected.seasonsConsidered,
        seasonsSkippedAlreadyComplete: collected.seasonsSkippedAlreadyComplete,
        providerCallsAvoided: collected.providerCallsAvoided,
        picksRemapped: collected.picksRemapped,
        seasonsSkippedNoRosters: collected.seasonsSkippedNoRosters,
        ...warning,
      }
    }

    await prisma.$transaction([
      prisma.draftFact.deleteMany({
        where: {
          leagueId: league.id,
          season: { in: collected.seasons },
        },
      }),
      prisma.draftFact.createMany({
        data: collected.rows,
      }),
    ])

    return {
      attempted: true,
      refreshed: true,
      skipped: false,
      seasonsImported: collected.seasons.length,
      seasonsReplaced: collected.seasons.length,
      importedDraftCount: collected.importedDraftCount,
      seasonsConsidered: collected.seasonsConsidered,
      seasonsSkippedAlreadyComplete: collected.seasonsSkippedAlreadyComplete,
      providerCallsAvoided: collected.providerCallsAvoided,
      picksRemapped: collected.picksRemapped,
      seasonsSkippedNoRosters: collected.seasonsSkippedNoRosters,
      ...warning,
      importedPickCount: collected.rows.length,
    }
  } catch (error) {
    return {
      attempted: true,
      refreshed: false,
      skipped: false,
      error: getErrorMessage(error),
    }
  }
}
