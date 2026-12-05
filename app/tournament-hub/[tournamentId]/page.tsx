import { getServerSession } from 'next-auth'
import { notFound, redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { resolveServerRenderPreferences } from '@/lib/preferences/ServerRenderPreferenceResolver'
import { loadSeasonBlueprint } from '@/lib/tournament/seasonBlueprintStore'
import { SeasonTournamentPlanner } from '@/components/tournament/SeasonTournamentPlanner'
import { SeasonFormatPreview } from '@/components/tournament/SeasonFormatPreview'
import { loadSeasonFormatPlan } from '@/lib/tournament/seasonFormatPlanStore'
import { SeasonReportsPanel } from '@/components/tournament/SeasonReportsPanel'
import { SeasonAssistantPanel } from '@/components/tournament/SeasonAssistantPanel'
import { SeasonLiveCutPanel } from '@/components/tournament/SeasonLiveCutPanel'
import { SeasonIntegrityPanel } from '@/components/tournament/SeasonIntegrityPanel'
import { SeasonRecoveryPanel } from '@/components/tournament/SeasonRecoveryPanel'
import { SeasonRoomOperations } from '@/components/tournament/SeasonRoomOperations'
import { loadSeasonRoomOperations } from '@/lib/tournament/seasonRoomOperations'
import { getTournamentStandingsBoard } from '@/lib/tournament/standingsBoard'
import { TournamentStandingsBoard } from './TournamentStandingsBoard'
import { loadDivisionsHub } from '@/lib/tournament/divisions/divisionsStore'
import { DivisionsHub } from '@/components/tournament/divisions/DivisionsHub'

/**
 * The multi-league commissioner hub, for a `TournamentShell`.
 *
 * 🛑 A NEW ROUTE RATHER THAN A SCREEN UNDER `/tournament/[id]`, AND NOT BY
 * PREFERENCE. That tree's layout calls `loadTournamentLayoutPayload`, which
 * resolves a `LegacyTournament` and `notFound()`s on anything else — so a
 * `TournamentShell` id renders a 404 there no matter what the page does. The two
 * tournament generations are separate all the way up to the layout.
 *
 * ⚠ THE BOARD IS OWNER-GATED IN ITS LOADER, and returns null for both "no such
 * tournament" and "not yours" — a distinct 403 would confirm a tournament exists
 * to someone who cannot see it. This page renders that as `notFound()` for the
 * same reason.
 */
export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Tournament hub — AllFantasy',
  robots: { index: false, follow: false },
}

export default async function TournamentHubPage({
  params, searchParams,
}: {
  params: Promise<{ tournamentId: string }>
  searchParams?: Promise<{ reportId?: string | string[]; room?: string | string[]; stage?: string | string[] }>
}) {
  const { tournamentId } = await params
  const query = await searchParams
  const requestedReport = query?.reportId
  const requestedRoom = typeof query?.room === 'string' ? query.room : undefined
  const requestedStage = typeof query?.stage === 'string' && /^[1-3]$/.test(query.stage) ? Number(query.stage) : undefined
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) {
    redirect(`/api/auth/signin?callbackUrl=${encodeURIComponent(`/tournament-hub/${tournamentId}`)}`)
  }

  // Divisions & conferences tournaments have their own screens (record standings,
  // wildcard pool, regional brackets). Null for any other format, or no access.
  const divisions = await loadDivisionsHub(tournamentId, userId)
  if (divisions) return <DivisionsHub view={divisions} canManage={divisions.canManage} leagueLinks={divisions.leagueLinks} />

  const formatPlan = await loadSeasonFormatPlan(tournamentId, userId)
  if (formatPlan) return <main className="mx-auto max-w-6xl space-y-4 p-4 text-white sm:p-6">
    <h1 className="text-2xl font-semibold">{formatPlan.config.name}</h1>
    <SeasonFormatPreview initialSport={formatPlan.config.sport} saved={formatPlan} />
  </main>
  const blueprint = await loadSeasonBlueprint(tournamentId, userId)
  const operations = await loadSeasonRoomOperations(tournamentId, userId)
  const roomTable = operations && <SeasonRoomOperations key={requestedRoom ?? requestedStage} view={operations}
    initialRoomKey={requestedRoom} initialStage={requestedStage} />
  if (!blueprint && operations) return <main className="mx-auto max-w-6xl px-4 py-6">{roomTable}</main>
  const es = blueprint?.publication ? (await resolveServerRenderPreferences()).language === 'es' : false
  const reportId = typeof requestedReport === 'string' ? requestedReport : undefined
  if (blueprint) return <>
    <SeasonTournamentPlanner key={blueprint.tournamentId + blueprint.revision} saved={blueprint} />
    {operations && <div className="mx-auto max-w-6xl px-4 pb-6">{roomTable}</div>}
    {blueprint.publication && <div className="mx-auto max-w-6xl space-y-6 px-4 pb-6">
      {!!blueprint.currentStage && !blueprint.championName && <SeasonLiveCutPanel tournamentId={tournamentId} />}
      <details open={reportId ? true : undefined} className="rounded-2xl border px-4" style={{ borderColor: 'var(--border)' }}>
        <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{es ? 'Informes y asistente' : 'Reports and assistant'}</summary>
        <div className="space-y-4 pb-4">
          <SeasonReportsPanel tournamentId={tournamentId} initialReportId={reportId} />
          <SeasonAssistantPanel tournamentId={tournamentId} />
        </div>
      </details>
      {blueprint.canReviewRecovery ? (
        <details className="rounded-2xl border px-4" style={{ borderColor: 'var(--border)' }}>
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{es ? 'Integridad y recuperación' : 'Integrity and recovery'}</summary>
          <div className="space-y-4 pb-4">
            <SeasonRecoveryPanel tournamentId={tournamentId} isOwner={blueprint.isOwner} />
            <SeasonIntegrityPanel tournamentId={tournamentId} />
          </div>
        </details>
      ) : null}
    </div>}
  </>

  const board = await getTournamentStandingsBoard(tournamentId, userId)
  if (!board) notFound()

  return <TournamentStandingsBoard board={board} />
}
