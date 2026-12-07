import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildSeasonBlueprint, type SeasonBlueprint } from './seasonBlueprint'
import { BlueprintOperationError, createSeasonBlueprintInTransaction } from './seasonBlueprintStore'
import { newestSeasonEvent, seasonRecoveryHeld } from './seasonRecoveryState'
import { SEASON_REPORT_PUBLISHED } from './seasonReportPublication'
import {
  parseTournamentChampion, SEASON_OFFSEASON_ENTERED, SEASON_RENEWED_FROM, SEASON_SUCCESSOR_CREATED,
  type SeasonOffseasonView,
} from './seasonRenewalRecords'

type Reader = Pick<Prisma.TransactionClient, 'tournamentAuditLog' | 'tournamentParticipant'>

async function findCompletedSeason(db: Reader, tournamentId: string) {
  const [publication, decision, winner, archive, successor] = await Promise.all([
    db.tournamentAuditLog.findFirst({ where: { tournamentId, action: 'season_rules_published' }, orderBy: newestSeasonEvent, select: { data: true } }),
    db.tournamentAuditLog.findFirst({ where: { tournamentId, action: 'season_champion_crowned' }, orderBy: newestSeasonEvent, select: { id: true, targetId: true, data: true } }),
    db.tournamentParticipant.findFirst({ where: { tournamentId, status: 'champion' }, select: { id: true, displayName: true } }),
    db.tournamentAuditLog.findFirst({ where: { tournamentId, action: SEASON_OFFSEASON_ENTERED }, select: { id: true, data: true } }),
    db.tournamentAuditLog.findFirst({ where: { tournamentId, action: SEASON_SUCCESSOR_CREATED }, select: { targetId: true } }),
  ])
  if (!publication || !decision || !winner || winner.id !== decision.targetId) return null
  const parsed = buildSeasonBlueprint((publication.data as { config?: unknown } | null)?.config).config
  const calendar = parsed.rules?.calendar
  if (!calendar || (decision.data as { period?: unknown } | null)?.period !== parsed.finalWeek) return null
  const report = await db.tournamentAuditLog.findFirst({
    where: { tournamentId, roundNumber: 3, action: SEASON_REPORT_PUBLISHED,
      AND: [{ data: { path: ['period'], equals: parsed.finalWeek } }, { OR: [
        { data: { path: ['status'], equals: 'final' } },
        { data: { path: ['official'], equals: true } },
      ] }],
    },
    orderBy: newestSeasonEvent,
    select: { id: true, data: true },
  })
  const rows = (report?.data as { rows?: { entrantId: string; standing: string }[] } | null)?.rows
  if (!report || !Array.isArray(rows) || !rows.some(row => row.entrantId === winner.id && row.standing === 'Champion')) return null
  const savedArchive = archive?.data as { champion?: unknown; reportId?: string; decisionId?: string } | null
  const champion = parseTournamentChampion(savedArchive?.champion ?? {
    season: new Date(calendar.regularSeasonStartsAt).getUTCFullYear(),
    name: winner.displayName,
  })
  if (!champion) return null
  const view: SeasonOffseasonView = {
    champion, decisionId: savedArchive?.decisionId ?? decision.id, reportId: savedArchive?.reportId ?? report.id,
    archiveId: archive?.id ?? null, successorId: successor?.targetId ?? null,
  }
  return { view, config: parsed }
}

/** The authorized Hub supplies the completed plan; its existing reports stay under the same ID. */
export async function loadSeasonOffseason(tournamentId: string) {
  return (await findCompletedSeason(prisma, tournamentId))?.view ?? null
}

function nextBlueprint(config: SeasonBlueprint, year: number): SeasonBlueprint {
  const rules = config.rules!
  const previousYear = String(year - 1)
  const baseName = config.name.endsWith(' ' + previousYear) ? config.name.slice(0, -(previousYear.length + 1)) : config.name
  return buildSeasonBlueprint({
    ...config,
    name: baseName.slice(0, 115).trimEnd() + ' ' + year,
    rules: {
      ...rules,
      calendar: {
        timezone: rules.calendar.timezone, seasonLabel: String(year), sourceUrl: '',
        regularSeasonStartsAt: '', regularSeasonEndsAt: '', scheduleReviewed: false,
        periods: rules.calendar.periods.map(({ number }) => ({ number, startsAt: '', endsAt: '', finalizesAt: '' })),
        drafts: rules.calendar.drafts.map(({ stage }) => ({ stage, startsAt: '', completeBy: '' })),
        draftOverrides: [],
      },
    },
  }).config
}

type Confirmation =
  | { action: 'enter_offseason'; decisionId: string; reportId: string; confirmed: true }
  | { action: 'prepare_next_season'; archiveId: string; confirmed: true }

export async function confirmSeasonOffseason(tournamentId: string, userId: string, input: Confirmation) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM tournament_shells WHERE id = ${tournamentId} FOR UPDATE`
    const shell = await tx.tournamentShell.findUnique({
      where: { id: tournamentId }, select: { commissionerId: true, status: true },
    })
    if (!shell) throw new BlueprintOperationError('Tournament not found.', 404)
    if (shell.commissionerId !== userId) throw new BlueprintOperationError('Only the tournament owner can confirm offseason changes.', 403)
    if (shell.status !== 'complete' || await seasonRecoveryHeld(tx, tournamentId)) {
      throw new BlueprintOperationError('Finalize the championship and resolve any open reviews first.', 409)
    }
    const completed = await findCompletedSeason(tx, tournamentId)
    if (!completed) throw new BlueprintOperationError('The final champion and championship report must be available.', 409)
    const { view, config } = completed
    if (input.action === 'enter_offseason') {
      if (input.decisionId !== view.decisionId || input.reportId !== view.reportId) {
        throw new BlueprintOperationError('The final result changed. Reload and review it again.', 409)
      }
      if (view.archiveId) return view
      const archive = await tx.tournamentAuditLog.create({ data: {
        tournamentId, action: SEASON_OFFSEASON_ENTERED, actorType: 'commissioner', actorId: userId,
        targetType: 'tournament', targetId: tournamentId,
        data: { champion: view.champion, decisionId: view.decisionId, reportId: view.reportId },
      } })
      return { ...view, archiveId: archive.id }
    }
    if (view.archiveId !== input.archiveId) throw new BlueprintOperationError('Confirm the season archive before starting next year.', 409)
    if (view.successorId) return view

    const successorId = await createSeasonBlueprintInTransaction(tx, userId, nextBlueprint(config, view.champion.season + 1))
    const data = { champion: view.champion, archiveId: input.archiveId }
    await tx.tournamentAuditLog.createMany({ data: [
      { tournamentId, action: SEASON_SUCCESSOR_CREATED, actorType: 'commissioner', actorId: userId, targetType: 'tournament', targetId: successorId, data },
      { tournamentId: successorId, action: SEASON_RENEWED_FROM, actorType: 'commissioner', actorId: userId, targetType: 'tournament', targetId: tournamentId, data },
    ] })
    return { ...view, successorId }
  })
}
