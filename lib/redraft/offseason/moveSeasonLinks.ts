import type { PrismaClient } from '@prisma/client'

type Db = Pick<PrismaClient, 'roster' | 'redraftRoster'>

/**
 * Point each team at its roster in the new season.
 *
 * 🛑 THE LINK STAYED ON LAST SEASON'S ROSTER (2026-12-24). Lineup saves, trades, waiver claims and the weekly chop
 * reach a team's season roster through `Roster.redraftRosterId`, and `reconcileRosterRedraftLinks` fills only empty
 * links, so nothing ever moved it. A renewed Guilly league marked last year's row as chopped and the new season's
 * standings showed every team still in.
 *
 * 🛑 AND A DYNASTY, DEVY OR C2C LEAGUE NEVER MOVED IT AT ALL (2026-12-27). In year two a saved lineup changed last
 * season's roster and left this season's as it was, a college lineup scored nothing, and a rookie draft could not
 * finish: its finalizer refuses a team linked to another season. The roster carry, the draft finalizer and a season
 * started without a draft all call this now.
 *
 * A new season's rosters are copies that keep their owner key, and a change of manager moves that key on every
 * season (`moveSeasonOwnership`), so the key is what joins the two. A team whose linked roster has no copy is matched
 * by its own key instead, and one that matches nothing keeps the link it has.
 *
 * Never moves a team back: repairing an old season's carry (`ensureDynastyNextSeason`) must not take the league out
 * of the season it is in. Safe to repeat. Returns how many teams moved.
 */
export async function moveSeasonLinks(db: Db, leagueId: string, incomingSeasonId: string): Promise<number> {
  const teams = await db.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true } })
  if (teams.length === 0) return 0
  const incoming = await db.redraftRoster.findMany({
    where: { seasonId: incomingSeasonId },
    select: { id: true, ownerId: true, season: { select: { season: true } } },
  })
  const incomingIds = new Set(incoming.map((r) => r.id))
  // `redraftRosterId` is unique, so a new-season roster some team already holds is not offered to another.
  const taken = new Set<string>()
  for (const t of teams) if (t.redraftRosterId && incomingIds.has(t.redraftRosterId)) taken.add(t.redraftRosterId)
  const behind = teams.filter((t) => !t.redraftRosterId || !incomingIds.has(t.redraftRosterId))
  if (incoming.length === 0 || behind.length === 0) return 0

  const linkedIds = behind.flatMap((t) => (t.redraftRosterId ? [t.redraftRosterId] : []))
  const linked = linkedIds.length
    ? await db.redraftRoster.findMany({
        where: { id: { in: linkedIds } },
        select: { id: true, ownerId: true, season: { select: { season: true } } },
      })
    : []
  const linkedOf = new Map(linked.map((r) => [r.id, r]))
  const incomingByOwner = new Map(incoming.map((r) => [r.ownerId, r.id]))
  const incomingYear = incoming[0]?.season?.season

  let waiting = behind.filter((t) => {
    const year = t.redraftRosterId ? linkedOf.get(t.redraftRosterId)?.season?.season : undefined
    return !(year != null && incomingYear != null && year > incomingYear)
  })
  let moved = 0
  const place = async (keyOf: (team: (typeof teams)[number]) => string | null | undefined) => {
    const left: typeof waiting = []
    for (const team of waiting) {
      const key = keyOf(team)
      const target = key ? incomingByOwner.get(key) : undefined
      if (!target || taken.has(target)) {
        left.push(team)
        continue
      }
      await db.roster.update({ where: { id: team.id }, data: { redraftRosterId: target } })
      taken.add(target)
      moved += 1
    }
    waiting = left
  }
  // The copy of the roster it was linked to first, for every team, so a looser match can never take it.
  await place((t) => (t.redraftRosterId ? linkedOf.get(t.redraftRosterId)?.ownerId : null))
  await place((t) => t.platformUserId)
  // A team nobody holds is keyed by its own roster id.
  await place((t) => `roster:${t.id}`)
  return moved
}
