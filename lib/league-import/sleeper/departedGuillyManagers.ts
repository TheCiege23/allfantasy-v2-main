/**
 * What to call a Guilly team whose manager has left the Sleeper league.
 *
 * WHY. A chopped manager often leaves, and from then on Sleeper sends their team with no owner and no name. Every sync
 * wrote that over the name we had, so the graveyard read "Unknown" fourteen times. Measured in production 2026-12-24:
 * 152 teams in 14 of 63 Sleeper Guilly leagues, among them all three best ball Guilly leagues in season.
 *
 * The name is, in order:
 *   1. the one already on our team row;
 *   2. the one on the team's season roster, which no sync rewrites (66 of the 152);
 *   3. the person who last added or claimed a player for the team, from Sleeper's own transactions. Asked only for a team
 *      nothing here can name, so once per team;
 *   4. "Team 7", when Sleeper answers and the team never made a move.
 *
 * ⚠ NEVER THE DRAFT RECORD, though it keeps every drafter's id. Once a manager leaves, Sleeper points their draft slot at a
 * different team. Measured on 13 real leagues, 2026-12-24: the draft named the right person for 7 of 121 departed teams.
 * The moves named the right person for 127 of the 128 teams whose manager is still there to check against.
 *
 * ⚠ A LOOKUP THAT FAILS NAMES NOTHING. The team stays "Unknown" and the next sync asks again; writing "Team 7" on a
 * timeout would make it permanent.
 *
 * Guilly leagues only: a chopped team is history, and its last manager's name is the right one. In a dynasty league an
 * ownerless team is waiting for a new manager, and the old name would say someone still runs it.
 */
import { prisma } from '@/lib/prisma'
import { getLeagueTransactions, getSleeperUser, type SleeperTransaction } from '@/lib/sleeper-client'
import { importedGuillyFormat } from '@/lib/guillotine/importedGuillyHealth'
import type { NormalizedImportResult } from '../types'

export type TeamName = { teamName: string; ownerName: string }

/** The mapper's placeholder for a team Sleeper sent without an owner (../adapters/sleeper/SleeperRosterMapper.ts). */
const PLACEHOLDER = 'Unknown'

const real = (name: unknown): string | null => {
  const text = typeof name === 'string' ? name.trim() : ''
  return text && text !== PLACEHOLDER ? text : null
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

type Move = Pick<SleeperTransaction, 'type' | 'roster_ids' | 'creator' | 'created'>

/** Team id → who last added or claimed a player for it. A trade or a commissioner's own move says nothing about who runs it. Pure. */
export function lastManagerByTeam(moves: ReadonlyArray<Move>): Map<string, string> {
  const out = new Map<string, string>()
  for (const move of [...moves].sort((a, b) => a.created - b.created)) {
    if (!['free_agent', 'waiver'].includes(move.type) || move.roster_ids?.length !== 1 || !move.creator) continue
    out.set(String(move.roster_ids[0]), String(move.creator))
  }
  return out
}

/** Names for the teams this import sent without one. Empty for every other league, with no read. */
export async function namesForDepartedGuillyTeams(leagueId: string, normalized: NormalizedImportResult): Promise<Map<string, TeamName>> {
  const names = new Map<string, TeamName>()
  if (normalized.source.source_provider !== 'sleeper') return names
  const nameless = normalized.rosters.filter((r) => !r.source_manager_id && !real(r.team_name)).map((r) => String(r.source_team_id))
  if (nameless.length === 0) return names

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { leagueType: true, guillotineMode: true, settings: true } })
  if (!league || !importedGuillyFormat(league)) return names

  const [teams, rosters] = await Promise.all([
    prisma.leagueTeam.findMany({ where: { leagueId, externalId: { in: nameless } }, select: { externalId: true, teamName: true, ownerName: true } }),
    prisma.roster.findMany({ where: { leagueId, redraftRosterId: { not: null } }, select: { playerData: true, redraftRosterId: true } }),
  ])
  const keep = (id: string, stored: { teamName: string | null; ownerName: string | null } | undefined) => {
    const teamName = real(stored?.teamName) ?? real(stored?.ownerName)
    if (teamName && !names.has(id)) names.set(id, { teamName, ownerName: real(stored?.ownerName) ?? teamName })
  }
  for (const team of teams) keep(String(team.externalId), team)

  const seasonRow = new Map(rosters.map((r) => [String(record(r.playerData).source_team_id ?? ''), r.redraftRosterId!]))
  const wanted = nameless.filter((id) => !names.has(id) && seasonRow.has(id))
  if (wanted.length > 0) {
    const rows = await prisma.redraftRoster.findMany({ where: { id: { in: wanted.map((id) => seasonRow.get(id)!) } }, select: { id: true, teamName: true, ownerName: true } })
    const byId = new Map(rows.map((row) => [row.id, row]))
    for (const id of wanted) keep(id, byId.get(seasonRow.get(id)!))
  }

  const left = nameless.filter((id) => !names.has(id))
  if (left.length > 0) {
    const week = Number(record(league.settings).current_week)
    for (const [id, name] of await namesFromMoves(normalized.source.source_league_id, left, week > 0 ? week : 18)) names.set(id, name)
  }
  return names
}

async function namesFromMoves(sleeperLeagueId: string, teamIds: string[], weeks: number): Promise<Map<string, TeamName>> {
  const out = new Map<string, TeamName>()
  // A few at a time: a season is up to 18 weeks, and a 32-team league can have 28 of these teams.
  const inBatches = async <T,>(items: T[], run: (item: T) => Promise<void>) => {
    for (let i = 0; i < items.length; i += 5) await Promise.all(items.slice(i, i + 5).map(run))
  }
  try {
    const moves: Move[] = []
    await inBatches(Array.from({ length: weeks }, (_, i) => i + 1), async (week) => {
      moves.push(...(await getLeagueTransactions(sleeperLeagueId, week, { strict: true })))
    })
    const manager = lastManagerByTeam(moves)
    await inBatches(teamIds, async (id) => {
      const userId = manager.get(id)
      const user = userId ? await getSleeperUser(userId, { strict: true }) : null
      const name = real(user?.display_name) ?? real(user?.username) ?? `Team ${id}`
      out.set(id, { teamName: name, ownerName: name })
    })
  } catch (err) {
    // The names found so far are kept; the rest are asked for again on the next sync.
    console.warn('[sleeper import] could not name every departed team', { sleeperLeagueId, named: out.size, of: teamIds.length, error: err instanceof Error ? err.message : String(err) })
  }
  return out
}
