import 'server-only'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { seasonIsComplete } from '@/lib/league-import/seasonPlacement'
import { medianGameChangeRefusal } from '@/lib/redraft/medianGameSwitch'
import { normalizeRedraftSeasonStatus } from '@/lib/redraft/seasonStatus'
import { storylineEntitled } from '@/lib/storyline-studio/storylineService'
import { readPositionReplay } from './positionReplay'
import { applyReplayedRule, findScoringReplay, replayedRuleLabel } from './scoringReplayService'
import { countBindingPoll, decidedParityIds, object, PARITY_KEY, PARITY_POLL_SUBTYPE, readParityDecision, replayMedianRule, setParityDecision, type ParityChoice, type ParityDecision } from './parityWorkflow'

type Tx = Prisma.TransactionClient
const RULE_SELECT = { id: true, settings: true, sport: true, platform: true, leagueType: true, leagueVariant: true,
  bestBallMode: true, guillotineMode: true, survivorMode: true, scoring: true, medianGame: true, isDynasty: true } as const
type RuleLeague = Prisma.LeagueGetPayload<{ select: typeof RULE_SELECT }>
const BEFORE_SEASON = new Set(['setup', 'pre_draft', 'post_draft', 'drafting'])
const DAY = 86_400_000

function supportsMedianFormat(league: RuleLeague) {
  // These formats decide their season and advancement with their own standings rules.
  if (/survivor|guillotine|zombie|pirate|tournament|devy|c2c|big.brother/i.test([league.leagueType, league.leagueVariant].join(' '))) return false
  return !league.guillotineMode && !league.survivorMode && !isBestBallLeagueRow(league) &&
    weeklyFormat(league) === 'head-to-head' && !/roto|categor|season.points/i.test(league.scoring ?? '')
}

function supportsRule(league: RuleLeague) {
  return isNativePlatform(league.platform) && supportsMedianFormat(league)
}

async function canPrepareMedianGame(db: Tx, season: { id: string; status: string; currentWeek: number }) {
  if (season.currentWeek > 1) return false
  if (!BEFORE_SEASON.has(season.status) && normalizeRedraftSeasonStatus(season.status) !== 'active') return false
  const started = await db.redraftMatchup.findFirst({ where: {
    seasonId: season.id, isMedianMatchup: false,
    OR: [{ status: { notIn: ['scheduled', 'pending'] } }, { homeScore: { not: 0 } }, { awayScore: { not: 0 } }],
  }, select: { id: true } })
  return !started
}

async function findParityRecommendation(db: Tx, league: RuleLeague) {
  if (!supportsRule(league) || league.medianGame === true) return null
  const seasons = await db.redraftSeason.findMany({ where: { leagueId: league.id }, orderBy: { season: 'desc' }, take: 3,
    select: { id: true, season: true, status: true, currentWeek: true, playoffStartWeek: true } })
  const latest = seasons[0]
  if (!latest) return null
  for (const season of seasons) {
    const rows = await db.redraftMatchup.findMany({ where: {
      leagueId: league.id, seasonId: season.id, type: 'regular', isMedianMatchup: false, awayRosterId: { not: null },
      ...(season.playoffStartWeek > 1 ? { week: { lt: season.playoffStartWeek } } : {}),
    }, select: { week: true, status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } })
    const unfinished = new Set(rows.filter((row) => row.status !== 'final').map((row) => row.week))
    const evidence = replayMedianRule(rows.filter((row) => !unfinished.has(row.week)))
    if (!evidence) continue
    if (evidence.headGap - evidence.medianGap < 1) return null
    const targetSeason = latest.season > season.season && await canPrepareMedianGame(db, latest) ? latest.season : latest.season + 1
    const id = createHash('sha256').update(league.id + ':median:' + targetSeason).digest('hex').slice(0, 24)
    if (decidedParityIds(league.settings).has(id)) continue
    return { id, evidenceSeason: season.season, targetSeason, ...evidence }
  }
  return null
}

