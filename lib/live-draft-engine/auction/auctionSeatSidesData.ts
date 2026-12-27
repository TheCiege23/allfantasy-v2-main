/**
 * What the two sides of a Devy or C2C startup auction (./auctionSeatSides.ts) are counted from: the league's seats, and
 * which side each player is on.
 */
import { prisma } from '@/lib/prisma'
import { ESPN_NCAAB_DEVY_ID_PREFIX } from '@/lib/devy/ncaabRosterEvidence'
import { verifyNcaabCollegeDraftPick } from '@/lib/devy/verifyNcaabDraftPick'
import { loadStartupDraftSeats } from '@/lib/draft/computedDraftRounds'
import { draftRoundSide, STARTUP_COLLEGE_DRAFT_LABEL, STARTUP_PRO_DRAFT_LABEL } from '@/lib/draft-defaults/startupCollegeDraft'
import { collegeDraftPlayerQuery } from '@/lib/draft-room/collegeDraftPlayers'
import { draftPoolRowMatchesEligiblePositions } from '@/lib/draft-room/draft-pool-eligible-positions'
import { devyPoolSportForDraftSport } from '@/lib/draft-room/nonNflRookieFields'
import { suffixlessCanonicalName } from '@/lib/draft-room/player-canonical-identity'
import { getEffectiveLeagueRosterTemplate } from '@/lib/league/getEffectiveLeagueRosterTemplate'
import type { AuctionNomination } from '@/lib/live-draft-engine/types'
import { ourIdOrSleeperIdWhere, playerRowKeys } from '@/lib/player-identity/externalIdNamespace'
import { auctionSideLimits, auctionSideOf, type AuctionSeatSides } from './auctionSeatSides'

type SidedSession = { rounds: number; draftModeLabel?: string | null; devyConfig?: unknown; c2cConfig?: unknown }

/** Null for every auction that takes any player: other formats, a rookie auction, a college league's own draft. */
export async function loadAuctionSeatSides(leagueId: string, session: SidedSession): Promise<AuctionSeatSides | null> {
  const label = String(session.draftModeLabel ?? '').toLowerCase()
  if (label && label !== STARTUP_PRO_DRAFT_LABEL && label !== STARTUP_COLLEGE_DRAFT_LABEL) return null
  if (!draftRoundSide(session, 1)) return null
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } })
  const sport = String(league?.sport ?? '').toUpperCase()
  if (!devyPoolSportForDraftSport(sport)) return null
  const listed = Array.from({ length: session.rounds }, (_, i) => draftRoundSide(session, i + 1)).filter((side) => side === 'college').length
  const seats = listed > 0 && listed < session.rounds ? await loadStartupDraftSeats(leagueId) : null
  const c2c = (session.c2cConfig as { enabled?: unknown } | null | undefined)?.enabled === true
  return { sport, limits: auctionSideLimits(session.rounds, listed, seats), collegeAsset: c2c ? 'c2c_college' : 'devy_pick' }
}

const key = (name: string | null | undefined) => String(name ?? '').trim().toLowerCase()

/**
 * Each player with the side he is on, said by who he is rather than by what the caller calls him.
 *
 * Basketball: a college player's id names him. Football: his id in the college player table, or his name there. A name
 * alone can be a pro's too (the board drops the college namesake of a pro), so a name match gives way to a pro of that id
 * or name. A college player comes back under his college id, which is what his rights and the season's checks go by.
 */
