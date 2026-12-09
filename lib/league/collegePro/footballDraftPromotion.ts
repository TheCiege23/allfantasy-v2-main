import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { rewriteRosterPlayerIds, rosterPlayerIds } from '@/lib/league-runtime/rosterPlayerIdRewrite'
import { addPlayerToRosterData, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'
import { loadPairContext, readLeaguePair, teamsOf } from './leaguePair'
import { COLLEGE_PRO_AFFILIATIONS_KEY, readCollegeAffiliations } from './affiliations'
import { FOOTBALL_DRAFT_DECLARATIONS, readFootballDraftDeclarations } from './footballDraftDeclarations'
import { parseStoredDraftPicks } from './pipeline'
import { NFL_DRAFT_DECLARATIONS_CACHE, nflDraftDeclarationTrackerUrl } from '@/lib/devy/nflDraftDeclarationTracker'

type Action = { type: 'declared' | 'undrafted'; athleteId: string; year: number } | { type: 'sync' }
type Result = { ok: true; promoted: number; linked: number; declared: number; pending: string[] } | { ok: false; error: string }
const failure = (error: string): Result => ({ ok: false, error })

export async function searchFootballDraftRoster(proId: string, query: string) {
  const pro = await prisma.league.findUnique({ where: { id: proId }, select: { sport: true, platform: true, settings: true } })
  const pair = readLeaguePair(pro?.settings)
  if (!pro || String(pro.sport) !== 'NFL' || !isNativePlatform(pro.platform) || pair?.role !== 'pro') return []
  const college = await prisma.league.findUnique({
    where: { id: pair.otherLeagueId },
    select: { sport: true, platform: true, settings: true, rosters: { select: { playerData: true } } },
  })
  const reverse = readLeaguePair(college?.settings)
  if (!college || String(college.sport) !== 'NCAAF' || !isNativePlatform(college.platform) ||
    reverse?.role !== 'college' || reverse.otherLeagueId !== proId || reverse.linkedByUserId !== pair.linkedByUserId) return []
  const declarations = readFootballDraftDeclarations(college.settings)
  const ids = [...new Set(college.rosters.flatMap((roster) => [...rosterPlayerIds(roster.playerData)]))]
  const players = await prisma.devyPlayer.findMany({
    where: { sport: 'NCAAF', cfbdId: { in: ids }, name: { contains: query, mode: 'insensitive' } },
    select: { cfbdId: true, name: true, school: true },
    orderBy: { name: 'asc' },
    distinct: ['cfbdId'],
    take: 20,
  })
  return players.flatMap(({ cfbdId, name, school }) => cfbdId
    ? [{ athleteId: cfbdId, name, school, declaration: declarations[cfbdId] ?? null }] : [])
}

/** Current fantasy ownership, using the paired franchise keys, is resolved at the time of the move. */
export async function updateFootballDraftPromotions(proId: string, actorId: string, action: Action): Promise<Result> {
  const pair = await loadPairContext(proId, actorId)
  if (!pair || pair.pro.id !== proId) return failure('Link the NFL and College Football leagues first.')
  return prisma.$transaction(async (tx): Promise<Result> => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id IN (${proId}, ${pair.college.id}) ORDER BY id FOR UPDATE`
    const leagues = await tx.league.findMany({
      where: { id: { in: [proId, pair.college.id] } },
      select: { id: true, sport: true, platform: true, platformLeagueId: true, settings: true },
    })
    const pro = leagues.find((league) => league.id === proId)
    const college = leagues.find((league) => league.id === pair.college.id)
    const link = readLeaguePair(pro?.settings)
    const reverse = readLeaguePair(college?.settings)
    if (!pro || !college || String(pro.sport) !== 'NFL' || String(college.sport) !== 'NCAAF' ||
      !isNativePlatform(pro.platform) || !isNativePlatform(college.platform) ||
      link?.role !== 'pro' || link.otherLeagueId !== college.id || reverse?.role !== 'college' ||
      reverse.otherLeagueId !== pro.id || reverse.linkedByUserId !== link.linkedByUserId) {
      return failure('NFL draft moves require both linked leagues to be hosted on AllFantasy.')
    }

    const declarations = readFootballDraftDeclarations(college.settings)
    const year = new Date().getUTCFullYear()
    const years = action.type === 'sync'
      ? [...new Set([year - 1, year, ...Object.values(declarations).filter((row) => row.status !== 'promoted').map((row) => row.year)])]
      : [action.year]
    const [proTeams, collegeTeams, rosters, claims, stored] = await Promise.all([
      teamsOf(pro, tx),
      teamsOf(college, tx),
      tx.roster.findMany({
        where: { leagueId: { in: [pro.id, college.id] } },
        select: { id: true, leagueId: true, updatedAt: true, playerData: true },
      }),
      tx.leagueTeam.findMany({
        where: { leagueId: { in: [pro.id, college.id] }, lifecycleState: { not: 'ARCHIVED' }, claimedByUserId: { not: null } },
        select: { leagueId: true, externalId: true, claimedByUserId: true },
      }),
      tx.sportsDataCache.findMany({
        where: { cacheKey: { in: [
          ...years.map((value) => `cfbd:draft-picks:v1:${value}`),
          ...[year, year + 1].map((value) => NFL_DRAFT_DECLARATIONS_CACHE + value),
        ] } },
        select: { data: true },
      }),
    ])
    const byYear = new Map(stored.flatMap(({ data }) => {
      const row = parseStoredDraftPicks(data)
      return row ? [[row.year, row] as const] : []
    }))
    const proRows = rosters.filter((row) => row.leagueId === pro.id)
    const collegeOwners = new Map<string, typeof rosters>()
    const proOwners = new Map<string, typeof rosters>()
    for (const row of rosters) {
      const owners = row.leagueId === college.id ? collegeOwners : proOwners
      for (const id of rosterPlayerIds(row.playerData)) {
        const holders = owners.get(id) ?? []
        holders.push(row)
        owners.set(id, holders)
      }
    }
    let declared = 0
    if (action.type === 'sync') for (const { data } of stored) {
      const tracker = data as { year?: number; source?: string; entries?: Array<{ athleteId: string; name: string; position: string }> } | null
      if (!tracker?.year || tracker.source !== nflDraftDeclarationTrackerUrl(tracker.year) || !Array.isArray(tracker.entries)) continue
      for (const entry of tracker.entries) {
        if (collegeOwners.get(entry.athleteId)?.length !== 1 || (declarations[entry.athleteId]?.year ?? 0) >= tracker.year) continue
        declarations[entry.athleteId] = { year: tracker.year, name: entry.name, position: entry.position, status: 'declared', source: tracker.source }
        declared++
      }
    }
    const proByKey = new Map<string, typeof proRows>()
    for (const row of proRows) {
      const key = proTeams.byExternalId.get(row.id)
      if (!key) continue
      const teams = proByKey.get(key) ?? []
      teams.push(row)
      proByKey.set(key, teams)
    }
    // A saved affiliation (including an explicit unassignment) takes precedence over a
    // manager with exactly one claimed NFL team. Names never route a roster mutation.
    const affiliations = readCollegeAffiliations((pro.settings as Record<string, unknown> | null)?.[COLLEGE_PRO_AFFILIATIONS_KEY])
    const collegeManager = new Map<string, string>()
    const proByManager = new Map<string, Set<string>>()
    for (const { leagueId, externalId, claimedByUserId } of claims) {
      if (!claimedByUserId) continue
      if (leagueId === college.id) collegeManager.set(externalId, claimedByUserId)
      else {
        const key = proTeams.byExternalId.get(externalId)
        if (!key) continue
        const keys = proByManager.get(claimedByUserId) ?? new Set<string>()
        keys.add(key)
        proByManager.set(claimedByUserId, keys)
      }
    }
    const picks = new Map([...byYear.values()].sort((a, b) => a.year - b.year).flatMap((row) =>
      row.picks.map((pick) => [pick.collegeAthleteId, { ...pick, year: row.year }] as const),
    ))

    const requested = action.type === 'sync' ? [] : [action.athleteId]
    if (requested.length && collegeOwners.get(requested[0]!)?.length !== 1) {
      return failure('The CFBD athlete ID must identify a player on exactly one current College roster.')
    }
    const prospects = await tx.devyPlayer.findMany({
      where: { cfbdId: { in: [...new Set([...requested, ...picks.keys(), ...Object.keys(declarations)])] }, sport: 'NCAAF' },
      select: { id: true, cfbdId: true, name: true, position: true, sleeperId: true },
    })
    const matches = new Map<string, typeof prospects>()
    for (const prospect of prospects) {
      if (!prospect.cfbdId) continue
      const rows = matches.get(prospect.cfbdId) ?? []
      rows.push(prospect)
      matches.set(prospect.cfbdId, rows)
    }

    if (action.type !== 'sync') {
      const prior = declarations[action.athleteId]
      const identity = matches.get(action.athleteId)?.[0]
      const pick = picks.get(action.athleteId)
      if (!identity || !identity.position) return failure('The College athlete identity has not been verified.')
      if (action.type === 'undrafted') {
        const draft = byYear.get(action.year)
        if (!draft?.picks.length || pick || prior?.year !== action.year || !['declared', 'undrafted'].includes(prior.status)) {
          return failure('Undrafted status requires a recorded declaration and the results of that NFL Draft.')
        }
      }
      declarations[action.athleteId] = { year: action.year, name: identity.name, position: identity.position, status: action.type, updatedBy: actorId, updatedAt: new Date().toISOString() }
    }

    let promoted = 0
    let linked = 0
    const pending: string[] = []
    const candidates = action.type === 'sync'
      ? [...new Set([...picks.keys(), ...Object.keys(declarations).filter((id) => declarations[id]?.status === 'undrafted')])]
      : action.type === 'undrafted' ? [action.athleteId] : []
    const changed = new Map<string, (typeof rosters)[number]>()
    if (action.type === 'sync') {
      for (const [athleteId, declaration] of Object.entries(declarations)) {
        const priorId = declaration.proPlayerId
        if (declaration.status !== 'promoted' || !priorId?.startsWith('cfbd-udfa:')) continue
        const priorOwners = proOwners.get(priorId) ?? []
        if (priorOwners.length === 0) continue
        const nflIds = new Set(matches.get(athleteId)?.flatMap(({ sleeperId }) => sleeperId ? [sleeperId] : []))
        if (nflIds.size === 0) continue
        const [currentId] = nflIds
        const owner = priorOwners[0]!
        if (!currentId || nflIds.size !== 1 || priorOwners.length !== 1 ||
          proOwners.get(currentId)?.some((roster) => roster.id !== owner.id)) {
          pending.push(declaration.name)
          continue
        }
        owner.playerData = (proOwners.has(currentId)
          ? withoutCollegePlayer(owner.playerData, priorId)
          : rewriteRosterPlayerIds(owner.playerData, new Map([[priorId, currentId]]))) as Prisma.JsonValue
        changed.set(owner.id, owner)
        proOwners.delete(priorId)
        proOwners.set(currentId, [owner])
        await applyRedraftRosterMoves(tx, {
          leagueId: pro.id, acquisitionType: 'college_promotion',
          moves: [
            { playerId: priorId, fromRosterId: owner.id, toRosterId: null },
            { playerId: currentId, fromRosterId: null, toRosterId: owner.id },
          ],
          playerDataByRoster: new Map([[owner.id, owner.playerData]]),
        })
        await tx.devyRights.updateMany({
          where: { leagueId: college.id, promotedProPlayerId: priorId },
          data: { promotedProPlayerId: currentId },
        })
        declaration.proPlayerId = currentId
        linked++
      }
    }
    for (const athleteId of candidates) {
      const owners = collegeOwners.get(athleteId)
      if (!owners?.length || declarations[athleteId]?.status === 'promoted') continue
      const collegeRoster = owners.length === 1 ? owners[0] : null
      const collegeKey = collegeRoster ? collegeTeams.byExternalId.get(collegeRoster.id) : null
      const claimed = collegeRoster ? proByManager.get(collegeManager.get(collegeRoster.id) ?? '') : null
      const mappedPro = collegeKey && Object.hasOwn(affiliations, collegeKey)
        ? affiliations[collegeKey] : claimed?.size === 1 ? [...claimed][0] : null
      const destinations = mappedPro ? proByKey.get(mappedPro) : null
      const destination = destinations?.length === 1 ? destinations[0] : null
      const pick = picks.get(athleteId)
      const declaration = declarations[athleteId]
      const identities = matches.get(athleteId) ?? []
      const nflIds = new Set(identities.map((row) => row.sleeperId).filter((id): id is string => Boolean(id)))
      const name = pick?.name || declaration?.name || athleteId
      const position = pick?.position || declaration?.position
      const proPlayerId = nflIds.size === 1 ? [...nflIds][0] : !pick && nflIds.size === 0 ? `cfbd-udfa:${athleteId}` : null
      if (!collegeRoster || !destination || !proPlayerId || !position ||
        proOwners.get(proPlayerId)?.some((owner) => owner.id !== destination.id)) {
        pending.push(name)
        continue
      }
      if (!pick && proPlayerId.startsWith('cfbd-udfa:')) {
        const source = 'college_pro_undrafted'
        await tx.sportsPlayer.upsert({
          where: { id: proPlayerId },
          create: { id: proPlayerId, externalId: proPlayerId, name, position, sport: 'NFL', team: null, source, expiresAt: new Date('9999-12-31T00:00:00Z') },
          update: {},
        })
      }
      collegeRoster.playerData = withoutCollegePlayer(collegeRoster.playerData, athleteId)
      destination.playerData = addPlayerToRosterData(destination.playerData, proPlayerId) as Prisma.JsonValue
      changed.set(collegeRoster.id, collegeRoster)
      changed.set(destination.id, destination)
      proOwners.set(proPlayerId, [destination])
      await applyRedraftRosterMoves(tx, {
        leagueId: college.id, acquisitionType: 'college_promotion',
        moves: [{ playerId: athleteId, fromRosterId: collegeRoster.id, toRosterId: null }],
      })
      await applyRedraftRosterMoves(tx, {
        leagueId: pro.id, acquisitionType: 'college_promotion',
        moves: [{ playerId: proPlayerId, fromRosterId: null, toRosterId: destination.id }],
        playerDataByRoster: new Map([[destination.id, destination.playerData]]),
      })
      const promotedAt = new Date()
      const rightsIds = identities.map(({ id }) => id)
      if (rightsIds.length) await tx.devyRights.updateMany({
        where: { leagueId: college.id, rosterId: collegeRoster.id, devyPlayerId: { in: rightsIds }, state: { notIn: ['PROMOTED_TO_PRO', 'RIGHTS_EXPIRED'] } },
        data: { state: 'PROMOTED_TO_PRO', promotedAt, promotedProPlayerId: proPlayerId },
      })
      declarations[athleteId] = {
        year: pick?.year ?? declaration!.year, name, position, status: 'promoted',
        collegeRosterId: collegeRoster.id, proPlayerId, updatedBy: actorId, updatedAt: promotedAt.toISOString(),
      }
      promoted++
    }
    // Protect concurrent lineup edits and trades. Any conflicting write rolls back both halves.
    for (const row of changed.values()) {
      const result = await tx.roster.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: { playerData: row.playerData as Prisma.InputJsonValue },
      })
      if (!result.count) throw new Error('A roster changed during the NFL draft move. Retry against its current roster.')
    }
    if (action.type !== 'sync' || promoted || linked || declared) await tx.league.update({
      where: { id: college.id },
      data: { settings: { ...(college.settings as Record<string, unknown> | null), [FOOTBALL_DRAFT_DECLARATIONS]: declarations } as Prisma.InputJsonValue },
    })
    return { ok: true, promoted, linked, declared, pending }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 })
}

/** Scheduled alongside the NFL draft classification and available to commissioners for retries. */
export async function syncNativeFootballDraftPromotions(shouldStop: () => boolean) {
  const leagues = await prisma.league.findMany({
    where: {
      sport: 'NFL',
      settings: { path: ['collegeProPair', 'role'], equals: 'pro' },
    },
    select: { id: true, platform: true, settings: true },
    orderBy: { id: 'asc' },
  })
  let promoted = 0
  let pending = 0
  let linked = 0
  let declared = 0
  let failed = 0
  let deferred = 0
  const candidates = leagues.filter((league) => isNativePlatform(league.platform))
  for (const [index, league] of candidates.entries()) {
    if (shouldStop()) {
      deferred = candidates.length - index
      break
    }
    const pair = readLeaguePair(league.settings)
    if (!pair) continue
    try {
      const result = await updateFootballDraftPromotions(league.id, pair.linkedByUserId, { type: 'sync' })
      if (result.ok) {
        promoted += result.promoted
        linked += result.linked
        declared += result.declared
        pending += result.pending.length
      }
    } catch (error) {
      failed++
      console.error('[college-pro] NFL draft promotion failed for league', league.id, error)
    }
  }
  return { promoted, linked, declared, pending, failed, deferred }
}

/** Keep the legacy reserves and starter slot assignment in sync with the native lineup. */
function withoutCollegePlayer(data: Prisma.JsonValue, id: string): Prisma.JsonValue {
  const removed = removePlayerFromRosterData(data, id)
  if (!removed || typeof removed !== 'object' || Array.isArray(removed)) return removed as Prisma.JsonValue
  const row = removed as Record<string, unknown>
  const matches = (value: unknown) => typeof value === 'object' && value
    ? String((value as Record<string, unknown>).id ?? (value as Record<string, unknown>).player_id ?? (value as Record<string, unknown>).playerId) === id
    : String(value) === id
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.starters)) {
    row.starters = data.starters.map((entry) => matches(entry) ? '0' : entry)
  }
  for (const key of ['reserve', 'taxi', 'devy', 'bench', 'ir']) {
    if (Array.isArray(row[key])) row[key] = row[key].filter((entry) => !matches(entry))
  }
  if (row.lineup_sections && typeof row.lineup_sections === 'object') {
    row.lineup_sections = Object.fromEntries(Object.entries(row.lineup_sections).map(([key, value]) =>
      [key, Array.isArray(value) ? value.filter((entry) => !matches(entry)) : value],
    ))
  }
  for (const key of ['starter_slot_by_id', 'player_metadata']) {
    if (row[key] && typeof row[key] === 'object') {
      row[key] = Object.fromEntries(Object.entries(row[key]).filter(([playerId]) => playerId !== id))
    }
  }
  return row as Prisma.JsonValue
}
