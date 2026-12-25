import 'server-only'

import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { takeoverItems, takeoverItemLabel, validateTakeoverTeamIds, type TakeoverInput } from './importedTakeoverInput'
import { settingsObject } from '@/lib/league/competitionStatus'
import { canMoveToAllFantasy, cannotMoveMessage } from '@/lib/league/platformMovePolicy'
import { readNativeSwitchAccess } from '@/lib/league/nativeSwitchAccess'
import { convertImportedLeagueInPlace, NativeConversionRefusal } from '@/lib/league/convertImportedLeagueInPlace'
import { matchImportedRoster, readImportedSource, ImportedLeagueCarryoverError } from '@/lib/league-creation/canonical/importedIdentityPlan'
import { importedZombieFinalWeek } from './zombieSeasonSchedule'
import { trustedZombieWeekStart } from './zombieWeekGameStart'

type Db = Prisma.TransactionClient
const matchTypes = ['regular', 'bye']
const settled = new Set(['complete', 'completed', 'final'])

async function readConvertedLeague(db: Db, leagueId: string) {
  return db.league.findUnique({ where: { id: leagueId }, select: {
    season: true, sport: true, platform: true, settings: true, userId: true, lockAllMoves: true,
    zombieLeague: { select: { id: true, status: true, season: true, hordeTakeoverWeek: true } },
    nativeConversion: { select: { id: true, status: true, fromSeason: true } },
  } })
}

async function readSeats(db: Db, leagueId: string, season: number) {
  const redraft = await db.redraftSeason.findUnique({ where: { leagueId_season: { leagueId, season } },
    select: { id: true, status: true, playoffStartWeek: true, totalWeeks: true, rosters: {
      select: { id: true, ownerId: true, managerUserId: true, teamName: true, ownerName: true },
    } } })
  if (!redraft) return null
  const rosters = await db.roster.findMany({ where: { leagueId, redraftRosterId: { in: redraft.rosters.map(row => row.id) } },
    select: { id: true, redraftRosterId: true, platformUserId: true, managerUserId: true } })
  const ownerIds = [...new Set(redraft.rosters.map(seat => seat.managerUserId ?? seat.ownerId))]
  const owners = new Set((await db.appUser.findMany({ where: { id: { in: ownerIds } }, select: { id: true } })).map(row => row.id))
  const teams = redraft.rosters.flatMap(seat => {
    const matching = rosters.filter(roster => roster.redraftRosterId === seat.id)
    if (matching.length !== 1) return []
    const userId = seat.managerUserId ?? seat.ownerId
    const roster = matching[0]!
    if ((roster.managerUserId ?? roster.platformUserId) !== userId || !owners.has(userId)) return []
    return [{ rosterId: roster.id, redraftRosterId: seat.id, userId, name: seat.teamName || seat.ownerName || 'Team' }]
  })
  return { redraft, teams, allClaimed: teams.length === redraft.rosters.length && teams.length === ownerIds.length }
}

