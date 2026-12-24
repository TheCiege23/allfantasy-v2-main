/**
 * King of the Hill: which row of a season's standings is the King.
 *
 * Read by GET /api/leagues/[leagueId]/scoring/standings, which both standings screens use: the League tab
 * (components/league/native/screens/NativeStandingsScreen.tsx) and /league/[leagueId]/standings
 * (components/standings/StandingsPage.tsx), the page playoff notifications open.
 *
 * The King is matched by the season's own team id (`RedraftRoster.id`), which belongs to one season only,
 * so asking for an old season can never mark this season's King in it, or the other way round.
 */
import { prisma } from '@/lib/prisma'
import { readKothPastKings, readKothRecord } from './state'

export type StandingsKing = {
  /** The row's own `rosterId`. */
  rosterId: string
  /** The week they took the crown. Null for a champion: they are King of the whole season. */
  sinceWeek: number | null
  /** The season is over and they won it. */
  champion: boolean
}

type Row = { rosterId: string; seasonRosterId: string }

/** Pure: the King among `rows`, from the league's phase-state metadata. */
export function kingAmongRows(metadata: unknown, season: number, rows: readonly Row[]): StandingsKing | null {
  const rowOf = (seasonRosterId: string | null | undefined) =>
    seasonRosterId ? rows.find((r) => r.seasonRosterId === seasonRosterId)?.rosterId ?? null : null
  const state = readKothRecord(metadata)
  const reigning = rowOf(state?.king)
  if (state && reigning) return { rosterId: reigning, sinceWeek: state.champion ? null : state.kingSince, champion: Boolean(state.champion) }
  // A season already replaced by a newer one keeps only its champion.
  const past = rowOf(readKothPastKings(metadata).find((k) => k.season === season)?.rosterId)
  return past ? { rosterId: past, sinceWeek: null, champion: true } : null
}

/** The King in a season's standings, or null when nobody has been crowned in it. */
export async function readStandingsKing(leagueId: string, season: number, rows: readonly Row[]): Promise<StandingsKing | null> {
  if (rows.length === 0) return null
  const phase = await prisma.specialtyPhaseState.findUnique({ where: { leagueId }, select: { metadata: true } })
  return kingAmongRows(phase?.metadata ?? null, season, rows)
}
