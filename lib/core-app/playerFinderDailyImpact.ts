import 'server-only'

import type { League } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { loadDailySportOutlook, type OutlookPlayerInput } from '@/lib/projections/dailySportOutlook'
import { loadFinderCollegeSoccerOutlook } from '@/lib/projections/finderCollegeSoccerOutlook'
import { getRedraftSportConfig } from '@/lib/redraft/sportConfig'
import { resolveClaimTarget } from '@/lib/shared-services/league-hub/replacementOptions'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import { declaredRollingInsightsIds } from '@/lib/player-identity/declaredRollingInsightsId'
import { importedSeats, readImportedRosterMetadata } from '@/lib/league-import/importedPlayerMetadata'
import { yahooRosterPlayerId } from '@/lib/league-import/yahoo/yahooRosterPlayerId'
import { leagueIdColumn, rosteredUnderUnknownId } from '@/lib/waivers/seasonRatePool'
import { identityForFinderPlayer, rosterIdForFinderPlayer } from './playerFinderIdentityBridge'
import { isFinderPeriodPilotLeague } from './playerFinderPeriodPilot'
import { normalizePosition } from './positionNormalization'
import { slotForStarterIndex, startingSlots } from './slotEligibility'
import { storedStarterSlotLabels } from './rosterSlots'
import { canStartIn } from './seatEligibility'
import { countedLineupReplacementIsLegal, importedLineupSwapIsLegal, nativeLineupSwapIsLegal } from './countedLineupSwap'
import { isDailyLineupScoringEnabled } from '@/lib/redraft/dailyLineups'
import { loadLeagueWeekContext, resolveFullLineupLockContext } from '@/lib/roster-lineup-engine/lineupLockService'
import type { LeagueImpact, ReplacementOption } from './playerImpact'
import type { LeagueSlot, RecommendedMove } from './playerFinder'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'

const DAILY_SPORTS = new Set(['NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'])
type Subject = { sport: string; source: string; externalId: string; sleeperId: string | null; name: string; position: string | null; team: string | null; status?: string | null }
type Athlete = { name: string; position: string | null; team: string | null; status: string | null }
type Identity = { id: string; canonicalName: string; position: string | null; rollingInsightsId: string | null; sleeperNbaId: string | null; fantraxId: string | null; cfbdId: string | null }

function ids(value: unknown): string[] {
  return Array.isArray(value) ? value.map((id) => String(id ?? '').trim()).filter(Boolean) : []
}

function rosterIds(data: unknown): string[] {
  const row = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {}
  return [...new Set([...ids(row.players), ...ids(row.starters), ...ids(row.reserve), ...ids(row.taxi)])]
}

function positions(value: string | null): string[] {
  return String(value ?? '').toUpperCase().split(/[\s/,]+/).filter(Boolean)
}

function mayFill(sport: string, slot: string, position: string | null): boolean {
  const config = getRedraftSportConfig(sport)
  const allowed = config.flexPositions[slot] ?? [slot]
  return positions(position).some((part) => allowed.includes(part))
}

function unavailable(status: string | null): boolean {
  return /^(out|doubtful|suspended|ir|injured reserve)/i.test(String(status ?? '').trim())
}

type NativeLeague = Pick<League, 'id' | 'settings' | 'season' | 'leagueVariant' | 'lockAllMoves' | 'lifecycleState'>

/**
 * Who cannot be moved in this AllFantasy lineup right now, from the lock its lineup screen and its save both use. Null
 * when it cannot be read: then nothing is recommended, because the save might refuse it.
 */
async function lineupLocks(league: NativeLeague, sport: string, roster: { id: string; playerData: unknown }): Promise<{ all: boolean; ids: ReadonlySet<string> } | null> {
  try {
    const { season, week } = await loadLeagueWeekContext(league.id, league.settings, league.season)
    const lock = await resolveFullLineupLockContext({ leagueId: league.id, rosterId: roster.id, sport,
      leagueVariant: league.leagueVariant, settings: league.settings, leagueWeek: week, editingWeek: week, season,
      playerData: roster.playerData, lockAllMoves: league.lockAllMoves, lifecycleState: league.lifecycleState })
    return { all: lock.locked, ids: new Set(lock.lockedPlayerIds) }
  } catch {
    return null
  }
}

