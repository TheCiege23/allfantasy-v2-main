/**
 * `Roster.redraftRosterId`: the season a team is playing. Lineup saves, trades, claims and scoring all reach a
 * team's season roster through it, so it has to follow the league from one season into the next.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'

/**
 * Point each team at its roster in the new season.
 *
 * 🛑 THE LINK STAYED ON LAST SEASON'S ROSTER (2026-12-24). Trades, waiver claims and the weekly chop reach a team's
 * season roster through `Roster.redraftRosterId`, and `reconcileRosterRedraftLinks` fills only empty links, so nothing
 * ever moved it. A renewed Guilly league marked last year's row as chopped and the new season's standings showed every
 * team still in. `renewNativeRedraft` already does this for the leagues it renews. The new season's rosters are copies
 * that keep their owner id, so the owner id is what joins the two; a team with no copy keeps its link.
 */
export async function moveSeasonLinks(
  tx: Pick<Prisma.TransactionClient, 'roster' | 'redraftRoster'>,
  leagueId: string,
  incomingId: string,
): Promise<void> {
  const [teams, incoming] = await Promise.all([
    tx.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true } }),
    tx.redraftRoster.findMany({ where: { seasonId: incomingId }, select: { id: true, ownerId: true } }),
  ])
  const linkedIds = teams.flatMap((t) => (t.redraftRosterId ? [t.redraftRosterId] : []))
  const linked = linkedIds.length
    ? await tx.redraftRoster.findMany({ where: { id: { in: linkedIds } }, select: { id: true, ownerId: true } })
    : []
  const ownerOf = new Map(linked.map((r) => [r.id, r.ownerId]))
  const incomingByOwner = new Map(incoming.map((r) => [r.ownerId, r.id]))
  // `redraftRosterId` is unique, so a new-season roster some team already holds is not offered to another.
  const taken = new Set(incoming.filter((r) => linkedIds.includes(r.id)).map((r) => r.id))
  for (const team of teams) {
    const ownerId = team.redraftRosterId ? ownerOf.get(team.redraftRosterId) : team.platformUserId
    const target = ownerId ? incomingByOwner.get(ownerId) : undefined
    if (!target || target === team.redraftRosterId || taken.has(target)) continue
    await tx.roster.update({ where: { id: team.id }, data: { redraftRosterId: target } })
    taken.add(target)
  }
}

/**
 * The same move for a league that keeps its rosters, made when its next season starts.
 *
 * 🛑 NOTHING MOVED A DYNASTY, DEVY OR C2C LEAGUE (2026-12-27). Its season starts through the rookie draft or
 * without one, never through a renewal, so every team stayed linked to year one. A year-two lineup save changed
 * last season's rows and left this season's alone, college scoring found no campus lineup, and the rookie draft
 * itself could not finish: finalization refuses a team linked to another season (`DraftBlocker('mapping')`), so the
 * season never started.
 *
 * Only a league with a team still on a finished season is touched, so a first season and a re-run do nothing.
 */
export async function moveLinksFromFinishedSeason(leagueId: string, incomingId: string): Promise<void> {
  const behind = await prisma.roster.findFirst({
    where: { leagueId, redraftRoster: { seasonId: { not: incomingId }, season: { status: 'complete' } } },
    select: { id: true },
  })
  if (behind) await prisma.$transaction((tx) => moveSeasonLinks(tx, leagueId, incomingId))
}

/**
 * `Roster.redraftRosterId` → the redraft roster a move must land on, for a dynasty-family league.
 *
 * 🛑 THE LINK STAYS ON THE FINISHED SEASON ALL OFFSEASON. A dynasty team is still linked to last season's
 * `RedraftRoster` after `ensureNextRedraftSeasonShell` has built the next one and `carryDynastyRostersForward`
 * has copied the roster there. Every offseason trade, add and drop therefore landed on the FINISHED season,
 * which nothing reads again — the roster page, the rookie draft and next season all read the newest one.
 * That is the move Sleeper loses when it is made after the championship and before advancing, and the
 * second carryover (`createNextLeagueDraft`) then copied the moved players back onto their old teams.
 *
 * So when the linked roster's season is complete and the league has a newer season, the move goes to
 * the same team (`ownerId`, which the shell copies) in the newest season. The link itself waits for the new
 * season to start (`moveLinksFromFinishedSeason`): the rookie order is worked out from the finished season's
 * teams, and that reads it.
 *
 * Dynasty family only. A redraft or keeper league's next season starts from a draft or a keeper
 * window, never from last season's rows, and its offseason has no player moves to place.
 */
export async function currentSeasonRedraftRosters(
  db: Pick<Prisma.TransactionClient, 'redraftSeason' | 'redraftRoster'>,
  leagueId: string,
  linkedIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (linkedIds.length === 0) return out
  const newest = await db.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  })
  if (!newest) return out
  const linked = await db.redraftRoster.findMany({
    where: { id: { in: linkedIds }, leagueId },
    select: { id: true, ownerId: true, seasonId: true, season: { select: { status: true } } },
  })
  const stale = linked.filter((r) => r.seasonId !== newest.id && r.season?.status === 'complete')
  if (stale.length === 0) return out
  const current = await db.redraftRoster.findMany({
    where: { seasonId: newest.id, leagueId, ownerId: { in: stale.map((r) => r.ownerId) } },
    select: { id: true, ownerId: true },
  })
  const byOwner = new Map(current.map((r) => [r.ownerId, r.id]))
  for (const r of stale) {
    const target = byOwner.get(r.ownerId)
    if (target) out.set(r.id, target)
  }
  return out
}

/** The season roster a lineup saved now belongs to: the linked one, or in a dynasty offseason next season's. */
export async function currentSeasonRosterId(
  db: Pick<Prisma.TransactionClient, 'redraftSeason' | 'redraftRoster'>,
  league: { id: string; leagueType?: string | null; isDynasty?: boolean | null },
  linkedId: string | null,
): Promise<string | null> {
  if (!linkedId || !isDynastyFamilyLeague(league)) return linkedId
  return (await currentSeasonRedraftRosters(db, league.id, [linkedId])).get(linkedId) ?? linkedId
}
