import 'server-only'

import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { getCurrentlyEliminatedRosterIds } from '@/lib/survivor/SurvivorRosterState'
import { importedChoppedProviderIds, importedGuillyFormat, type ImportedGuillyRow } from './importedGuillyHealth'

export { importedChoppedProviderIds } from './importedGuillyHealth'

export type EliminatedTeams = {
  /** `Roster.id` of every eliminated team. */
  rosterIds: ReadonlySet<string>
  teamIds?: ReadonlySet<string>
  /** False when the import cannot distinguish teams still playing from eliminated teams. */
  eligibilityKnown?: false
  /** Team names and owner names of those teams, trimmed — for the reads that key a team by name. */
  names: ReadonlySet<string>
}

export const NO_ELIMINATED_TEAMS: EliminatedTeams = { rosterIds: new Set(), teamIds: new Set(), names: new Set() }

const UNVERIFIED_ELIGIBILITY: EliminatedTeams = { ...NO_ELIMINATED_TEAMS, eligibilityKnown: false }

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

/** Eliminated teams or an explicit coverage gap, in a fixed number of reads. */
export async function readEliminatedTeamsByLeague(leagueIds: readonly string[]): Promise<Map<string, EliminatedTeams>> {
  const out = new Map<string, EliminatedTeams>()
  const ids = [...new Set(leagueIds.filter(Boolean))]
  if (ids.length === 0) return out
  const [leagues, chopped] = await Promise.all([
    prisma.league.findMany({
      where: { id: { in: ids } },
      select: { id: true, platform: true, platformLeagueId: true, season: true, leagueType: true, leagueVariant: true, guillotineMode: true, survivorMode: true, settings: true },
    }),
    Promise.resolve().then(() => prisma.guillotineRosterState.findMany({
      where: { leagueId: { in: ids }, choppedAt: { not: null } },
      select: { leagueId: true, rosterId: true },
    })).catch((error: unknown) => {
      console.warn('[guillotine] roster state read failed', error)
      return null
    }),
  ])

  const missingCoverage = new Set<string>()
  const choppedByLeague = new Map<string, string[]>()
  for (const row of chopped ?? []) choppedByLeague.set(row.leagueId, [...(choppedByLeague.get(row.leagueId) ?? []), row.rosterId])

  if (!chopped) {
    for (const league of leagues) {
      if (isNativePlatform(league.platform) && (league.guillotineMode || league.survivorMode || weeklyFormat(league) === 'elimination')) {
        missingCoverage.add(league.id)
      }
    }
  }

  const survivorLeagues = leagues.filter((league) => isNativePlatform(league.platform)
    && (league.survivorMode || [league.leagueType, league.leagueVariant].some((value) => /^survivor(?:_|$)/i.test(value ?? ''))))
  await Promise.all(survivorLeagues.map(async (league) => {
    const removed = await getCurrentlyEliminatedRosterIds(league.id).catch((error: unknown) => {
      console.warn('[survivor] roster state read failed', error)
      missingCoverage.add(league.id)
      return null
    })
    if (removed?.size) choppedByLeague.set(league.id, [...new Set([...(choppedByLeague.get(league.id) ?? []), ...removed])])
  }))

  // Imported Guilly leagues, by the provider league they mirror. Two of ours can mirror one.
  const imported = leagues.filter((league) => {
    if (isNativePlatform(league.platform)) return false
    const confirmation = (league.settings as { leagueTypeConfirmation?: { type?: unknown } } | null)?.leagueTypeConfirmation?.type
    return typeof confirmation === 'string' ? /^(guillotine|survivor|elimination)(?:_|$)/i.test(confirmation)
      : importedGuillyFormat(league) != null || league.survivorMode || weeklyFormat(league) === 'elimination'
  })
  // A survivor can return from exile. The lowest-score guillotine rule cannot determine their eligibility.
  const boundImports = imported.flatMap((league) => importedGuillyFormat(league) && league.platformLeagueId && league.season != null
    ? [{ ...league, platformLeagueId: league.platformLeagueId, season: league.season }] : [])
  const providerKey = (leagueId: string, season: number) => `${leagueId}:${season}`
  const ourIdsByProvider = new Map<string, typeof boundImports>()
  for (const l of boundImports) {
    const key = providerKey(l.platformLeagueId!, l.season!)
    ourIdsByProvider.set(key, [...(ourIdsByProvider.get(key) ?? []), l])
  }
  const matchups = boundImports.length
    ? await prisma.weeklyMatchup.findMany({
        where: { OR: boundImports.map((l) => ({ leagueId: l.platformLeagueId!, seasonYear: l.season! })) },
        select: { leagueId: true, seasonYear: true, week: true, rosterId: true, pointsFor: true, matchupId: true },
      }).catch((error: unknown) => {
        console.warn('[guillotine] imported matchup read failed', error)
        return []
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
  for (const { id } of imported) missingCoverage.add(id)
  const importedByLeague = new Map<string, string[]>()
  for (const [key, rows] of rowsByProvider) {
    if (!rows.some((row) => row.pointsFor > 0 && Number.isFinite(row.pointsFor))) continue
    for (const league of ourIdsByProvider.get(key) ?? []) {
      missingCoverage.delete(league.id)
      const providerIds = importedChoppedProviderIds(rows, league)
      if (providerIds.length) importedByLeague.set(league.id, providerIds)
    }
  }

  // Only the leagues that actually have a chop pay for the identity reads.
  const withChops = ids.filter((id) => choppedByLeague.has(id) || importedByLeague.has(id))
  for (const id of missingCoverage) out.set(id, UNVERIFIED_ELIGIBILITY)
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
    if (resolved !== NO_ELIMINATED_TEAMS) out.set(leagueId, missingCoverage.has(leagueId) ? { ...resolved, eligibilityKnown: false } : resolved)
  }
  return out
}

export async function readEliminatedTeams(leagueId: string): Promise<EliminatedTeams> {
  try {
    return (await readEliminatedTeamsByLeague([leagueId])).get(leagueId) ?? NO_ELIMINATED_TEAMS
  } catch (error) {
    console.warn('[guillotine] eliminated-teams read failed', error)
    return UNVERIFIED_ELIGIBILITY
  }
}
