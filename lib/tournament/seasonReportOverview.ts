import 'server-only'
import { prisma } from '@/lib/prisma'

export type SeasonReportOverview = { id: string; name: string; reportId: string; period: number; revision: number; delivered: boolean }

export async function loadSeasonReportOverview(ownerId: string): Promise<SeasonReportOverview[]> {
  const shells = await prisma.tournamentShell.findMany({
    where: { commissionerId: ownerId }, orderBy: { updatedAt: 'desc' }, take: 8, select: { id: true, name: true },
  })
  const reports = await Promise.all(shells.map(async shell => {
    const event = await prisma.tournamentAuditLog.findFirst({
      where: { tournamentId: shell.id, action: 'season_standings_report_published',
        OR: [{ data: { path: ['status'], equals: 'final' } }, { data: { path: ['official'], equals: true } }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, data: true },
    })
    const report = event?.data as { period?: number; revision?: number } | undefined
    if (!event || typeof report?.period !== 'number' || typeof report.revision !== 'number') return null
    const delivered = await prisma.tournamentAuditLog.findFirst({
      where: { tournamentId: shell.id, action: 'season_report_chat_complete', targetId: event.id }, select: { id: true },
    })
    return { ...shell, reportId: event.id, period: report.period, revision: report.revision, delivered: Boolean(delivered) }
  }))
  return reports.filter(report => report !== null)
}