export async function readImportedTakeover(leagueId: string, userId: string) {
  const league = await readConvertedLeague(prisma, leagueId)
  if (!league || league.userId !== userId || league.zombieLeague?.status !== 'external') return null
  const converted = isNativePlatform(league.platform) && league.nativeConversion?.status === 'applied'
    && league.nativeConversion.fromSeason === league.season
  const week = settingsObject(settingsObject(league.settings).externalOutbreakSnapshot).week
  if (!converted) {
    const { teams, rosters } = await readImportedSource(prisma, leagueId)
    const claimed = teams.flatMap(team => team.claimedByUserId ? [team.claimedByUserId] : [])
    let mapped: Array<{ rosterId: string; name: string }> = []
    let blocker: string | null = null
    const access = await readNativeSwitchAccess(leagueId, userId, 'switch')
    if (!canMoveToAllFantasy(league.platform)) blocker = cannotMoveMessage(league.platform)
    else if (access.kind === 'refused') blocker = access.error
    else if (league.zombieLeague.hordeTakeoverWeek != null) blocker = 'The Horde already took over this league.'
    else if (teams.length < 2 || new Set(claimed).size !== teams.length) blocker = 'Every imported team needs a distinct claimed AllFantasy manager.'
    else {
      try {
        mapped = teams.map(team => ({ rosterId: matchImportedRoster(team, rosters).id, name: team.teamName || 'Team' }))
        if (new Set(mapped.map(team => team.rosterId)).size !== teams.length) blocker = 'Refresh the import to match each team to its roster.'
      } catch (error) {
        if (!(error instanceof ImportedLeagueCarryoverError)) throw error
        blocker = error.message
      }
    }
    return { converted, teams: mapped, lastSettledWeek: typeof week === 'number' ? week : null, blocker,
      /** The platform's name when the import stored no commissioner, so the form must ask. */
      confirmCommissionerOn: access.kind === 'confirm' ? access.platformLabel : null }
  }
  const seats = await readSeats(prisma, leagueId, league.season)
  const blocker = league.zombieLeague.hordeTakeoverWeek != null ? 'The Horde already took over this league.'
    : !seats?.allClaimed || seats.teams.length < 2 ? 'Every season roster must be linked to a distinct claimed AllFantasy manager.' : null
  return { converted: true, blocker, confirmCommissionerOn: null, lastSettledWeek: typeof week === 'number' ? week : null,
    teams: seats?.teams.map(({ rosterId, name }) => ({ rosterId, name })) ?? [] }
}

