import 'server-only'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { lockSeasonShell } from './seasonRounds'
import { SEASON_REPORT_PUBLISHED } from './seasonReportPublication'
import { seasonReportSummary, type SeasonReportSnapshot } from './seasonReportFormat'
import { can, isSeasonLiveStaff } from './tournamentPermissions'
import { seasonRoomAssignments } from './seasonRoomStaff'

const SEASON_REPORT_CHAT_RECEIPT = 'season_report_chat_delivered'
const COMPLETE = 'season_report_chat_complete'
export const seasonReportAudience = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('stage') }).strict(),
  z.object({ scope: z.literal('division'), target: z.string().min(1).max(40) }).strict(),
  z.object({ scope: z.literal('league'), target: z.string().min(1).max(200) }).strict(),
])
type Audience = z.infer<typeof seasonReportAudience>

export async function deliverSeasonReport(tournamentId: string, reportId: string, audience: Audience, now: Date, userId?: string) {
  return prisma.$transaction(async tx => {
    const shell = await lockSeasonShell(tx, tournamentId)
    if (!shell) return { ok: false as const, status: 404, error: 'Report not found.' }
    let needsRoomAccess = false
    if (userId) {
      const grant = userId === shell.commissionerId ? null : await tx.tournamentShellGrant.findUnique({
        where: { tournamentId_userId: { tournamentId, userId } },
      })
      if (!can({ userId, commissionerId: shell.commissionerId, grant }, 'broadcast') && !isSeasonLiveStaff(grant)) {
        if (audience.scope !== 'league') return { ok: false as const, status: 404, error: 'Report not found.' }
        needsRoomAccess = true
      }
    }
    const report = await tx.tournamentAuditLog.findFirst({
      where: { id: reportId, tournamentId, action: SEASON_REPORT_PUBLISHED, targetType: 'round' },
    })
    const data = report?.data as SeasonReportSnapshot | undefined
    if (!report?.targetId || data?.schemaVersion !== 1) return { ok: false as const, status: 404, error: 'Report not found.' }
    const selected = data.leagues.filter(league => audience.scope === 'stage'
      || (audience.scope === 'division' ? league.division === audience.target : league.id === audience.target))
    if (!selected.length) return { ok: false as const, status: 400, error: 'Choose a league or division in this report.' }
    if (needsRoomAccess) {
      const assignments = await seasonRoomAssignments(tx, tournamentId)
      if (selected.some(league => assignments.get(league.key)?.userId !== userId)) return { ok: false as const, status: 404, error: 'Report not found.' }
    }
    if (data.status !== 'final' && !data.official) return { ok: false as const, status: 409, error: 'This report is awaiting final scores.' }
    const destinations = selected.map(league => ({
      ...league,
      messageId: seasonResourceId(report.id, 'league-chat:' + league.id),
      receiptId: seasonResourceId(report.id, 'league-chat-receipt:' + league.id),
    }))
    const existing = new Set((await tx.tournamentAuditLog.findMany({
      where: { id: { in: destinations.map(item => item.receiptId) }, tournamentId, action: SEASON_REPORT_CHAT_RECEIPT },
      select: { id: true },
    })).map(item => item.id))
    const bindings = await tx.tournamentLeague.findMany({
      where: { tournamentId, roundId: report.targetId, leagueId: { in: selected.map(league => league.id) } },
      select: { leagueId: true, slug: true, league: { select: { userId: true } } },
    })
    const pending = destinations.flatMap(destination => {
      if (existing.has(destination.receiptId)) return []
      const binding = bindings.find(league => league.leagueId === destination.id && league.slug === destination.key)
      return binding?.league ? [{ ...destination, sender: binding.league.userId }] : []
    })
    const caption = 'Stage ' + data.stage + ' · Period ' + data.period + ' · v' + data.revision + ' · ' + data.status
    const divisionByLeague = new Map(data.leagues.map(league => [league.id, league.division]))
    if (pending.length) {
      const previous = data.status === 'corrected' && data.official && data.previousId ? await tx.tournamentAuditLog.findFirst({
        where: { id: data.previousId, tournamentId, targetId: report.targetId, action: SEASON_REPORT_PUBLISHED },
        select: { data: true },
      }) : null
      const prior = previous?.data as SeasonReportSnapshot | undefined
      const oldStandings = new Map(prior?.period === data.period ? prior.rows.map(row => [row.entrantId, row.standing]) : [])
      const newlyAdvanced = data.rows.filter(row => row.standing === 'Advanced' && oldStandings.get(row.entrantId) === 'Eliminated')
      const newlyEliminated = data.rows.filter(row => row.standing === 'Eliminated' && oldStandings.get(row.entrantId) === 'Advanced')
      const advancementChanges = [
        ...newlyAdvanced.length ? ['Advanced after correction · ' + newlyAdvanced.map(row => row.manager).join(' · ')] : [],
        ...newlyEliminated.length ? ['Eliminated after correction · ' + newlyEliminated.map(row => row.manager).join(' · ')] : [],
      ]
      await tx.leagueChatMessage.createMany({
        data: pending.map(league => {
          const rows = data.rows.filter(row => row.leagueId === league.id)
          const leaders = rows.filter(row => row.weekPoints !== null).sort((a, b) => b.weekPoints! - a.weekPoints!).slice(0, 3)
          const visibleDivisions = [...new Set(rows.flatMap(row => {
            const division = row.division ?? league.division
            return division ? [division] : []
          }))]
          const divisionLines = visibleDivisions.flatMap(division => {
            const scores = data.rows.filter(row => (row.division ?? divisionByLeague.get(row.leagueId)) === division && row.weekPoints !== null)
            const highScore = Math.max(...scores.map(row => row.weekPoints!))
            const leaders = scores.filter(row => row.weekPoints === highScore)
            return leaders.length ? ['Division leaders · ' + leaders.slice(0, 4).map(row => row.manager + ' ' + row.weekPoints).join(' · ')
              + (leaders.length > 4 ? ' and ' + (leaders.length - 4) + ' tied' : '')] : []
          })

          const bubble = rows.filter(row => row.standing === 'Bubble')
          const champion = rows.find(row => row.standing === 'Champion')
          const lines = [
            data.tournamentName + ' standings · ' + caption,
            league.name + (league.division ? ' · ' + league.division : ''),
            seasonReportSummary(rows),
            ...(champion ? [['Champion', champion.manager, champion.pointsFor === null ? null : champion.pointsFor + (data.scoringMode === 'mlb_roto' ? ' roto points' : ' points'), champion.reason].filter(Boolean).join(' · ')] : []),
            leaders.length ? (data.scoringMode === 'mlb_roto' ? 'Round roto leaders · ' : 'Period leaders · ') + leaders.map(row => row.manager + ' ' + row.weekPoints).join(' · ') : 'Period scores are pending.',
            ...divisionLines,
            ...advancementChanges,
            ...bubble.length ? ['On the bubble · ' + bubble.map(row => row.manager + ': ' + row.reason).join(' · ')] : [],
            'Report ' + report.id,
          ]
          return {
            id: league.messageId, leagueId: league.id, userId: league.sender, message: lines.join('\n'), type: 'scoring_notice',
            source: null, messageSubtype: 'season_report', createdAt: now,
            metadata: { tournamentId, reportId: report.id, leagueId: league.id, stage: data.stage, period: data.period, revision: data.revision,
              managerHighlights: leaders.map(row => ({ name: row.manager, avatarUrl: row.avatarUrl ?? null, points: row.weekPoints })),
            },
          }
        }),
        skipDuplicates: true,
      })
      await tx.tournamentAuditLog.createMany({
        data: pending.map(league => ({
          id: league.receiptId, tournamentId, roundNumber: data.stage, action: SEASON_REPORT_CHAT_RECEIPT,
          actorType: userId ? 'user' : 'system', actorId: userId, targetType: 'report', targetId: report.id, createdAt: now,
          data: { leagueId: league.id, channel: 'league_chat', messageId: league.messageId, audience },
        })),
        skipDuplicates: true,
      })
    }
    const unavailable = selected.length - pending.length - existing.size
    if (audience.scope === 'stage' && unavailable === 0) {
      const id = seasonResourceId(report.id, 'league-chat-complete')
      await tx.tournamentAuditLog.upsert({
        where: { id }, update: {},
        create: { id, tournamentId, roundNumber: data.stage, action: COMPLETE, actorType: 'system', targetType: 'report', targetId: report.id, createdAt: now },
      })
    }
    return { ok: true as const, posted: pending.length, alreadyPosted: existing.size, unavailable }
  }, { maxWait: 5_000, timeout: 12_000 })
}

