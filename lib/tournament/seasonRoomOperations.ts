import 'server-only'
import { prisma } from '@/lib/prisma'
import { loadSeasonBlueprint, BlueprintOperationError } from './seasonBlueprintStore'
import { buildSeasonLeagueLayout } from './seasonLeagueLayout'
import { resolveSeasonDraftWindow } from './seasonRules'
import { loadSeasonStage, lockSeasonShell } from './seasonRounds'
import { seasonRoomAssignments, ROOM_STAFF_ASSIGNED } from './seasonRoomStaff'
import { deliverSeasonReport } from './seasonReportChat'
import { SEASON_REPORT_PUBLISHED } from './seasonReportPublication'
import { loadSeasonAdvancement } from './seasonAdvancement'
import { loadSeasonScoringBlockerHistory } from './seasonScoringBlockerHistory'
import { SCORE_DELAYED, SCORE_RECOVERED, unresolvedSeasonScoreDelays } from './seasonRecoveryState'
import type { SeasonReportSnapshot } from './seasonReportFormat'

export async function loadSeasonRoomOperations(tournamentId: string, userId: string, at = new Date()) {
  const shell = await prisma.tournamentShell.findUnique({ where: { id: tournamentId }, select: { commissionerId: true } })
  if (!shell) return null
  const isOwner = userId === shell.commissionerId
  const assignments = await seasonRoomAssignments(prisma, tournamentId)
  if (!isOwner && ![...assignments.values()].some(assignment => assignment.userId === userId)) return null
  const plan = await loadSeasonBlueprint(tournamentId, shell.commissionerId)
  if (!plan) return null
  const leagues = await prisma.tournamentLeague.findMany({
    where: { tournamentId },
    select: { slug: true, leagueId: true, draftSessionId: true, status: true, currentTeamCount: true, draftCompletedAt: true },
  })
  const seededStages = plan.config.divisions.length ? [2, 3].filter(stage => stage <= (plan.currentStage ?? 0)) : []
  const [sessions, fields, scoreEvents, scoringHistory] = await Promise.all([
    prisma.draftSession.findMany({
      where: { id: { in: leagues.flatMap(league => league.draftSessionId ? [league.draftSessionId] : []) } },
      select: { id: true, status: true, startedAt: true },
    }),
    Promise.all(seededStages.map(stage => loadSeasonStage(tournamentId, stage).catch(() => null))),
    plan.currentStage && !plan.championName ? prisma.tournamentAuditLog.findMany({
      where: { tournamentId, roundNumber: plan.currentStage, action: { in: [SCORE_DELAYED, SCORE_RECOVERED] } },
      select: { id: true, action: true, targetId: true, data: true },
    }) : [],
    plan.currentStage ? loadSeasonScoringBlockerHistory(prisma, tournamentId) : [],
  ])
  const seededDivisions = new Map(fields.flatMap(field => (field?.manifest.leagues ?? []).map(room => [
    room.key, [...new Set(room.members.flatMap(member => member.division ? [member.division] : []))],
  ] as const)))
  const delayedPeriods = new Map<string, number[]>()
  for (const event of unresolvedSeasonScoreDelays(scoreEvents)) {
    const period = (event.data as { period?: unknown } | null)?.period
    if (!event.targetId || typeof period !== 'number' || !Number.isInteger(period) || period < 1) continue
    const roomPeriods = delayedPeriods.get(event.targetId) ?? []
    if (!roomPeriods.includes(period)) roomPeriods.push(period)
    delayedPeriods.set(event.targetId, roomPeriods)
  }
  const bySlug = new Map(leagues.map(league => [league.slug, league]))
  const bySession = new Map(sessions.map(session => [session.id, session]))
  const now = at.getTime()
  const rooms = buildSeasonLeagueLayout(plan.config).flatMap(({ stage, leagues: layout }) => layout.flatMap(room => {
    const assignment = assignments.get(room.key)
    if (!isOwner && assignment?.userId !== userId) return []
    const actual = bySlug.get(room.key)
    const calendar = plan.config.rules?.calendar
    const window = calendar && resolveSeasonDraftWindow(calendar, stage, room)
    const filled = actual?.currentTeamCount ?? null
    const session = actual?.draftSessionId ? bySession.get(actual.draftSessionId) : undefined
    const sessionStatus = session?.status
    const status = sessionStatus ?? actual?.status ?? 'pending placement'
    const scheduled = !!(window?.startsAt && window.completeBy)
    const draftComplete = sessionStatus === 'completed' || (!sessionStatus && !!actual?.draftCompletedAt)
    const draftStarted = !!session?.startedAt || sessionStatus === 'in_progress' || sessionStatus === 'paused' || draftComplete
    const roomDue = !!actual || stage === plan.currentStage
    const deadlinePassed = !!(roomDue && window?.completeBy && now >= Date.parse(window.completeBy) && !draftComplete)
    const startOverdue = !!(roomDue && window?.startsAt && now >= Date.parse(window.startsAt) && !draftStarted)
    let health = 'Draft needs review'
    if (!actual) health = 'Placement pending'
    else if (draftComplete) health = 'Draft complete'
    else if (sessionStatus === 'in_progress') health = 'Draft in progress'
    else if (sessionStatus === 'paused') health = 'Draft paused'
    else if (sessionStatus === 'cancelled' || sessionStatus === 'canceled') health = 'Draft cancelled'
    else if (filled !== room.slots) health = 'Open seats'
    else if (stage === 1 && sessionStatus === 'tournament_setup_blocked') health = 'Draft release required'
    else if (sessionStatus === 'pre_draft' || sessionStatus === 'scheduled' || sessionStatus === 'tournament_setup_blocked') {
      health = !scheduled ? 'Draft schedule pending' : now < Date.parse(window.startsAt) ? 'Draft scheduled' : 'Awaiting draft start'
    }
    return [{
      key: room.key, stage, name: room.name, division: room.division, slots: room.slots, filled,
      divisions: room.division ? [room.division] : seededDivisions.get(room.key) ?? [],
      scoreDelayPeriods: (delayedPeriods.get(actual?.leagueId ?? '') ?? []).sort((a, b) => a - b),
      readiness: Number(filled === room.slots) + Number(scheduled) + Number(draftComplete),
      ...(deadlinePassed ? { deadlinePassed } : {}),
      ...(startOverdue ? { startOverdue } : {}),
      ...(draftComplete && !actual?.draftCompletedAt ? { rosterHandoffPending: true } : {}),
      open: filled === null ? null : Math.max(0, room.slots - filled),
      leagueId: actual?.leagueId ?? null, draftId: session?.id ?? null, status, health,
      startsAt: window?.startsAt || null, completeBy: window?.completeBy || null,
      staff: assignment?.username ?? null,
    }]
  }))
  const [registered, advancement] = isOwner ? await Promise.all([
    prisma.tournamentParticipant.count({ where: { tournamentId, status: 'registered' } }),
    plan.currentStage === 1 || plan.currentStage === 2 ? loadSeasonAdvancement(tournamentId, at) : null,
  ]) : [null, null]
  const authorizedRooms = new Map(rooms.map(room => [room.key, room]))
  const scoringBlockerHistory = scoringHistory.flatMap(item => {
    const room = authorizedRooms.get(item.roomKey)
    return room ? [{ ...item, name: room.name, stage: room.stage }] : []
  })
  return { tournamentId, name: plan.config.name, sport: plan.config.sport, isOwner, registered, capacity: plan.config.participants,
    currentStage: plan.currentStage || null, active: !!plan.currentStage,
    timezone: plan.config.rules?.calendar.timezone ?? 'America/New_York', rooms, scoringBlockerHistory, ...(advancement ? { advancement } : {}) }
}

