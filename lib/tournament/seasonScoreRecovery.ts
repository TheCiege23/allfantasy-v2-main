import 'server-only'
import { persistSeasonLiveScore } from './seasonScoreLedger'
import { Prisma } from '@prisma/client'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { BlueprintOperationError } from './seasonBlueprintStore'
import { calculateSeasonQualifierCut, commitSeasonQualifierCut, frozenTieOrder, loadSeasonStage } from './seasonRounds'
import { SEASON_BRACKET_PERIOD_FINALIZED, SEASON_CUT_FINALIZED, publishSeasonStageReports, type SeasonCutDecision } from './seasonReportPublication'
import { readFinalSeasonStageScores } from './seasonStageScores'
import { readSeasonRotoCorrection } from './seasonRotoRecovery'
import { resolveSeasonDraftWindow } from './seasonRules'
import { newestSeasonEvent } from './seasonRecoveryState'
import { rebuildSeasonLeagueStandings } from './seasonScoring'
import { seasonScoringId } from './seasonDraftHandoff'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import type { RecoveryImpact, ScoreCorrection } from './seasonRecoveryContract'

const conflict = (message: string) => new BlueprintOperationError(message, 409)
type Field = NonNullable<Awaited<ReturnType<typeof loadSeasonStage>>>

export function firstSeasonStageDraft(field: Field) {
  const stage = field.manifest.stage ?? 1
  const calendar = field.manifest.config.rules!.calendar
  return Math.min(...field.manifest.leagues.map(pool => Date.parse(resolveSeasonDraftWindow(calendar, stage, pool)!.startsAt)))
}

async function readSeasonStageDrafts(tx: Prisma.TransactionClient, tournamentId: string, stage: number) {
  const rooms = await tx.tournamentLeague.findMany({
    where: { tournamentId, round: { roundNumber: stage } },
    select: { id: true, leagueId: true, slug: true, draftSessionId: true, round: { select: { id: true, status: true } } },
  })
  const sessions = await tx.draftSession.findMany({
    where: { id: { in: rooms.flatMap(room => room.draftSessionId ? [room.draftSessionId] : []) } },
    select: { id: true, leagueId: true, startedAt: true, status: true, _count: { select: { picks: true } } },
  })
  return {
    bindings: rooms,
    sessions,
    rooms: rooms.length,
    started: sessions.filter(session => session.startedAt || session.status !== 'tournament_setup_blocked').length,
    picks: sessions.reduce((sum, session) => sum + session._count.picks, 0),
  }
}

export async function inspectSeasonStageRooms(tx: Prisma.TransactionClient, tournamentId: string, stage: number) {
  const { rooms, started, picks } = await readSeasonStageDrafts(tx, tournamentId, stage)
  return { rooms, started, picks }
}

type DraftBindings = Awaited<ReturnType<typeof readSeasonStageDrafts>>['bindings']
const unusedDraftStatuses = ['tournament_setup_blocked', 'pre_draft', 'in_progress', 'paused']

