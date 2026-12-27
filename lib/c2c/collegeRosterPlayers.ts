/**
 * A team's college players come from ONE place: the `devy` section of its saved roster (`collegePlayerIds`,
 * ./campusLineup.ts). This file says who those players are and where their games are stored.
 *
 * A college player drafted on AllFantasy is held on the saved roster and as `DevyRights`. He has no row on the season
 * roster (`RedraftRosterPlayer`), which holds the pros and is what roster limits and pro scoring count. The campus
 * panel, the save check and football scoring used to look for him there, so a team that drafted its college players
 * here saw an empty panel, could not start one, and would have scored 0 for him (2026-12-25). None of them needs the
 * row, and nothing should add one.
 */
import type { PrismaClient } from '@prisma/client'
import { bridgeNcaafRosterIdsToCfbdIds, type NcaafBridgeDb } from '@/lib/redraft/ncaafGameLogIdBridge'

export type CollegeRosterPlayer = { id: string; name: string; position: string; team: string | null }

/** A season row made without knowing the player: his id for a name, 'UNK' for a position (redraftRosterMoveSync.ts). */
const isPlaceholder = (position: string | null) => ['', 'UNK'].includes(String(position ?? '').trim().toUpperCase())

/**
 * Name, position and team of these college players: his season row when he has one (a league older than this rule, or
 * an import), else the college player pool his id comes from. Never the details saved in the lineup, which the browser
 * sends. A player neither one knows is left out.
 */
export async function loadCollegeRosterPlayers(
  db: Pick<PrismaClient, 'redraftRosterPlayer' | 'devyPlayer'>,
  input: { ids: Iterable<string>; redraftRosterIds: readonly string[] },
): Promise<Map<string, CollegeRosterPlayer>> {
  const ids = [...new Set(input.ids)]
  const out = new Map<string, CollegeRosterPlayer>()
  if (ids.length === 0) return out
  const rows = await db.redraftRosterPlayer.findMany({
    where: { rosterId: { in: [...input.redraftRosterIds] }, playerId: { in: ids }, droppedAt: null },
    select: { playerId: true, playerName: true, position: true, team: true },
  })
  for (const r of rows) {
    if (!isPlaceholder(r.position)) out.set(r.playerId, { id: r.playerId, name: r.playerName, position: r.position, team: r.team ?? null })
  }
  const missing = ids.filter((id) => !out.has(id))
  if (missing.length === 0) return out
  const pool = await db.devyPlayer.findMany({ where: { id: { in: missing } }, select: { id: true, name: true, position: true, school: true } })
  for (const p of pool) out.set(p.id, { id: p.id, name: p.name, position: p.position, team: p.school })
  return out
}

/**
 * The CollegeFootballData id each football player's games are stored under. A player drafted from our college pool
 * carries it (`DevyPlayer.cfbdId`); any other id goes through the roster bridge. A player who changed schools can have
 * two pool rows with one CFBD id. Both are him, so both keep it. A player with no known id is left out.
 */
export async function collegeCfbdIds(
  db: Pick<PrismaClient, 'devyPlayer'> & NcaafBridgeDb,
  playerIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  // A pool id is never a bare number, and the bridge explains why a number must not be matched to itself.
  const poolIds = playerIds.filter((id) => !/^\d+$/.test(id))
  const pool = poolIds.length
    ? await db.devyPlayer.findMany({ where: { id: { in: poolIds }, sport: 'NCAAF', cfbdId: { not: null } }, select: { id: true, cfbdId: true } })
    : []
  for (const p of pool) if (p.cfbdId) out.set(p.id, p.cfbdId)
  const rest = playerIds.filter((id) => !out.has(id))
  if (rest.length === 0) return out
  const bridge = await bridgeNcaafRosterIdsToCfbdIds(db, rest, 'pool')
  for (const cfbdId of bridge.cfbdIds) {
    const playerId = bridge.rosterIdFor(cfbdId)
    if (playerId) out.set(playerId, cfbdId)
  }
  return out
}
