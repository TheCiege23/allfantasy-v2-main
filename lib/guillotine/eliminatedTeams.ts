import 'server-only'

import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { getCurrentlyEliminatedRosterIds } from '@/lib/survivor/SurvivorRosterState'
import { importedChoppedProviderIds, importedGuillyFormat, type ImportedGuillyRow } from './importedGuillyHealth'

export { importedChoppedProviderIds } from './importedGuillyHealth'

export type EliminatedTeams = {
  /** `Roster.id` of every eliminated team. */
  rosterIds: ReadonlySet<string>
  teamIds?: ReadonlySet<string>
  /** Team names and owner names of those teams, trimmed — for the reads that key a team by name. */
  names: ReadonlySet<string>
}

export const NO_ELIMINATED_TEAMS: EliminatedTeams = { rosterIds: new Set(), teamIds: new Set(), names: new Set() }

type TeamRow = { id?: string; externalId: string | null; platformUserId: string | null; teamName: string | null; ownerName: string | null }
type RosterRow = { id: string; platformUserId: string | null; redraftRosterId?: string | null }

/**
 * Resolves one league's chops to roster ids and names. Pure.
 *
 * A native chop is a `Roster.id`; its team is the `LeagueTeam` joined on the owner's platform user id,
 * or on `externalId` for an unclaimed team (the join managerHealth.ts uses). An imported chop is the
 * provider's roster id, which is `LeagueTeam.externalId`; its `Roster` is joined on the owner.
 */
export function resolveEliminatedTeams(input: {
  choppedRosterIds: readonly string[]
  importedProviderIds: readonly string[]
  teams: readonly TeamRow[]
  rosters: readonly RosterRow[]
}): EliminatedTeams {
  const rosterIds = new Set<string>()
  const teamIds = new Set<string>()
  const names = new Set<string>()
  const addNames = (t: TeamRow | undefined) => {
    if (!t) return
    if (t.id) teamIds.add(t.id)
    for (const n of [t.teamName?.trim(), t.ownerName?.trim()]) {
      if (n && input.teams.filter((team) => team.teamName?.trim() === n || team.ownerName?.trim() === n).length === 1) names.add(n)
    }
  }

  const rosterById = new Map(input.rosters.map((r) => [r.id, r]))
  const rosterByRedraftId = new Map(input.rosters.flatMap((r) => r.redraftRosterId ? [[r.redraftRosterId, r] as const] : []))
  for (const id of input.choppedRosterIds) {
    rosterIds.add(id)
    const roster = rosterById.get(id) ?? rosterByRedraftId.get(id)
    if (roster) rosterIds.add(roster.id)
    addNames(input.teams.find((team) => team.externalId === id || team.externalId === roster?.id)
      ?? input.teams.find((team) => Boolean(roster?.platformUserId) && team.platformUserId === roster?.platformUserId))
  }

  const provider = new Set(input.importedProviderIds)
  for (const team of input.teams) {
    if (team.externalId == null || !provider.has(String(team.externalId))) continue
    addNames(team)
    if (!team.platformUserId) continue
    for (const r of input.rosters) if (r.platformUserId === team.platformUserId) rosterIds.add(r.id)
  }

  return rosterIds.size === 0 && teamIds.size === 0 && names.size === 0 ? NO_ELIMINATED_TEAMS : { rosterIds, teamIds, names }
}

