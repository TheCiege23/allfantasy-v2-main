import { Prisma, type PrismaClient, type PirateClaim, type RedraftRosterPlayer } from '@prisma/client'
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { addPlayerToRosterData, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import {
  isPirateHistorySeason, isPirateLeague, isProtectionLocked, PIRATE_PROTECTION_MAX, pirateClaimsEnabled, piratePlayoffStartNote,
  pirateStealsResumeWeek, protectedIds, readPirateRules, type PiratePlayoffStart, type PirateRules,
} from './rules'
import { PRE_LEAGUE_MATCHUP_TYPE } from '@/lib/redraft/preLeagueWeeksRules'
import { pirateLockAt, pirateScoringPeriod } from './period'
import { piratePlayoffResult, readPiratePlayoffRounds } from './playoffRounds'
import { readPiratePlayerPresentation } from './playerPresentation'
import { piratePeriodRecordId, pirateRecordedPlayers, pirateRosterAtLock } from './periodLedger'
import { hasStealLimits, lockLimitForStanding, readUsedSteals, stealLimitReason } from './balance'
import { RESERVED_CLAIM_STATES } from './claimReservation'
import { isMissedSteal, isReopenedSteal, MISSED_PICK_NOTE, NO_LIST_PICK_NOTE, REOPENED_STEAL_NOTE } from './missedSteal'
import { canRunSeasonForSport, SUPPORTED_SPORTS } from '@/lib/sport-scope'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'

import { evaluatePirateLineup } from './lineupLegality'
import { assessPirateLineupEvidence } from './lineupEvidence'

export { pirateLockAt } from './period'

type Db = PrismaClient

async function recordPirateManagerAction(db: Prisma.TransactionClient, input: {
  leagueId: string; seasonId: string; rosterId: string; actorUserId: string; week: number; action: string;
}) {
  const { leagueId, seasonId, rosterId, actorUserId, week, action } = input
  await db.redraftLeagueTransaction.create({
    data: { leagueId, seasonId, rosterId, type: 'pirate_manager_action', metadata: { actorUserId, action, week } },
  })
}

function refusal(message: string): never {
  throw new Error(message)
}

async function nativePirateLeague(leagueId: string, db: Db = prisma) {
  const league = await db.league.findUnique({
    where: { id: leagueId },
    select: { id: true, userId: true, platform: true, leagueType: true, leagueVariant: true, sport: true, season: true, settings: true, playoffStartWeek: true, playoffWeeksPerRound: true, rosterSize: true },
  })
  if (!league || !isPirateLeague(league)) refusal('Pirate League not found.')
  if (league.platform !== 'manual' && league.platform !== 'allfantasy' && league.platform !== 'af') {
    refusal('Automatic claims require an AllFantasy-hosted league.')
  }
  if (!SUPPORTED_SPORTS.includes(league.sport)) refusal('This sport is not supported by Pirate League.')
  return league
}

async function activeSeason(leagueId: string, db: Db = prisma) {
  const season = await db.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })
  if (!season) refusal('The league season has not been created yet.')
  return season
}

const HOUR_MS = 60 * 60 * 1000
/** The winner picks by 3 hours before the next lock, leaving the loser time to answer before it. */
const SELECTION_LEAD_MS = 3 * HOUR_MS
const SELECTION_FLOOR_MS = 2 * HOUR_MS
/** The loser's answer is due 30 minutes before the next lock, so the steal lands before those games. */
const RESPONSE_LEAD_MS = 30 * 60 * 1000
const RESPONSE_FLOOR_MS = HOUR_MS

/**
 * A claim window ends at the configured length or before the next scoring period locks, whichever is
 * sooner (never shorter than the floor). Without this, daily sports (Monday lock) and most NFL weeks
 * finished the window after the next lock, and the steal waited a whole extra week while the stolen
 * player kept scoring for the loser.
 */
export async function pirateWindowEnd(input: {
  sport: string; season: number; week: number; totalWeeks: number
  hours: number; now: Date; leadMs: number; floorMs: number
}, db: Prisma.TransactionClient = prisma): Promise<Date> {
  const now = input.now.getTime()
  const configured = now + input.hours * HOUR_MS
  if (!Number.isFinite(input.totalWeeks) || input.week >= input.totalWeeks) return new Date(configured)
  const nextLock = (await pirateLockAt(input.sport, input.season, input.week + 1, db).catch(() => null))?.getTime()
  // Once even the shortest window cannot finish before the lock, the transfer waits for the next open
  // period anyway, so the manager keeps the full configured window.
  if (!nextLock || nextLock <= now + input.floorMs) return new Date(configured)
  return new Date(Math.min(configured, Math.max(now + input.floorMs, nextLock - input.leadMs)))
}

/**
 * A reopened steal can be weeks old, so its windows are measured from the week being played now, not from the
 * week it was won. Measured from its own week, the next lock is long past and nothing would shorten them.
 */
async function reopenedWindowWeek(claimWeek: number, league: { sport: string }, season: {
  id: string; currentWeek: number; totalWeeks: number; season: number; playoffStartWeek: number
}, now: Date, db: Prisma.TransactionClient) {
  const period = await pirateScoringPeriod(league, season, db)
  return Math.max(claimWeek, isProtectionLocked(period.lockAt, now) ? period.week : period.week - 1)
}

/** Why no steal can be reopened now, or null. Steals end with the regular season unless the league plays them on. */
function stealsOverReason(
  state: Pick<Awaited<ReturnType<typeof pirateWeekState>>, 'enabled' | 'lockAt' | 'week' | 'season' | 'rules'>,
  seasonStatus: string, now: Date,
): string | null {
  if (seasonStatus === 'complete') return 'The season is over, so this steal can’t be reopened.'
  // The last regular-season week can still be put right before the first playoff game, with time to pick and answer.
  const timeLeft = state.lockAt ? state.lockAt.getTime() - now.getTime() : 0
  const playoffsBegan = state.week > state.season.playoffStartWeek || timeLeft < SELECTION_FLOOR_MS + RESPONSE_FLOOR_MS
  if (!state.enabled && playoffsBegan) {
    const back = pirateStealsResumeWeek(state.week, state.season, state.rules)
    return back ? `Steals are paused until Week ${back}. Reopen this one then.` : 'Steals ended with the regular season.'
  }
  return null
}

export async function pirateWeekState(leagueId: string, db: Db = prisma) {
  const league = await nativePirateLeague(leagueId, db)
  const season = await activeSeason(leagueId, db)
  const period = await pirateScoringPeriod(league, season, db)
  const rules = readPirateRules(league.settings)
  const enabled = canRunSeasonForSport(league.sport, season.season) &&
    pirateClaimsEnabled(period.week, season, rules)
  return { league, season, ...period, rules, enabled }
}

/**
 * Where steals begin for a commissioner switching playoff steals on now. While they are off, locks are closed, so a
 * round already under way would be played with nobody able to protect anyone: steals start with the first round
 * nobody has started. Null when no round has started, so the whole postseason counts.
 */
export async function piratePlayoffStealsStart(leagueId: string, now = new Date(), db: Db = prisma): Promise<PiratePlayoffStart | null> {
  const [league, season] = await Promise.all([
    db.league.findUnique({ where: { id: leagueId }, select: { sport: true } }),
    db.redraftSeason.findFirst({
      where: { leagueId }, orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, season: true, status: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
    }),
  ])
  if (!league || !season) return null
  const none = { season: season.season, week: null }
  if (season.status === 'complete') return none
  const period = await pirateScoringPeriod(league, season, db)
  const rounds = await readPiratePlayoffRounds(season, db)
  for (const { weeks: [first] } of rounds) {
    if (first < period.week) continue
    const lockAt = first === period.week ? period.lockAt : await pirateLockAt(league.sport, season.season, first, db)
    // A later round with no schedule yet has not started. The week being played with none is closed, as its locks are.
    const started = first === period.week ? isProtectionLocked(lockAt, now) : Boolean(lockAt && lockAt <= now)
    if (!started) return first === rounds[0].weeks[0] ? null : { season: season.season, week: first }
  }
  return rounds.length ? none : null
}

/** The rules screen's sentence about a postseason that pays steals for only some of its rounds. */
export async function readPiratePlayoffNote(leagueId: string, rules: PirateRules, db: Db = prisma): Promise<string | null> {
  const latest = await db.redraftSeason.findFirst({
    where: { leagueId }, orderBy: [{ season: 'desc' }, { createdAt: 'desc' }], select: { season: true },
  })
  return piratePlayoffStartNote(rules, latest?.season)
}

export async function readPirateWeekAction(leagueId: string, userId: string, now = new Date(), db: Db = prisma) {
  const latest = await db.redraftSeason.findFirst({
    where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true, status: true },
  })
  if (!latest || !['active', 'in_season', 'playoffs', 'complete'].includes(latest.status)) return null
  const state = await pirateWeekState(leagueId, db)
  const own = await db.redraftRoster.findFirst({
    where: { seasonId: state.season.id, ownerId: userId }, select: { id: true },
  })
  if (!own) return null
  const claim = await db.pirateClaim.findFirst({
    where: { leagueId, seasonId: state.season.id, OR: [
      { winnerRosterId: own.id, status: 'awaiting_selection', selectionDeadlineAt: { gt: now } },
      { loserRosterId: own.id, status: 'pending', deadlineAt: { gt: now } },
      { winnerRosterId: own.id, status: 'countered', deadlineAt: { gt: now } },
    ] },
    orderBy: { week: 'asc' }, select: { week: true, status: true, selectionDeadlineAt: true, deadlineAt: true },
  })
  if (claim) {
    return {
      label: claim.status === 'awaiting_selection' ? 'Choose your player' : 'Respond to a claim',
      week: claim.week, deadline: claim.status === 'awaiting_selection' ? claim.selectionDeadlineAt : claim.deadlineAt,
    }
  }
  if (latest.status === 'complete' || !state.enabled || isProtectionLocked(state.lockAt, now)) return null
  const set = await db.pirateProtectionSet.findUnique({
    where: { leagueId_seasonId_week_rosterId: { leagueId, seasonId: state.season.id, week: state.week, rosterId: own.id } },
    select: { status: true, playerIds: true, lockAt: true },
  })
  // Cleared locks still have a row. Keep the task consistent with the reminder,
  // unless the commissioner voided protections or the original deadline passed.
  if (set?.status !== 'void' && !protectedIds(set).length) {
    const deadline = set && state.lockAt && set.lockAt < state.lockAt ? set.lockAt : state.lockAt
    if (!isProtectionLocked(deadline, now)) return { label: 'Protect your players', week: state.week, deadline }
  }
  if (state.rules.claimTiming === 'before_matchup' && await pirateOpponent(state, own.id, db)) {
    const rank = await db.redraftLeagueTransaction.findUnique({
      where: { id: piratePeriodRecordId('ranking', { leagueId, seasonId: state.season.id, week: state.week, rosterId: own.id }) },
      select: { metadata: true },
    })
    if (!pirateRecordedPlayers(rank?.metadata).length) return { label: 'Rank your claim picks', week: state.week, deadline: state.lockAt }
  }
  return null
}

