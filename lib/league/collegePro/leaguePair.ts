import 'server-only'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { resolvePairedHalf, type PairedHalf } from '@/lib/core-app/leaguePairing'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { COLLEGE_PRO_AFFILIATIONS_KEY, effectiveCollegeAffiliations, readCollegeAffiliations, type CollegeAffiliations } from './affiliations'
import { normalizeFantraxTeamName } from '@/lib/league-import/fantrax/fantraxTeamIds'
import { COLLEGE_PRO_TEAM_MAP_KEY } from './headToHead'
import { COLLEGE_PRO_PAIR_KEY, readLeaguePair, type LeaguePairRecord } from './pairRecord'
import { confidentTeamMatches, effectiveTeamMap, readTeamMap, type FantraxTeam, type SleeperTeam } from './teamMatch'

/**
 * A college + pro pair that belongs to the LEAGUE, so every manager sees one league.
 *
 * WHY. `FranchiseLink` is owned by one user (`resolvePairedHalf` filters on `ownerUserId`), so when the
 * commissioner linked Peach Bowl to Cream Bowl only the commissioner saw one league. Every other
 * manager saw two unrelated leagues until they linked the halves themselves — which they could not do
 * without a team in both. Owner direction 2026-11-22: the two leagues must feel like one league for
 * everyone, with nothing to set up.
 *
 * WHAT IS STORED. `League.settings.collegeProPair` on BOTH halves:
 * `{ role, otherLeagueId, linkedByUserId, linkedAt }`. It is AF-owned (lib/league/afOwnedLeagueSettings.ts),
 * so a re-import keeps it. `linkedByUserId` names whose `FranchiseLink` holds the pair's data (the
 * Fantrax snapshot ids live on its members), so a viewer's page is that link, described for them.
 *
 * WHO EACH VIEWER IS, in each half — never by guessing a person from a name across platforms:
 *  1. the team they claimed in that half (`LeagueTeam.claimedByUserId`);
 *  2. else the other half's claimed team, through the team map (`effectiveTeamMap`: the commissioner's
 *     saved choices, then the unambiguous automatic matches).
 * Inside one league a claimed team is tied to the platform's own team by NAME, which is safe because a
 * league's team names are its own and unique: a Fantrax `LeagueTeam.externalId` is the import's id, not
 * Fantrax's, so the name is the only key the two share.
 */

export { COLLEGE_PRO_PAIR_KEY, readLeaguePair, type LeaguePairRecord } from './pairRecord'

/**
 * May this user make a pair the league's? The head commissioner of the pro half, or the user who
 * imported (owns) both halves' League rows — which is who links an imported pair today.
 */
export async function canRecordLeaguePair(proLeagueId: string, collegeLeagueId: string, userId: string): Promise<boolean> {
  const owned = await prisma.league
    .count({ where: { id: { in: [proLeagueId, collegeLeagueId] }, userId } })
    .catch(() => 0)
  if (owned === 2) return true
  return canCommissionerAct(proLeagueId, userId, 'head').catch(() => false)
}