/** Eliminated teams for several leagues in a fixed number of reads. Leagues with none are absent. */
export async function readEliminatedTeamsByLeague(leagueIds: readonly string[]): Promise<Map<string, EliminatedTeams>> {
  const out = new Map<string, EliminatedTeams>()
  const ids = [...new Set(leagueIds.filter(Boolean))]
  if (ids.length === 0) return out
  const [leagues, chopped] = await Promise.all([
    prisma.league.findMany({
      where: { id: { in: ids } },
      select: { id: true, platform: true, platformLeagueId: true, season: true, leagueType: true, leagueVariant: true, guillotineMode: true, survivorMode: true, settings: true },
    }),
    prisma.guillotineRosterState.findMany({
      where: { leagueId: { in: ids }, choppedAt: { not: null } },
      select: { leagueId: true, rosterId: true },
    }),
  ])

  const choppedByLeague = new Map<string, string[]>()
  for (const row of chopped) choppedByLeague.set(row.leagueId, [...(choppedByLeague.get(row.leagueId) ?? []), row.rosterId])

  const survivorLeagues = leagues.filter((league) => isNativePlatform(league.platform)
    && (league.survivorMode || [league.leagueType, league.leagueVariant].some((value) => /^survivor(?:_|$)/i.test(value ?? ''))))
  await Promise.all(survivorLeagues.map(async (league) => {
    const removed = await getCurrentlyEliminatedRosterIds(league.id)
    if (removed.size > 0) choppedByLeague.set(league.id, [...new Set([...(choppedByLeague.get(league.id) ?? []), ...removed])])
  }))

  // Imported Guilly leagues, by the provider league they mirror. Two of ours can mirror one.
  const imported = leagues.filter(
    (l) => !isNativePlatform(l.platform) && importedGuillyFormat(l) != null && l.platformLeagueId && l.season != null,
  )
  const providerKey = (leagueId: string, season: number) => `${leagueId}:${season}`
  const ourIdsByProvider = new Map<string, string[]>()
  for (const l of imported) {
    const key = providerKey(l.platformLeagueId!, l.season!)
    ourIdsByProvider.set(key, [...(ourIdsByProvider.get(key) ?? []), l.id])
  }
  const matchups = imported.length
    ? await prisma.weeklyMatchup.findMany({
        where: { OR: imported.map((l) => ({ leagueId: l.platformLeagueId!, seasonYear: l.season! })) },
        select: { leagueId: true, seasonYear: true, week: true, rosterId: true, pointsFor: true, matchupId: true },
      })
    : []
  const rowsByProvider = new Map<string, ImportedGuillyRow[]>()
  for (const m of matchups) {
    const key = providerKey(m.leagueId, m.seasonYear)
    rowsByProvider.set(key, [
      ...(rowsByProvider.get(key) ?? []),
      { week: m.week, rosterId: String(m.rosterId), pointsFor: m.pointsFor, matchupId: m.matchupId },
    ])
  }
  const importedByLeague = new Map<string, string[]>()
  for (const [key, rows] of rowsByProvider) {
    const providerIds = importedChoppedProviderIds(rows)
    if (providerIds.length === 0) continue
    for (const id of ourIdsByProvider.get(key) ?? []) importedByLeague.set(id, providerIds)
  }

  // Only the leagues that actually have a chop pay for the identity reads.
  const withChops = ids.filter((id) => choppedByLeague.has(id) || importedByLeague.has(id))
  if (withChops.length === 0) return out
  const [teams, rosters] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { leagueId: { in: withChops } },
      select: { id: true, leagueId: true, externalId: true, platformUserId: true, teamName: true, ownerName: true },
    }),
    prisma.roster.findMany({ where: { leagueId: { in: withChops } }, select: { id: true, leagueId: true, platformUserId: true, redraftRosterId: true } }),
  ])

  for (const leagueId of withChops) {
    const resolved = resolveEliminatedTeams({
      choppedRosterIds: choppedByLeague.get(leagueId) ?? [],
      importedProviderIds: importedByLeague.get(leagueId) ?? [],
      teams: teams.filter((t) => t.leagueId === leagueId),
      rosters: rosters.filter((r) => r.leagueId === leagueId),
    })
    if (resolved !== NO_ELIMINATED_TEAMS) out.set(leagueId, resolved)
  }
  return out
}

export async function readEliminatedTeams(leagueId: string): Promise<EliminatedTeams> {
  try {
    return (await readEliminatedTeamsByLeague([leagueId])).get(leagueId) ?? NO_ELIMINATED_TEAMS
  } catch (error) {
    console.warn('[guillotine] eliminated-teams read failed', error)
    return NO_ELIMINATED_TEAMS
  }
}