export async function takeOverImportedZombieLeague(leagueId: string, userId: string, input: TakeoverInput) {
  const league = await readConvertedLeague(prisma, leagueId)
  if (!league || league.userId !== userId || league.season !== input.season || league.zombieLeague?.status !== 'external') {
    throw new NativeConversionRefusal('This league is not waiting for an imported outbreak handoff.')
  }
  const now = new Date()
  let firstWeek = input.lastSettledWeek + 1
  async function activate(tx: Db, verifyProviderHistory: boolean) {
    const result = await activateImportedZombieTakeover(tx, leagueId, userId, input, new Date(), verifyProviderHistory)
    if ('error' in result) throw new NativeConversionRefusal(result.error!)
    firstWeek = result.firstWeek
    await tx.auditFeedEntry.create({ data: { eventId: randomUUID(), leagueId, type: 'competition.zombie_takeover',
      summary: 'AllFantasy began settling the imported Zombie league in Week ' + firstWeek + '.',
      sport: league!.sport, actorType: 'user', actorId: userId, occurredAt: now } })
  }
  if (isNativePlatform(league.platform)) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "leagues" WHERE "id" = ${leagueId} FOR UPDATE`
      await activate(tx, true)
    }, { isolationLevel: 'Serializable', timeout: 30_000 })
  } else {
    await convertImportedLeagueInPlace(prisma, { leagueId, userId, now }, {
      season: input.season, lastSettledWeek: input.lastSettledWeek, activate: tx => activate(tx, true),
    })
  }
  return { firstWeek }
}

export async function activateImportedZombieTakeover(db: Db, leagueId: string, userId: string, input: TakeoverInput, now: Date, verifyProviderHistory = false) {
  const league = await readConvertedLeague(db, leagueId)
  if (!league || league.userId !== userId || league.season !== input.season) return { error: 'The league or season changed. Refresh and try again.' }
  const z = league.zombieLeague
  if (!z || z.status !== 'external' || z.season !== input.season || z.hordeTakeoverWeek != null) return { error: 'This league is not waiting for an imported outbreak handoff.' }
  if (!isNativePlatform(league.platform) || league.nativeConversion?.status !== 'applied' || league.nativeConversion.fromSeason !== input.season) {
    return { error: 'The native league conversion could not be verified.' }
  }
  const snapshot = settingsObject(settingsObject(league.settings).externalOutbreakSnapshot)
  if (snapshot.season === input.season && (snapshot.week !== input.lastSettledWeek ||
    snapshot.survivors !== input.teams.filter(team => team.role === 'Survivor').length ||
    snapshot.zombies !== input.teams.filter(team => team.role === 'Zombie').length)) {
    return { error: 'The teams or week differ from the published snapshot. Correct the snapshot before taking over.' }
  }
  if (league.lockAllMoves || settingsObject(settingsObject(league.settings).competitionClosure).season === input.season) {
    return { error: 'Reopen the competition and unlock roster moves before taking over.' }
  }
  const seats = await readSeats(db, leagueId, input.season)
  if (!seats?.allClaimed || seats.teams.length < 2 || settled.has(seats.redraft.status)) {
    return { error: 'An unfinished native season with every team claimed by a distinct manager is required.' }
  }
  const error = validateTakeoverTeamIds(input, seats.teams.map(team => team.rosterId))
  if (error) return { error }
  if (league.sport === 'NFL' && input.teams.filter(team => team.role === 'Whisperer').length !== 1) {
    return { error: 'NFL uses one active Whisperer. Review who holds the role before taking over.' }
  }
  const firstWeek = input.lastSettledWeek + 1
  const finalWeek = importedZombieFinalWeek(league.sport, seats.redraft)
  if (firstWeek > finalWeek) return { error: 'There are no regular-season weeks left for an outbreak handoff.' }
  const startsAt = await trustedZombieWeekStart(league.sport, input.season, firstWeek, db)
  if (!startsAt || startsAt <= now) return { error: 'The first AllFantasy week needs a verified future kickoff. Confirm the last settled week and try before kickoff.' }
  if (verifyProviderHistory && input.lastSettledWeek > 0) {
    const previous = await db.redraftMatchup.findMany({
      where: { seasonId: seats.redraft.id, week: input.lastSettledWeek, status: 'final', isMedianMatchup: false },
      select: { homeRosterId: true, awayRosterId: true },
    })
    const played = new Set(previous.flatMap(match => match.awayRosterId ? [match.homeRosterId, match.awayRosterId] : [match.homeRosterId]))
    if (seats.teams.some(team => !played.has(team.redraftRosterId))) {
      return { error: 'Refresh the import. The last settled week needs a provider result or bye for every team.' }
    }
  }
  const [matches, teamCount, resolutionCount, whispererCount] = await Promise.all([
    db.redraftMatchup.findMany({ where: { seasonId: seats.redraft.id, week: { gte: firstWeek } },
      select: { week: true, type: true, status: true, homeRosterId: true, awayRosterId: true } }),
    db.zombieLeagueTeam.count({ where: { leagueId } }),
    db.zombieWeeklyResolution.count({ where: { zombieLeagueId: z.id } }),
    db.whispererRecord.count({ where: { zombieLeagueId: z.id } }),
  ])
  if (teamCount || resolutionCount || whispererCount) return { error: 'Existing native outbreak records need commissioner recovery before a takeover.' }
  if (matches.some(match => (match.week <= finalWeek && !matchTypes.includes(match.type)) || match.week > finalWeek || settled.has(match.status))) {
    return { error: 'Existing future matchups conflict with the regular-season cutover. Review the native schedule first.' }
  }
  const rosterIds = new Set(seats.teams.map(team => team.redraftRosterId))
  const scheduled = new Set(matches.map(match => match.week))
  for (const week of scheduled) {
    const teams = matches.filter(match => match.week === week).flatMap(match => match.awayRosterId ? [match.homeRosterId, match.awayRosterId] : [match.homeRosterId])
    if (teams.length !== rosterIds.size || new Set(teams).size !== rosterIds.size || teams.some(id => !rosterIds.has(id))) {
      return { error: 'One scheduled week has missing, duplicate or unmatched teams. Review the native schedule first.' }
    }
  }
  const generated = generateSchedule(seats.redraft.rosters, finalWeek, finalWeek + 1, league.sport)
    .filter(match => match.week >= firstWeek && !scheduled.has(match.week))
  if ((!matches.length && !generated.length) || (generated.length && !input.confirmSchedule)) {
    return { error: 'Confirm that AllFantasy can create a round-robin for missing regular-season weeks. Existing matchups will be kept.' }
  }

  if (generated.length) await db.redraftMatchup.createMany({ data: generated.map(match => ({
    leagueId, seasonId: seats.redraft.id, week: match.week, type: match.type,
    homeRosterId: match.home, awayRosterId: match.away, status: 'scheduled',
  })) })

  const byRoster = new Map(input.teams.map(team => [team.rosterId, team]))
  const whisperers = []
  for (const seat of seats.teams) {
    const entry = byRoster.get(seat.rosterId)!
    const team = await db.zombieLeagueTeam.create({ data: {
      leagueId, zombieLeagueId: z.id, rosterId: seat.rosterId, redraftRosterId: seat.redraftRosterId, status: entry.role,
      isWhisperer: entry.role === 'Whisperer', ambushesRemaining: entry.ambushes, fantasyTeamName: seat.name,
    }, select: { id: true } })
    if (entry.role === 'Whisperer') whisperers.push({
      zombieLeagueId: z.id, userId: seat.userId, displayName: seat.name, selectionMode: 'imported_takeover',
      isPubliclyRevealed: entry.revealed, ambushesGranted: entry.ambushes, ambushesRemaining: entry.ambushes,
    })
    const items = takeoverItems.flatMap(item => Array.from({ length: entry.items[item] }, () => ({
      teamStatusId: team.id, zombieLeagueId: z.id, userId: seat.userId, itemType: item,
      itemLabel: takeoverItemLabel(item), acquiredAtWeek: input.lastSettledWeek || null, acquiredReason: 'imported_takeover',
    })))
    if (items.length) await db.zombieTeamItem.createMany({ data: items })
    if (league.sport !== 'NFL') {
      const ledger = takeoverItems.filter(item => entry.items[item] > 0).map(item => ({
        leagueId, rosterId: seat.rosterId, resourceType: item === 'serum' ? 'serum' : 'weapon',
        resourceKey: item === 'serum' ? null : item, balance: entry.items[item], awardedInWeek: input.lastSettledWeek || null,
      }))
      if (ledger.length) await db.zombieResourceLedger.createMany({ data: ledger.map(row => ({ ...row, zombieLeagueId: z.id })) })
    }
  }
  const [primary, secondary] = whisperers
  await db.whispererRecord.create({ data: primary! })
  if (secondary) await db.zombieCoWhisperer.create({ data: secondary })
  await db.league.update({ where: { id: leagueId }, data: {
    leagueVariant: 'zombie', playoffTeams: 0, playoffStartWeek: finalWeek + 1,
    settings: toPrismaJsonInput({ ...settingsObject(league.settings), zombieImportedTakeover: { conversionId: league.nativeConversion.id, season: input.season, firstWeek } }),
  } })
  await db.redraftSeason.update({ where: { id: seats.redraft.id }, data: { status: 'in_season', currentWeek: firstWeek, totalWeeks: finalWeek, playoffStartWeek: finalWeek + 1 } })
  await db.zombieLeague.update({ where: { id: z.id }, data: {
    status: 'active', currentWeek: firstWeek, seasonStartWeek: firstWeek, totalWeeks: finalWeek,
    currentTeamCount: seats.teams.length, teamCount: seats.teams.length, whispererCount: whisperers.length,
    whispererSelectionMode: 'imported_takeover', whispererIsPublic: whisperers.some(row => row.isPubliclyRevealed), weeklyUpdateAutoPost: true,
  } })
  await db.leagueNativeConversion.update({ where: { leagueId }, data: { undoClosedAt: now } })
  if (verifyProviderHistory && startsAt.getTime() <= Date.now()) {
    throw new NativeConversionRefusal('Kickoff passed during confirmation. The takeover was rolled back.')
  }
  await db.zombieAuditLog.create({ data: { leagueId, zombieLeagueId: z.id, eventType: 'imported_takeover',
    metadata: toPrismaJsonInput({ actorUserId: userId, reason: input.reason, season: input.season,
      lastSettledWeek: input.lastSettledWeek, firstWeek, teams: input.teams, generatedMatchups: generated.length }),
  } })
  return { firstWeek }
}