export async function savePirateProtections(input: {
  leagueId: string
  actorUserId: string
  rosterId: string
  week: number
  playerIds: string[]
  now?: Date
}, db: Db = prisma) {
  return db.$transaction(async (tx) => {
    return saveProtectionsInTransaction(input, tx as Db)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

async function saveProtectionsInTransaction(input: Parameters<typeof savePirateProtections>[0], db: Db) {
  const state = await pirateWeekState(input.leagueId, db)
  if (!state.enabled) refusal('Protections are closed for this scoring period.')
  if (state.week !== input.week) refusal('Protections may only be changed for the upcoming scoring period.')
  const roster = await db.redraftRoster.findFirst({
    where: { id: input.rosterId, seasonId: state.season.id, ownerId: input.actorUserId },
    select: { id: true },
  })
  if (!roster) refusal('You do not manage this roster.')
  if (!state.lockAt) refusal('Protection deadline is unavailable until the sport schedule is loaded.')

  const uniqueIds = [...new Set(input.playerIds.map((id) => String(id).trim()).filter(Boolean))]
  const existing = await db.pirateProtectionSet.findUnique({
    where: { leagueId_seasonId_week_rosterId: {
      leagueId: input.leagueId, seasonId: state.season.id, week: input.week, rosterId: input.rosterId,
    } },
  })
  if (existing?.status === 'void') refusal('All protections were voided for this period.')
  const effectiveLock = existing?.lockAt && existing.lockAt < state.lockAt ? existing.lockAt : state.lockAt
  const late = isProtectionLocked(effectiveLock, input.now)
  const limit = await pirateProtectionLimitForRoster(db, state, input.rosterId)
  const overLimit = uniqueIds.length > limit
  if (late && existing?.status === 'active' &&
      JSON.stringify(protectedIds(existing).slice().sort()) === JSON.stringify(uniqueIds.slice().sort())) {
    return { set: existing, message: 'Protection locks are unchanged.' }
  }
  if (late) refusal('The first game has started. Your saved protections are locked.')
  if (overLimit) refusal(`Choose up to ${limit} protected players.`)
  const owned = await db.redraftRosterPlayer.findMany({
    where: { rosterId: input.rosterId, playerId: { in: uniqueIds }, droppedAt: null },
    select: { playerId: true },
  })
  if (owned.length !== uniqueIds.length) refusal('Every protected player must be active on your roster.')
  if (isProtectionLocked(effectiveLock, input.now)) refusal('The first game has started. Your saved protections are locked.')
  const set = await db.pirateProtectionSet.upsert({
    where: { leagueId_seasonId_week_rosterId: {
      leagueId: input.leagueId, seasonId: state.season.id, week: input.week, rosterId: input.rosterId,
    } },
    create: {
      leagueId: input.leagueId, seasonId: state.season.id, week: input.week, rosterId: input.rosterId,
      playerIds: uniqueIds, lockAt: effectiveLock, actorUserId: input.actorUserId,
    },
    update: { playerIds: uniqueIds, lockAt: effectiveLock, actorUserId: input.actorUserId },
  })
  await recordPirateManagerAction(db, { leagueId: input.leagueId, seasonId: state.season.id, rosterId: input.rosterId,
    actorUserId: input.actorUserId, week: input.week, action: 'protection_saved' })
  return { set, message: `${uniqueIds.length} of ${limit} players protected.` }
}

export async function pirateProtectionLimitForRoster(db: Db, state: Awaited<ReturnType<typeof pirateWeekState>>, rosterId: string) {
  const limit = state.rules.standingsLocks
    ? lockLimitForStanding(state.rules.protectionLimit, state.week, await db.redraftRoster.findMany({
        where: { seasonId: state.season.id }, select: { id: true, wins: true, losses: true, ties: true, pointsFor: true },
      }), rosterId)
    : state.rules.protectionLimit
  if (!state.rules.recoveryProtection || limit >= PIRATE_PROTECTION_MAX || state.week <= 1 || !state.lockAt) return limit
  const previousLock = await pirateLockAt(state.league.sport, state.season.season, state.week - 1, db)
  if (!previousLock) return limit
  const loss = await db.pirateClaim.findFirst({
    where: {
      leagueId: state.league.id, seasonId: state.season.id, loserRosterId: rosterId, status: 'transferred',
      transferredAt: { gte: previousLock, lt: state.lockAt },
    },
    select: { id: true },
  })
  return loss ? limit + 1 : limit
}

async function pirateMatchup(state: Awaited<ReturnType<typeof pirateWeekState>>, rosterId: string, db: Db) {
  const side = [{ homeRosterId: rosterId }, { awayRosterId: rosterId }]
  const regular = state.week < state.season.playoffStartWeek
  const match = regular
    ? await db.redraftMatchup.findFirst({
        where: { seasonId: state.season.id, week: state.week, isMedianMatchup: false, OR: side },
        select: { homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true },
      })
    : await db.redraftPlayoffMatchup.findFirst({
        where: { seasonId: state.season.id, status: { not: 'final' }, round: { roundNumber: { lt: 100 } }, OR: side },
        orderBy: { round: { roundNumber: 'asc' } },
        select: { homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true },
      })
  if (!match) return null
  const home = match.homeRosterId === rosterId
  const opponentId = home ? match.awayRosterId : match.homeRosterId
  if (!opponentId) return null
  return { opponentId, mine: home ? match.homeScore : match.awayScore, theirs: home ? match.awayScore : match.homeScore }
}

async function pirateOpponent(state: Awaited<ReturnType<typeof pirateWeekState>>, rosterId: string, db: Db) {
  return (await pirateMatchup(state, rosterId, db))?.opponentId ?? null
}

export async function savePirateRanking(input: {
  leagueId: string; rosterId: string; actorUserId: string; week: number; playerIds: string[]; now?: Date
}, db: Db = prisma) {
  return db.$transaction(async (tx) => {
    const readDb = tx as Db
    const state = await pirateWeekState(input.leagueId, readDb)
    await managedRoster(state.season.id, input.rosterId, input.actorUserId, readDb)
    if (!state.enabled || state.rules.claimTiming !== 'before_matchup' || state.week !== input.week) {
      refusal('Advance picks are unavailable for this matchup.')
    }
    if (isProtectionLocked(state.lockAt, input.now)) refusal('Advance picks are locked for this matchup.')
    const opponentId = await pirateOpponent(state, input.rosterId, readDb)
    if (!opponentId) refusal('There is no head-to-head opponent for these picks.')
    const playerIds = [...new Set(input.playerIds)]
    if (playerIds.length > 5) refusal('Rank up to five players.')
    const owned = await tx.redraftRosterPlayer.findMany({
      where: { rosterId: opponentId, droppedAt: null, playerId: { in: playerIds } }, select: { playerId: true },
    })
    if (owned.length !== playerIds.length) refusal('Choose players on your opponent’s roster.')
    if (isProtectionLocked(state.lockAt, input.now)) refusal('Advance picks are locked for this matchup.')
    const key = { leagueId: state.league.id, seasonId: state.season.id, rosterId: input.rosterId, week: input.week }
    const id = piratePeriodRecordId('ranking', key)
    const metadata = { week: key.week, opponentId, playerIds, actorUserId: input.actorUserId, savedAt: (input.now ?? new Date()).toISOString() }
    await tx.redraftLeagueTransaction.upsert({
      where: { id },
      create: { id, leagueId: key.leagueId, seasonId: key.seasonId, rosterId: key.rosterId, type: 'pirate_ranked_claim', metadata },
      update: { metadata },
    })
    return { message: playerIds.length ? 'Your private claim picks are saved.' : 'Your advance picks were cleared.' }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

async function resolvePirateAdvancePicks(leagueId: string, seasonId: string, db: Db) {
  const claims = await db.pirateClaim.findMany({
    where: { leagueId, seasonId, status: 'awaiting_selection' }, orderBy: { week: 'asc' }, take: 50,
  })
  for (const claim of claims) {
    // Reopened because the list was empty or came up short: the winner picks this one by hand.
    if (isReopenedSteal(claim)) continue
    const key = { leagueId, seasonId, week: claim.week, rosterId: claim.winnerRosterId }
    const ranking = await db.redraftLeagueTransaction.findUnique({
      where: { id: piratePeriodRecordId('ranking', key) }, select: { metadata: true },
    })
    const metadata = ranking?.metadata
    const candidates = metadata && typeof metadata === 'object' && 'opponentId' in metadata &&
      metadata.opponentId === claim.loserRosterId ? pirateRecordedPlayers(metadata) : []
    let selected: string | undefined
    for (const playerId of candidates) {
      try {
        await assertClaimablePlayer(claim, playerId, db)
        await assertNotInAnotherSteal(claim, playerId, db)
        selected = playerId
        break
      } catch (error) {
        if (!(error instanceof Error) || !['That player is no longer', 'That player was protected', 'That player did not belong', 'That player is already part'].some((message) => error.message.startsWith(message))) throw error
      }
    }
    if (selected) {
      const owner = await db.redraftRoster.findUnique({ where: { id: claim.winnerRosterId }, select: { ownerId: true } })
      if (!owner) refusal('The winning team is unavailable.')
      await selectPirateClaimInternal({ claimId: claim.id, playerId: selected, actorUserId: owner.ownerId, automatic: true }, db, false)
    } else {
      await db.pirateClaim.updateMany({
        where: { id: claim.id, status: 'awaiting_selection' },
        data: { status: 'passed', resolutionNote: NO_LIST_PICK_NOTE },
      })
    }
  }
}

export async function seedPirateClaims(leagueId: string, db: Db = prisma) {
  const league = await nativePirateLeague(leagueId, db)
  const season = await activeSeason(leagueId, db)
  if (isPirateHistorySeason(league.settings, season.season)) return 0
  if (!canRunSeasonForSport(league.sport, season.season)) return 0
  const rules = readPirateRules(league.settings)
  const regular = await db.redraftMatchup.findMany({
    where: {
      leagueId, seasonId: season.id, status: 'final', isMedianMatchup: false,
      // A backfilled, pre-draft box score never authorizes a roster transfer.
      type: { not: PRE_LEAGUE_MATCHUP_TYPE }, awayRosterId: { not: null }, week: { lt: season.playoffStartWeek },
    },
    select: { id: true, week: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true },
  })
  const roundWeeks = new Map(rules.playoffClaims
    ? (await readPiratePlayoffRounds(season, db)).map((round) => [round.roundNumber, round.weeks] as const) : [])
  const playoff = rules.playoffClaims ? await db.redraftPlayoffMatchup.findMany({
    where: { seasonId: season.id, status: 'final', homeRosterId: { not: null }, awayRosterId: { not: null },
      round: { roundNumber: { lt: 100 } } },
    select: { id: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, metadata: true,
      round: { select: { roundNumber: true } } },
  }) : []
  const finals = [
    ...regular.map((matchup) => ({ ...matchup, roundStart: matchup.week,
      playoffMatchupId: null as string | null, matchupId: matchup.id as string | null })),
    ...playoff.flatMap((matchup) => {
      const weeks = roundWeeks.get(matchup.round.roundNumber)
      if (!weeks) return []
      const { homeScore, awayScore, decidedWeek } = piratePlayoffResult(matchup)
      return [{ id: matchup.id, homeRosterId: matchup.homeRosterId, awayRosterId: matchup.awayRosterId, homeScore, awayScore,
        week: decidedWeek ?? weeks[weeks.length - 1], roundStart: weeks[0],
        matchupId: null as string | null, playoffMatchupId: matchup.id as string | null }]
    }),
  ]
  const existing = await db.pirateClaim.findMany({
    where: { leagueId, seasonId: season.id,
      OR: [{ matchupId: { in: regular.map((matchup) => matchup.id) } },
        { playoffMatchupId: { in: playoff.map((matchup) => matchup.id) } }] },
    select: { matchupId: true, playoffMatchupId: true, claimCycle: true, status: true },
  })
  const keyOf = (claim: { matchupId: string | null; playoffMatchupId: string | null }) => claim.matchupId ?? claim.playoffMatchupId
  // A round that began before playoff steals were switched on pays none. A game that already paid one stays, so a
  // score correction can still replace its steal.
  const paid = new Set(existing.map(keyOf))
  const candidates = finals.filter((matchup) => paid.has(matchup.id) || pirateClaimsEnabled(matchup.roundStart, season, rules))
  const blocked = new Set(existing.filter((claim) => !['reversed', 'score_corrected'].includes(claim.status)).map(keyOf))
  const now = new Date()
  const selectionDeadlineByWeek = new Map<number, Date>()
  for (const week of new Set(candidates.filter((matchup) => !blocked.has(matchup.id)).map((matchup) => matchup.week))) {
    selectionDeadlineByWeek.set(week, await pirateWindowEnd({ sport: league.sport, season: season.season, week,
      totalWeeks: season.totalWeeks, hours: rules.selectionHours, now, leadMs: SELECTION_LEAD_MS, floorMs: SELECTION_FLOOR_MS }, db))
  }
  const limited = hasStealLimits(rules)
  const used = limited ? await readUsedSteals(db, season.id) : []
  const rows = candidates.flatMap((matchup) => {
    if (!matchup.homeRosterId || !matchup.awayRosterId || matchup.homeScore == null || matchup.awayScore == null || matchup.homeScore === matchup.awayScore) return []
    if (blocked.has(matchup.id)) return []
    const homeWon = matchup.homeScore > matchup.awayScore
    const refused = limited ? stealLimitReason(rules, { week: matchup.week,
      winnerRosterId: homeWon ? matchup.homeRosterId : matchup.awayRosterId,
      loserRosterId: homeWon ? matchup.awayRosterId : matchup.homeRosterId }, used) : null
    return [{
      // A win the league's limits do not pay out still gets its row, closed, with the reason on it.
      ...(refused ? { status: 'passed', resolutionNote: refused } : {}),
      leagueId, seasonId: season.id, week: matchup.week, matchupId: matchup.matchupId,
      playoffMatchupId: matchup.playoffMatchupId,
      claimCycle: 1 + Math.max(-1, ...existing.filter((claim) => keyOf(claim) === matchup.id).map((claim) => claim.claimCycle)),
      winnerRosterId: homeWon ? matchup.homeRosterId : matchup.awayRosterId,
      loserRosterId: homeWon ? matchup.awayRosterId : matchup.homeRosterId,
      selectionDeadlineAt: selectionDeadlineByWeek.get(matchup.week) ?? new Date(now.getTime() + rules.selectionHours * HOUR_MS),
    }]
  })
  const created = rows.length ? await db.pirateClaim.createMany({ data: rows, skipDuplicates: true }) : { count: 0 }
  await applyAutomaticPirateLineupRulings(leagueId, db)
  if (rules.claimTiming === 'before_matchup') await resolvePirateAdvancePicks(leagueId, season.id, db)
  if (created.count) await queuePirateClaimReminders(leagueId, db).catch((error) => console.warn('[pirate] claim reminder queue failed', error))
  return created.count
}

function winnerOfMatchup(matchup: { homeScore: number | null; awayScore: number | null; homeRosterId: string | null; awayRosterId: string | null }): string | null {
  if (matchup.homeScore == null || matchup.awayScore == null || matchup.homeScore === matchup.awayScore) return null
  return matchup.homeScore > matchup.awayScore ? matchup.homeRosterId : matchup.awayRosterId
}

type ClaimMatchupRef = { matchupId: string | null; playoffMatchupId: string | null }

export async function readClaimMatchup(claim: ClaimMatchupRef, db: Db) {
  const select = { status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } as const
  if (claim.playoffMatchupId) {
    const game = await db.redraftPlayoffMatchup.findUnique({ where: { id: claim.playoffMatchupId }, select: { ...select, metadata: true } })
    if (!game) return null
    const { homeScore, awayScore } = piratePlayoffResult(game)
    return { status: game.status, homeRosterId: game.homeRosterId, awayRosterId: game.awayRosterId, homeScore, awayScore }
  }
  if (!claim.matchupId) return null
  const game = await db.redraftMatchup.findUnique({ where: { id: claim.matchupId }, select: { ...select, type: true } })
  return game?.type === PRE_LEAGUE_MATCHUP_TYPE ? null : game
}

export async function readPirateRosterProtections(leagueId: string, actor: string, requestedWeek: number | null, db: Db = prisma) {
  const state = await pirateWeekState(leagueId, db)
  const week = requestedWeek ?? state.week
  if (week > state.week || !pirateClaimsEnabled(week, state.season, state.rules)) return { week, playerIds: [] }
  const lock = week === state.week ? state.lockAt : await pirateLockAt(state.league.sport, state.season.season, week, db)
  const publicLocks = Boolean(lock && isProtectionLocked(lock))
  const own = publicLocks && requestedWeek !== null ? null : await db.redraftRoster.findFirst({ where: { seasonId: state.season.id, ownerId: actor }, select: { id: true } })
  if ((!publicLocks || requestedWeek === null) && !own) return { week, playerIds: [] }
  const sets = await db.pirateProtectionSet.findMany({
    where: { leagueId, seasonId: state.season.id, week, status: 'active', ...(own ? { rosterId: own.id } : {}) },
    select: { rosterId: true, playerIds: true, status: true },
  })
  const byRoster = Object.fromEntries(sets.map(set => [set.rosterId, protectedIds(set)]))
  return { week, byRoster, playerIds: [...new Set(Object.values(byRoster).flat())] }
}

export async function getPirateDashboard(leagueId: string, actorUserId: string, db: Db = prisma) {
  const state = await pirateWeekState(leagueId, db)
  const rosterLimit = state.league.rosterSize && state.league.rosterSize > 0
    ? state.league.rosterSize
    : resolveRedraftRosterConfig(String(state.league.sport), state.league.settings).maxRosterSize
  const rosters = await db.redraftRoster.findMany({
    where: { seasonId: state.season.id },
    select: {
      id: true, ownerId: true, ownerName: true, teamName: true, avatarUrl: true,
      players: { where: { droppedAt: null }, select: { id: true, playerId: true, playerName: true, position: true, team: true, slotType: true, injuryStatus: true, byeWeek: true } },
    },
  })
  const ownRosterId = rosters.find((roster) => roster.ownerId === actorUserId)?.id ?? null
  const claims = await db.pirateClaim.findMany({
    where: { leagueId, seasonId: state.season.id },
    orderBy: [{ week: 'desc' }, { createdAt: 'desc' }],
    take: 50,
  })
  const [matchupRows, playerPresentation] = await Promise.all([
    Promise.all(claims.map((claim) => readClaimMatchup(claim, db))),
    readPiratePlayerPresentation(db, {
      leagueId, seasonId: state.season.id, season: state.season.season, sport: state.league.sport,
      week: state.week, players: rosters.flatMap((roster) => roster.players), claims,
    }),
  ])
  const seasonRow = claims.some(isMissedSteal)
    ? await db.redraftSeason.findUnique({ where: { id: state.season.id }, select: { status: true } }) : null
  const canReopen = seasonRow != null && stealsOverReason(state, seasonRow.status, new Date()) == null
  const displayedClaims = claims.map((claim, index) => {
    const matchup = matchupRows[index]
    const winner = matchup?.homeScore == null || matchup?.awayScore == null || matchup.homeScore === matchup.awayScore ? null
      : matchup.homeScore > matchup.awayScore ? matchup.homeRosterId : matchup.awayRosterId
    return { ...claim, scoreCorrectionNeedsReversal: claim.status === 'transferred' && matchup?.status === 'final' && winner !== claim.winnerRosterId,
      missedSteal: canReopen && isMissedSteal(claim) && matchup?.status === 'final' && winner === claim.winnerRosterId }
  })
  const protections = await db.pirateProtectionSet.findMany({
    where: {
      leagueId, seasonId: state.season.id,
      week: { in: [...new Set([state.week, ...claims.map((claim) => claim.week)])] },
    },
    select: { rosterId: true, week: true, playerIds: true, status: true, voidReason: true, updatedAt: true },
  })
  const rulingEvents = await db.redraftLeagueTransaction.findMany({
    where: { leagueId, seasonId: state.season.id, type: 'pirate_lineup_ruling' },
    orderBy: { createdAt: 'desc' }, take: 100,
    select: { createdAt: true, metadata: true },
  })
  const lineupRulings = rulingEvents.flatMap((event) => {
    const item = event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
      ? event.metadata as Record<string, unknown> : {}
    return typeof item.claimId === 'string' && (item.decision === 'forfeit' || item.decision === 'excused')
      ? [{ claimId: item.claimId, decision: item.decision, reason: String(item.reason ?? ''), createdAt: event.createdAt,
        source: item.source === 'automatic' ? 'automatic' : 'commissioner' }]
      : []
  }).filter((event, index, rows) => rows.findIndex((other) => other.claimId === event.claimId) === index)
  const config = resolveRedraftRosterConfig(String(state.league.sport), state.league.settings)
  const lineupPreviews = Object.fromEntries(claims.map((claim) => {
    const loser = rosters.find((roster) => roster.id === claim.loserRosterId)
    const finding = evaluatePirateLineup({
      sport: String(state.league.sport), week: claim.week, rosterConfig: config,
      roster: (loser?.players ?? []).map((player) => ({ ...player, addableBeforeLock: false })),
      waivers: [], lineupAtLockCertified: false, availabilityAtLockCertified: false, waiverPoolCertified: false,
    })
    return [claim.id, { issues: finding.issues, reason: 'Current stored roster only; verify the actual lineup and available players at lock.' }]
  }))
  const evidenceByPeriod = new Map<string, ReturnType<typeof assessPirateLineupEvidence>>()
  const lineupEvidence = Object.fromEntries(await Promise.all(claims.map(async (claim) => {
    const key = `${claim.loserRosterId}:${claim.week}`
    if (!evidenceByPeriod.has(key)) evidenceByPeriod.set(key, assessPirateLineupEvidence({ leagueId,
      seasonId: state.season.id, rosterId: claim.loserRosterId, week: claim.week }, db))
    return [claim.id, await evidenceByPeriod.get(key)]
  })))
  const lockByWeek = new Map<number, Promise<Date | null>>()
  const claimEligibility = Object.fromEntries(await Promise.all(claims
    .filter((claim) => claim.status === 'awaiting_selection' || claim.status === 'selection_expired')
    .map(async (claim) => {
      if (!lockByWeek.has(claim.week)) lockByWeek.set(claim.week, pirateLockAt(state.league.sport, state.season.season, claim.week, db))
      const scheduled = await lockByWeek.get(claim.week)
      if (!scheduled) return [claim.id, []]
      const lockRoster = await pirateRosterAtLock(db, {
        leagueId, seasonId: state.season.id, week: claim.week, rosterId: claim.loserRosterId,
      }, scheduled)
      const protectedPlayers = new Set(protectedIds(protections.find((set) => set.rosterId === claim.loserRosterId && set.week === claim.week)))
      const currentRoster = new Set(rosters.find((roster) => roster.id === claim.loserRosterId)?.players.map((player) => player.playerId) ?? [])
      const taken = new Set(claims.filter((other) => other.id !== claim.id && other.loserRosterId === claim.loserRosterId
        && RESERVED_CLAIM_STATES.includes(other.status)).map((other) => other.playerId))
      return [claim.id, lockRoster.filter((id) => currentRoster.has(id) && !protectedPlayers.has(id) && !taken.has(id))]
    })))
  const matchup = ownRosterId ? await pirateMatchup(state, ownRosterId, db) : null
  const advanceOpponent = state.enabled && state.rules.claimTiming === 'before_matchup' ? matchup?.opponentId : null
  const advanceRecord = advanceOpponent && ownRosterId
    ? await db.redraftLeagueTransaction.findUnique({
        where: { id: piratePeriodRecordId('ranking', { leagueId, seasonId: state.season.id, week: state.week, rosterId: ownRosterId }) },
        select: { metadata: true },
      })
    : null
  return {
    league: { id: state.league.id, name: (await db.league.findUnique({ where: { id: leagueId }, select: { name: true } }))?.name, sport: state.league.sport, rosterLimit },
    rules: state.rules,
    season: state.season,
    week: state.week,
    lockAt: state.lockAt,
    canEditProtections: state.enabled && !isProtectionLocked(state.lockAt),
    protectionsEnabled: state.enabled,
    matchup,
    myRosterId: ownRosterId,
    protectionLimitForViewer: ownRosterId ? await pirateProtectionLimitForRoster(db, state, ownRosterId) : state.rules.protectionLimit,
    advanceClaim: advanceOpponent ? { opponentId: advanceOpponent, playerIds: pirateRecordedPlayers(advanceRecord?.metadata) } : null,
    rosters,
    playerPresentation,
    protections: protections.filter((set) => set.week < state.week || set.rosterId === ownRosterId || Boolean(state.lockAt && isProtectionLocked(state.lockAt))),
    lineupRulings,
    lineupPreviews,
    lineupEvidence,
    claims: displayedClaims,
    claimEligibility,
  }
}

async function managedRoster(seasonId: string, rosterId: string, actorUserId: string, db: Db = prisma) {
  const roster = await db.redraftRoster.findFirst({
    where: { id: rosterId, seasonId, ownerId: actorUserId },
    select: { id: true },
  })
  if (!roster) refusal('You do not manage this roster.')
}

/** A commissioner applies the legal-lineup exception only after checking lock-time evidence. */
export async function commissionerRulePirateLineup(input: {
  leagueId: string; claimId: string; actorUserId: string
  decision: 'forfeit' | 'excused'; reason: string; now?: Date
  automaticEvidenceIds?: string[]
}, db: Db = prisma) {
  const reason = input.reason.trim()
  if (reason.length < 10 || reason.length > 1000) refusal('Explain the lock-time lineup and replacement evidence in 10–1000 characters.')
  const claim = await db.pirateClaim.findFirst({ where: { id: input.claimId, leagueId: input.leagueId } })
  if (!claim) refusal('Claim not found in this league.')
  if (!['awaiting_selection', 'selection_expired', 'pending', 'countered'].includes(claim.status)) {
    refusal('This claim is processing or complete. Resolve the transfer before changing its lineup ruling.')
  }
  const matchup = await readClaimMatchup(claim, db)
  if (!matchup || matchup.status !== 'final' || winnerOfMatchup(matchup) !== claim.winnerRosterId) {
    refusal('The matchup is not final with this winner.')
  }
  const league = await nativePirateLeague(input.leagueId, db)
  if (input.decision === 'forfeit' && (!readPirateRules(league.settings).forfeitIllegalLineup || lineupSetsItself(league))) {
    refusal('This league does not forfeit protections for lineup issues.')
  }
  const season = await db.redraftSeason.findUnique({ where: { id: claim.seasonId }, select: { season: true, totalWeeks: true } })
  if (!season) refusal('Claim season not found.')
  const lockAt = await pirateLockAt(String(league.sport), season.season, claim.week, db)
  if (!lockAt) refusal('The period lock is unavailable. Record the game schedule before ruling.')
  const key = { leagueId: claim.leagueId, seasonId: claim.seasonId, week: claim.week, rosterId: claim.loserRosterId }
  return db.$transaction(async (tx) => {
    const current = await tx.pirateClaim.findUnique({ where: { id: claim.id }, select: { status: true, playerId: true, resolutionNote: true } })
    if (!current || !['awaiting_selection', 'selection_expired', 'pending', 'countered'].includes(current.status)) refusal('The claim changed while you were ruling.')
    if (input.automaticEvidenceIds) {
      const ruled = await tx.redraftLeagueTransaction.findFirst({ where: {
        leagueId: claim.leagueId, seasonId: claim.seasonId, rosterId: claim.loserRosterId, type: 'pirate_lineup_ruling',
        metadata: { path: ['week'], equals: claim.week },
      }, select: { id: true } })
      if (ruled) return { decision: input.decision, reason: 'A recorded ruling already takes precedence.', reopenedSelection: false }
    }
    const set = await tx.pirateProtectionSet.findUnique({ where: { leagueId_seasonId_week_rosterId: key } })
    if (set?.status === 'void' && set.voidReason !== 'illegal_lineup') refusal('This protection set was voided for another rule; a lineup ruling cannot restore it.')
    let reopened = false
    if (input.decision === 'forfeit') {
      if (set?.status === 'active') {
        await tx.pirateProtectionSet.update({ where: { id: set.id }, data: { status: 'void', voidReason: 'illegal_lineup', actorUserId: input.actorUserId } })
      } else if (!set) {
        await tx.pirateProtectionSet.create({ data: { ...key, lockAt, playerIds: [], status: 'void', voidReason: 'illegal_lineup', actorUserId: input.actorUserId } })
      }
    } else if (set?.status === 'void' && set.voidReason === 'illegal_lineup') {
      const restoredIds = Array.isArray(set.playerIds) ? set.playerIds.filter((id): id is string => typeof id === 'string') : []
      if (current.playerId && restoredIds.includes(current.playerId)) {
        const now = input.now ?? new Date()
        const changed = await tx.pirateClaim.updateMany({
          where: { id: claim.id, status: current.status },
          data: { status: 'awaiting_selection', playerId: null, offeredPlayerId: null, counterPlayerId: null,
            selectedAt: null, respondedAt: null, deadlineAt: null,
            selectionDeadlineAt: await pirateWindowEnd({
              sport: league.sport, season: season.season, week: claim.week, totalWeeks: season.totalWeeks,
              hours: readPirateRules(league.settings).selectionHours, now, leadMs: SELECTION_LEAD_MS, floorMs: SELECTION_FLOOR_MS,
            }, tx),
            resolutionNote: [current.resolutionNote, 'Lineup ruling restored a protected player; winner selection reopened.'].filter(Boolean).join(' ') },
        })
        if (changed.count !== 1) refusal('The claim changed while you were ruling.')
        reopened = true
      }
      await tx.pirateProtectionSet.update({ where: { id: set.id }, data: { status: 'active', voidReason: null, actorUserId: input.actorUserId } })
    }
    await tx.redraftLeagueTransaction.create({ data: {
      leagueId: claim.leagueId, seasonId: claim.seasonId, rosterId: claim.loserRosterId,
      type: 'pirate_lineup_ruling',
      metadata: { claimId: claim.id, week: claim.week, decision: input.decision, reason,
        actorUserId: input.actorUserId, recordedAt: (input.now ?? new Date()).toISOString(),
        source: input.automaticEvidenceIds ? 'automatic' : 'commissioner', evidenceIds: input.automaticEvidenceIds ?? [],
        previousProtectionStatus: set?.status ?? null, previousVoidReason: set?.voidReason ?? null, reopenedSelection: reopened },
    } })
    return { decision: input.decision, reason, reopenedSelection: reopened }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

/** Automatic evidence never replaces a commissioner's recorded ruling. */
async function applyAutomaticPirateLineupRulings(leagueId: string, db: Db) {
  const league = await nativePirateLeague(leagueId, db)
  if (!readPirateRules(league.settings).forfeitIllegalLineup || lineupSetsItself(league)) return
  const claims = await db.pirateClaim.findMany({ where: { leagueId,
    status: { in: ['awaiting_selection', 'selection_expired', 'pending', 'countered'] } },
    orderBy: { createdAt: 'desc' }, take: 50 })
  for (const claim of claims) {
    const ruled = await db.redraftLeagueTransaction.findFirst({ where: { leagueId, seasonId: claim.seasonId,
      rosterId: claim.loserRosterId, type: 'pirate_lineup_ruling', metadata: { path: ['week'], equals: claim.week } }, select: { id: true } })
    if (ruled) continue
    const protection = await db.pirateProtectionSet.findUnique({ where: { leagueId_seasonId_week_rosterId: {
      leagueId, seasonId: claim.seasonId, week: claim.week, rosterId: claim.loserRosterId,
    } }, select: { status: true, voidReason: true } })
    if (protection?.status === 'void') continue
    const finding = await assessPirateLineupEvidence({ leagueId, seasonId: claim.seasonId,
      rosterId: claim.loserRosterId, week: claim.week }, db)
    if (finding?.decision !== 'forfeit') continue
    await commissionerRulePirateLineup({ leagueId, claimId: claim.id, actorUserId: 'system:pirate-lineup', decision: 'forfeit',
      reason: `${finding.reason} Lock evidence: ${finding.eventAt}. ${finding.issues.join('; ')}`.slice(0, 1000),
      automaticEvidenceIds: finding.evidenceIds }, db)
  }
}

async function assertClaimablePlayer(claim: {
  leagueId: string; seasonId: string; week: number; loserRosterId: string
}, playerId: string, db: Db = prisma) {
  const player = await db.redraftRosterPlayer.findFirst({
    where: { rosterId: claim.loserRosterId, playerId, droppedAt: null },
    select: { id: true, playerName: true },
  })
  if (!player) refusal('That player is no longer on the losing roster.')
  const set = await db.pirateProtectionSet.findUnique({
    where: { leagueId_seasonId_week_rosterId: {
      leagueId: claim.leagueId, seasonId: claim.seasonId, week: claim.week, rosterId: claim.loserRosterId,
    } },
    select: { playerIds: true, status: true },
  })
  if (protectedIds(set).includes(playerId)) refusal('That player was protected for this matchup.')
  const [league, season] = await Promise.all([
    db.league.findUnique({ where: { id: claim.leagueId }, select: { sport: true } }),
    db.redraftSeason.findUnique({ where: { id: claim.seasonId }, select: { season: true } }),
  ])
  if (!league || !season) refusal('The claim season is unavailable.')
  const lockAt = await pirateLockAt(league.sport, season.season, claim.week, db)
  if (!lockAt) refusal('The matchup schedule is unavailable. Try again after it is verified.')
  const players = await pirateRosterAtLock(db, { ...claim, rosterId: claim.loserRosterId }, lockAt)
  if (!players.includes(playerId)) refusal('That player did not belong to the losing roster at the matchup lock.')
  return player
}

/**
 * Two weeks' steals can be open against one team at once, and the same player cannot settle for both. Asked when a
 * player is picked, never at the transfer: there, two older picks of one player would each wait on the other.
 */
async function assertNotInAnotherSteal(claim: { id: string; loserRosterId: string }, playerId: string, db: Prisma.TransactionClient) {
  const other = await db.pirateClaim.findFirst({
    where: { id: { not: claim.id }, loserRosterId: claim.loserRosterId, playerId, status: { in: RESERVED_CLAIM_STATES } },
    select: { id: true },
  })
  if (other) refusal('That player is already part of another steal.')
}

async function selectPirateClaimInternal(input: {
  claimId: string; actorUserId: string; playerId: string; offeredPlayerId?: string | null; now?: Date; automatic?: boolean
}, db: Db, commissionerOverride: boolean) {
  const claim = await db.pirateClaim.findUnique({ where: { id: input.claimId } })
  if (!claim || !(claim.status === 'awaiting_selection' || commissionerOverride && claim.status === 'selection_expired')) refusal('This claim is no longer open for selection.')
  const league = await nativePirateLeague(claim.leagueId, db)
  const rules = readPirateRules(league.settings)
  if (!commissionerOverride && !input.automatic && rules.claimTiming === 'before_matchup' && !isReopenedSteal(claim)) {
    refusal('This league uses the private ranking saved before the matchup.')
  }
  if (!commissionerOverride) await managedRoster(claim.seasonId, claim.winnerRosterId, input.actorUserId, db)
  const now = input.now ?? new Date()
  const matchup = await readClaimMatchup(claim, db)
  if (!matchup || matchup.status !== 'final' || winnerOfMatchup(matchup) !== claim.winnerRosterId) {
    refusal('The finalized matchup no longer names this winner. Wait for score correction review.')
  }
  if (!commissionerOverride && claim.selectionDeadlineAt && now >= claim.selectionDeadlineAt) refusal('The winner selection deadline has passed. Ask the commissioner to review this claim.')
  if (!commissionerOverride && hasStealLimits(rules)) {
    // Two weeks' claims can be open at once; the second pick may be the one past the limit.
    const refused = stealLimitReason(rules, claim, await readUsedSteals(db, claim.seasonId))
    if (refused && input.automatic) {
      await db.pirateClaim.updateMany({ where: { id: claim.id, status: 'awaiting_selection' }, data: { status: 'passed', resolutionNote: refused } })
      return db.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })
    }
    if (refused) refusal(refused)
  }
  await assertClaimablePlayer(claim, input.playerId, db)
  await assertNotInAnotherSteal(claim, input.playerId, db)
  if (input.offeredPlayerId) {
    const offered = await db.redraftRosterPlayer.findFirst({
      where: { rosterId: claim.winnerRosterId, playerId: input.offeredPlayerId, droppedAt: null },
      select: { id: true },
    })
    if (!offered) refusal('The offered player is not on your roster.')
  }
  const season = await db.redraftSeason.findUnique({
    where: { id: claim.seasonId }, select: { id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })
  const deadlineAt = season
    ? await pirateWindowEnd({ sport: league.sport, season: season.season, totalWeeks: season.totalWeeks,
      week: isReopenedSteal(claim) ? await reopenedWindowWeek(claim.week, league, season, now, db) : claim.week,
      hours: rules.claimHours, now, leadMs: RESPONSE_LEAD_MS, floorMs: RESPONSE_FLOOR_MS }, db)
    : new Date(now.getTime() + rules.claimHours * HOUR_MS)
  const updated = await db.pirateClaim.updateMany({
    where: { id: claim.id, status: claim.status, updatedAt: claim.updatedAt },
    data: {
      playerId: input.playerId, offeredPlayerId: input.offeredPlayerId ?? null,
      selectedAt: now, deadlineAt, status: 'pending',
      ...(commissionerOverride ? { resolutionNote: `Commissioner ${input.actorUserId} selected a player for the winner.` } : {}),
    },
  })
  if (updated.count !== 1) {
    if (input.automatic) return db.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })
    refusal('This claim was selected by another request.')
  }
  if (!commissionerOverride && !input.automatic) {
    await recordPirateManagerAction(db, { ...claim, rosterId: claim.winnerRosterId, actorUserId: input.actorUserId, action: 'claim_selected' })
      .catch((error) => console.warn('[pirate] could not record claim selection activity', error))
  }
  await queuePirateClaimReminders(claim.leagueId, db).catch((error) => console.warn('[pirate] claim reminder queue failed', error))
  return db.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })
}

export async function selectPirateClaim(input: {
  claimId: string; actorUserId: string; playerId: string; offeredPlayerId?: string | null; now?: Date
}, db: Db = prisma) {
  return selectPirateClaimInternal(input, db, false)
}

/** Caller must pass the authenticated commissioner after the route-level commissioner gate. */
export async function commissionerSelectPirateClaim(input: {
  leagueId: string; claimId: string; actorUserId: string; playerId: string; now?: Date
}, db: Db = prisma) {
  const claim = await db.pirateClaim.findFirst({ where: { id: input.claimId, leagueId: input.leagueId }, select: { id: true } })
  if (!claim) refusal('Claim not found in this league.')
  return selectPirateClaimInternal({ ...input, offeredPlayerId: null }, db, true)
}

/** Void preserves the record and releases a selected player's claim reservation. */
export async function commissionerVoidPirateClaim(input: {
  leagueId: string; claimId: string; actorUserId: string; reason: string; now?: Date
}, db: Db = prisma) {
  const reason = input.reason.trim()
  if (reason.length < 5 || reason.length > 500) refusal('Provide a reason between 5 and 500 characters.')
  const existing = await db.pirateClaim.findFirst({
    where: { id: input.claimId, leagueId: input.leagueId },
    select: { resolutionNote: true },
  })
  if (!existing) refusal('Claim not found in this league.')
  const updated = await db.pirateClaim.updateMany({
      where: { id: input.claimId, leagueId: input.leagueId, status: { in: ['awaiting_selection', 'selection_expired', 'pending', 'countered', 'queued'] } },
    data: { status: 'void', resolutionNote: [existing.resolutionNote, `Commissioner ${input.actorUserId} voided the claim: ${reason}`].filter(Boolean).join(' '), respondedAt: input.now ?? new Date() },
  })
  if (updated.count !== 1) refusal('This claim cannot be voided.')
  return db.pirateClaim.findUniqueOrThrow({ where: { id: input.claimId } })
}

/**
 * Give a winner who forgot to pick another chance. Never for a pass they chose, and never past a league limit:
 * the season's end, the steal caps, a corrected score, or a losing team with nobody left to take.
 */
export async function commissionerRestorePirateClaim(input: {
  leagueId: string; claimId: string; actorUserId: string; reason: string; now?: Date
}, db: Db = prisma) {
  const reason = input.reason.trim()
  if (reason.length < 5 || reason.length > 500) refusal('Provide a reason between 5 and 500 characters.')
  const now = input.now ?? new Date()
  const claim = await db.$transaction(async (tx) => {
    const client = tx as unknown as Db
    const missed = await tx.pirateClaim.findFirst({ where: { id: input.claimId, leagueId: input.leagueId } })
    if (!missed) refusal('Claim not found in this league.')
    if (!isMissedSteal(missed)) refusal('Only a steal the winner forgot to make can be reopened.')
    const state = await pirateWeekState(input.leagueId, client)
    if (missed.seasonId !== state.season.id) refusal('The season is over, so this steal can’t be reopened.')
    const season = await tx.redraftSeason.findUniqueOrThrow({ where: { id: missed.seasonId }, select: { status: true } })
    const over = stealsOverReason(state, season.status, now)
    if (over) refusal(over)
    const matchup = await readClaimMatchup(missed, client)
    if (!matchup || matchup.status !== 'final' || winnerOfMatchup(matchup) !== missed.winnerRosterId) {
      refusal('The final score no longer names this winner.')
    }
    if (hasStealLimits(state.rules)) {
      const refused = stealLimitReason(state.rules, missed, await readUsedSteals(tx, missed.seasonId))
      if (refused) refusal(refused)
    }
    if (!await hasPlayerLeftToSteal(missed, client)) {
      refusal('Nobody from that week can still be taken. Every player left, was protected, or is in another steal.')
    }
    const selectionDeadlineAt = await pirateWindowEnd({
      sport: state.league.sport, season: state.season.season, totalWeeks: state.season.totalWeeks,
      week: await reopenedWindowWeek(missed.week, state.league, state.season, now, tx),
      hours: state.rules.selectionHours, now, leadMs: SELECTION_LEAD_MS, floorMs: SELECTION_FLOOR_MS,
    }, tx)
    const changed = await tx.pirateClaim.updateMany({
      where: { id: missed.id, status: 'passed', updatedAt: missed.updatedAt },
      data: { status: 'awaiting_selection', selectionDeadlineAt, resolutionNote: `${REOPENED_STEAL_NOTE} Reason: ${reason}` },
    })
    if (changed.count !== 1) refusal('Another action changed this claim.')
    await tx.redraftLeagueTransaction.create({ data: {
      leagueId: missed.leagueId, seasonId: missed.seasonId, rosterId: missed.winnerRosterId, type: 'pirate_claim_restored',
      metadata: { pirateClaimId: missed.id, week: missed.week, loserRosterId: missed.loserRosterId, actorUserId: input.actorUserId,
        reason, previousNote: missed.resolutionNote, selectionDeadlineAt: selectionDeadlineAt.toISOString() },
    } })
    return tx.pirateClaim.findUniqueOrThrow({ where: { id: missed.id } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  await queueReopenedStealNotices(claim, reason, now, db)
    .catch((error) => console.warn('[pirate] reopened steal notices failed', error))
  return claim
}

async function hasPlayerLeftToSteal(claim: PirateClaim, db: Db): Promise<boolean> {
  const roster = await db.redraftRosterPlayer.findMany({
    where: { rosterId: claim.loserRosterId, droppedAt: null }, select: { playerId: true },
  })
  for (const { playerId } of roster) {
    try {
      await assertClaimablePlayer(claim, playerId, db)
      await assertNotInAnotherSteal(claim, playerId, db)
      return true
    } catch (error) {
      // "That player …" is about one player. Anything else, such as a missing schedule, stops the reopening.
      if (!(error instanceof Error) || !error.message.startsWith('That player')) throw error
    }
  }
  return false
}

/** Both managers hear about it: one has a pick to make, the other has players at risk again. */
async function queueReopenedStealNotices(claim: PirateClaim, reason: string, now: Date, db: Db) {
  const rosters = await db.redraftRoster.findMany({
    where: { id: { in: [claim.winnerRosterId, claim.loserRosterId] } },
    select: { id: true, ownerId: true, ownerName: true, teamName: true },
  })
  const winner = rosters.find((roster) => roster.id === claim.winnerRosterId)
  const loser = rosters.find((roster) => roster.id === claim.loserRosterId)
  const name = (roster: typeof winner) => roster?.teamName || roster?.ownerName || 'your opponent'
  const why = reason.length > 140 ? `${reason.slice(0, 139)}…` : reason
  // A second reopening is a new notice, so the time is part of its key.
  const shared = { leagueId: claim.leagueId, claimId: claim.id, key: `${claim.id}:${now.getTime()}`, expiresAt: claim.selectionDeadlineAt ?? undefined }
  if (winner?.ownerId) await enqueuePirateReminder(db, { ...shared, userId: winner.ownerId, event: 'pirate_claim_restored',
    title: 'Your missed steal is open again',
    body: `Your commissioner reopened your Week ${claim.week} steal from ${name(loser)}. Pick a player before the new deadline. Commissioner’s reason: ${why}` })
  if (loser?.ownerId) await enqueuePirateReminder(db, { ...shared, userId: loser.ownerId, event: 'pirate_claim_restored_against',
    title: 'A missed steal is open again',
    body: `Week ${claim.week}: ${name(winner)} can still take an unlocked player from you. Commissioner’s reason: ${why}` })
}

/** Retry a failed automatic transfer after its response window has elapsed. */
export async function commissionerRetryPirateClaim(input: {
  leagueId: string; claimId: string; actorUserId: string; now?: Date
}, db: Db = prisma) {
  const now = input.now ?? new Date()
  const claim = await db.pirateClaim.findFirst({
    where: { id: input.claimId, leagueId: input.leagueId, status: { in: ['pending', 'countered', 'queued'] } },
    select: { deadlineAt: true },
  })
  if (!claim?.deadlineAt || claim.deadlineAt > now) refusal('The claim response window has not ended.')
  return settlePirateClaim({ claimId: input.claimId, timeout: true, note: `Commissioner ${input.actorUserId} retried the overdue claim.`, now }, db)
}

/** Close the old membership so a corrected box score still finds the original roster. */
async function movePiratePlayer(
  tx: Prisma.TransactionClient,
  player: RedraftRosterPlayer,
  rosterId: string,
  acquisitionType: string,
  now: Date,
) {
  await tx.redraftRosterPlayer.update({ where: { id: player.id }, data: { droppedAt: now } })
  await tx.redraftRosterPlayer.create({
    data: {
      rosterId, acquisitionType, playerId: player.playerId, playerName: player.playerName,
      position: player.position, team: player.team, sport: player.sport, slotType: 'BENCH',
      injuryStatus: player.injuryStatus, byeWeek: player.byeWeek, isKept: player.isKept, addedAt: now,
    },
  })
}

type SettlementDecision =
  | { timeout: true }
  | { timeout?: false; action: 'accept' | 'accept_counter' | 'decline_counter'; expected: PirateClaim }

export async function settlePirateClaim(input: {
  claimId: string
  note: string
  now?: Date
} & SettlementDecision, db: Db = prisma) {
  const now = input.now ?? new Date()
  return db.$transaction(async (tx) => {
    const claim = await tx.pirateClaim.findUnique({ where: { id: input.claimId } })
    if (!claim || !['pending', 'countered', 'queued'].includes(claim.status) || !claim.playerId) refusal('This claim is not ready to settle.')
    const league = await tx.league.findUniqueOrThrow({ where: { id: claim.leagueId }, select: { sport: true, settings: true, rosterSize: true } })
    const season = await tx.redraftSeason.findUniqueOrThrow({
      where: { id: claim.seasonId },
      select: { id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true, status: true },
    })
    const matchup = await readClaimMatchup(claim, tx as unknown as Db)
    if (!matchup || matchup.status !== 'final' || winnerOfMatchup(matchup) !== claim.winnerRosterId) {
      refusal('The finalized matchup no longer names this winner. Transfer was stopped for score correction review.')
    }
    await assertClaimablePlayer(claim, claim.playerId, tx as unknown as Db)
    const claimed = await tx.redraftRosterPlayer.findFirst({
      where: { rosterId: claim.loserRosterId, playerId: claim.playerId, droppedAt: null },
    })
    if (!claimed) refusal('The claimed player has left the losing roster.')
    // Recheck the deadline and offer here. A counter or ruling can arrive after the worker's initial read.
    if (input.timeout && (!claim.deadlineAt || claim.deadlineAt > now)) refusal('The claim response window has not ended.')
    let returnPlayerId: string | null
    if ('expected' in input) {
      // The response was authorized before opening this transaction. Never
      // apply an old acceptance to a counter, replacement pick or reopened claim.
      const expected = input.expected
      if (claim.status !== (input.action === 'accept' ? 'pending' : 'countered') ||
          claim.updatedAt.getTime() !== expected.updatedAt.getTime() ||
          claim.playerId !== expected.playerId || claim.offeredPlayerId !== expected.offeredPlayerId ||
          claim.counterPlayerId !== expected.counterPlayerId) {
        refusal('The claim changed. Review the latest offer before responding.')
      }
      if (input.action === 'accept_counter' && !claim.counterPlayerId) refusal('No counteroffer is open.')
      returnPlayerId = input.action === 'accept' ? claim.offeredPlayerId :
        input.action === 'accept_counter' ? claim.counterPlayerId : null
    } else if (claim.status === 'queued') {
      returnPlayerId = claim.settledReturnPlayerId
    } else {
      returnPlayerId = readPirateRules(league.settings).exchangeRequiresConsent
        ? null
        : await pirateOfferOnTimeout(claim, tx)
    }
    // A counter can outlive a protection change. Voluntary winner offers
    // remain distinct from players requested by the losing manager.
    if (returnPlayerId && returnPlayerId === claim.counterPlayerId) {
      await assertCounterUnprotected(tx, claim, returnPlayerId)
    }
    const returning = returnPlayerId
      ? await tx.redraftRosterPlayer.findFirst({
          where: { rosterId: claim.winnerRosterId, playerId: returnPlayerId, droppedAt: null },
        })
      : null
    if (returnPlayerId && !returning) refusal('The return player has left the winning roster.')
    if (season.status !== 'complete' && claim.week < season.totalWeeks) {
      const period = await pirateScoringPeriod(league, season, tx)
      const nextWeek = Math.max(claim.week + 1, period.week)
      const nextLock = nextWeek === period.week ? period.lockAt : await pirateLockAt(league.sport, season.season, nextWeek, tx)
      // A known kickoff is safe: move onto the bench and retain the outgoing
      // membership for historical scoring. Only a missing schedule needs a retry.
      if (!nextLock) {
        const queued = await tx.pirateClaim.updateMany({
          where: { id: claim.id, status: claim.status, updatedAt: claim.updatedAt },
          data: { status: 'queued', settledReturnPlayerId: returnPlayerId ?? null,
            deadlineAt: new Date(now.getTime() + 15 * 60_000), respondedAt: claim.respondedAt ?? now,
            resolutionNote: claim.status === 'queued' ? claim.resolutionNote :
              [claim.resolutionNote, input.note, 'Transfer queued pending schedule verification.'].filter(Boolean).join(' ') },
        })
        if (queued.count !== 1) refusal('The claim changed before its transfer was queued.')
        return tx.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })
      }
    }
    const reserved = await tx.pirateClaim.updateMany({
      where: { id: claim.id, status: claim.status, updatedAt: claim.updatedAt },
      data: { status: 'processing' },
    })
    if (reserved.count !== 1) refusal('This claim is already being processed.')

    await movePiratePlayer(tx, claimed, claim.winnerRosterId, 'pirate', now)
    if (returning) await movePiratePlayer(tx, returning, claim.loserRosterId, 'pirate_trade', now)
    const mirrors = await tx.roster.findMany({
      where: { redraftRosterId: { in: [claim.winnerRosterId, claim.loserRosterId] } },
      select: { id: true, redraftRosterId: true, playerData: true },
    })
    const winnerMirror = mirrors.find((row) => row.redraftRosterId === claim.winnerRosterId)
    const loserMirror = mirrors.find((row) => row.redraftRosterId === claim.loserRosterId)
    if (winnerMirror) {
      const data = returnPlayerId
        ? removePlayerFromRosterData(winnerMirror.playerData, returnPlayerId)
        : winnerMirror.playerData
      await tx.roster.update({
        where: { id: winnerMirror.id },
        data: { playerData: addPlayerToRosterData(data, claim.playerId) as Prisma.InputJsonValue },
      })
    }
    if (loserMirror) {
      const data = removePlayerFromRosterData(loserMirror.playerData, claim.playerId)
      await tx.roster.update({
        where: { id: loserMirror.id },
        data: { playerData: returnPlayerId ? addPlayerToRosterData(data, returnPlayerId) as Prisma.InputJsonValue : data as Prisma.InputJsonValue },
      })
    }
    const metadata = {
      pirateClaimId: claim.id, matchupId: claim.matchupId, playoffMatchupId: claim.playoffMatchupId, week: claim.week,
      claimedPlayerId: claim.playerId, returnPlayerId: returnPlayerId ?? null, note: input.note,
    } as Prisma.InputJsonValue
    await tx.redraftLeagueTransaction.createMany({
      data: [
        { leagueId: claim.leagueId, seasonId: claim.seasonId, rosterId: claim.winnerRosterId, type: 'pirate_claim', metadata },
        { leagueId: claim.leagueId, seasonId: claim.seasonId, rosterId: claim.loserRosterId, type: 'pirate_loss', metadata },
      ],
    })
    const maxRoster = league.rosterSize && league.rosterSize > 0 ? league.rosterSize
      : resolveRedraftRosterConfig(String(league.sport), league.settings).maxRosterSize
    const winnerCount = await tx.redraftRosterPlayer.count({ where: { rosterId: claim.winnerRosterId, droppedAt: null } })
    const graceHours = readPirateRules(league.settings).overflowGraceHours
    return tx.pirateClaim.update({
      where: { id: claim.id },
      data: { status: 'transferred', settledReturnPlayerId: returnPlayerId ?? null,
        overflowGraceUntil: winnerCount > maxRoster ? new Date(now.getTime() + graceHours * 60 * 60 * 1000) : null,
        transferredAt: now, respondedAt: claim.respondedAt ?? now, resolutionNote: [claim.resolutionNote, input.note].filter(Boolean).join(' ') },
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

/** Reverse only a completed claim whose finalized matchup no longer names its original winner. */
export async function commissionerReversePirateClaim(input: {
  leagueId: string; claimId: string; actorUserId: string; reason: string; now?: Date
}, db: Db = prisma) {
  const reason = input.reason.trim()
  if (reason.length < 5 || reason.length > 500) refusal('Provide a score correction reason between 5 and 500 characters.')
  const now = input.now ?? new Date()
  const reversed = await db.$transaction(async (tx) => {
    const claim = await tx.pirateClaim.findFirst({ where: { id: input.claimId, leagueId: input.leagueId } })
    if (!claim || claim.status !== 'transferred' || !claim.playerId) refusal('Only a completed steal can be reversed.')
    const matchup = await readClaimMatchup(claim, tx as unknown as Db)
    if (!matchup || matchup.status !== 'final') refusal('The corrected matchup must be final.')
    const correctedWinner = winnerOfMatchup(matchup)
    if (correctedWinner === claim.winnerRosterId) refusal('The final score still names the original winner.')
    const stolen = await tx.redraftRosterPlayer.findFirst({
      where: { rosterId: claim.winnerRosterId, playerId: claim.playerId, droppedAt: null },
    })
    if (!stolen) refusal('The stolen player has moved again. Resolve the roster conflict before reversing.')
    const returned = claim.settledReturnPlayerId ? await tx.redraftRosterPlayer.findFirst({
      where: { rosterId: claim.loserRosterId, playerId: claim.settledReturnPlayerId, droppedAt: null },
    }) : null
    if (claim.settledReturnPlayerId && !returned) refusal('The exchanged player has moved again. Resolve the roster conflict before reversing.')
    const reserved = await tx.pirateClaim.updateMany({ where: { id: claim.id, status: 'transferred' }, data: { status: 'reversing' } })
    if (reserved.count !== 1) refusal('Another action changed this claim.')
    await movePiratePlayer(tx, stolen, claim.loserRosterId, 'pirate_reversal', now)
    if (returned) await movePiratePlayer(tx, returned, claim.winnerRosterId, 'pirate_reversal', now)
    const mirrors = await tx.roster.findMany({ where: { redraftRosterId: { in: [claim.winnerRosterId, claim.loserRosterId] } },
      select: { id: true, redraftRosterId: true, playerData: true } })
    for (const mirror of mirrors) {
      const isWinner = mirror.redraftRosterId === claim.winnerRosterId
      const removed = removePlayerFromRosterData(mirror.playerData, isWinner ? claim.playerId : claim.settledReturnPlayerId ?? '')
      const restored = isWinner ? claim.settledReturnPlayerId : claim.playerId
      await tx.roster.update({ where: { id: mirror.id }, data: {
        playerData: (restored ? addPlayerToRosterData(removed, restored) : removed) as Prisma.InputJsonValue,
      } })
    }
    const metadata = { pirateClaimId: claim.id, matchupId: claim.matchupId, playoffMatchupId: claim.playoffMatchupId, week: claim.week,
      stolenPlayerId: claim.playerId, returnedPlayerId: claim.settledReturnPlayerId,
      actorUserId: input.actorUserId, correctedWinnerRosterId: correctedWinner, reason } as Prisma.InputJsonValue
    await tx.redraftLeagueTransaction.createMany({ data: [
      { leagueId: claim.leagueId, seasonId: claim.seasonId, rosterId: claim.winnerRosterId, type: 'pirate_reversal', metadata },
      { leagueId: claim.leagueId, seasonId: claim.seasonId, rosterId: claim.loserRosterId, type: 'pirate_reversal', metadata },
    ] })
    return tx.pirateClaim.update({ where: { id: claim.id }, data: {
      status: 'reversed', reversedAt: now, reversedByUserId: input.actorUserId, reversalReason: reason,
      resolutionNote: [claim.resolutionNote, `Reversed by ${input.actorUserId}: ${reason}`].filter(Boolean).join(' '),
    } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  await seedPirateClaims(input.leagueId, db)
  return reversed
}

export async function passPirateClaim(input: { claimId: string; actorUserId: string; now?: Date }, db: Db = prisma) {
  const claim = await db.pirateClaim.findUnique({ where: { id: input.claimId } })
  if (!claim || claim.status !== 'awaiting_selection') refusal('There is no open claim to pass.')
  await managedRoster(claim.seasonId, claim.winnerRosterId, input.actorUserId, db)
  const changed = await db.pirateClaim.updateMany({
    where: { id: claim.id, status: 'awaiting_selection', updatedAt: claim.updatedAt },
    data: { status: 'passed', respondedAt: input.now ?? new Date(), resolutionNote: 'Winner passed on the claim.' },
  })
  if (changed.count !== 1) refusal('The claim changed before your decision was saved.')
  await recordPirateManagerAction(db, { ...claim, rosterId: claim.winnerRosterId, actorUserId: input.actorUserId, action: 'claim_passed' })
    .catch((error) => console.warn('[pirate] could not record claim pass activity', error))
  return db.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })
}

async function assertCounterUnprotected(db: Prisma.TransactionClient, claim: PirateClaim, playerId: string) {
  const set = await db.pirateProtectionSet.findUnique({
    where: { leagueId_seasonId_week_rosterId: {
      leagueId: claim.leagueId, seasonId: claim.seasonId, week: claim.week, rosterId: claim.winnerRosterId,
    } },
    select: { status: true, playerIds: true },
  })
  if (protectedIds(set).includes(playerId)) refusal('That player was protected this week. Ask for one of their unprotected players.')
}

export async function respondToPirateClaim(input: {
  claimId: string; actorUserId: string
  action: 'accept' | 'counter' | 'accept_counter' | 'decline_counter'
  expectedUpdatedAt?: string
  counterPlayerId?: string | null
  now?: Date
}, db: Db = prisma) {
  const claim = await db.pirateClaim.findUnique({ where: { id: input.claimId } })
  if (!claim || !claim.playerId) refusal('Claim not found.')
  const now = input.now ?? new Date()
  if (!['pending', 'countered'].includes(claim.status)) refusal('This claim is no longer accepting responses.')
  const loserAction = input.action === 'accept' || input.action === 'counter'
  await managedRoster(claim.seasonId, loserAction ? claim.loserRosterId : claim.winnerRosterId, input.actorUserId, db)
  if (input.expectedUpdatedAt != null && input.expectedUpdatedAt !== claim.updatedAt.toISOString()) {
    refusal('The claim changed. Refresh the Pirate Deck to review the latest offer.')
  }
  if (claim.deadlineAt && now >= claim.deadlineAt) {
    return settlePirateClaim({ claimId: claim.id, timeout: true,
      note: 'Automatic transfer after claim deadline', now }, db)
  }
  const recordResponse = () => recordPirateManagerAction(db, { ...claim,
    rosterId: loserAction ? claim.loserRosterId : claim.winnerRosterId, actorUserId: input.actorUserId, action: input.action,
  }).catch((error) => console.warn('[pirate] could not record claim response activity', error))
  if (input.action === 'accept') {
    if (claim.status !== 'pending') refusal('The offer is not pending.')
    const result = await settlePirateClaim({ claimId: claim.id, expected: claim, action: 'accept', note: 'Accepted by losing manager', now }, db)
    await recordResponse()
    return result
  }
  if (input.action === 'counter') {
    if (claim.status !== 'pending') refusal('The offer is not pending.')
    if (!input.counterPlayerId) refusal('Choose a player from the winning roster to request.')
    const player = await db.redraftRosterPlayer.findFirst({
      where: { rosterId: claim.winnerRosterId, playerId: input.counterPlayerId, droppedAt: null },
      select: { id: true },
    })
    if (!player) refusal('Requested return player is not on the winning roster.')
    await assertCounterUnprotected(db, claim, input.counterPlayerId)
    const counter = await db.pirateClaim.updateMany({
      where: { id: claim.id, status: 'pending', updatedAt: claim.updatedAt, playerId: claim.playerId, deadlineAt: { gt: now } },
      data: { counterPlayerId: input.counterPlayerId, status: 'countered', respondedAt: now },
    })
    if (counter.count !== 1) refusal('The claim changed before the counteroffer was saved.')
    await recordResponse()
    return db.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })
  }
  if (claim.status !== 'countered') refusal('No counteroffer is open.')
  const result = await settlePirateClaim({
    claimId: claim.id,
    expected: claim, action: input.action,
    note: input.action === 'accept_counter' ? 'Counteroffer accepted' : 'Counteroffer declined; winner keeps the claim',
    now,
  }, db)
  await recordResponse()
  return result
}

export async function maintainPirateClaims(input: { leagueId?: string; now?: Date; limit?: number } = {}, db: Db = prisma) {
  const now = input.now ?? new Date()
  const openClaims = await db.pirateClaim.findMany({ where: {
    ...(input.leagueId ? { leagueId: input.leagueId } : {}),
    status: { in: ['awaiting_selection', 'selection_expired', 'pending', 'countered', 'queued'] },
  }, select: { id: true, leagueId: true, matchupId: true, playoffMatchupId: true, winnerRosterId: true, status: true, resolutionNote: true } })
  const correctedLeagues = new Set<string>()
  for (const claim of openClaims) {
    const matchup = await readClaimMatchup(claim, db)
    if (!matchup || matchup.status !== 'final') continue
    const winner = winnerOfMatchup(matchup)
    if (winner === claim.winnerRosterId) continue
    const changed = await db.pirateClaim.updateMany({ where: { id: claim.id, status: claim.status }, data: {
      status: 'score_corrected', resolutionNote: [claim.resolutionNote, 'Final score correction canceled this open claim.'].filter(Boolean).join(' '),
    } })
    if (changed.count) correctedLeagues.add(claim.leagueId)
  }
  for (const correctedLeagueId of correctedLeagues) await seedPirateClaims(correctedLeagueId, db)
  await db.pirateClaim.updateMany({
    where: { ...(input.leagueId ? { leagueId: input.leagueId } : {}), status: 'awaiting_selection', selectionDeadlineAt: { lte: now } },
    data: { status: 'passed', resolutionNote: MISSED_PICK_NOTE },
  })
  const due = await db.pirateClaim.findMany({
    where: {
      ...(input.leagueId ? { leagueId: input.leagueId } : {}),
      status: { in: ['pending', 'countered', 'queued'] },
      deadlineAt: { lte: now },
    },
    orderBy: { deadlineAt: 'asc' },
    take: input.limit ?? 30,
    select: { id: true },
  })
  let transferred = 0
  let failed = 0
  for (const claim of due) {
    try {
      const settled = await settlePirateClaim({ claimId: claim.id, timeout: true,
        note: 'Automatic transfer after claim deadline', now }, db)
      if (settled.status === 'transferred') transferred += 1
    } catch {
      failed += 1
    }
  }
  await queuePirateOverflowReminders(input.leagueId, now, db).catch((error) => console.warn('[pirate] overflow reminder queue failed', error))
  return { considered: due.length, transferred, failed }
}

/**
 * The return player is the winner's choice, so a winner's offer still goes through when the loser
 * never answers. A counter that nobody accepted keeps the steal one-way, as declining it does. If the
 * offered player has since left the winner's roster, the steal settles one-way rather than failing.
 */
export async function pirateOfferOnTimeout(claim: { status: string; winnerRosterId: string; offeredPlayerId: string | null }, db: Prisma.TransactionClient) {
  if (claim.status !== 'pending' || !claim.offeredPlayerId) return null
  const offered = await db.redraftRosterPlayer.findFirst({
    where: { rosterId: claim.winnerRosterId, playerId: claim.offeredPlayerId, droppedAt: null }, select: { id: true },
  })
  return offered ? claim.offeredPlayerId : null
}

async function queuePirateOverflowReminders(leagueId: string | undefined, now: Date, db: Db) {
  const claims = await db.pirateClaim.findMany({ where: {
    ...(leagueId ? { leagueId } : {}), status: 'transferred', overflowGraceUntil: { lte: now },
    transferredAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
  }, take: 100, select: { id: true, leagueId: true, winnerRosterId: true } })
  for (const claim of claims) {
    const [roster, league] = await Promise.all([
      db.redraftRoster.findUnique({ where: { id: claim.winnerRosterId }, select: { ownerId: true } }),
      db.league.findUnique({ where: { id: claim.leagueId }, select: { sport: true, settings: true, rosterSize: true } }),
    ])
    if (!roster || !league) continue
    const limit = league.rosterSize && league.rosterSize > 0 ? league.rosterSize
      : resolveRedraftRosterConfig(String(league.sport), league.settings).maxRosterSize
    const count = await db.redraftRosterPlayer.count({ where: { rosterId: claim.winnerRosterId, droppedAt: null } })
    if (count <= limit) continue
    await enqueuePirateReminder(db, { leagueId: claim.leagueId, userId: roster.ownerId, event: 'pirate_overflow_due',
      key: claim.id, title: 'Pirate roster needs a drop',
      body: `Your roster has ${count} players with a ${limit}-player limit. Choose whom to drop; no player will be removed automatically.` })
  }
}

function reminderId(event: string, claimOrRosterId: string, userId: string, channel: string) {
  return createHash('sha256').update(`pirate:${event}:${claimOrRosterId}:${userId}:${channel}`).digest('hex')
}

export async function enqueuePirateReminder(db: Db, input: {
  leagueId: string; userId: string; event: string; key: string; title: string; body: string; sendAfter?: Date; expiresAt?: Date
  /** The claim the notice is about, when `key` is not the claim id itself. */
  claimId?: string
  protection?: { seasonId: string; week: number; rosterId: string }
}) {
  const actionHref = `/league/${encodeURIComponent(input.leagueId)}?tab=pirate`
  await db.notificationOutbox.createMany({
    data: (['push', 'in_app'] as const).map((channel) => ({
      id: reminderId(input.event, input.key, input.userId, channel),
      leagueId: input.leagueId, userId: input.userId, channel, eventType: input.event,
      title: input.title, body: input.body, sendAfter: input.sendAfter ?? null,
      metadata: {
        actionHref, actionLabel: 'Open Pirate Deck', notificationCategory: 'league_announcements',
        expiresAt: input.expiresAt?.toISOString(),
        ...(input.protection ? { pirateProtection: input.protection } : { pirateClaimId: input.claimId ?? input.key }),
      },
    })),
    skipDuplicates: true,
  })
}

export async function queuePirateClaimReminders(leagueId: string, db: Db = prisma) {
  const claims = await db.pirateClaim.findMany({
    where: { leagueId, status: { in: ['awaiting_selection', 'pending', 'countered'] } },
    select: { id: true, status: true, winnerRosterId: true, loserRosterId: true, selectionDeadlineAt: true, deadlineAt: true, resolutionNote: true },
  })
  if (!claims.length) return
  const rosters = await db.redraftRoster.findMany({
    where: { id: { in: claims.flatMap((claim) => [claim.winnerRosterId, claim.loserRosterId]) } },
    select: { id: true, ownerId: true },
  })
  const owner = new Map(rosters.map((roster) => [roster.id, roster.ownerId]))
  for (const claim of claims) {
    if (claim.status === 'awaiting_selection') {
      if (isReopenedSteal(claim)) continue // The winner heard about it when it was reopened.
      const userId = owner.get(claim.winnerRosterId)
      if (userId) await enqueuePirateReminder(db, { leagueId, userId, event: 'pirate_claim_created', key: claim.id,
        title: 'Your Pirate claim is ready', body: 'Choose an unprotected player before the selection deadline.', expiresAt: claim.selectionDeadlineAt ?? undefined })
    } else if (claim.deadlineAt) {
      const countered = claim.status === 'countered'
      const userId = owner.get(countered ? claim.winnerRosterId : claim.loserRosterId)
      if (!userId) continue
      const event = countered ? 'pirate_claim_counter' : 'pirate_claim_response'
      await enqueuePirateReminder(db, {
        leagueId, userId, event, key: claim.id, expiresAt: claim.deadlineAt,
        title: countered ? 'You received a Pirate counteroffer' : 'A player has been claimed',
        body: countered ? 'Decide whether to send a player back before the claim closes.' : 'Accept or counter before the player transfers automatically.',
      })
      const reminderAt = new Date(claim.deadlineAt.getTime() - 2 * 60 * 60 * 1000)
      if (reminderAt > new Date()) await enqueuePirateReminder(db, {
        leagueId, userId, event: event + '_reminder', key: claim.id,
        title: 'Pirate claim closes soon', sendAfter: reminderAt, expiresAt: claim.deadlineAt,
        body: countered ? 'You have about two hours left to answer the counteroffer.' : 'You have about two hours left to accept or counter.',
      })
    }
  }
}

export async function queuePirateProtectionReminders(leagueId: string, db: Db = prisma) {
  const state = await pirateWeekState(leagueId, db)
  if (state.rules.weeklyCommissionerSummary && state.week > 1) {
    const owner = state.league.userId
    const key = `${state.season.id}:${state.week - 1}`
    const delivered = await db.notificationOutbox.findUnique({
      where: { id: reminderId('pirate_weekly_summary', key, owner, 'in_app') }, select: { id: true },
    })
    if (!delivered) {
      const { pirateCommissionerPlan } = await import('./commissionerReport')
      if (await pirateCommissionerPlan(db, owner)) {
        const period = { leagueId, seasonId: state.season.id, week: state.week - 1 }
        const counts = await db.pirateClaim.groupBy({ by: ['status'], where: period, _count: { _all: true } })
        const count = (status: string) => counts.find((entry) => entry.status === status)?._count._all ?? 0
        await enqueuePirateReminder(db, {
          leagueId, userId: owner, event: 'pirate_weekly_summary', key,
          title: `Pirate League week ${period.week}`,
          body: `${count('transferred')} transfers, ${count('passed')} passes, and ${count('queued')} queued. Open the Deck for current status.`,
        })
      }
    }
  }
  if (!state.enabled || !state.lockAt || state.lockAt <= new Date()) return
  const rosters = await db.redraftRoster.findMany({ where: { seasonId: state.season.id }, select: { id: true, ownerId: true } })
  const remindAt = new Date(state.lockAt.getTime() - 2 * 60 * 60 * 1000)
  for (const roster of rosters) if (roster.ownerId) {
    await enqueuePirateReminder(db, { leagueId, userId: roster.ownerId, event: 'pirate_protection_reminder',
      key: `${state.season.id}:${state.week}:${roster.id}`, title: 'Lock your Pirate crew',
      protection: { seasonId: state.season.id, week: state.week, rosterId: roster.id },
      body: 'Choose your protected players before the first game starts.', sendAfter: remindAt, expiresAt: state.lockAt })
  }
}