async function importedParityAdvice(db: Tx, league: RuleLeague) {
  if (isNativePlatform(league.platform) || !supportsMedianFormat(league) || league.medianGame === true) return null
  const archive = await db.leagueSeason.findFirst({
    where: { leagueId: league.id, status: { in: ['complete', 'completed', 'season_complete', 'final', 'finished'] } },
    orderBy: { season: 'desc' }, select: { season: true, status: true, teamRecords: true, scoringFormat: true },
  })
  if (!archive || !seasonIsComplete(archive.status) || !Array.isArray(archive.teamRecords) ||
    /roto|categor|median|season.points/i.test(archive.scoringFormat ?? '')) return null
  const teams = archive.teamRecords.map(object)
  const ids = new Set(teams.flatMap((team) => typeof team.rosterId === 'number' || typeof team.rosterId === 'string' ? [String(team.rosterId)] : []))
  const cutoffs = new Set(teams.flatMap((team) => typeof team.playoffStartWeek === 'number' && Number.isInteger(team.playoffStartWeek) && team.playoffStartWeek > 1 ? [team.playoffStartWeek] : []))
  const [playoffs] = cutoffs
  if (ids.size < 4 || ids.size !== teams.length || cutoffs.size !== 1) return null
  const matchups = await db.matchupFact.findMany({
    where: { leagueId: league.id, season: archive.season, weekOrPeriod: { gt: 0, lt: playoffs } },
    select: { weekOrPeriod: true, teamA: true, teamB: true, scoreA: true, scoreB: true, winnerTeamId: true }, take: 1601,
  })
  if (matchups.length > 1600) return null
  const weeks = new Map<number, Map<string, typeof matchups[number]>>()
  const incomplete = new Set<number>()
  for (const row of matchups) {
    const winner = row.scoreA > row.scoreB ? row.teamA : row.scoreB > row.scoreA ? row.teamB : null
    if (!ids.has(row.teamA) || !ids.has(row.teamB) || row.teamA === row.teamB || !Number.isFinite(row.scoreA + row.scoreB) ||
      (row.scoreA === 0 && row.scoreB === 0) || winner !== row.winnerTeamId) {
      incomplete.add(row.weekOrPeriod)
      continue
    }
    const games = weeks.get(row.weekOrPeriod) ?? new Map()
    if (games.has(row.teamA) || games.has(row.teamB)) incomplete.add(row.weekOrPeriod)
    games.set(row.teamA, row).set(row.teamB, row)
    weeks.set(row.weekOrPeriod, games)
  }
  const games = [...weeks].flatMap(([week, weekGames]) => incomplete.has(week) || weekGames.size !== ids.size ? [] :
    [...new Set(weekGames.values())].map((row) => ({
      week, homeRosterId: row.teamA, awayRosterId: row.teamB, homeScore: row.scoreA, awayScore: row.scoreB,
    })))
  const advice = replayMedianRule(games)
  return advice && advice.headGap - advice.medianGap >= 1
    ? { ...advice, season: archive.season, provider: league.platform } : null
}

export async function readParityWorkflow(leagueId: string, userId: string, replayId?: string) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: RULE_SELECT })
  if (!league) return null
  const [recommendation, scoringReplay, scoring, chat, providerAdvice] = await Promise.all([
    findParityRecommendation(prisma, league),
    findScoringReplay(prisma, league, canPrepareMedianGame, replayId),
    canCommissionerAct(leagueId, userId, 'scoring'),
    canCommissionerAct(leagueId, userId, 'chat'),
    importedParityAdvice(prisma, league).catch(() => null),
  ])
  const decision = readParityDecision(league.settings)
  return { recommendation, scoringReplay, providerAdvice, supported: supportsRule(league), canDecide: scoring && chat,
    decision: decision ? { canRecover: scoring && chat && ['poll', 'waiting'].includes(decision.state)
      && !(await canSponsorRule(leagueId, decision.actorUserId)), id: decision.id, label: decision.rule ? replayedRuleLabel(decision.rule) : 'League median game', targetSeason: decision.targetSeason, state: decision.state,
      pollClosesAt: decision.poll?.closesAt ?? null } : null }
}

async function audit(tx: Tx, leagueId: string, userId: string, decision: ParityDecision) {
  await tx.leagueAuditLog.create({ data: {
    leagueId, userId, actionType: 'commissioner_parity_' + decision.state, entityType: 'league_rule', entityId: decision.id,
    afterState: { rule: decision.rule ?? 'medianGame', value: decision.rule ? null : true, season: decision.targetSeason, state: decision.state },
  } })
}

async function lockLeague(tx: Tx, leagueId: string) {
  await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
  return tx.league.findUnique({ where: { id: leagueId }, select: RULE_SELECT })
}