function rosterKey(platform: string, identity: Identity, sport: string): string | null {
  if (isNativePlatform(platform)) return identity.rollingInsightsId
  if (platform === 'fantrax') return identity.fantraxId
  if (platform === 'sleeper') return identity.sleeperNbaId
  if (platform === 'yahoo') return yahooRosterPlayerId(sport, identity)
  return null
}

/** Score only verified roster identities against this league's stored period slate. */
export async function getFinderDailyImpact(
  subject: Subject,
  slots: readonly LeagueSlot[],
  userId: string,
  includeMoves: boolean,
): Promise<{ impact: LeagueImpact[]; moves: RecommendedMove[] }> {
  if (!DAILY_SPORTS.has(subject.sport)) return { impact: [], moves: [] }
  const held = slots.filter((slot) => slot.isYours).slice(0, 4)
  if (!held.length) return { impact: [], moves: [] }

  const leagueIds = held.map((slot) => slot.leagueId)
  const [leagues, teams, rosters, subjectIdentity] = await Promise.all([
    prisma.league.findMany({ where: { id: { in: leagueIds } },
      select: { id: true, sport: true, platform: true, platformLeagueId: true, season: true, settings: true,
        leagueType: true, leagueVariant: true, lockAllMoves: true, lifecycleState: true } }),
    prisma.leagueTeam.findMany({ where: { leagueId: { in: leagueIds }, claimedByUserId: userId },
      select: { leagueId: true, platformUserId: true, externalId: true } }),
    prisma.roster.findMany({ where: { leagueId: { in: leagueIds } },
      select: { id: true, leagueId: true, platformUserId: true, playerData: true } }),
    identityForFinderPlayer(subject),
  ])
  const impact: LeagueImpact[] = []
  const moves: RecommendedMove[] = []

  for (const slot of held) {
    const league = leagues.find((item) => item.id === slot.leagueId)
    if (!league || String(league.sport).toUpperCase() !== subject.sport) continue
    if (['NCAAF', 'NCAAB', 'SOCCER'].includes(subject.sport) && !isFinderPeriodPilotLeague(league.id)) continue
    const platform = String(league.platform ?? 'manual').toLowerCase()
    const subjectId = rosterIdForFinderPlayer(subject, platform, subjectIdentity)
    if (!subjectId) continue
    const claimed = teams.filter((team) => team.leagueId === league.id)
    const mine = rosters.find((roster) => roster.leagueId === league.id &&
      claimed.some((team) => [team.platformUserId, team.externalId, userId].includes(roster.platformUserId)))
    if (!mine) continue
    const data = (mine.playerData ?? {}) as Record<string, unknown>
    const starters = ids(data.starters)
    const ownIds = rosterIds(data)
    if (!ownIds.includes(subjectId)) continue
    const leagueRosters = rosters.filter((roster) => roster.leagueId === league.id).map((roster) => roster.playerData)
    const allIds = new Set(leagueRosters.flatMap(rosterIds))

    // A provider id is accepted only when exactly one identity row owns it.
    const identityRows = await prisma.playerIdentityMap.findMany({
      where: { sport: subject.sport, OR: [
        { rollingInsightsId: { in: [...ownIds, ...declaredRollingInsightsIds(ownIds).keys()] } }, { fantraxId: { in: ownIds } },
        ...(subject.sport === 'NBA' ? [{ sleeperNbaId: { in: ownIds } }] : []),
      ] },
      select: { id: true, canonicalName: true, position: true, rollingInsightsId: true, sleeperNbaId: true, fantraxId: true, cfbdId: true },
    })
    const identityByRosterId = new Map<string, Identity | null>()
    for (const identity of identityRows) {
      const key = rosterKey(platform, identity, subject.sport)
      if (key && ownIds.includes(key)) identityByRosterId.set(key, identityByRosterId.has(key) ? null : identity)
    }
    if (subject.sport === 'NCAAF' && ownIds.length > 0 &&
      [...identityByRosterId.values()].filter(Boolean).length / ownIds.length < 0.95) continue
    const riIds = identityRows.flatMap((identity) => identity.rollingInsightsId ? [identity.rollingInsightsId] : [])
    const athleteRows = await prisma.sportsPlayer.findMany({
      where: { sport: subject.sport, OR: [
        { source: 'rolling_insights', externalId: { in: [...new Set([...ownIds, ...riIds])] } },
        { source: 'thesportsdb', externalId: { in: ownIds } },
        ...(subject.sport === 'NBA' ? [{ source: 'sleeper', sleeperId: { in: ownIds } }] : []),
        ...(subject.sport === 'NCAAF' ? [{ source: 'cfbd', externalId: { in: identityRows.flatMap((identity) => identity.cfbdId ? [identity.cfbdId] : []) } }] : []),
      ] },
      select: { name: true, position: true, team: true, status: true, source: true, externalId: true, sleeperId: true },
    })
    const athleteById = new Map<string, Athlete>()
    for (const id of ownIds) {
      const identity = identityByRosterId.get(id)
      const athlete = athleteRows.find((row) => (platform === 'sleeper'
        ? row.source === 'sleeper' && row.sleeperId === id
        : platform === 'fantrax' || platform === 'yahoo'
          ? (row.source === 'rolling_insights' && row.externalId === identity?.rollingInsightsId) ||
            (subject.sport === 'NCAAF' && row.source === 'cfbd' && row.externalId === identity?.cfbdId)
          : row.externalId === id && (row.source === 'rolling_insights' || row.source === 'thesportsdb')))
      if (athlete) {
        athleteById.set(id, athlete)
        if (identity && (!playerNamesAgree(identity.canonicalName, athlete.name) ||
          (identity.position && athlete.position && normalizePosition(identity.position) !== normalizePosition(athlete.position)))) {
          identityByRosterId.set(id, null)
        }
      }
    }
    const verifiedSubject = athleteById.get(subjectId)
    athleteById.set(subjectId, { name: subject.name, position: subject.position,
      // College and soccer slate keys must come from the verified provider row, never an unrelated search hit.
      team: ['NCAAF', 'NCAAB', 'SOCCER'].includes(subject.sport) ? verifiedSubject?.team ?? null : subject.team,
      status: subject.status ?? verifiedSubject?.status ?? null })

    // A TSDB native roster cannot be fully crosswalked to RI ids. In that case
    // we cannot prove a candidate is unrostered, so do not offer a claim.
    const canCheckPool = !['NCAAB', 'SOCCER'].includes(subject.sport) &&
      ![...allIds].some((id) => id.startsWith('tsdb_'))
    const seasonRow = includeMoves && canCheckPool ? await prisma.aFProjectionSnapshot.findFirst({
      // The season calculated last, not the highest number: leftover "2027" rows rank October's hockey players (playerFinder.ts `loadFinderAfBaseline`).
      where: { sport: subject.sport, week: null }, orderBy: [{ computedAt: 'desc' }, { season: 'desc' }], select: { season: true },
    }) : null
    const topRows = includeMoves && seasonRow && subject.position ? await prisma.aFProjectionSnapshot.findMany({
      where: { sport: subject.sport, week: null, season: seasonRow.season, position: subject.position },
      orderBy: { afProjection: 'desc' }, take: 100, select: { playerId: true },
    }) : []
    const poolIdentities = topRows.length ? await prisma.playerIdentityMap.findMany({
      where: { sport: subject.sport, ...(subject.sport === 'NCAAF'
        ? { cfbdId: { in: topRows.map((item) => item.playerId) } }
        : { id: { in: topRows.map((item) => item.playerId) } }) },
      select: { id: true, canonicalName: true, position: true, rollingInsightsId: true, sleeperNbaId: true, fantraxId: true, cfbdId: true },
    }) : []
    const poolRows = poolIdentities.length ? await prisma.sportsPlayer.findMany({
      where: subject.sport === 'NCAAF' ? { sport: subject.sport, OR: [
        { source: 'rolling_insights', externalId: { in: poolIdentities.flatMap((identity) => identity.rollingInsightsId ? [identity.rollingInsightsId] : []) } },
        { source: 'cfbd', externalId: { in: poolIdentities.flatMap((identity) => identity.cfbdId ? [identity.cfbdId] : []) } },
      ] } : { sport: subject.sport, source: 'rolling_insights',
        externalId: { in: poolIdentities.flatMap((identity) => identity.rollingInsightsId ? [identity.rollingInsightsId] : []) } },
      select: { name: true, position: true, team: true, status: true, externalId: true },
    }) : []
    const poolKeyCounts = new Map<string, number>()
    for (const identity of poolIdentities) {
      const id = rosterKey(platform, identity, subject.sport)
      if (id) poolKeyCounts.set(id, (poolKeyCounts.get(id) ?? 0) + 1)
    }
    const heldByName = rosteredUnderUnknownId(leagueIdColumn(platform, subject.sport), leagueRosters)
    const pool = poolIdentities.flatMap((identity) => {
      const id = rosterKey(platform, identity, subject.sport)
      const athlete = poolRows.find((row) => row.externalId === identity.rollingInsightsId ||
        subject.sport === 'NCAAF' && row.externalId === identity.cfbdId)
      return id && poolKeyCounts.get(id) === 1 && athlete && !allIds.has(id) && !heldByName(athlete.name) && athlete.team &&
        playerNamesAgree(identity.canonicalName, athlete.name) &&
        (!identity.position || !athlete.position || normalizePosition(identity.position) === normalizePosition(athlete.position)) &&
        !unavailable(athlete.status)
        ? [{ id, identity, athlete }] : []
    })

    const outlookPlayers: OutlookPlayerInput[] = [
      ...ownIds.map((id) => {
        const identity = identityByRosterId.get(id)
        return { key: `roster:${id}`, lookupId: identity === null ? null : identity?.id ??
          (isNativePlatform(platform) && /^\d+$/.test(id) ? id : null), team: athleteById.get(id)?.team ?? null,
          injuryStatus: athleteById.get(id)?.status ?? null, position: athleteById.get(id)?.position ?? null }
      }),
      ...pool.map(({ id, identity, athlete }) => ({ key: `pool:${id}`, lookupId: identity.id,
        team: athlete.team, injuryStatus: athlete.status, position: athlete.position })),
    ]
    const loadOutlook = ['NCAAF', 'NCAAB', 'SOCCER'].includes(subject.sport)
      ? loadFinderCollegeSoccerOutlook : loadDailySportOutlook
    const native = isNativePlatform(platform)
    const locksRead = native ? lineupLocks(league, subject.sport, mine) : null
    const outlook = await loadOutlook(prisma, {
      league: { sport: subject.sport, season: league.season, settings: league.settings,
        platform, leagueType: league.leagueType, leagueVariant: league.leagueVariant },
      players: outlookPlayers,
      // AF Intelligence: a locked viewer's start-over comparison is priced without AF's learned factors.
      afIntelligence: (await resolveCoreDepth(userId, 'af_intelligence').catch(() => null))?.unlocked === true,
    }).catch(() => null)
    const locks = await locksRead
    // Nothing is known to be movable in an AllFantasy lineup whose lock we could not read.
    const isLocked = (id: string) => native && (!locks || locks.all || locks.ids.has(id))
    const subjectPoints = outlook?.byKey.get(`roster:${subjectId}`)?.projectedPoints ?? null
    const sidelined = unavailable(athleteById.get(subjectId)?.status ?? null)
    const starterIndex = starters.indexOf(subjectId)
    const lineupSlots = startingSlots(league.settings)
    /* Yahoo stores the seat of each starter, and every seat each of its players may fill. */
    const yahooSeats = platform === 'yahoo' ? storedStarterSlotLabels(data.starter_slot_by_id, starters) : null
    const yahooPlayers = platform === 'yahoo' ? readImportedRosterMetadata(data, 'yahoo') : null
    const fantraxPlayers = platform === 'fantrax' ? readImportedRosterMetadata(data, 'fantrax') : null
    const seatAt = (index: number) => slotForStarterIndex(lineupSlots, starters.length, index) ?? yahooSeats?.[index] ?? null
    const fits = (seat: string, position: string | null, id?: string) => yahooPlayers
      ? canStartIn(seat, { position, eligibleSlots: id ? importedSeats(yahooPlayers[id]) : null }, subject.sport)
      : mayFill(subject.sport, seat, position)
    const exactSlot = starterIndex >= 0 ? seatAt(starterIndex) : null
    const starterPositions = starters.map((id) => athleteById.get(id)?.position ?? null)
    const seatPlayer = (position: string | null, id?: string) => {
      const listed = yahooPlayers ?? fantraxPlayers
      return { position, eligibleSlots: id && listed ? importedSeats(listed[id]) : null }
    }
    /* No exact seat is known, so ask whether the whole lineup stays legal. Null: that cannot be told. */
    const swapIsLegal = (index: number, candidatePosition: string | null, id?: string): boolean | null => {
      if (native) return nativeLineupSwapIsLegal({ sport: subject.sport, settings: league.settings, starterPositions, replacedIndex: index, candidatePosition })
      if (subject.sport !== 'NCAAF') return importedLineupSwapIsLegal({ sport: subject.sport, settings: league.settings,
        starters: starters.map((starter, i) => seatPlayer(starterPositions[i], starter)), replacedIndex: index, candidate: seatPlayer(candidatePosition, id) })
      return platform === 'fantrax' && countedLineupReplacementIsLegal({ sport: subject.sport, settings: league.settings,
        starterPositions, replacedIndex: index, candidatePosition }) || null
    }
    const startOver: LeagueImpact['startOver'] = starterIndex >= 0 || subjectPoints == null || sidelined || isLocked(subjectId) ? null
      : starters.reduce<LeagueImpact['startOver']>((weakest, id, index) => {
          const athlete = athleteById.get(id)
          const seat = seatAt(index)
          const points = outlook?.byKey.get(`roster:${id}`)?.projectedPoints ?? null
          if (!athlete || isLocked(id) || !(seat ? fits(seat, subject.position, subjectId) :
            swapIsLegal(index, subject.position, subjectId)) || points == null) return weakest
          return weakest && weakest.afPoints <= points ? weakest : {
            playerId: id, name: athlete.name, position: athlete.position, team: athlete.team,
            slot: seat, afPoints: points, delta: Math.round((subjectPoints - points) * 100) / 100,
          }
        }, null)
    const benchIds = ownIds.filter((id) => id !== subjectId && !starters.includes(id))
    /* One man on the bench we could not judge (no name, no number, no way to tell if he fits) and "nobody can come in" is not known. */
    let unread = false
    const replacements: ReplacementOption[] = starterIndex >= 0 && !isLocked(subjectId) ? benchIds.flatMap((id) => {
      const athlete = athleteById.get(id)
      const points = outlook?.byKey.get(`roster:${id}`)?.projectedPoints ?? null
      const eligible = exactSlot ? fits(exactSlot, athlete?.position ?? null, id) :
        swapIsLegal(starterIndex, athlete?.position ?? null, id)
      // Out, or locked where he is: judged, and he cannot come in.
      if (athlete && (unavailable(athlete.status) || isLocked(id))) return []
      if (!athlete || eligible === null || eligible && points == null) unread = true
      if (!athlete || !eligible || points == null) return []
      return [{ playerId: id, name: athlete.name, position: athlete.position, team: athlete.team,
        afPoints: points, delta: subjectPoints == null ? null : Math.round((points - subjectPoints) * 100) / 100,
        injuryStatus: athlete.status, from: ids(data.reserve).includes(id) ? 'IR' : ids(data.taxi).includes(id) ? 'TAXI' : 'BENCH' }]
    }) : []
    replacements.sort((a, b) => (b.afPoints ?? -Infinity) - (a.afPoints ?? -Infinity))
    const idle = !sidelined && outlook?.byKey.get(`roster:${subjectId}`)?.periodGames === 0
      ? outlook.period?.kind === 'day' ? 'day' as const : 'week' as const : null
    // Every man on the bench was judged, so an empty list is an answer: nobody can come in.
    const benchRead = starterIndex >= 0 && !unread && (!native || locks !== null)
    impact.push({ leagueId: league.id, leagueName: slot.leagueName, platform,
      sport: String(league.sport), platformLeagueId: league.platformLeagueId, season: league.season, teamExternalId: slot.teamExternalId,
      slot: slot.slot, exactSlot, slotConfirmed: Boolean(exactSlot) || starterIndex < 0 || replacements.length > 0 || benchRead,
      isStarting: starterIndex >= 0,
      afPoints: subjectPoints == null
        ? { available: false, reason: outlook?.reason === 'category_league'
          ? 'category leagues have no points projection' : 'no league-scored period outlook is available for this player' }
        : { available: true, data: { points: subjectPoints, matchedKeys: null, scoredKeys: null } },
      replacements: replacements.length || benchRead
        ? { available: true, data: replacements.slice(0, 5) }
        : { available: false, reason: exactSlot || native ? 'no eligible, period-priced bench replacement is available' : 'the exact lineup slot is unavailable' },
      startOver,
      idle,
      locked: !locks ? null : locks.all ? 'league' : !locks.ids.has(subjectId) ? null
        : isDailyLineupScoringEnabled(league.settings, subject.sport) ? 'day' : 'week',
    })

    /*
     * No pickup is suggested over a man who is only off today: one day's points would say to drop a star. Nor in an
     * AllFantasy league, where nobody here has checked whether the free agent's own game has started.
     */
    if (includeMoves && subjectPoints != null && idle !== 'day' && (exactSlot || !native)) {
      const freeAgents = pool.flatMap(({ id, athlete }) => {
        if (!(exactSlot ? fits(exactSlot, athlete.position) :
          starterIndex >= 0 && swapIsLegal(starterIndex, athlete.position))) return []
        const points = outlook?.byKey.get(`pool:${id}`)?.projectedPoints ?? null
        return points == null ? [] : [{ playerId: id, name: athlete.name, position: athlete.position,
          team: athlete.team, projectedPoints: points, delta: Math.round((points - subjectPoints) * 100) / 100 }]
      }).sort((a, b) => b.projectedPoints - a.projectedPoints).slice(0, 3)
      if (freeAgents.length) moves.push({ leagueId: league.id, leagueName: slot.leagueName, platform,
        projectionWeek: outlook?.period?.week ?? null, affectedProjection: subjectPoints,
        freeAgents, claimTarget: resolveClaimTarget({ id: league.id, platform, platformLeagueId: league.platformLeagueId }),
        scoringBasis: 'league', periodLabel: outlook?.period?.kind === 'day' ? 'today' :
          outlook?.period?.kind === 'fixture' ? `gameweek ${outlook.period.week}` :
          outlook?.period?.week != null ? `week ${outlook.period.week}` : null })
    }
  }
  impact.sort((a, b) => Number(b.isStarting) - Number(a.isStarting))
  return { impact, moves }
}