/** Write the pair onto both halves. Idempotent: an identical pair is not rewritten. */
export async function recordLeaguePair(args: {
  proLeagueId: string
  collegeLeagueId: string
  linkedByUserId: string
  now?: Date
}, transaction?: Pick<Prisma.TransactionClient, 'league'>): Promise<'recorded' | 'unchanged' | 'refused'> {
  if (args.proLeagueId === args.collegeLeagueId) return 'refused'
  if (!(await canRecordLeaguePair(args.proLeagueId, args.collegeLeagueId, args.linkedByUserId))) return 'refused'
  const save = async (tx: Pick<Prisma.TransactionClient, 'league'>): Promise<'recorded' | 'unchanged' | 'refused'> => {
    const rows = await tx.league.findMany({
      where: { id: { in: [args.proLeagueId, args.collegeLeagueId] } },
      select: { id: true, settings: true },
    })
    if (rows.length !== 2) return 'refused'

    const halves = rows.map((row) => {
      const role: LeaguePairRecord['role'] = row.id === args.proLeagueId ? 'pro' : 'college'
      const otherLeagueId = role === 'pro' ? args.collegeLeagueId : args.proLeagueId
      return { row, role, otherLeagueId, current: readLeaguePair(row.settings) }
    })
    if (halves.some(({ current, role, otherLeagueId }) =>
      current && (current.role !== role || current.otherLeagueId !== otherLeagueId),
    )) return 'refused'

    const existing = halves.find(({ current }) => current)?.current
    const linkedByUserId = existing?.linkedByUserId ?? args.linkedByUserId
    const linkedAt = existing?.linkedAt ?? (args.now ?? new Date()).toISOString()
    let changed = false
    for (const { row, role, otherLeagueId, current } of halves) {
      if (current?.linkedByUserId === linkedByUserId && current.linkedAt === linkedAt) continue
      const settings = row.settings && typeof row.settings === 'object' ? (row.settings as Record<string, unknown>) : {}
      await tx.league.update({
        where: { id: row.id },
        data: { settings: { ...settings, [COLLEGE_PRO_PAIR_KEY]: { role, otherLeagueId, linkedByUserId, linkedAt } } as never },
      })
      changed = true
    }
    return changed ? 'recorded' : 'unchanged'
  }
  return transaction ? save(transaction) : prisma.$transaction(save, { isolationLevel: 'Serializable' })
}

export type HalfRow = { id: string; platform: string | null; platformLeagueId: string | null; settings: unknown }

export type PairTeamRecord = { wins: number; losses: number; ties: number; pointsFor: number | null }
export type PairTeam = { key: string; name: string; ownerName: string | null; record: PairTeamRecord | null }
type PairTeams = { keyed: PairTeam[]; byLeagueTeamName: Map<string, string>; byExternalId: Map<string, string> }

export const COLLEGE_PRO_NATIVE_TEAM_KEYS = 'collegeProNativeTeamKeys'

