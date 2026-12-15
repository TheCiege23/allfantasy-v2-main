import 'server-only'

/**
 * Weekly side contests (./sideContests.ts): the league's view — every member sees the winners and the
 * prize money; a commissioner also gets the switches. Read from the stored final scores each time.
 */
import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'
import { getLeagueRole } from '@/lib/league/permissions'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { isEliminationFormat } from '@/lib/core-app/eliminationFormat'
import {
  CONTEST_KINDS,
  lastStandingFromMatchups,
  prizeTotals,
  readLastStandingOn,
  readSideContests,
  weeklyResults,
  type ContestWinner,
  type NamedWinner,
  type SideContestsView,
} from './sideContests'

export type SideContestsReadResult = ({ ok: true } & SideContestsView) | { ok: false; status: 401 | 403 | 404 }

export async function readSideContestsView(leagueId: string, userId: string | null | undefined): Promise<SideContestsReadResult> {
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return { ok: false, status: membership.status as 401 | 403 | 404 }
  const role = await getLeagueRole(leagueId, userId!)
  const canEdit = role === 'commissioner' || role === 'co_commissioner'

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true, leagueType: true, leagueVariant: true } })
  if (!league) return { ok: false, status: 404 }
  const config = readSideContests(league.settings)
  // A guillotine or survivor league already has its own answer to "who is out". Last team standing beside
  // it would name different teams, so it is not offered there, and a stored switch reads as off.
  const lastAvailable = !isEliminationFormat(league.leagueType) && !isEliminationFormat(league.leagueVariant)
  const lastOn = lastAvailable && readLastStandingOn(league.settings)
  const empty = { ok: true as const, canEdit, config, season: null, weeks: [], totals: [], lastStanding: { enabled: lastOn, available: lastAvailable, game: null } }
  if (resolveWriteAuthority(league) !== 'NATIVE') return { ...empty, native: false }
  if (!lastOn && !CONTEST_KINDS.some((k) => config[k].enabled)) return { ...empty, native: true }

  const season = await prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true, season: true } })
  if (!season) return { ...empty, native: true }
  const matchups = await prisma.redraftMatchup.findMany({
    where: { seasonId: season.id },
    select: { id: true, week: true, type: true, status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, isMedianMatchup: true },
  })
  const results = weeklyResults(matchups, config)
  const totals = prizeTotals(results)

  const rosterIds = [...new Set(matchups.flatMap((m) => [m.homeRosterId, m.awayRosterId].filter((id): id is string => Boolean(id))))]
  const rosters = rosterIds.length
    ? await prisma.redraftRoster.findMany({ where: { id: { in: rosterIds }, leagueId }, select: { id: true, teamName: true, ownerName: true } })
    : []
  const names = new Map(rosters.map((r) => [r.id, r.teamName?.trim() || r.ownerName || 'Team']))
  const nameOf = (id: string) => names.get(id) ?? 'Team'
  const named = (w: ContestWinner): NamedWinner => ({
    ...w,
    teamName: nameOf(w.rosterId),
    ...(w.opponentRosterId ? { opponentName: nameOf(w.opponentRosterId) } : {}),
  })

  // Last team standing, from the same stored scores. The field is ordered by team name, so who is "still
  // in" reads the same on every load whatever order the rows came back in.
  const byName = [...rosterIds].sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || a.localeCompare(b))
  const last = lastOn ? lastStandingFromMatchups(matchups, byName) : null

  return {
    ok: true,
    native: true,
    canEdit,
    config,
    lastStanding: {
      enabled: lastOn,
      available: lastAvailable,
      game: last
        ? {
            alive: last.alive.map((rosterId) => ({ rosterId, teamName: nameOf(rosterId) })),
            out: last.out.map((o) => ({ ...o, teamName: nameOf(o.rosterId) })),
            skipped: last.skipped,
          }
        : null,
    },
    season: season.season,
    weeks: [...results].reverse().map((w) => ({
      week: w.week,
      contests: Object.fromEntries(Object.entries(w.contests).map(([k, list]) => [k, list!.map(named)])),
    })),
    totals: totals.map((t) => ({ ...t, teamName: nameOf(t.rosterId) })),
  }
}
