import { CommissionerPageContainer } from '@/components/commissioner-os/shell/CommissionerPageContainer'
import { CommissionerDepthLocked } from '@/components/commissioner-os/shell/CommissionerDepthLocked'
import { resolveCommissionerOsDepth } from '@/lib/commissioner-ui/commissionerOsDepth'
import { CommissionerFreeUntilNote } from '@/components/commissioner-os/shell/CommissionerFreeUntilNote'
import { ReportsView } from '@/components/commissioner-os/reports/ReportsView'
import { getDecisionOSAdapter } from '@/lib/commissioner-ui/adapter'
import { getServerSession } from 'next-auth'
import Link from 'next/link'
import { authOptions } from '@/lib/auth'
import { loadSeasonReportOverview } from '@/lib/tournament/seasonReportOverview'
import { resolveActiveLeagueId } from '@/lib/commissioner-ui/resolveActiveLeagueId'

export default async function ReportsPage() {
  const depth = await resolveCommissionerOsDepth()
  if (!depth.unlocked) return <CommissionerDepthLocked access={depth} what="Reports" />

  const adapter = await getDecisionOSAdapter()
  const session = adapter.mode === 'live' ? await getServerSession(authOptions) : null
  const [templatesResponse, historyResponse, tournamentReports, leagueId] = await Promise.all([
    adapter.reports.getTemplates(), adapter.reports.getHistory(),
    session?.user?.id ? loadSeasonReportOverview(session.user.id).catch(() => null) : Promise.resolve([]),
    session?.user?.id ? resolveActiveLeagueId() : Promise.resolve(null),
  ])

  return (
    <CommissionerPageContainer>
      <CommissionerFreeUntilNote access={depth} />
      {leagueId ? <Link className="my-4 inline-block underline" href={`/league/${encodeURIComponent(leagueId)}?view=history`}>View season recaps</Link> : null}
      {tournamentReports === null && <p role="status">Tournament reports are temporarily unavailable.</p>}
      {!!tournamentReports?.length && <section className="my-4 space-y-2 rounded-xl border border-current/15 p-4" aria-label="Tournament reports">
        <h2 className="text-lg font-semibold">Tournament standings</h2>
        <ul className="space-y-2">{tournamentReports.map(report => <li key={report.id}>
          <Link className="underline" href={'/tournament-hub/' + encodeURIComponent(report.id) + '?reportId=' + encodeURIComponent(report.reportId) + '#standings-report-archive'}>
            {report.name} · Week {report.period} · v{report.revision}
          </Link><span className="ml-2 text-sm">{report.delivered ? 'League chats delivered' : 'League chat delivery pending'}</span>
        </li>)}</ul>
      </section>}
      <ReportsView
        templates={templatesResponse.data ?? []}
        history={historyResponse.data ?? []}
        dataMode={adapter.mode}
        errorMessage={templatesResponse.error?.message ?? historyResponse.error?.message}
      />
    </CommissionerPageContainer>
  )
}