export function pairTeamKey(teams: PairTeams, team: { externalId: string; teamName: string | null }): string | null {
  return teams.byExternalId.get(team.externalId) ??
    teams.byLeagueTeamName.get(normalizeFantraxTeamName(team.teamName ?? '')) ?? null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const recordOf = (w: unknown, l: unknown, t: unknown, pf: unknown): PairTeamRecord | null =>
  num(w) == null && num(l) == null ? null : { wins: num(w) ?? 0, losses: num(l) ?? 0, ties: num(t) ?? 0, pointsFor: num(pf) }

/**
 * A half's teams as the team map keys them — Sleeper roster ids, or Fantrax team ids from its
 * snapshot — with each team's record: a Sleeper team's from its `LeagueTeam` row, a Fantrax team's
 * from the snapshot's standings.
 */
export async function teamsOf(half: HalfRow, db: Pick<Prisma.TransactionClient, 'fantraxLeague' | 'leagueTeam'> = prisma): Promise<PairTeams> {
  const platform = String(half.platform ?? '').toLowerCase()
  const lower = normalizeFantraxTeamName
  if (platform === 'fantrax' && half.platformLeagueId) {
    const snap = await db.fantraxLeague.findUnique({ where: { id: half.platformLeagueId }, select: { standings: true } }).catch(() => null)
    const keyed = (Array.isArray(snap?.standings) ? (snap!.standings as Array<Record<string, unknown>>) : [])
      .filter((t) => typeof t.team === 'string' && typeof t.fantraxTeamId === 'string')
      .map((t) => ({
        key: t.fantraxTeamId as string,
        name: (t.team as string).trim(),
        ownerName: null,
        record: recordOf(t.wins, t.losses, t.ties, t.pointsFor),
      }))
    const byLeagueTeamName = new Map<string, string>()
    const duplicates = new Set<string>()
    for (const team of keyed) {
      const name = lower(team.name)
      if (byLeagueTeamName.has(name)) duplicates.add(name)
      else byLeagueTeamName.set(name, team.key)
    }
    for (const name of duplicates) byLeagueTeamName.delete(name)
    return { keyed, byLeagueTeamName, byExternalId: new Map(keyed.flatMap(({ key }) => [[key, key], ['fantrax-team:' + key, key]])) }
  }
  const teams = await db.leagueTeam.findMany({
    where: { leagueId: half.id, lifecycleState: { not: 'ARCHIVED' } },
    select: { externalId: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true, pointsFor: true },
  })
  // Native conversion changes externalId to the AF roster ID. Pair assignments and spreadsheet
  // rows keep the provider key so they survive a switch of either half.
  const settings = half.settings as Record<string, unknown> | null
  const aliases = new Map(Object.entries(readTeamMap(settings?.[COLLEGE_PRO_NATIVE_TEAM_KEYS])))
  const byExternalId = new Map(teams.map(({ externalId }) => [externalId, aliases.get(externalId) ?? externalId]))
  const keyed = teams.map((t) => ({
    key: byExternalId.get(t.externalId)!,
    name: (t.teamName ?? '').trim(),
    ownerName: t.ownerName ?? null,
    record: recordOf(t.wins, t.losses, t.ties, t.pointsFor),
  }))
  return { keyed, byExternalId, byLeagueTeamName: new Map() }
}

/**
 * The pair's team map, strongest evidence first:
 *  1. the commissioner's saved choices;
 *  2. the SAME AllFantasy user's claimed team in each half — one person, two teams, no names involved;
 *  3. unambiguous name matches (`confidentTeamMatches`).
 * A later source never takes a team an earlier one already placed.
 */
function pairTeamMap(
  pro: HalfRow,
  proTeams: PairTeams,
  collegeTeams: PairTeams,
  sameUser: Record<string, string>,
): { map: Record<string, string>; auto: string[] } {
  const sleeper: SleeperTeam[] = proTeams.keyed.map((t) => ({ rosterId: t.key, teamName: t.name || null, ownerName: t.ownerName }))
  const fantrax: FantraxTeam[] = collegeTeams.keyed.map((t) => ({ teamId: t.key, name: t.name }))
  const saved = readTeamMap((pro.settings as Record<string, unknown> | null)?.[COLLEGE_PRO_TEAM_MAP_KEY])
  const withClaims = effectiveTeamMap(saved, sameUser)
  const map = effectiveTeamMap(withClaims, confidentTeamMatches(sleeper, fantrax, withClaims))
  return { map, auto: Object.keys(map).filter((k) => !(k in saved)) }
}

/** Pro key -> college key for every AllFantasy user who claimed a team in both halves. */
function sameUserPairs(
  claims: ReadonlyArray<{ leagueId: string; teamName: string | null; externalId: string; claimedByUserId: string | null }>,
  keyOf: (claim: { leagueId: string; teamName: string | null; externalId: string }) => string | null,
  proId: string,
  collegeId: string,
): Record<string, string> {
  const byUser = new Map<string, { pro: Set<string>; college: Set<string> }>()
  for (const c of claims) {
    if (!c.claimedByUserId) continue
    const key = keyOf(c)
    if (!key) continue
    const entry = byUser.get(c.claimedByUserId) ?? { pro: new Set<string>(), college: new Set<string>() }
    if (c.leagueId === proId) entry.pro.add(key)
    if (c.leagueId === collegeId) entry.college.add(key)
    byUser.set(c.claimedByUserId, entry)
  }
  const out: Record<string, string> = {}
  const used = new Set<string>()
  for (const { pro, college } of byUser.values()) {
    if (pro.size !== 1 || college.size !== 1) continue
    const [proKey] = pro
    const [collegeKey] = college
    if (proKey in out || used.has(collegeKey)) continue
    out[proKey] = collegeKey
    used.add(collegeKey)
  }
  return out
}

export type PairContext = {
  pair: LeaguePairRecord
  pro: HalfRow
  college: HalfRow
  proTeams: PairTeam[]
  collegeTeams: PairTeam[]
  /** Pro team key -> college team key: saved choices, then unambiguous automatic matches. */
  map: Record<string, string>
  /** Pro team keys matched automatically rather than saved by the commissioner. */
  auto: string[]
  affiliations: CollegeAffiliations
  /** The viewer's team key in each half, or null when unknown. */
  proKey: string | null
  collegeKey: string | null
  /** Every AllFantasy user who claimed a team in either half, by that half's team key. */
  owners: Array<{ role: 'pro' | 'college'; key: string; userId: string }>
}

/**
 * Everything a one-league view needs about a league-wide pair, from the stored rows alone: both
 * halves, their teams and records, the team map, and which team in each half is the viewer's (their
 * claim, else the other half's claim through the map). Null when the league is in no recorded pair.
 */
export async function loadPairContext(leagueId: string, userId: string): Promise<PairContext | null> {
  const viewed = await prisma.league.findUnique({ where: { id: leagueId }, select: { id: true, platform: true, platformLeagueId: true, settings: true } })
  const pair = viewed ? readLeaguePair(viewed.settings) : null
  if (!viewed || !pair) return null
  const other = await prisma.league.findUnique({ where: { id: pair.otherLeagueId }, select: { id: true, platform: true, platformLeagueId: true, settings: true } })
  const reverse = other ? readLeaguePair(other.settings) : null
  if (!other || reverse?.otherLeagueId !== viewed.id || reverse.role === pair.role || reverse.linkedByUserId !== pair.linkedByUserId) return null
  const pro = pair.role === 'pro' ? viewed : other
  const college = pair.role === 'pro' ? other : viewed
  const [proTeams, collegeTeams, allClaims] = await Promise.all([
    teamsOf(pro),
    teamsOf(college),
    prisma.leagueTeam.findMany({
      where: { leagueId: { in: [pro.id, college.id] }, claimedByUserId: { not: null } },
      select: { leagueId: true, teamName: true, externalId: true, claimedByUserId: true },
    }),
  ])
  const keyOf = (claim: { leagueId: string; teamName: string | null; externalId: string }) =>
    pairTeamKey(claim.leagueId === pro.id ? proTeams : collegeTeams, claim)
  const { map, auto } = pairTeamMap(pro, proTeams, collegeTeams, sameUserPairs(allClaims, keyOf, pro.id, college.id))
  const affiliations = effectiveCollegeAffiliations({
    proKeys: new Set(proTeams.keyed.map((team) => team.key)),
    collegeKeys: new Set(collegeTeams.keyed.map((team) => team.key)),
    primary: map,
    saved: readCollegeAffiliations((pro.settings as Record<string, unknown> | null)?.[COLLEGE_PRO_AFFILIATIONS_KEY]),
  })
  const claimsFor = (half: HalfRow) => new Set(
    allClaims
      .filter((claim) => claim.leagueId === half.id && claim.claimedByUserId === userId)
      .map(keyOf)
      .filter((key): key is string => key != null),
  )
  const proClaims = claimsFor(pro)
  const collegeClaims = claimsFor(college)
  let proKey = proClaims.size === 1 ? [...proClaims][0] : null
  let collegeKey = collegeClaims.size === 1 ? [...collegeClaims][0] : null
  if (proKey && !collegeKey) {
    const mapped = map[proKey]
    const eligible = collegeTeams.keyed.filter(({ key }) =>
      affiliations[key] === proKey && (collegeClaims.size === 0 || collegeClaims.has(key)),
    )
    collegeKey = eligible.some(({ key }) => key === mapped) ? mapped : eligible.length === 1 ? eligible[0]!.key : null
  }
  if (collegeKey && !proKey) {
    const mapped = affiliations[collegeKey]
    if (mapped && (proClaims.size === 0 || proClaims.has(mapped))) proKey = mapped
  }
  const owners: PairContext['owners'] = []
  for (const claim of allClaims) {
    const key = claim.claimedByUserId ? keyOf(claim) : null
    if (key && claim.claimedByUserId) owners.push({ role: claim.leagueId === pro.id ? 'pro' : 'college', key, userId: claim.claimedByUserId })
  }
  return { pair, pro, college, proTeams: proTeams.keyed, collegeTeams: collegeTeams.keyed, map, auto, affiliations, proKey, collegeKey, owners }
}

/**
 * The pair as THIS viewer sees it: their own link if they made one, else the league's pair described
 * with their teams. Null when the league is in no pair the viewer can see.
 */
export function collegeTeamChoices(ctx: PairContext, userId: string) {
  const claims = new Set(ctx.owners.filter((owner) => owner.role === 'college' && owner.userId === userId).map(({ key }) => key))
  const manager = ctx.proKey && ctx.owners.some((owner) => owner.role === 'pro' && owner.userId === userId && owner.key === ctx.proKey)
  return ctx.collegeTeams.filter(({ key }) => claims.has(key) || (manager && ctx.affiliations[key] === ctx.proKey))
    .map(({ key, name }) => ({ key, name }))
}

export async function resolveCollegeProPair(
  leagueId: string,
  userId: string,
  opts: { includeOperationalSummary?: boolean; collegeTeamKey?: string } = {},
): Promise<PairedHalf | null> {
  const own = await resolvePairedHalf(leagueId, userId, opts).catch(() => null)
  if (own) {
    await healLeaguePair(own, userId).catch(() => undefined)
    if (!opts.collegeTeamKey && own.sides.every((side) => side.leagueId)) return own
  }
  const ctx = await loadPairContext(leagueId, userId)
  if (!ctx) return opts.collegeTeamKey ? null : own
  if (opts.collegeTeamKey && !collegeTeamChoices(ctx, userId).some(({ key }) => key === opts.collegeTeamKey)) return null
  if (!ctx.proKey && !ctx.collegeKey && !ctx.owners.some((owner) => owner.userId === userId)) return null

  const nameOf = (teams: PairTeam[], key: string | null) => (key ? teams.find((t) => t.key === key)?.name ?? null : null)
  const teamFor = (member: { role: string; platform: string }) => {
    const isPro = member.role === 'pro'
    const fantrax = String(member.platform ?? '').toLowerCase() === 'fantrax'
    const key = isPro ? ctx.proKey : opts.collegeTeamKey ?? ctx.collegeKey
    if (fantrax) return nameOf(isPro ? ctx.proTeams : ctx.collegeTeams, key)
    const settings = (isPro ? ctx.pro.settings : ctx.college.settings) as Record<string, unknown> | null
    const aliases = readTeamMap(settings?.[COLLEGE_PRO_NATIVE_TEAM_KEYS])
    return Object.entries(aliases).find(([, pairKey]) => pairKey === key)?.[0] ?? key
  }
  return resolvePairedHalf(leagueId, ctx.pair.linkedByUserId, {
    ...opts,
    viewer: {
      userId, teamFor,
      pairedLeagueIds: { pro: ctx.pro.id, college: ctx.college.id },
      fantraxTeamId: (member) => member.role === 'pro' ? ctx.proKey : opts.collegeTeamKey ?? ctx.collegeKey,
    },
  }).catch(() => null)
}

/**
 * A pair made before pairs were league-wide lives only on its owner's link. When that owner may make
 * it the league's, do so quietly, so existing pairs (Peach Bowl / Cream Bowl, Road To Glory) reach
 * every manager without anyone linking again.
 */
async function healLeaguePair(own: PairedHalf, userId: string): Promise<void> {
  const pro = own.sides.find((s) => s.role === 'pro')?.leagueId
  const college = own.sides.find((s) => s.role === 'college')?.leagueId
  if (!pro || !college) return
  const row = await prisma.league.findUnique({ where: { id: pro }, select: { settings: true } })
  const current = row ? readLeaguePair(row.settings) : null
  if (current) {
    if (current.otherLeagueId !== college) return
    const collegeRow = await prisma.league.findUnique({ where: { id: college }, select: { settings: true } })
    const reverse = collegeRow ? readLeaguePair(collegeRow.settings) : null
    if (reverse?.otherLeagueId === pro && reverse.linkedByUserId === current.linkedByUserId) return
  }
  await recordLeaguePair({ proLeagueId: pro, collegeLeagueId: college, linkedByUserId: userId })
}
