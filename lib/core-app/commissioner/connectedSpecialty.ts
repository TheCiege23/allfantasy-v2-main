import 'server-only'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { resolveScheduledExileReturn } from '@/lib/survivor/survivorExileLifecycle'
import { normalizeSurvivorFoundationSettings } from '@/lib/survivor/survivorSettings'
import { survivorHostGuard } from '@/lib/survivor/survivorHostGuard'
import { getScoringEligibility as devyEligibility } from '@/lib/devy/scoringEligibilityEngine'
import { getScoringEligibility as c2cEligibility } from '@/lib/c2c/scoringEngine'

export async function connectedSpecialty(leagueIds: string[], writable: ReadonlySet<string>, main: string | null) {
  const [devyLeagues, campusLeagues, devy, campus, exile] = await Promise.all([
    prisma.devyLeague.findMany({ where: { leagueId: { in: leagueIds } }, select: { leagueId: true, season: true } }),
    prisma.c2CLeague.findMany({ where: { leagueId: { in: leagueIds } }, select: { leagueId: true, season: true } }),
    prisma.devyRookieTransition.findMany({ where: { leagueId: { in: leagueIds }, destinationState: 'commissioner_review', transitionedAt: null },
      select: { id: true, leagueId: true, playerName: true, nflEntryYear: true }, orderBy: { nflEntryYear: 'desc' }, take: 30 }),
    prisma.c2CTransitionRecord.findMany({ where: { leagueId: { in: leagueIds }, destinationBucket: 'commissioner_review', approvedAt: null, transitionedAt: null },
      select: { id: true, leagueId: true, playerName: true, proEntryYear: true }, orderBy: { proEntryYear: 'desc' }, take: 30 }),
    main && leagueIds.includes(main) ? readExileReturn(main, writable.has(main)) : null,
  ])
  const prospects = [...devy.map((row) => ({ ...row, year: row.nflEntryYear, kind: 'devy' as const })),
    ...campus.map((row) => ({ ...row, year: row.proEntryYear, kind: 'c2c' as const }))]
  return { exile, prospects: prospects.map((row) => ({ ...row, writable: writable.has(row.leagueId) })),
    developmentLeagues: [...devyLeagues.map((row) => ({ ...row, kind: 'Devy' as const })),
      ...campusLeagues.map((row) => ({ ...row, kind: 'Campus-to-Canton' as const }))] }
}

async function readExileReturn(leagueId: string, writable: boolean) {
  const [league, island, game, events] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    prisma.exileIsland.findUnique({ where: { leagueId }, select: { isActive: true } }),
    prisma.survivorGameState.findUnique({ where: { leagueId }, select: { phase: true, activeCouncilId: true } }),
    prisma.survivorAuditEntry.findMany({ where: { leagueId, action: { in: ['player_eliminated', 'return_to_island', 'scheduled_exile_return_resolved'] },
      isVisibleToPublic: true },
      select: { action: true, week: true, targetUserId: true, data: true }, orderBy: { createdAt: 'desc' }, take: 25 }),
  ])
  if (!league || !island?.isActive) return null
  const rules = normalizeSurvivorFoundationSettings(league.settings as Record<string, unknown> | null)
  const settled = await prisma.survivorAuditEntry.findFirst({ where: { leagueId, action: 'scheduled_exile_return_resolved' }, select: { id: true } })
  const finalized = rules.exileIslandEnabled && !settled && writable && game && !game.activeCouncilId && !['finale', 'complete'].includes(game.phase)
    ? await prisma.survivorAuditEntry.findFirst({ where: { leagueId, action: 'exile_week_scored', week: rules.exileReturnWeek }, select: { id: true } }) : null
  const people = await prisma.survivorPlayer.findMany({ where: { leagueId, userId: { in: events.flatMap(({ targetUserId }) => targetUserId ? [targetUserId] : []) } },
    select: { userId: true, displayName: true } })
  const names = new Map(people.map(({ userId, displayName }) => [userId, displayName]))
  return { leagueId, week: rules.exileReturnWeek, tokens: rules.exileReturnTokens, resolved: Boolean(settled), ready: Boolean(finalized),
    moves: events.flatMap((row) => {
      const name = row.targetUserId ? names.get(row.targetUserId) : null
      const outcome = (row.data as { outcome?: string } | null)?.outcome
      if (row.action === 'return_to_island' && name) return [{ name, week: row.week, move: 'Returned to the main island' }]
      return row.action === 'player_eliminated' && outcome === 'exile_island' && name ? [{ name, week: row.week, move: 'Sent to Exile Island' }] : []
    }),
  }
}

