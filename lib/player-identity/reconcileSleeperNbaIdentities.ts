import 'server-only'

import { prisma } from '@/lib/prisma'
import { playerNamesAgree } from './externalIdNamespace'
import { proTeamCode } from './proFantraxIdentityPlan'

type SleeperRow = { sleeperId: string | null; name: string; position: string | null; team: string | null; dob: string | null }
type RiRow = { externalId: string; name: string; position: string | null; team: string | null; dob: string | null }
type IdentityRow = { id: string; currentTeam?: string | null; rollingInsightsId: string | null; sleeperNbaId: string | null; canonicalName: string; position: string | null; dob: string | null }

export type NbaReconciliationPlan = {
  links: Array<{ identityId: string; sleeperId: string; evidence: 'name_position_team' | 'dob_position_team' | 'name_dob_team' }>
  reasons: Record<string, number>
}

const key = (value: string | null | undefined) => String(value ?? '').trim().toLowerCase()
/** One name however it is typed: "Luka Dončić" is "Luka Doncic", "C.J. McCollum" is "CJ McCollum". A Jr. or III is kept. */
const spelling = (value: string | null | undefined) =>
  String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '')
/** The same birthday, or the same one with its day and month swapped: 1994-04-02 and 1994-02-04 (Pascal Siakam). */
const sameBirthday = (a: string, b: string) => {
  const [year, month, day] = a.split('-')
  return a === b || `${year}-${day}-${month}` === b
}
const team = (value: string | null | undefined) => proTeamCode('NBA', value) ?? null
const NBA_POSITIONS = new Set(['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F', 'GF', 'FC', 'UT', 'UTIL'])
const basketballPosition = (value: string | null | undefined) =>
  String(value ?? '').toUpperCase().split(/[,/\s-]+/).some((part) => NBA_POSITIONS.has(part))

/** A plan is computed from one consistent read. No name-only or team-only link is ever proposed. */
export function planSleeperNbaReconciliation(
  sleeperRows: readonly SleeperRow[],
  riRows: readonly RiRow[],
  identities: readonly IdentityRow[],
): NbaReconciliationPlan {
  const reasons: Record<string, number> = {}
  const count = (reason: string) => { reasons[reason] = (reasons[reason] ?? 0) + 1 }
  const byRi = new Map<string, IdentityRow[]>()
  const ownedSleeperIds = new Set<string>()
  for (const row of identities) {
    if (row.rollingInsightsId) byRi.set(row.rollingInsightsId, [...(byRi.get(row.rollingInsightsId) ?? []), row])
    if (row.sleeperNbaId) ownedSleeperIds.add(row.sleeperNbaId)
  }
  const sourceCounts = new Map<string, number>()
  for (const row of sleeperRows) if (row.sleeperId) sourceCounts.set(row.sleeperId, (sourceCounts.get(row.sleeperId) ?? 0) + 1)

  const byTeam = new Map<string, RiRow[]>()
  for (const row of riRows) {
    const club = team(row.team)
    if (club) byTeam.set(club, [...(byTeam.get(club) ?? []), row])
  }
  const tentative: NbaReconciliationPlan['links'] = []
  for (const sleeper of sleeperRows) {
    const sleeperId = sleeper.sleeperId?.trim()
    if (!sleeperId) { count('missing_sleeper_id'); continue }
    if ((sourceCounts.get(sleeperId) ?? 0) !== 1) { count('duplicate_source_id'); continue }
    if (ownedSleeperIds.has(sleeperId)) { count('already_linked'); continue }
    const sourceTeam = team(sleeper.team)
    if (!sourceTeam || !basketballPosition(sleeper.position) || !sleeper.name) { count('missing_match_evidence'); continue }
    const candidates = (byTeam.get(sourceTeam) ?? []).flatMap((ri) => {
      if (!basketballPosition(ri.position)) return []
      const matches = byRi.get(ri.externalId) ?? []
      if (matches.length !== 1) return []
      const identity = matches[0]
      if (identity.sleeperNbaId || !basketballPosition(identity.position) || key(identity.canonicalName) !== key(ri.name)) return []
      const exactName = spelling(sleeper.name) !== '' && spelling(sleeper.name) === spelling(ri.name)
      // A swapped day and month is believed only beside the same name. Any other difference is another person.
      const agrees = (dob: string) => sleeper.dob === dob || (exactName && !!sleeper.dob && sameBirthday(sleeper.dob, dob))
      if (sleeper.dob && ((ri.dob && !agrees(ri.dob)) || (identity.dob && !agrees(identity.dob)))) return []
      const sameDob = Boolean(sleeper.dob && identity.dob && ri.dob)
      // "Jimmy Butler III" and "Jimmy Butler" could be father and son, so a dropped suffix also needs the birthday.
      const sameName = exactName || playerNamesAgree(sleeper.name, ri.name)
      const samePosition = key(sleeper.position) === key(ri.position) && key(identity.position) === key(ri.position)
      // The registry is often missing a birthday, even when both source
      // catalogs agree. Position labels drift between NBA providers. Only
      // tolerate that drift with an exact name, date and club across sources.
      const birthday = sleeper.dob
      const verifiedPair = identity.dob == null && sameName && !!birthday && !!ri.dob &&
        /^\d{4}-\d{2}-\d{2}$/.test(birthday) && Number.isFinite(Date.parse(birthday)) &&
        new Date(birthday).toISOString().slice(0, 10) === birthday &&
        team(identity.currentTeam) === sourceTeam &&
        key(identity.position) === key(ri.position)
      if (!((exactName && samePosition) || (sameDob && (sameName || samePosition)) || verifiedPair)) return []
      const evidence = !samePosition ? 'name_dob_team' as const : exactName ? 'name_position_team' as const : 'dob_position_team' as const
      return [{ identityId: identity.id, sleeperId, evidence }]
    })
    if (candidates.length === 0) { count('no_verified_candidate'); continue }
    if (candidates.length !== 1) { count('ambiguous_candidate'); continue }
    tentative.push(candidates[0])
  }

  const targetCounts = new Map<string, number>()
  for (const link of tentative) targetCounts.set(link.identityId, (targetCounts.get(link.identityId) ?? 0) + 1)
  const links = tentative.filter((link) => {
    if (targetCounts.get(link.identityId) === 1) return true
    count('duplicate_target')
    return false
  })
  reasons.proposed = links.length
  return { links, reasons }
}