export async function retrySeasonRoomUpdate(tournamentId: string, userId: string, key: string) {
  const view = await loadSeasonRoomOperations(tournamentId, userId)
  const room = view?.rooms.find(entry => entry.key === key)
  if (!room?.leagueId) throw new BlueprintOperationError('Choose a league you manage.', 404)
  const latest = await prisma.tournamentAuditLog.findFirst({
    where: { tournamentId, action: SEASON_REPORT_PUBLISHED, roundNumber: room.stage,
      OR: [{ data: { path: ['status'], equals: 'final' } }, { data: { path: ['official'], equals: true } }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, data: true },
  })
  const report = latest?.data as SeasonReportSnapshot | undefined
  if (!latest || !report?.leagues.some(entry => entry.id === room.leagueId)) {
    throw new BlueprintOperationError('A weekly update is not available for this league yet.', 409)
  }
  const result = await deliverSeasonReport(tournamentId, latest.id, { scope: 'league', target: room.leagueId }, new Date(), userId)
  if (!result.ok || result.unavailable) throw new BlueprintOperationError('League chat delivery is still pending.', 409)
  return result.posted > 0 ? 'Weekly update sent.' : 'This version was already delivered.'
}

export async function assignSeasonRoomStaff(tournamentId: string, userId: string, key: string, username: string | null) {
  const plan = await loadSeasonBlueprint(tournamentId, userId)
  if (!plan?.isOwner) throw new BlueprintOperationError('Only the tournament owner can assign room staff.', 403)
  if (!buildSeasonLeagueLayout(plan.config).some(stage => stage.leagues.some(room => room.key === key))) {
    throw new BlueprintOperationError('Choose a room in this tournament.', 404)
  }
  await prisma.$transaction(async tx => {
    const shell = await lockSeasonShell(tx, tournamentId)
    if (!shell || shell.commissionerId !== userId) throw new BlueprintOperationError('Only the tournament owner can assign room staff.', 403)
    const assignee = username ? await tx.appUser.findFirst({ where: { username: { equals: username, mode: 'insensitive' } }, select: { id: true, username: true } }) : null
    if (username && (!assignee || assignee.id === userId)) throw new BlueprintOperationError('Choose another AllFantasy account.', 409)
    const prior = await tx.tournamentAuditLog.findFirst({ where: { tournamentId, action: ROOM_STAFF_ASSIGNED, targetId: key },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true } })
    const createdAt = new Date(Math.max(Date.now(), (prior?.createdAt.getTime() ?? 0) + 1))
    await tx.tournamentAuditLog.create({ data: {
      tournamentId, createdAt, action: ROOM_STAFF_ASSIGNED, actorType: 'commissioner', actorId: userId,
      targetType: 'tournament_room', targetId: key, data: { userId: assignee?.id ?? null, username: assignee?.username ?? null },
    } })
  })
}