export async function deliverPendingSeasonReports(now: Date, tournamentId?: string) {
  const pending = await prisma.$queryRaw<{ id: string; tournamentId: string }[]>`
    SELECT id, "tournamentId" FROM (
      SELECT DISTINCT ON (report."tournamentId") report.id, report."tournamentId", report."createdAt"
      FROM tournament_shell_audit_logs report
      WHERE report.action = ${SEASON_REPORT_PUBLISHED}
        ${tournamentId ? Prisma.sql`AND report."tournamentId" = ${tournamentId}` : Prisma.empty}
        AND (report.data->>'status' = 'final' OR report.data->>'official' = 'true')
        AND NOT EXISTS (
          SELECT 1 FROM tournament_shell_audit_logs receipt
          WHERE receipt."tournamentId" = report."tournamentId" AND receipt."targetId" = report.id AND receipt.action = ${COMPLETE}
        )
      ORDER BY report."tournamentId", report."createdAt", (report.data->>'period')::int, (report.data->>'revision')::int
    ) pending
    ORDER BY "createdAt", id LIMIT 6
  `
  const results = await Promise.allSettled(pending.map(report => deliverSeasonReport(report.tournamentId, report.id, { scope: 'stage' }, now)))
  return results.reduce((summary, result, i) => {
    if (result.status === 'fulfilled' && result.value.ok) {
      summary.posted += result.value.posted
      if (!result.value.unavailable) return summary
    }
    summary.errors.push(pending[i]!.id + ' report chat delivery will retry.')
    return summary
  }, { posted: 0, errors: [] as string[] })
}