export async function settleConnectedExile(leagueId: string, userId: string) {
  if (!(await canCommissionerAct(leagueId, userId, 'league'))) return false
  const current = await readExileReturn(leagueId, true)
  if (!current?.ready || await survivorHostGuard(leagueId, userId)) return false
  await resolveScheduledExileReturn(leagueId, current.week)
  const after = await readExileReturn(leagueId, false)
  return after?.resolved === true
}

export async function reviewConnectedProspect(leagueId: string, userId: string, id: string, kind: 'devy' | 'c2c', approve: boolean) {
  if (!(await canCommissionerAct(leagueId, userId, 'league'))) return { ok: false, error: 'League permissions are required.' }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const time = new Date()
    if (kind === 'devy') {
      const row = await tx.devyRookieTransition.findFirst({ where: { id, leagueId, transitionedAt: null, destinationState: 'commissioner_review' } })
      if (!row?.rosterId) return { ok: false, error: 'This transition no longer has a linked roster.' }
      const cfg = await tx.devyLeague.findUnique({ where: { leagueId } })
      const roster = await tx.devyPlayerState.findMany({ where: { leagueId, rosterId: row.rosterId }, select: { id: true, playerId: true, bucketState: true } })
      const player = roster.find((entry) => entry.playerId === row.playerId && entry.bucketState === 'devy')
      if (approve && (!cfg || !player)) return { ok: false, error: 'This prospect no longer has a verified Devy slot.' }
      if (approve && cfg && player) {
        const occupied = roster.filter((entry) => ['active_starter', 'active_bench', 'ir'].includes(entry.bucketState)).length
        if (occupied >= cfg.activeRosterSize + cfg.benchSlots + cfg.irSlots) return { ok: false, error: 'The active roster must have space first.' }
        await tx.devyPlayerState.update({ where: { id: player.id }, data: {
          bucketState: 'active_bench', playerType: 'nfl_rookie', scoringEligibility: devyEligibility('active_bench', 'nfl_rookie'),
          transitionedFrom: 'devy', transitionedAt: time, transitionReason: 'commissioner_prospect_review',
        } })
        await tx.devyDevySlot.deleteMany({ where: { leagueId, rosterId: row.rosterId, playerId: row.playerId } })
      } else {
        await tx.devyDevySlot.updateMany({ where: { leagueId, rosterId: row.rosterId, playerId: row.playerId }, data: { transitionQueue: false } })
      }
      await tx.devyRookieTransition.update({ where: { id }, data: { transitionedAt: time, commissionerApprovedAt: approve ? time : null,
        destinationState: approve ? 'active_bench' : 'devy', notes: approve ? 'Approved from Commissioner Hub' : 'Rejected' } })
    } else {
      const row = await tx.c2CTransitionRecord.findFirst({ where: { id, leagueId, approvedAt: null, transitionedAt: null, destinationBucket: 'commissioner_review' } })
      if (!row?.rosterId) return { ok: false, error: 'This transition no longer has a linked roster.' }
      if (approve) {
        const cfg = await tx.c2CLeague.findUnique({ where: { leagueId } })
        const player = await tx.c2CPlayerState.findUnique({ where: { leagueId_rosterId_playerId: { leagueId, rosterId: row.rosterId, playerId: row.playerId } } })
        const proSport = cfg?.sportPair.includes('NBA') ? 'NBA' : 'NFL'
        if (!cfg || !player?.hasEnteredPro || player.sport !== proSport || player.bucketState === 'taxi') {
          return { ok: false, error: 'A verified pro player link and an unlocked roster move are required.' }
        }
        const occupied = await tx.c2CPlayerState.count({ where: { leagueId, rosterId: row.rosterId, id: { not: player.id }, bucketState: 'bench' } })
        if (occupied >= cfg.benchSlots) return { ok: false, error: 'The league must have an open bench slot first.' }
        await tx.c2CPlayerState.update({ where: { id: player.id }, data: { playerSide: 'canton', bucketState: 'bench', playerType: 'rookie',
          scoringEligibility: c2cEligibility('canton', 'bench', cfg.devyScoringEnabled), transitionedFrom: player.bucketState,
          transitionedAt: time, transitionReason: 'commissioner_prospect_review' } })
      }
      await tx.c2CTransitionRecord.update({ where: { id }, data: { approvedAt: time, transitionedAt: time, commissionerApproved: approve,
        ...(approve ? { destinationBucket: 'bench', toState: 'canton' } : { destinationBucket: 'rejected' }),
        notes: approve ? 'Approved from Commissioner Hub' : 'Rejected' } })
    }
    await tx.leagueAuditLog.create({ data: { leagueId, userId, entityType: kind + '_prospect_transition', entityId: id,
      actionType: approve ? 'commissioner_prospect_approved' : 'commissioner_prospect_rejected', afterState: { approved: approve } } })
    return { ok: true }
  })
}
