import 'server-only'
import { prisma } from '@/lib/prisma'
import { injuryCoverageFor, resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
import { myRosterCandidates } from '@/lib/core-app/myRoster'
import { translateSportRosters } from '@/lib/core-app/sportRosterTranslate'
import { isAtRisk, isRuledOut } from '@/lib/core-app/injuryStatus'

export type Availability = {
  state: 'unavailable' | 'stale' | 'reported' | 'unmatched'
  teams: Array<{ rosterId: string; matched: number; missing: number; out: string[]; uncertain: string[] }>
}

export async function readAvailability(args: {
  leagueId: string; platform: string; native: boolean; sport: string; ids: string[]; now: Date
}): Promise<Availability> {
  const { leagueId, platform, native, ids, now } = args
  const sport = args.sport.toUpperCase()
  const blank = (state: Availability['state']): Availability => ({ state, teams: [] })
  if (!['NBA','NHL','MLB','SOCCER','NCAAF','NCAAB'].includes(sport) ||
      !injuryCoverageFor(sport).covered) return blank('unavailable')

  const [teams, rosters] = await Promise.all([
    native ? [] : prisma.leagueTeam.findMany({
      where: { leagueId, externalId: { in: ids } },
      select: { externalId: true, platformUserId: true, claimedByUserId: true, teamName: true, ownerName: true },
    }),
    prisma.roster.findMany({
      where: { leagueId, ...(native ? { redraftRosterId: { in: ids } } : {}) },
      select: { id: true, leagueId: true, redraftRosterId: true, platformUserId: true, playerData: true, updatedAt: true },
    }),
  ])
  const byTeam = native
    ? new Map(rosters.flatMap(r => r.redraftRosterId && rosters.filter(x=>x.redraftRosterId===r.redraftRosterId).length === 1
      ? [[r.redraftRosterId,r] as const] : []))
    : resolveRostersForTeams(teams,rosters,t=>myRosterCandidates(t,t.claimedByUserId ?? ''))
  // The translator batches across its input keys. Use the season roster id as
  // the local key here so different teams in one league are kept distinct.
  const inputs = new Map<string,unknown>()
  for (const [id,r] of byTeam) {
    if (!native && (!r.updatedAt || now.getTime()-r.updatedAt.getTime()>48*3600_000)) continue
    const data = r.playerData as { starters?: unknown } | null
    if (Array.isArray(data?.starters) && data.starters.length) inputs.set(id,{starters:data.starters})
  }
  if (!inputs.size) return blank('unmatched')
  const { catalog, rosters: resolved } = await translateSportRosters(
    [...inputs.keys()].map(id=>({ id,sport,platform:native?'allfantasy':platform })),inputs)
  const players = [...new Set([...resolved.values()].flatMap(r=>r.starters))].flatMap(key=>{
    const p = catalog.get(key)
    return p && p.sport === sport ? [p] : []
  })
  if (!players.length) return blank('unmatched')
  const counts = new Map<string,number>()
  for (const p of players) {
    const key=normalizeMatchName(p.name)
    counts.set(key,(counts.get(key)??0)+1)
  }
  const facts = await resolveInjuryFacts({sport,players,now})
  if (!facts.coverage.sourceAvailable) return blank('unavailable')
  if (facts.feedStale || !facts.newestFetchedAt) return blank('stale')
  const result: Availability = { state:'reported', teams:[] }
  for (const [rosterId,r] of resolved) {
    const row: Availability['teams'][number] = { rosterId, matched:0, missing:r.unidentified, out:[], uncertain:[] }
    for (const id of r.starters) {
      const p = catalog.get(id)
      if (!p || p.sport!==sport) { row.missing++; continue }
      const key=normalizeMatchName(p.name)
      if (counts.get(key)!==1) { row.missing++; continue }
      const fact = facts.byPlayer.get(key)
      if (fact?.stale) { row.missing++; continue }
      row.matched++
      if (!fact?.status) continue
      if (isRuledOut(fact.status)) row.out.push(p.name)
      else if (isAtRisk(fact.status)) row.uncertain.push(p.name)
    }
    result.teams.push(row)
  }
  return result
}