export async function readParityPositionReplay(leagueId: string, adjustment = 10) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: RULE_SELECT })
  return league ? readPositionReplay(prisma, league, adjustment) : null
}

export async function decideParity(leagueId: string, userId: string, proposalId: string, choice: ParityChoice, now = new Date()) {
  if (!(await canCommissionerAct(leagueId, userId, 'scoring')) || !(await canCommissionerAct(leagueId, userId, 'chat'))) {
    return { ok: false as const, error: 'Scoring and chat permissions are required.', status: 403 }
  }
  const result = await prisma.$transaction(async (tx) => {
    const league = await lockLeague(tx, leagueId)
    if (!league) return { ok: false as const, error: 'League not found.', status: 404 }
    const prior = readParityDecision(league.settings)
    if (decidedParityIds(league.settings).has(proposalId) || prior?.state === 'poll' || prior?.state === 'waiting') {
      return { ok: false as const, error: 'This league already has a decision for this recommendation.', status: 409 }
    }
    const median = await findParityRecommendation(tx, league)
    const offer = median?.id === proposalId ? median : await findScoringReplay(tx, league, canPrepareMedianGame, proposalId)
    if (!offer || offer.id !== proposalId) return { ok: false as const, error: 'The recommendation has changed. Reload it and review the new results.', status: 409 }
    const rule = 'rule' in offer ? offer.rule : undefined
    const next: ParityDecision = { id: offer.id, targetSeason: offer.targetSeason, evidenceSeason: offer.evidenceSeason, actorUserId: userId, ...(rule ? { rule } : {}),
      state: choice === 'decline' ? 'declined' : choice === 'poll' ? 'poll' : 'waiting' }
    if (choice === 'poll') {
      const seats = await tx.leagueTeam.findMany({ where: { leagueId, role: { not: 'viewer' }, isOrphan: false, claimedByUserId: { not: null } },
        select: { claimedByUserId: true } })
      const eligible = [...new Set(seats.flatMap((seat) => seat.claimedByUserId ? [seat.claimedByUserId] : []))]
      if (eligible.length < 2) return { ok: false as const, error: 'A poll requires at least two claimed managers.', status: 409 }
      next.poll = { id: 'parity_poll_' + next.id, closesAt: new Date(now.getTime() + 3 * DAY).toISOString(), eligible }
      const question = (rule ? replayedRuleLabel(rule) : 'Add the league median game') + ' for the ' + next.targetSeason + ' season?'
      const minimum = Math.max(2, Math.ceil(eligible.length / 2))
      await tx.leagueChatMessage.create({ data: {
        id: next.poll.id, leagueId, userId, type: 'poll', messageSubtype: PARITY_POLL_SUBTYPE,
        message: question + ' A majority of votes cast and at least ' + minimum + ' participating managers are required. Ties keep the current rule.',
        metadata: { poll: { question, closeAt: next.poll.closesAt, allowMultiple: false, anonymous: true, resultsVisibility: 'after_close',
          options: [{ id: 'approve', text: rule ? 'Apply scoring change' : 'Add median game', votes: [] }, { id: 'keep', text: 'Keep current rules', votes: [] }] } },
      } })
    }
    await tx.league.update({ where: { id: leagueId }, data: { settings: setParityDecision(league.settings, next) } })
    await audit(tx, leagueId, userId, next)
    return { ok: true as const }
  }, { timeout: 15000 })
  if (result.ok && choice === 'accept') await settleParity(leagueId, now)
  return result
}

