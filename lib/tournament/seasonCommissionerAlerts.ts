import 'server-only'
import { prisma } from '@/lib/prisma'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import type { SeasonStageManifest } from './seasonNativeContract'
import type { SeasonRules } from './seasonRules'

type Dispatch = typeof import('@/lib/notifications/NotificationDispatcher').dispatchNotification

async function deliverCommissionerAlert(userId: string, alert: Omit<Parameters<Dispatch>[0], 'userIds' | 'category' | 'skipChannels'>) {
  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
  const result = await dispatchNotification({
    ...alert, userIds: [userId], category: 'commissioner_alerts', skipChannels: { email: true, sms: true, push: true },
  })
  if (result.failed) throw new Error('Commissioner alert will retry.')
}

type AlertIncident =
  | { kind: 'draft'; milestone: 'start' | 'completion'; deadline: string; sessionId: string }
  | { kind: 'scoring'; cut: number; sport: SeasonRules['sport']; periods: number[]; needsReview: boolean }

export async function sendSeasonCommissionerAlert(input: {
  tournamentId: string
  userId: string
  leagueId: string
  roomKey: string
  roomName: string
  stage: number
  incident: AlertIncident
}) {
  const { tournamentId, userId, leagueId, roomKey, roomName, stage, incident } = input
  const draft = incident.kind === 'draft'
  const dedupePrefix = draft
    ? seasonResourceId(incident.sessionId, 'commissioner-draft-' + incident.milestone + ':' + incident.deadline)
    : seasonResourceId(leagueId, 'commissioner-scoring-blocker:' + incident.cut)
  if (await prisma.platformNotification.findUnique({ where: { sourceKey: dedupePrefix + ':' + userId }, select: { id: true } })) return

  const subject = draft ? (incident.milestone === 'start' ? 'Draft start overdue' : 'Draft completion overdue') : 'Scoring is blocking advancement'
  const periodLabel = incident.kind === 'scoring' && (incident.sport === 'NBA' || incident.sport === 'NHL') ? 'period' : 'week'
  const body = draft
    ? (incident.milestone === 'start' ? 'This room has passed its scheduled draft start.' : 'This room missed its draft completion deadline.')
    : incident.needsReview
      ? 'Review this room’s score ledger before advancing Stage ' + stage + '.'
      : 'Stage ' + stage + ' is waiting on final scores for ' + periodLabel + (incident.periods.length > 1 ? 's ' : ' ') + incident.periods.join(', ') + '.'
  await deliverCommissionerAlert(userId, {
    leagueId,
    type: draft ? 'tournament_draft_overdue' : 'tournament_scoring_blocker',
    title: subject + ' · ' + roomName, body, severity: 'high',
    actionHref: '/tournament-hub/' + encodeURIComponent(tournamentId) + '?room=' + encodeURIComponent(roomKey) + '#room-' + encodeURIComponent(roomKey),
    actionLabel: 'Open affected room',
    meta: { tournamentId, roomKey, stage, ...(draft ? { milestone: incident.milestone } : { cut: incident.cut, periods: incident.periods }) },
    dedupePrefix,
  })
}

export async function sendSeasonScoringClearedAlert(input: {
  tournamentId: string
  userId: string
  stage: number
  fieldId: string
  leagues: SeasonStageManifest['leagues']
}) {
  const { tournamentId, userId, stage, fieldId, leagues } = input
  const dedupePrefix = seasonResourceId(tournamentId, 'commissioner-scoring-cleared:' + stage)
  const priorStage = stage - 1
  if (await prisma.platformNotification.findUnique({ where: { sourceKey: dedupePrefix + ':' + userId }, select: { id: true } })) return
  const priorAlert = await prisma.platformNotification.findFirst({
    where: { userId, type: 'tournament_scoring_blocker', AND: [
      { meta: { path: ['tournamentId'], equals: tournamentId } },
      { meta: { path: ['stage'], equals: priorStage } },
    ] }, select: { id: true },
  })
  if (!priorAlert) return

  const slotsByLeague = new Map(leagues.map(room => [seasonResourceId(fieldId, room.key), room.slots]))
  const rooms = await prisma.tournamentLeague.findMany({
    where: { tournamentId, round: { roundNumber: stage }, leagueId: { in: [...slotsByLeague.keys()] }, draftSessionId: { not: null } },
    select: { leagueId: true, currentTeamCount: true },
  })
  if (rooms.length !== leagues.length || !rooms.every(room => slotsByLeague.get(room.leagueId ?? '') === room.currentTeamCount)) return
  const managers = rooms.reduce((total, room) => total + room.currentTeamCount, 0)
  await deliverCommissionerAlert(userId, {
    type: 'tournament_scoring_cleared', title: 'Scoring cleared · Stage ' + stage + ' rooms are ready',
    body: 'Stage ' + priorStage + ' scores are final. ' + managers + ' advancing managers have been placed in ' +
      rooms.length + (rooms.length === 1 ? ' room.' : ' rooms.'),
    actionHref: '/tournament-hub/' + encodeURIComponent(tournamentId) + '?stage=' + stage + '#room-operations',
    actionLabel: 'Open Stage ' + stage + ' rooms',
    meta: { tournamentId, stage, priorStage, managers, rooms: rooms.length },
    dedupePrefix,
  })
}