export async function withAuctionSides<T extends AuctionNomination>(sides: AuctionSeatSides, players: readonly T[]): Promise<Array<T & { assetType: string }>> {
  const sport = devyPoolSportForDraftSport(sides.sport)
  const idOf = (player: T) => String(player.playerId ?? '').trim()
  const ids = players.map(idOf).filter(Boolean)
  const names = [...new Set(players.map((player) => String(player.playerName ?? '').trim()).filter(Boolean))]
  if (!sport || names.length === 0) return players.map((player) => ({ ...player, assetType: 'player' }))

  const rows = await prisma.devyPlayer.findMany({
    where: { sport, devyEligible: true, graduatedToNFL: false, OR: [{ id: { in: ids } }, { normalizedName: { in: names.map(key) } }, { name: { in: names } }] },
    select: { id: true, name: true, normalizedName: true, position: true },
    orderBy: { id: 'asc' },
  })
  const collegeIds = new Set(rows.map((row) => row.id))
  const namesakes = (player: T) => rows.filter((row) => key(row.name) === key(player.playerName) || row.normalizedName === key(player.playerName))
  const byName = players.filter((player) => !collegeIds.has(idOf(player)) && namesakes(player).length > 0)
  // By name, or by our own or Sleeper's id. Never by another provider's number, which can be a different man's
  // (lib/player-identity/externalIdNamespace.ts); an id counts only when the name it finds is his, give or take a Jr.
  const pros = byName.length === 0 ? [] : await prisma.sportsPlayer.findMany({
    where: { sport: sides.sport, OR: [{ name: { in: byName.map((player) => player.playerName.trim()) } }, ...ourIdOrSleeperIdWhere(byName.map(idOf)).OR] },
    select: { id: true, sleeperId: true, name: true },
  })
  const isPro = (player: T) => pros.some((pro) => key(pro.name) === key(player.playerName)
    || (playerRowKeys(pro).includes(idOf(player)) && suffixlessCanonicalName(pro.name) === suffixlessCanonicalName(player.playerName)))

  const collegeIdOf = (player: T): string | null => {
    const id = idOf(player)
    if (collegeIds.has(id)) return id
    // A basketball id says which side he is on. One of a college player the table no longer lists is refused, not a pro.
    if (sport === 'NCAAB' && id) return id.startsWith(ESPN_NCAAB_DEVY_ID_PREFIX) ? id : null
    if (isPro(player)) return null
    const found = namesakes(player)
    return (found.find((row) => key(row.position) === key(player.position)) ?? found[0])?.id ?? null
  }
  return players.map((player) => {
    const collegeId = collegeIdOf(player)
    return collegeId ? { ...player, playerId: collegeId, assetType: sides.collegeAsset } : { ...player, assetType: 'player' }
  })
}

/** Whether a team in the league already holds this college player: his rights go to one team. */
export async function auctionCollegePlayerHeld(leagueId: string, player: AuctionNomination): Promise<boolean> {
  if (auctionSideOf(player) !== 'college') return false
  return (await prisma.devyRights.count({ where: { leagueId, devyPlayerId: player.playerId ?? '' } })) > 0
}

/** Why a college player cannot be put up whatever the seats, or null: he left his roster, or a team already holds him. */
export async function auctionCollegePlayerRefusal(leagueId: string, sides: AuctionSeatSides, player: AuctionNomination): Promise<string | null> {
  if (auctionSideOf(player) !== 'college') return null
  if (sides.sport === 'NBA' && !(await verifyNcaabCollegeDraftPick(prisma, { playerId: player.playerId, playerName: player.playerName, position: player.position, now: new Date() }))) {
    return 'This college player is not on a verified current roster. Refresh the draft pool.'
  }
  return (await auctionCollegePlayerHeld(leagueId, player)) ? 'A team in this league already holds this college player.' : null
}

/**
 * The college players this league can be offered, best first, for a team nobody is choosing for. The board's own list:
 * the same conferences, the same positions, never a pro's namesake (`proNames`, lower case) and nobody a team holds.
 */
export async function loadAuctionCollegePool(
  leagueId: string,
  session: SidedSession & { teamCount?: number | null },
  sides: AuctionSeatSides,
  proNames: ReadonlySet<string>,
): Promise<AuctionNomination[]> {
  if (sides.limits.college === 0) return []
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const query = await collegeDraftPlayerQuery({ sport: sides.sport, settings: league?.settings }, session)
  if (!query) return []
  const [rows, roster, held] = await Promise.all([
    prisma.devyPlayer.findMany({ ...query, select: { id: true, name: true, position: true, school: true } }),
    getEffectiveLeagueRosterTemplate(leagueId),
    prisma.devyRights.findMany({ where: { leagueId }, select: { devyPlayerId: true } }),
  ])
  const heldIds = new Set(held.map((right) => right.devyPlayerId))
  const positions = new Set(roster.starterEligiblePositions.size > 0 ? roster.starterEligiblePositions : roster.allowedPositions)
  const seen = new Set(proNames)
  return rows.flatMap((row) => {
    if (heldIds.has(row.id) || seen.has(key(row.name)) || !draftPoolRowMatchesEligiblePositions(row.position, positions, sides.sport)) return []
    seen.add(key(row.name))
    return [{ playerName: row.name, position: row.position, team: row.school, playerId: row.id, byeWeek: null, assetType: sides.collegeAsset }]
  })
}
