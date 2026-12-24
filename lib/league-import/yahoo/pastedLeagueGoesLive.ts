import { prisma } from '@/lib/prisma'
import type { NormalizedImportResult } from '@/lib/league-import/types'
import { isPastedYahooLeagueSettings } from './snapshot/yahooSnapshotModel'
import { loadStoredYahooTeams } from './storedYahooTeams'
import { parseYahooLeagueKey } from './yahooLeagueIdentity'
import { matchYahooTeams, pastedTeamsAreThisLeague } from './yahooTeamMatch'

type YahooConnection = { provider: string; externalLeagueId: string; season: number }

/** Stored under `nfl.l.<number>`: a league that began as a paste. Every other league skips all of this. */
function isUndatedYahoo(connection: YahooConnection): boolean {
  return connection.provider === 'yahoo' && parseYahooLeagueKey(connection.externalLeagueId)?.dated === false
}

/** Does Yahoo's answer hold the teams this league was pasted with? */
export async function yahooAnsweredForPastedLeague(leagueId: string, normalized: NormalizedImportResult): Promise<boolean> {
  return pastedTeamsAreThisLeague(
    matchYahooTeams({
      stored: await loadStoredYahooTeams(leagueId),
      incoming: normalized.rosters.map((r) => ({
        key: r.source_team_id,
        teamName: r.team_name,
        ownerName: r.owner_name,
        playerIds: r.player_ids,
      })),
    }),
  )
}

/**
 * Is any pasted copy behind this connection a DIFFERENT league from the one Yahoo just answered with?
 *
 * 🛑 THE NUMBER CAME FROM A PERSON. One wrong digit names somebody else's league, and Yahoo answers for that
 * one just as happily. Written through, it would replace every team, player and rule the person pasted with a
 * stranger's, and be reported as a good sync. Asked before anything is written, so a wrong number changes
 * nothing.
 */
export async function yahooAnsweredForAnotherLeague(
  connection: YahooConnection,
  normalized: NormalizedImportResult,
): Promise<boolean> {
  if (!isUndatedYahoo(connection)) return false
  for (const league of await leaguesStoredUnder(connection)) {
    if (!isPastedYahooLeagueSettings(league.settings)) continue
    if (!(await yahooAnsweredForPastedLeague(league.id, normalized))) return true
  }
  return false
}

/**
 * A pasted league is stored under the undated name Yahoo uses for "this season's league <number>". Once a sync
 * has read it from Yahoo, store it under Yahoo's own dated one, as an import through a Yahoo account does.
 *
 * 🛑 THE UNDATED NAME IS WRONG TWICE OVER FOR A LEAGUE THAT UPDATES. Its trades are filed under the name Yahoo
 * answers with, and every reader looks them up by the league's stored one, so they never showed. And next
 * season the undated name belongs to whichever league Yahoo gives that number to.
 *
 * The caller runs this last, after a run that completed, because the run finds the league by the old name.
 * When its owner already has the dated one, both keep their names: that pair is two copies, for a person to
 * settle.
 */
export async function takeYahoosLeagueKey(
  connection: YahooConnection,
  normalized: NormalizedImportResult,
): Promise<void> {
  if (!isUndatedYahoo(connection)) return
  const yahoos = normalized.source.source_league_id
  const answered = parseYahooLeagueKey(yahoos)
  if (!answered?.dated || answered.number !== parseYahooLeagueKey(connection.externalLeagueId)!.number) return

  const leagues = await leaguesStoredUnder(connection)
  // A sync that read rosters alone leaves the paste's settings in place, so it is not all Yahoo's yet.
  if (leagues.length === 0 || leagues.some((league) => isPastedYahooLeagueSettings(league.settings))) return
  const alreadyThere = await prisma.league.findFirst({
    where: {
      platform: 'yahoo',
      platformLeagueId: yahoos,
      season: connection.season,
      userId: { in: leagues.map((league) => league.userId) },
    },
    select: { id: true },
  })
  if (alreadyThere) return

  await prisma.league.updateMany({
    where: { id: { in: leagues.map((league) => league.id) } },
    data: { platformLeagueId: yahoos },
  })
  await moveSyncHistory(connection, yahoos)
}

function leaguesStoredUnder(connection: YahooConnection) {
  return prisma.league.findMany({
    where: { platform: 'yahoo', platformLeagueId: connection.externalLeagueId, season: connection.season },
    select: { id: true, userId: true, settings: true },
  })
}

/** One row per sync lane, each named after the league. Left behind, the league would read as never synced. */
async function moveSyncHistory(connection: YahooConnection, yahoos: string): Promise<void> {
  const lanes = await prisma.leagueSyncState.findMany({
    where: { provider: 'yahoo', externalLeagueId: connection.externalLeagueId, season: connection.season },
    select: { runKey: true },
  })
  for (const { runKey } of lanes) {
    await prisma.leagueSyncState
      .updateMany({
        where: { runKey },
        data: { runKey: runKey.replace(connection.externalLeagueId, yahoos), externalLeagueId: yahoos },
      })
      // That lane already ran under the new name, so its newer row stands.
      .catch(() => undefined)
  }
}
