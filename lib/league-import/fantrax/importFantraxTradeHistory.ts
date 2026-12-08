/**
 * Write the completed trades in a Fantrax "Transaction History → Trade" export into an imported Fantrax league's
 * `LeagueTrade` rows, where the Trade Center lists and grades them.
 *
 * Reads Postgres only (the league, its teams, the player registry) and writes through `persistTradesForSeason`, the
 * same upsert every provider's trades use — keyed on the trade's content-derived id, so uploading the same export
 * again rewrites the same rows and never duplicates one.
 *
 * Player identities and trade seasons are resolved within the league's sport.
 */
import { isSupportedSport } from '@/lib/sport-scope'
import { prisma } from '@/lib/prisma'
import { persistTradesForSeason } from '@/lib/dynasty-import/normalize-historical'
import { parseFantraxTradeHistoryCsv, type FantraxCsvSkip, type FantraxCsvSplit } from './fantraxTradeHistoryCsv'
import { planFantraxTradeHistoryImport, playerIndex, type FantraxRefusedTrade } from './fantraxTradeHistoryPlan'
import { laterRoundPickOwnership } from './fantraxTradeHistoryPicks'
import { readStoredFantraxFuturePicks } from './fantraxSnapshotHistory'
import { getFantraxDraftResults, getFantraxLeagueTeams, getFantraxPlayerIds } from './fantraxApi'
import { fantraxDisplayName } from './fantraxPlayerName'
import { normalizePlayerName } from '@/lib/team-abbrev'

/** Generous for a CSV of trades (the sample is ~2 KB for four trades); stops a stray upload. */
export const FANTRAX_TRADE_CSV_MAX_BYTES = 1_000_000

export type FantraxTradeHistoryImportResult =
  | {
      ok: true
      /** Trades written (each is two `LeagueTrade` rows, one per side). */
      imported: number
      ready?: number
      splits?: FantraxCsvSplit[]
      rowsWritten: number
      refused: FantraxRefusedTrade[]
      /** Lines of the file that were not a readable trade row. */
      skippedLines: FantraxCsvSkip[]
      /**
       * Future picks placed from this export, in rounds Fantrax's API does not publish. `null` when
       * that step could not run; the trades above are saved either way.
       *
       * `traded` and `returned` count picks that were SAVED. `notSaved` counts picks the export
       * named that the database refused, so a failed write is never reported as placed.
       * `leftAlone` counts picks the export named that were not touched because AllFantasy
       * already knows better: an in-app trade moved the pick, or it has been used or forfeited.
       */
      laterRoundPicks: { traded: number; returned: number; notSaved: number; leftAlone: number } | null
    }
  | { ok: false; status: 400 | 404 | 409; error: string }

