/**
 * Give a draft pick that was saved without a player id the id its stats are filed under.
 *
 * 🛑 A PICK WITH NO PLAYER ID SCORES ZERO ALL SEASON, AND NOTHING SAYS SO. Seen in a live NFL draft on
 * 2026-11-19: two autopicks (Kenneth Walker III, Caleb Williams) were saved with a name, position and
 * team but no id. When the draft finishes, such a pick is given a made-up id built from its name
 * (`finalizeDraftToRedraftSeason.stablePlayerId`). No stat row is filed under that id, so the player
 * sits on a roster and never scores.
 *
 * Each sport in its own id space, the one its native rosters AND its stats share: NFL in Sleeper's (the
 * registry's `sleeperId`); NBA, NHL, MLB, NCAAB and SOCCER in Rolling Insights' (the RI registry row's
 * `externalId` — measured 2026-11-29, 141 of 144 drafted players in a live NBA redraft league, and the
 * ids their per-day stats are filed under). The same gap hit NBA there: Jayson Tatum, Anthony Edwards
 * and Jaylen Brown, autopicked without an id on 2026-10-27, sat on a roster under made-up ids. NCAAF is
 * left out: its pool mixes CFBD and Rolling Insights ids, so a single answer would be a guess.
 *
 * Only an unambiguous match is used. A shared name the position and team cannot separate resolves to
 * nothing, and the caller keeps what it did before.
 */
import { prisma } from '@/lib/prisma'

type Candidate = { sleeperId: string | null; name: string; position: string | null; team: string | null }
type Reader = { sportsPlayer: { findMany: (args: unknown) => Promise<Candidate[]> } }

const SUFFIX = /\s+(jr\.?|sr\.?|ii|iii|iv|v)$/i
const norm = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase().replace(/[.'’]/g, '').replace(/\s+/g, ' ')
const bare = (s: string) => norm(s.trim().replace(SUFFIX, ''))

/** PURE: the one registry id for this pick, or null when none or more than one fits. */
export function pickRegistryId(
  pick: { playerName: string; position?: string | null },
  candidates: readonly Candidate[],
): string | null {
  const wanted = bare(pick.playerName)
  if (!wanted) return null
  const position = norm(pick.position).toUpperCase()
  let fits = candidates.filter((c) => c.sleeperId && bare(c.name) === wanted)
  if (position) {
    const samePosition = fits.filter((c) => norm(c.position).toUpperCase() === position)
    // A registry row with no position cannot be told apart by it; one that names another position can.
    fits = samePosition.length ? samePosition : fits.filter((c) => !norm(c.position))
  }
  const ids = (rows: readonly Candidate[]) => [...new Set(rows.map((c) => c.sleeperId as string))]
  if (ids(fits).length > 1) {
    // Several namesakes at one position: the one on a team today, if exactly one is.
    const rostered = fits.filter((c) => norm(c.team))
    if (ids(rostered).length === 1) return ids(rostered)[0]
    return null
  }
  return ids(fits)[0] ?? null
}

/** Sports whose native rosters and stats share Rolling Insights' ids (see the header). */
const ROLLING_INSIGHTS_ID_SPORTS = new Set(['NBA', 'NHL', 'MLB', 'NCAAB', 'SOCCER'])

export async function resolveMissingNflPickPlayerId(
  pick: { sport: string | null | undefined; playerName: string; position?: string | null; playerId?: string | null },
  db: Reader = prisma as unknown as Reader,
): Promise<string | null> {
  if (String(pick.playerId ?? '').trim()) return null
  const sport = String(pick.sport ?? '').trim().toUpperCase()
  const riSport = ROLLING_INSIGHTS_ID_SPORTS.has(sport)
  if (sport !== 'NFL' && !riSport) return null
  const name = pick.playerName?.trim()
  if (!name || norm(pick.position).toUpperCase() === 'SKIP') return null
  const stripped = name.replace(SUFFIX, '').trim()
  const nameMatch = [...new Set([name, stripped])].flatMap((n) => [
    { name: { equals: n, mode: 'insensitive' } },
    { name: { startsWith: `${n} `, mode: 'insensitive' } },
  ])
  try {
    if (riSport) {
      const rows = (await db.sportsPlayer.findMany({
        where: { sport, source: 'rolling_insights', OR: nameMatch },
        select: { externalId: true, name: true, position: true, team: true },
        take: 50,
      })) as unknown as Array<{ externalId: string | null; name: string; position: string | null; team: string | null }>
      // The same unambiguous-match rule, over the Rolling Insights id.
      return pickRegistryId(pick, rows.map((r) => ({ sleeperId: r.externalId, name: r.name, position: r.position, team: r.team })))
    }
    const candidates = await db.sportsPlayer.findMany({
      where: { sport: 'NFL', sleeperId: { not: null }, OR: nameMatch },
      select: { sleeperId: true, name: true, position: true, team: true },
      take: 50,
    })
    return pickRegistryId(pick, candidates)
  } catch {
    return null
  }
}