/** Repeatable, bounded reconciliation after the NBA Sleeper and RI source rows have refreshed. */
export async function reconcileSleeperNbaIdentities(args: { isExhausted?: () => boolean; limit?: number } = {}) {
  const now = new Date()
  const [sleeperRows, riRows, identities] = await Promise.all([
    prisma.sportsPlayer.findMany({ where: { sport: 'NBA', source: 'sleeper', expiresAt: { gt: now } }, select: { sleeperId: true, name: true, position: true, team: true, dob: true } }),
    prisma.sportsPlayer.findMany({ where: { sport: 'NBA', source: 'rolling_insights', expiresAt: { gt: now } }, select: { externalId: true, name: true, position: true, team: true, dob: true } }),
    prisma.playerIdentityMap.findMany({ where: { sport: 'NBA' }, select: { id: true, rollingInsightsId: true, sleeperNbaId: true, canonicalName: true, currentTeam: true, position: true, dob: true } }),
  ])
  const plan = planSleeperNbaReconciliation(sleeperRows, riRows, identities)
  const targets = new Map(identities.map(row => [row.id, row]))
  let linked = 0
  let errors = 0
  const limit = Math.max(1, args.limit ?? 600)
  for (const proposal of plan.links.slice(0, limit)) {
    if (args.isExhausted?.()) break
    try {
      const target = targets.get(proposal.identityId)
      if (!target) continue
      const result = await prisma.playerIdentityMap.updateMany({
        where: { ...target, sport: 'NBA', sleeperNbaId: null },
        data: { sleeperNbaId: proposal.sleeperId },
      })
      linked += result.count
    } catch {
      // A concurrent owner or source update wins; never force a contested identity.
      errors += 1
    }
  }
  return { scanned: sleeperRows.length, proposed: plan.links.length, linked, errors,
    remaining: Math.max(0, plan.links.length - linked), reasons: plan.reasons }
}