async function retireIssuedDrafts(
  tx: Prisma.TransactionClient, tournamentId: string, caseId: string, next: Field,
  bindings: DraftBindings, now: Date,
) {
  const stage = next.manifest.stage!
  const roundId = bindings[0]!.round.id
  const sessionIds = bindings.map(room => room.draftSessionId!)
  const leagueIds = bindings.map(room => room.leagueId!)
  // A session's versioned pick write can finish before this lock, or fail against the retired version.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM draft_sessions WHERE id IN (${Prisma.join(sessionIds)})
    ORDER BY id FOR NO KEY UPDATE
  `
  if (locked.length !== sessionIds.length || await tx.draftPick.count({ where: { sessionId: { in: sessionIds } } })) {
    throw conflict('A draft pick has already been saved. Keep the issued assignments.')
  }
  if (await tx.redraftSeason.count({ where: { id: { in: leagueIds.map(seasonScoringId) } } })) {
    throw conflict('Roster handoff has already begun. Keep the issued assignments.')
  }
  const retired = await tx.draftSession.updateMany({
    where: { id: { in: sessionIds }, status: { in: unusedDraftStatuses } },
    data: { status: 'cancelled', timerEndAt: null, pausedRemainingSeconds: null,
      pausedByUserId: null, overnightFrozenPickSeconds: null, version: { increment: 1 } },
  })
  if (retired.count !== sessionIds.length) throw conflict('The draft state changed. Review the assignments again.')
  await tx.league.updateMany({
    where: { id: { in: leagueIds } },
    data: { locked: true, status: 'archived', lifecycleState: 'archived' },
  })
  const bindingIds = bindings.map(room => room.id)
  await tx.tournamentParticipant.updateMany({
    where: { tournamentId, currentRoundNumber: stage, currentLeagueId: { in: bindingIds } },
    data: { currentLeagueId: null, currentConferenceId: null, currentRoundNumber: stage - 1, furthestRoundReached: stage - 1 },
  })
  // The active binding is replaced by normal stage provisioning. Prior league and draft links retain their history.
  await tx.tournamentLeague.deleteMany({ where: { tournamentId, id: { in: bindingIds } } })
  await tx.tournamentRound.update({ where: { id: roundId }, data: { status: 'setup_blocked' } })
  await tx.tournamentAuditLog.create({ data: {
    id: seasonResourceId(caseId, 'assignments-retired'), tournamentId, actorType: 'system',
    action: 'season_draft_assignments_retired', roundNumber: stage, targetType: 'round', targetId: roundId, createdAt: now,
    data: toPrismaJsonInput({ caseId, previousFieldId: next.id, rooms: bindings.map(room => ({
      key: room.slug, leagueId: room.leagueId, draftSessionId: room.draftSessionId,
    })) }),
  } })
}

async function notifyReissuedManagers(
  tx: Prisma.TransactionClient, tournamentId: string, next: Field, caseId: string,
  advancingIds: string[], members: { id: string; userId: string }[], now: Date,
) {
  const stillAdvancing = new Set(advancingIds)
  const affectedIds = new Set([...advancingIds, ...next.manifest.leagues.flatMap(room => room.members.map(member => member.id))])
  const affected = members.filter(member => affectedIds.has(member.id))
  const users = new Set((await tx.appUser.findMany({
    where: { id: { in: affected.map(member => member.userId) } }, select: { id: true },
  })).map(user => user.id))
  await tx.platformNotification.createMany({ skipDuplicates: true, data: affected.filter(member => users.has(member.userId)).map(member => {
    const advancing = stillAdvancing.has(member.id)
    return {
      userId: member.userId, sourceKey: seasonResourceId(caseId, 'assignment-notice:' + member.userId),
      productType: 'app', type: 'tournament_draft_assignment_reissued', severity: 'high', createdAt: now,
      title: advancing ? 'Tournament draft assignment updated' : 'Tournament advancement updated',
      body: advancing ? 'A verified scoring correction changed the draft assignments. Your revised room will appear in Tournament Entry.'
        : 'A verified scoring correction moved your team below the advancement cut. Check the updated standings in Tournament Entry.',
      meta: { tournamentId, stage: next.manifest.stage!, caseId, advancing,
        actionHref: '/tournament-entry/' + encodeURIComponent(tournamentId), actionLabel: 'Open Tournament Entry' },
    }
  }) })
}

export async function analyzeSeasonScoreCorrection(
  tx: Prisma.TransactionClient, tournamentId: string, currentStage: number, status: string, input: ScoreCorrection, now: Date,
) {
  const match = await tx.redraftMatchup.findUnique({
    where: { id: input.matchupId }, include: { homeRoster: { select: { ownerName: true } }, awayRoster: { select: { ownerName: true } } },
  })
  if (!match || match.status !== 'final' || match.isMedianMatchup || match.seasonId !== seasonScoringId(match.leagueId)) {
    throw conflict('Select a finalized native tournament matchup.')
  }
  const league = await tx.tournamentLeague.findFirst({ where: { leagueId: match.leagueId, tournamentId }, include: { round: true } })
  if (!league) throw conflict('Select a finalized matchup from this tournament.')
  const stage = league.round.roundNumber
  const field = await loadSeasonStage(tournamentId, stage, tx)
  const snapshots = match.lineupSnapshots as Record<string, unknown> | null
  const snapshot = snapshots?.seasonTournament as { manifestHash?: string; final?: boolean; week?: number; revision?: number; officialScoreId?: string } | undefined
  if (!field || snapshot?.manifestHash !== field.manifest.manifestHash || !snapshot.final || snapshot.week !== match.week) {
    throw conflict('The matchup does not match the finalized scoring ledger.')
  }
  const reviewRoto = 'mode' in input
  if (reviewRoto !== Boolean(field.manifest.config.mlbRoto)) {
    throw conflict('Choose the correction type that matches this tournament’s scoring.')
  }
  const points = reviewRoto ? null : input
  if (points && !match.awayRosterId && points.awayScore !== 0) throw conflict('A bye has no opposing score.')
  if (points && match.homeScore === points.homeScore && match.awayScore === points.awayScore) throw conflict('Enter a changed score.')
  const periodRules = field.manifest.config.rules!.calendar.periods.filter(row => row.number >= league.round.weekStart && row.number <= league.round.weekEnd)
  const leagueIds = field.manifest.leagues.map(pool => seasonResourceId(field.id, pool.key))
  const rule = periodRules.find(period => period.number === match.week)
  if (!leagueIds.includes(match.leagueId) || !rule) throw conflict('The matchup is outside the frozen stage.')
  const periods = periodRules.map(period => period.number).sort((a, b) => a - b)
  const roto = points ? null : await readSeasonRotoCorrection(tx, {
    tournamentId, leagueId: match.leagueId, seasonId: match.seasonId, manifest: field.manifest,
    rule, periods, now, scoreId: snapshot.officialScoreId,
  })
  const after: [number, number] = points ? [points.homeScore, points.awayScore]
    : [roto!.weeklyPoints.get(match.homeRosterId)!, roto!.weeklyPoints.get(match.awayRosterId ?? '') ?? 0]
  const finalTieOrder = frozenTieOrder(field.manifest)
  const decisionEvent = stage < 3 ? await tx.tournamentAuditLog.findFirst({
    where: { tournamentId, action: SEASON_CUT_FINALIZED, targetId: league.roundId }, orderBy: newestSeasonEvent,
  }) : null
  const bracketEvents = stage === 3 ? await tx.tournamentAuditLog.findMany({
    where: { tournamentId, action: SEASON_BRACKET_PERIOD_FINALIZED, targetId: league.roundId }, select: { data: true },
  }) : []
  const playedBracket = bracketEvents.some(event => ((event.data as { period?: number } | null)?.period ?? 0) >= match.week)
  const affectedStage = decisionEvent ? stage + 1 : stage
  const { bindings, sessions, ...rooms } = await readSeasonStageDrafts(tx, tournamentId, affectedStage)
  const impact: RecoveryImpact = { ...rooms, affectedStage, eligible: false, explanation: '' }
  const prior = decisionEvent?.data as SeasonCutDecision | undefined
  const next = decisionEvent ? await loadSeasonStage(tournamentId, stage + 1, tx) : null
  let decision: ReturnType<typeof calculateSeasonQualifierCut> | undefined
  if (prior) {
    const ledger = await readFinalSeasonStageScores(tx, field.manifest, leagueIds, periods, roto ? {
      leagueId: match.leagueId, period: match.week, roto: roto.roto,
    } : undefined)
    const entries = points ? await tx.tournamentLeagueParticipant.findMany({ where: {
      tournamentLeagueId: league.id, redraftRosterId: { in: [match.homeRosterId, ...(match.awayRosterId ? [match.awayRosterId] : [])] },
    }, select: { participantId: true, redraftRosterId: true } }) : []
    const home = entries.find(entry => entry.redraftRosterId === match.homeRosterId)?.participantId
    if (ledger && (roto || (home && entries.length === (match.awayRosterId ? 2 : 1)))) {
      const revised = roto ? ledger : ledger.map(score => {
        if (score.matchupId !== match.id) return score
        const points = score.entrantId === home ? after[0] : after[1]
        const against = score.entrantId === home ? after[1] : after[0]
        return { ...score, points, against, wins: (score.played ? points === against ? 0.5 : points > against ? 1 : 0 : 0) as 0 | 0.5 | 1,
          revision: score.revision + 1 }
      })
      decision = calculateSeasonQualifierCut(field, periods, revised, finalTieOrder)
      if (decision.cut.ok) {
        const before = new Map(prior.advancing.map(row => [row.entrantId, row.seed]))
        const after = new Map(decision.cut.advancing.map(row => [row.entrantId, row.seed]))
        const names = new Map(decision.members.map(member => [member.id, member.displayName]))
        impact.entrantsIn = [...after.keys()].filter(id => !before.has(id)).map(id => names.get(id) ?? id)
        impact.entrantsOut = [...before.keys()].filter(id => !after.has(id)).map(id => names.get(id) ?? id)
        impact.changedSeeds = [...after].filter(([id, seed]) => before.get(id) !== seed).length
      }
    }
  }

  if (status !== 'rules_published') impact.explanation = 'The championship is finalized. The published outcome requires a separate review.'
  else if (playedBracket) impact.explanation = 'This correction affects a bracket result that has already been issued.'
  else if (!decisionEvent && currentStage !== stage) impact.explanation = 'The tournament has already moved beyond this stage.'
  else if (!decisionEvent) {
    impact.eligible = true
    impact.explanation = 'Apply the score to the finalized ledger and republish the affected standings.'
  } else if (currentStage !== stage + 1) {
    impact.explanation = 'The tournament has already moved beyond the affected draft stage.'
  } else if (rooms.rooms && rooms.picks) {
    impact.explanation = 'Downstream assignments have been issued and a draft pick has already been saved. Keep the issued assignments.'
  } else if (!next || (!rooms.rooms && now.getTime() >= firstSeasonStageDraft(next))) {
    impact.explanation = 'The published downstream draft window has started or its field is unavailable.'
  } else if (!decision?.cut.ok) {
    impact.explanation = decision && !decision.cut.ok ? decision.cut.reason : 'The full finalized qualifier ledger is unavailable.'
  } else if (!prior || !next.manifest.leagues.flatMap(pool => pool.members).every(member =>
    prior.advancing.some(entrant => entrant.entrantId === member.id && entrant.seed === member.previousSeed))) {
    impact.explanation = 'The downstream field includes an approved replacement. Replanning would overwrite that decision.'
  } else if (rooms.rooms) {
    const validWindows = next.manifest.leagues.every(pool =>
      now.getTime() < Date.parse(resolveSeasonDraftWindow(next.manifest.config.rules!.calendar, affectedStage, pool)!.completeBy))
    const validDrafts = sessions.length === bindings.length && bindings.every(binding =>
      ['setup_blocked', 'drafting'].includes(binding.round.status) &&
      next.manifest.leagues.some(pool => pool.key === binding.slug && binding.leagueId === seasonResourceId(next.id, pool.key)) &&
      binding.draftSessionId === seasonResourceId(next.id, binding.slug + ':draft') &&
      sessions.some(session => session.id === binding.draftSessionId && session.leagueId === binding.leagueId && unusedDraftStatuses.includes(session.status)))
    impact.canReissue = !!impact.changedSeeds && validWindows && validDrafts
    impact.explanation = impact.canReissue
      ? 'The draft rooms have been assigned. Review who moves in or out, then reissue assignments before the first pick.'
      : 'Keep the issued assignments. Reissuing requires a changed placement and open draft windows with no saved picks.'
  } else {
    impact.eligible = true
    impact.explanation = 'Apply the correction and recalculate the unissued downstream assignments.'
  }
  return { match, snapshot, snapshots, stage, league, field, next, periodRules, leagueIds, finalTieOrder, decision, decisionEvent, prior, impact, bindings, after, roto }
}

export async function applySeasonScoreCorrection(
  tx: Prisma.TransactionClient, tournamentId: string, caseId: string,
  analysis: Awaited<ReturnType<typeof analyzeSeasonScoreCorrection>>, now: Date, reissue = false,
) {
  const { match, field, league, next, decision, decisionEvent, prior, impact, after, roto } = analysis
  if (reissue ? !impact.canReissue : !impact.eligible) throw conflict(impact.explanation)
  if (reissue) await retireIssuedDrafts(tx, tournamentId, caseId, next!, analysis.bindings, now)
  await tx.$queryRaw`SELECT id FROM redraft_seasons WHERE id = ${match.seasonId} FOR UPDATE`
  const siblings = await tx.redraftMatchup.findMany({
    where: { seasonId: match.seasonId, week: match.week, status: 'final', isMedianMatchup: false },
  })
  const points = roto?.weeklyPoints
  const revised = siblings.map(game => ({
    game,
    home: points ? points.get(game.homeRosterId) : game.id === match.id ? after[0] : game.homeScore,
    away: points && game.awayRosterId ? points.get(game.awayRosterId) : game.id === match.id ? after[1] : game.awayScore,
  }))
  if (points && new Set(siblings.flatMap(game => [game.homeRosterId, ...(game.awayRosterId ? [game.awayRosterId] : [])])).size !== points.size) {
    throw conflict('The saved matchups do not cover the original roto league.')
  }
  if (revised.some(game => game.home === undefined || game.away === undefined)) throw conflict('A roster is missing from the revised score.')
  const official = await persistSeasonLiveScore(tx, {
    tournamentId, leagueId: match.leagueId, stage: field.manifest.stage ?? 1, period: match.week,
    manifestHash: field.manifest.manifestHash, now, proof: { source: 'approved_correction', caseId, ...(roto ? { roto: roto.roto, ...(roto.lineup ? { rotoLineup: roto.lineup } : {}) } : {}) },
    scores: revised.flatMap(({ game, home, away }) => [
      { rosterId: game.homeRosterId, points: home! },
      ...(game.awayRosterId ? [{ rosterId: game.awayRosterId, points: away! }] : []),
    ]),
  })
  const scores = new Map(official.scores.map(score => [score.rosterId, score.points]))
  for (const { game } of revised) {
    const saved = game.lineupSnapshots as Record<string, object>
    await tx.redraftMatchup.update({ where: { id: game.id }, data: {
      homeScore: scores.get(game.homeRosterId)!, awayScore: scores.get(game.awayRosterId ?? '') ?? 0,
      lineupSnapshots: toPrismaJsonInput({ ...saved, seasonTournament: {
        ...saved.seasonTournament, revision: official.revision, officialScoreId: official.id, correctionId: caseId,
      } }),
    } })
  }
  const rosters = await tx.redraftRoster.findMany({ where: { seasonId: match.seasonId }, select: { id: true } })
  await rebuildSeasonLeagueStandings(tx, match.leagueId, match.seasonId, rosters.map(roster => roster.id), roto?.standings)
  if (decisionEvent && next && prior && decision?.cut.ok) {
    const cut = decision.cut
    const replaceField = cut.advancing.some((entrant, index) => entrant.entrantId !== prior.advancing[index]?.entrantId || entrant.seed !== prior.advancing[index]?.seed)
    await commitSeasonQualifierCut(tx, tournamentId, league.roundId, field, { ...decision, cut }, now, {
      id: caseId, priorCutId: decisionEvent.id, priorFieldId: next.id, replaceField,
    })
    if (reissue) await notifyReissuedManagers(tx, tournamentId, next, caseId, cut.advancing.map(row => row.entrantId), decision.members, now)
  }
  await publishSeasonStageReports(tx, {
    tournamentId, roundId: league.roundId, freezeId: field.id, manifest: field.manifest,
    leagueIds: analysis.leagueIds, periodRules: analysis.periodRules, finalTieOrder: analysis.finalTieOrder, now, reviseFrom: match.week,
  })
}