export async function voteBindingRulePoll(leagueId: string, messageId: string, userId: string, option: string) {
  if (option !== 'approve' && option !== 'keep') return 400
  return prisma.$transaction(async (tx) => {
    const league = await lockLeague(tx, leagueId)
    const decision = readParityDecision(league?.settings)
    if (decision?.state !== 'poll' || decision.poll?.id !== messageId || Date.parse(decision.poll.closesAt) <= Date.now()) return 409
    if (!decision.poll.eligible.includes(userId)) return 403
    const stillManager = await tx.leagueTeam.findFirst({ where: { leagueId, claimedByUserId: userId, role: { not: 'viewer' }, isOrphan: false }, select: { id: true } })
    if (!stillManager) return 403
    const message = await tx.leagueChatMessage.findFirst({ where: { id: messageId, leagueId, messageSubtype: PARITY_POLL_SUBTYPE }, select: { metadata: true } })
    if (!message) return 404
    const metadata = object(message.metadata)
    const poll = object(metadata.poll)
    if (!Array.isArray(poll.options) || metadata.deleted === true) return 409
    const options = poll.options.map(object)
    const previous = options.find((entry) => entry.id === option)
    if (!previous || Date.parse(decision.poll.closesAt) <= Date.now()) return 409
    const removing = Array.isArray(previous.votes) && previous.votes.includes(userId)
    const updated = options.map((entry) => {
      const next = Array.isArray(entry.votes) ? entry.votes.filter((id) => id !== userId) : []
      if (entry.id === option && !removing) next.push(userId)
      return { ...entry, votes: next }
    })
    await tx.leagueChatMessage.update({ where: { id: messageId }, data: { metadata: { ...metadata, poll: { ...poll, options: updated } } as Prisma.InputJsonObject } })
    return 200
  })
}

async function canSponsorRule(leagueId: string, userId: string) {
  const [entitled, scoring, chat] = await Promise.all([storylineEntitled(userId), canCommissionerAct(leagueId, userId, 'scoring'), canCommissionerAct(leagueId, userId, 'chat')])
  return entitled && scoring && chat
}

export async function recoverParityDecision(leagueId: string, userId: string, proposalId: string, now = new Date()) {
  if (!(await canSponsorRule(leagueId, userId))) return false
  const preview = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const pending = readParityDecision(preview?.settings)
  if (!pending || pending.id !== proposalId || !['poll', 'waiting'].includes(pending.state) || await canSponsorRule(leagueId, pending.actorUserId)) return false
  const recovered = await prisma.$transaction(async (tx) => {
    const league = await lockLeague(tx, leagueId)
    const current = readParityDecision(league?.settings)
    if (!league || !current || current.id !== pending.id || current.state !== pending.state || current.actorUserId !== pending.actorUserId) return false
    await tx.league.update({ where: { id: leagueId }, data: { settings: setParityDecision(league.settings, { ...current, actorUserId: userId }) } })
    await tx.leagueAuditLog.create({ data: { leagueId, userId, actionType: 'commissioner_parity_recovered', entityType: 'league_rule', entityId: current.id } })
    return true
  })
  if (recovered) await settleParity(leagueId, now)
  return recovered
}

/** The same settlement used by the scheduler, available if a closed vote is still waiting. */
export async function finishClosedParity(leagueId: string, userId: string, proposalId: string, now = new Date()) {
  if (!(await canSponsorRule(leagueId, userId))) return false
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const current = readParityDecision(league?.settings)
  if (!current || current.id !== proposalId || current.state !== 'poll' || !current.poll || Date.parse(current.poll.closesAt) > now.getTime()) return false
  return settleParity(leagueId, now)
}

