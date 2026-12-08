import Link from 'next/link'
import { getServerSession } from 'next-auth'
import { notFound, redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { SeasonReportsPanel } from '@/components/tournament/SeasonReportsPanel'
import { loadOfficialSeasonReport, seasonReportWindow } from '@/lib/tournament/seasonReportAccess'
import { seasonWeeklyStandingsPath } from '@/lib/tournament/seasonReportFormat'
import '@/components/core-app/af-core.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Weekly tournament standings — AllFantasy', robots: { index: false, follow: false } }

export default async function WeeklyTournamentStandings({ params }: {
  params: Promise<{ tournamentId: string; stage: string; period: string }>
}) {
  const route = await params
  const { tournamentId } = route
  const window = seasonReportWindow.safeParse({ stage: Number(route.stage), period: Number(route.period) })
  if (!window.success || String(window.data.stage) !== route.stage || String(window.data.period) !== route.period) notFound()
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect(loginUrlWithIntent(seasonWeeklyStandingsPath(tournamentId, window.data.stage, window.data.period)))
  const result = await loadOfficialSeasonReport(tournamentId, session.user.id, window.data)
  if (!result) notFound()
  return <main className="af-core mx-auto min-h-screen max-w-6xl space-y-4 bg-[var(--bg)] px-4 py-6 text-[var(--text)] sm:px-6">
    <Link href="/tournament-hub" className="inline-flex min-h-11 items-center text-sm text-[var(--accent)]">Your tournaments</Link>
    <header>
      <h1 className="text-3xl font-bold">{result.report.tournamentName}</h1>
      <p className="mt-2 text-[var(--muted)]">Stage {window.data.stage} · Week {window.data.period}</p>
    </header>
    <div className="af-draft-dark">
      <SeasonReportsPanel key={result.report.id} tournamentId={tournamentId} initialReportId={result.report.id} />
    </div>
  </main>
}
