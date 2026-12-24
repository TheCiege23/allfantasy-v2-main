/**
 * Has any lineup or win-loss record in this Sleeper league moved since we last stored it?
 *
 * One provider request and two small reads. The full sync it stands in front of (`syncConnectedLeague`) makes about
 * twenty-five requests per league late in a season — every played week of matchups, the transaction window, the
 * draft, player scores — and rewrites the league to learn the same thing (2026-12-24).
 *
 * ⚠ "UNCHANGED" HAS TO BE PROVEN. An empty answer, a team we have not stored, or any doubt at all answers "moved",
 * which only costs the sync that used to run every time. The live rosters go through the import's own mapper, so
 * the two sides are compared in the shape the sync would store.
 *
 * ⚠ THE RECORD IS HERE BECAUSE NOTHING ELSE IS AS QUICK. The background worker comes round to a league about every
 * forty minutes (measured 2026-12-24), so without it a manager opening the app after a week is decided would see
 * last week's record until then. Points are left out on purpose: they move all through a game window, and the
 * screens that show live scores read them live.
 */
import { prisma } from '@/lib/prisma'
import { getLeagueRosters } from '@/lib/sleeper-client'
import { SleeperRosterMapper } from '@/lib/league-import/adapters/sleeper/SleeperRosterMapper'
import type { SleeperImportPayload } from '@/lib/league-import/adapters/sleeper/types'
import type { LeagueSyncConnection } from './types'

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
/** Players, IR and taxi are sets; starters are positional, so a swap of two slots is a move. */
const asSet = (value: unknown): string => [...new Set(strings(value))].sort().join(',')

const record = (r: { wins: number; losses: number; ties: number }): string => `${r.wins}-${r.losses}-${r.ties}`

type Lineup = { managerId: unknown; players: unknown; starters: unknown; reserve: unknown; taxi: unknown }
const signature = (l: Lineup): string =>
  [String(l.managerId ?? ''), asSet(l.players), strings(l.starters).join(','), asSet(l.reserve), asSet(l.taxi)].join('|')

export async function sleeperLineupsMoved(connection: LeagueSyncConnection): Promise<boolean> {
  // Throws when Sleeper does not answer: the caller reports a failure, never "unchanged".
  const rosters = await getLeagueRosters(connection.externalLeagueId, { strict: true })
  if (!Array.isArray(rosters) || rosters.length === 0) return true
  const live = SleeperRosterMapper.map({ rosters } as unknown as SleeperImportPayload).map((r) => ({
    teamId: r.source_team_id,
    record: record(r),
    lineup: signature({ managerId: r.source_manager_id, players: r.player_ids, starters: r.starter_ids, reserve: r.reserve_ids, taxi: r.taxi_ids }),
  }))

  // Every AllFantasy copy of this league: a sync writes them all, so one behind the others needs it.
  const league = { platform: connection.provider, platformLeagueId: connection.externalLeagueId, season: connection.season }
  const [stored, teamRows] = await Promise.all([
    prisma.roster.findMany({ where: { league }, select: { leagueId: true, playerData: true } }),
    prisma.leagueTeam.findMany({ where: { league }, select: { leagueId: true, externalId: true, wins: true, losses: true, ties: true } }),
  ])
  const records = new Map(teamRows.map((t) => [`${t.leagueId}:${t.externalId}`, record(t)]))
  const byLeague = new Map<string, Map<string, string>>()
  for (const row of stored) {
    const d = (row.playerData ?? {}) as Record<string, unknown>
    const teamId = String(d.source_team_id ?? '')
    if (!teamId) continue
    const teams = byLeague.get(row.leagueId) ?? new Map<string, string>()
    byLeague.set(row.leagueId, teams)
    const mine = signature({ managerId: d.source_manager_id, players: d.players, starters: d.starters, reserve: d.reserve, taxi: d.taxi })
    // Two rows for one team disagreeing is doubt, and doubt is "moved".
    teams.set(teamId, teams.has(teamId) && teams.get(teamId) !== mine ? 'conflict' : mine)
  }
  if (byLeague.size === 0) return true
  for (const [leagueId, teams] of byLeague) {
    for (const now of live) {
      if (teams.get(now.teamId) !== now.lineup || records.get(`${leagueId}:${now.teamId}`) !== now.record) return true
    }
  }
  return false
}