export async function importFantraxTradeHistory(args: {
  leagueId: string
  csvText: string
  preview?: boolean
  confirmedSplits?: readonly string[]
}): Promise<FantraxTradeHistoryImportResult> {
  if (args.csvText.length > FANTRAX_TRADE_CSV_MAX_BYTES) return { ok: false, status: 400, error: 'The file is too large for a trade history export.' }
  const league = await prisma.league.findUnique({
    where: { id: args.leagueId },
    select: { platform: true, platformLeagueId: true, sport: true, season: true },
  })
  if (!league) return { ok: false, status: 404, error: 'League not found.' }
  if (String(league.platform ?? '').toLowerCase() !== 'fantrax' || !league.platformLeagueId) {
    return { ok: false, status: 409, error: 'This is not an imported Fantrax league.' }
  }
  const sport = league.sport
  if (!isSupportedSport(sport)) return { ok: false, status: 409, error: 'Unsupported league sport.' }

  const parsed = parseFantraxTradeHistoryCsv(args.csvText, new Set(args.confirmedSplits))
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }

  const [teams, identities] = await Promise.all([
    prisma.leagueTeam.findMany({ where: { leagueId: args.leagueId }, select: { externalId: true, teamName: true, platformUserId: true } }),
    prisma.playerIdentityMap.findMany({
      where: { sport, fantraxId: { not: null } },
      select: { fantraxId: true, canonicalName: true, currentTeam: true, position: true },
    }),
  ])
  const registry = identities.flatMap((row) => row.fantraxId ? [{ ...row, fantraxId: row.fantraxId }] : [])
  const playerOf = playerIndex(registry, sport)
  const assets = parsed.trades.flatMap(trade => trade.moves.map(move => move.asset))
  const hasNumberedPicks = assets.some(asset => asset.kind === 'pick' && asset.pickInRound != null)
  const needsDirectory = assets.some(asset => asset.kind === 'player' && typeof playerOf(asset.name, asset.proTeam, asset.position) !== 'string')
  const snapshot = hasNumberedPicks || needsDirectory ? await prisma.fantraxLeague.findFirst({
    where: { OR: [{ id: league.platformLeagueId }, { sourceLeagueId: league.platformLeagueId, season: league.season }] },
    orderBy: { updatedAt: 'desc' }, select: { sourceLeagueId: true },
  }).catch(() => null) : null
  const sourceId = snapshot?.sourceLeagueId
  const [board, sourceTeams, directory] = await Promise.all([
    hasNumberedPicks && sourceId ? getFantraxDraftResults(sourceId).catch(() => null) : null,
    hasNumberedPicks && sourceId ? getFantraxLeagueTeams(sourceId).catch(() => null) : null,
    sourceId && (hasNumberedPicks || needsDirectory)
      ? getFantraxPlayerIds(sport === 'SOCCER' ? 'EPL' : sport).catch(() => null) : null,
  ])
  // Update only the local matching candidates where Fantrax still publishes this same ID and name.
  // This lets a provider-confirmed team change resolve without matching someone else by name alone.
  const verifiedIdentities = registry.map(row => {
    const ref = directory?.ok ? directory.data[row.fantraxId] : undefined
    return ref?.fantraxId === row.fantraxId &&
      normalizePlayerName(fantraxDisplayName(ref.name)) === normalizePlayerName(row.canonicalName)
      ? { ...row, currentTeam: ref.team || row.currentTeam } : row
  })
  // The saved league may still reference last year's snapshot. The draft endpoint returns the
  // live board, so key it by the season Fantrax currently reports for that same source league.
  const boardSeason = sourceTeams?.ok ? Number(sourceTeams.data.seasonYear) : 0
  const plan = planFantraxTradeHistoryImport({
    trades: parsed.trades, sport, teams, identities: verifiedIdentities,
    splitIds: new Set(parsed.splits.map(split => split.id)),
    ...(board?.ok && sourceTeams?.ok && Number.isInteger(boardSeason) && boardSeason > 0 ? {
      draftBoard: { season: boardSeason, picks: board.data.picks,
        teamNames: new Map(Object.entries(sourceTeams.data.teamInfo).map(([id, team]) => [id, team.name])) },
    } : {}),
  })
  const evidence = { refused: plan.refused, skippedLines: parsed.skipped, ...(parsed.splits.length ? { splits: parsed.splits } : {}) }
  if (args.preview) return { ok: true, imported: 0, ready: plan.ready.length, rowsWritten: 0, laterRoundPicks: null, ...evidence }

  const bySeason = new Map<number, typeof plan.ready>()
  for (const t of plan.ready) bySeason.set(t.fact.season, [...(bySeason.get(t.fact.season) ?? []), t])
  let rowsWritten = 0
  for (const [season, trades] of bySeason) {
    rowsWritten += await persistTradesForSeason(
      league.platformLeagueId,
      season,
      trades.map((t) => t.fact),
      plan.rosterIdToOwner,
      'fantrax',
      sport.toLowerCase(),
    )
  }

  /*
   * Later-round pick ownership. Fantrax's API publishes future picks for rounds 1-4 only, so a
   * traded 5th is visible nowhere but this export (see `fantraxTradeHistoryPicks.ts`). The picks
   * the API does not cover are written to `future_draft_picks` here, where the trade screens read
   * them.
   *
   * ⚠ FAILS SOFT. The trades are already saved; a problem placing picks must not turn a good
   * upload into an error. `laterRoundPicks: null` says the step did not run.
   */
  let laterRoundPicks: { traded: number; returned: number; notSaved: number; leftAlone: number } | null = null
  try {
    const snapshot = await prisma.fantraxLeague.findFirst({
      where: { OR: [{ sourceLeagueId: league.platformLeagueId }, { id: league.platformLeagueId }] },
      orderBy: { updatedAt: 'desc' },
      select: { transactions: true },
    })
    const published = new Set(
      (readStoredFantraxFuturePicks(snapshot?.transactions ?? null)?.picks ?? []).map((p) => `${p.season}:${p.round}`),
    )
    const ownership = laterRoundPickOwnership({
      facts: plan.ready.map((t) => t.fact),
      publishedRounds: published,
      afterSeason: typeof league.season === 'number' ? league.season : null,
    })
    /*
     * A Fantrax league's stored rows are its whole inventory, own picks included, each flagged
     * with whether it has changed hands — so a pick that ended back with its original team is
     * written as that team's own (`traded: false`), the same way the import corrects one, rather
     * than removed.
     *
     * 🛑 THE COUNTS COME FROM WHAT THE SAVE REPORTS, NOT FROM WHAT WAS ASKED FOR.
     * `persistTradedPicks` does not throw when the database refuses a row — it returns it as
     * `skipped` — so counting the picks handed to it reported a failed write as a placed pick.
     * Moved and returned picks are saved in two calls because the save reports one total and the
     * result has to say how many of EACH were stored. They can never collide: a pick ends either
     * away from its original team or back with it.
     */
    const returnedRows = ownership.returned.map((pick) => ({
      season: pick.season,
      round: pick.round,
      original_roster_id: pick.original_roster_id,
      current_owner_roster_id: pick.original_roster_id,
      traded: false,
    }))
    /*
     * 🛑 AN EXPORT NEVER OVERRULES WHAT HAPPENED IN THE APP. `persistTradedPicks` leaves a stored
     * pick untouched when an AllFantasy trade moved it or it has been used or forfeited, and says
     * how many it left. That guard lives in the save so the provider sync gets it too; this only
     * reports it.
     */
    laterRoundPicks = { traded: 0, returned: 0, notSaved: 0, leftAlone: 0 }
    if (ownership.traded.length > 0 || returnedRows.length > 0) {
      const { persistTradedPicks } = await import('@/lib/league-import/ImportedLeagueCommitService')
      if (ownership.traded.length > 0) {
        const saved = await persistTradedPicks(args.leagueId, ownership.traded)
        laterRoundPicks.traded = saved.written
        laterRoundPicks.notSaved += saved.skipped
        laterRoundPicks.leftAlone += saved.leftAlone
      }
      if (returnedRows.length > 0) {
        const saved = await persistTradedPicks(args.leagueId, returnedRows)
        laterRoundPicks.returned = saved.written
        laterRoundPicks.notSaved += saved.skipped
        laterRoundPicks.leftAlone += saved.leftAlone
      }
    }
  } catch {
    laterRoundPicks = null
  }

  return { ok: true, imported: plan.ready.length, rowsWritten, laterRoundPicks, ...evidence }
}