async function settleParity(leagueId: string, now: Date) {
  const preview = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const current = readParityDecision(preview?.settings)
  if (!current || !['waiting', 'poll'].includes(current.state) || (current.state === 'poll' && current.poll && Date.parse(current.poll.closesAt) > now.getTime())) return false
  if (!(await canSponsorRule(leagueId, current.actorUserId))) return false
  return prisma.$transaction(async (tx) => {
    const league = await lockLeague(tx, leagueId)
    const decision = readParityDecision(league?.settings)
    if (!league || !decision || decision.id !== current.id || decision.state !== current.state || decision.actorUserId !== current.actorUserId) return false
    const next = { ...decision }
    let newSettings: unknown = league.settings
    let voteTally: ReturnType<typeof countBindingPoll> | null = null
    if (decision.state === 'poll' && decision.poll) {
      const message = await tx.leagueChatMessage.findFirst({
        where: { id: decision.poll.id, leagueId, messageSubtype: PARITY_POLL_SUBTYPE }, select: { metadata: true },
      })
      const eligible = await tx.leagueTeam.findMany({ where: {
        leagueId, claimedByUserId: { in: decision.poll.eligible }, role: { not: 'viewer' }, isOrphan: false,
      }, select: { claimedByUserId: true } })
      voteTally = countBindingPoll(message?.metadata, eligible.flatMap((seat) => seat.claimedByUserId ? [seat.claimedByUserId] : []), decision.poll.eligible.length)
      next.state = voteTally.passed && object(message?.metadata).deleted !== true ? 'waiting' : 'declined'
    }
    if (next.state === 'waiting') {
      const season = await tx.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' },
        select: { id: true, season: true, status: true, currentWeek: true } })
      const nextSettings = next.rule ? applyReplayedRule(league, next.rule, next.targetSeason) : null
      if ((next.rule ? !nextSettings : !supportsRule(league)) || (season && (season.season > next.targetSeason
        || (season.season === next.targetSeason && !BEFORE_SEASON.has(season.status) && normalizeRedraftSeasonStatus(season.status) !== 'active')))) {
        next.state = 'expired'
      } else if (season?.season === next.targetSeason) {
        const refusal = next.rule ? null : await medianGameChangeRefusal({ leagueId, from: league.medianGame === true, to: true }, tx)
        // If Week 1 has started, the rule stays fixed for the full season.
        if (refusal || !(await canPrepareMedianGame(tx, season))) {
          next.state = 'expired'
        } else {
          next.state = 'applied'
          if (next.rule) newSettings = nextSettings
          else await tx.redraftSeason.update({ where: { id: season.id }, data: { medianGame: true } })
        }
      }
    }
    if (decision.state === next.state) return false
    const appliedMessage = next.rule ? replayedRuleLabel(next.rule) + '.' : 'the league median game is enabled. A weekly score is also compared with the league median.'
    if (voteTally) {
      const outcome = next.state === 'applied' ? 'Rule update for ' + next.targetSeason + ': ' + appliedMessage : next.state === 'expired'
        ? 'The vote passed, but the rule change could not be applied. The league keeps its current rule.'
        : next.state === 'declined'
          ? 'The league keeps its current rule.'
          : 'The change was approved for ' + next.targetSeason + '.'
      await tx.leagueChatMessage.create({ data: {
        leagueId, userId: decision.actorUserId, messageSubtype: 'commissioner_rule_result',
        message: (next.rule ? 'Scoring change vote closed. ' : 'Median game vote closed. ') + voteTally.yes + ' in favor, ' + voteTally.no + ' to keep the current rule. ' + outcome,
      } })
    }
    if (next.state === 'applied' && !voteTally) {
      await tx.leagueChatMessage.create({ data: {
        leagueId, userId: decision.actorUserId, messageSubtype: 'commissioner_rule_result',
        message: 'Rule update for ' + next.targetSeason + ': ' + appliedMessage,
      } })
    }
    if (next.state === 'applied' && (league.isDynasty || /dynasty/i.test([league.leagueType, league.leagueVariant].join(' ')))) {
      // The dynasty settings trigger requires a league-scoped grant in the transaction that
      // locks, validates, applies, audits, and announces the approved rule.
      await tx.$queryRaw`SELECT set_config('allfantasy.dynasty_settings_write', ${leagueId}, true)`
    }
    await tx.league.update({ where: { id: leagueId }, data: {
      settings: setParityDecision(newSettings, next), ...(next.state === 'applied' && !next.rule ? { medianGame: true } : {}),
    } })
    await audit(tx, leagueId, decision.actorUserId, next)
    return true
  })
}

export async function settleDueParities(now = new Date(), budgetMs = 8000, leagueIds?: readonly string[]) {
  const cutoff = Date.now() + budgetMs
  const waiting = await prisma.league.findMany({ where: { ...(leagueIds ? { id: { in: [...leagueIds] } } : {}), OR: [
    { settings: { path: [PARITY_KEY, 'state'], equals: 'waiting' } },
    { settings: { path: [PARITY_KEY, 'state'], equals: 'poll' } },
  ] }, select: { id: true, settings: true }, orderBy: { id: 'asc' } })
  let updated = 0
  let failed = 0
  let checked = 0
  const when = (settings: unknown) => readParityDecision(settings)?.poll?.closesAt ?? ''
  const eligible = waiting.filter(({ settings }) => !when(settings) || Date.parse(when(settings)) <= now.getTime())
  eligible.sort((a, b) => (when(a.settings) || 'z').localeCompare(when(b.settings) || 'z'))
  for (const league of eligible) {
    if (Date.now() >= cutoff) break
    checked += 1
    try { if (await settleParity(league.id, now)) updated += 1 }
    catch (error) {
      failed += 1
      console.warn('[commissioner/parity]', league.id, error instanceof Error ? error.message : error)
    }
  }
  return { updated, failed, checked, budgetStopped: checked < eligible.length }
}
