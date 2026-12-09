import type { ReactNode } from 'react'
import { notFound, redirect } from 'next/navigation'
import { getTournamentWorkspaceSession, TournamentWorkspace } from '@/components/tournament/TournamentWorkspace'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { resolveServerRenderPreferences } from '@/lib/preferences/ServerRenderPreferenceResolver'
import { loadSeasonBlueprint } from '@/lib/tournament/seasonBlueprintStore'
import { commissionerDriveConfig } from '@/lib/tournament/commissionerDriveOAuth'
import { SeasonTournamentPlanner } from '@/components/tournament/SeasonTournamentPlanner'
import { SeasonOffseasonPanel } from '@/components/tournament/SeasonOffseasonPanel'
import { loadSeasonOffseason } from '@/lib/tournament/seasonOffseason'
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
import Link from 'next/link'
import { PremiumFeatureLock } from '@/components/tournament/PremiumFeatureLock'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { hasAfCommissionerTier, resolveAfPlanFromEntitlement } from '@/lib/tournament/resolve-af-plan-from-subscription'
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
  searchParams?: Promise<{ reportId?: string | string[]; room?: string | string[]; stage?: string | string[]; brief?: string | string[]; drive?: string | string[] }>
}) {
  const { tournamentId } = await params
  const query = await searchParams
  const requestedReport = query?.reportId
  const requestedRoom = typeof query?.room === 'string' ? query.room : undefined
  const requestedStage = typeof query?.stage === 'string' && /^[1-3]$/.test(query.stage) ? Number(query.stage) : undefined
  const session = await getTournamentWorkspaceSession()
  const userId = session?.user?.id
  if (!userId) {
    redirect(loginUrlWithIntent('/tournament-hub/' + encodeURIComponent(tournamentId)))
  }

  const shell = (content: ReactNode) => <TournamentWorkspace viewer={{ ...session?.user, id: userId }}>{content}</TournamentWorkspace>

  // Divisions & conferences tournaments have their own screens (record standings,
  // wildcard pool, regional brackets). Null for any other format, or no access.
  const divisions = await loadDivisionsHub(tournamentId, userId)
  if (divisions) return shell(<DivisionsHub view={divisions} canManage={divisions.canManage} leagueLinks={divisions.leagueLinks} embedded />)

  const formatPlan = await loadSeasonFormatPlan(tournamentId, userId)
  if (formatPlan) return shell(<div className="af-tourney-stack">
    <header><Link href="/tournament-hub" className="af-tourney-link">Your tournaments</Link><h1>{formatPlan.config.name}</h1></header>
    <SeasonFormatPreview initialSport={formatPlan.config.sport} saved={formatPlan} />
  </div>)
  const blueprint = await loadSeasonBlueprint(tournamentId, userId)
  const operations = await loadSeasonRoomOperations(tournamentId, userId)
  const roomTable = operations && <SeasonRoomOperations key={requestedRoom ?? requestedStage} view={operations}
    initialRoomKey={requestedRoom} initialStage={requestedStage} />
  if (!blueprint && operations) return shell(<div className="af-tourney-stack"><header><Link href="/tournament-hub" className="af-tourney-link">Your tournaments</Link><h1>{operations.name}</h1></header>{roomTable}</div>)
  const offerDrive = !!blueprint?.isOwner && !!commissionerDriveConfig()
  const es = blueprint ? (await resolveServerRenderPreferences()).language === 'es' : false
  const driveResult = query?.drive === 'connected' || query?.drive === 'cancelled' || query?.drive === 'retry' ? query.drive : undefined
  const reportId = typeof requestedReport === 'string' ? requestedReport : undefined
  const brief = blueprint?.isOwner && operations?.isOwner && blueprint.publication ? operations : null
  const entitlement = brief && query?.brief === '1' ? await new EntitlementResolver().resolveSnapshot(userId, session?.user?.email).catch(() => null) : null
  const canReadBrief = entitlement && hasAfCommissionerTier(resolveAfPlanFromEntitlement(entitlement.plans, entitlement.status))
  const hubPath = '/tournament-hub/' + encodeURIComponent(tournamentId)
  const briefRooms = canReadBrief && brief ? brief.rooms.filter(item => item.stage === (brief.currentStage ?? 1)) : []
  const blocked = new Set(canReadBrief && brief ? brief.advancement?.blockers.map(item => item.key) : [])
  const needsAttention = briefRooms.filter(item => item.deadlinePassed || item.startOverdue || item.rosterHandoffPending ||
    item.scoreDelayPeriods.length > 0 || blocked.has(item.key))
  const offseason = blueprint?.championName ? await loadSeasonOffseason(tournamentId) : null
  const currentRooms = operations?.rooms.filter(room => room.stage === (operations.currentStage ?? 1)) ?? []
  const fullRooms = currentRooms.filter(room => room.filled === room.slots).length
  const completedDrafts = currentRooms.filter(room => room.readiness === 3).length
  if (blueprint) return shell(<div className="af-tourney-stack">
    <header className="af-tourney-head">
      <div>
        <Link href="/tournament-hub" className="af-tourney-link">{es ? 'Tus torneos' : 'Your tournaments'}</Link>
        <p className="af-tourney-kicker">{es ? 'Centro del comisionado' : 'Commissioner Hub'}</p>
        <h1>{blueprint.config.name}</h1>
        <p className="af-tourney-copy">{blueprint.config.sport} · {blueprint.config.participants} {es ? 'participantes' : 'manager seats'} · {blueprint.currentStage
          ? (es ? 'Etapa ' : 'Stage ') + blueprint.currentStage
          : blueprint.publication ? (es ? 'Reglas publicadas' : 'Rules published') : (es ? 'En planificación' : 'Planning')}</p>
      </div>
      <a className="af-btn" href={blueprint.publication && operations ? '#room-operations' : '#tournament-setup'}>
        {blueprint.publication && operations ? (es ? 'Ver ligas' : 'View leagues') : (es ? 'Revisar configuración' : 'Review setup')}
      </a>
    </header>
    <nav className="af-tourney-jump" aria-label={es ? 'Secciones del torneo' : 'Tournament sections'}>
      {operations && <a className="af-tourney-link" href="#room-operations">{es ? 'Ligas' : 'Leagues'}</a>}
      <a className="af-tourney-link" href="#tournament-setup">{es ? 'Configuración' : 'Setup'}</a>
      {(blueprint.publication || offerDrive) && <a className="af-tourney-link" href="#tournament-reports">{es ? 'Informes' : 'Reports'}</a>}
      {offseason && <a className="af-tourney-link" href="#tournament-offseason">{es ? 'Fuera de temporada' : 'Offseason'}</a>}
    </nav>
    {operations && <dl className="af-tourney-stats">
      <div className="af-card af-tourney-stat"><dt>{es ? 'Inscritos' : 'Registered'}</dt><dd>{operations.registered ?? '—'} / {operations.capacity}</dd></div>
      <div className="af-card af-tourney-stat"><dt>{es ? 'Ligas llenas' : 'Leagues full'}</dt><dd>{fullRooms} / {currentRooms.length}</dd></div>
      <div className="af-card af-tourney-stat"><dt>{es ? 'Drafts completos' : 'Drafts complete'}</dt><dd>{completedDrafts} / {currentRooms.length}</dd></div>
    </dl>}
    {roomTable}
    {offseason && <div id="tournament-offseason"><SeasonOffseasonPanel tournamentId={tournamentId} initial={offseason} isOwner={blueprint.isOwner} /></div>}
    <section id="tournament-setup"><SeasonTournamentPlanner key={blueprint.tournamentId + blueprint.revision} saved={blueprint} /></section>
    {brief && <section id="commissioner-brief" className="af-card af-tourney-panel space-y-3">
      <h2 className="text-lg font-semibold">Commissioner brief</h2>
      {query?.brief !== '1' ? <Link href={hubPath + '?brief=1#commissioner-brief'} className="inline-flex min-h-11 items-center text-sm text-cyan-200">See which rooms need you</Link>
        : !entitlement ? <p>Subscription access could not be checked. Reload the Hub to try again.</p>
        : !canReadBrief ? <PremiumFeatureLock requiredPlan="af_commissioner" featureLabel="The tournament commissioner brief" returnTo={hubPath + '?brief=1#commissioner-brief'} />
        : <>
          <p className="text-sm">{brief.registered} of {brief.capacity} registered · {briefRooms.filter(room => room.readiness === 3).length} of {briefRooms.length} room drafts completed</p>
          {needsAttention.length ? <ul className="space-y-2">{needsAttention.map(room => <li key={room.key}>
            <Link className="inline-flex min-h-11 items-center text-cyan-200" href={hubPath + '?stage=' + room.stage + '&room=' + encodeURIComponent(room.key)}>
              {room.name} · {blocked.has(room.key) || room.scoreDelayPeriods.length ? 'Scoring delayed' : room.rosterHandoffPending ? 'Roster handoff pending' : room.deadlinePassed ? 'Draft deadline passed' : 'Draft start overdue'}
            </Link>
          </li>)}</ul> : <p className="text-sm">No overdue drafts, roster handoffs or scoring delays in this stage.</p>}
        </>}
    </section>}
    {(blueprint.publication || offerDrive) && <div id="tournament-reports" className="space-y-5">
      {blueprint.publication && !!blueprint.currentStage && !blueprint.championName && <SeasonLiveCutPanel tournamentId={tournamentId} />}
      <details open={reportId || driveResult ? true : undefined} className="af-card af-tourney-settings px-4">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{blueprint.publication ? (es ? 'Informes y asistente' : 'Reports and assistant') : (es ? 'Informes y Google Drive' : 'Reports and Google Drive')}</summary>
        <div className="space-y-4 pb-4">
          <SeasonReportsPanel tournamentId={tournamentId} initialReportId={reportId} ownerDrive={offerDrive} driveResult={blueprint.isOwner ? driveResult : undefined} />
          {blueprint.publication && <SeasonAssistantPanel tournamentId={tournamentId} />}
        </div>
      </details>
      {blueprint.publication && blueprint.canReviewRecovery ? (
        <details className="af-card af-tourney-settings px-4">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{es ? 'Integridad y recuperación' : 'Integrity and recovery'}</summary>
          <div className="space-y-4 pb-4">
            <SeasonRecoveryPanel tournamentId={tournamentId} isOwner={blueprint.isOwner} roto={!!blueprint.config.mlbRoto} />
            <SeasonIntegrityPanel tournamentId={tournamentId} />
          </div>
        </details>
      ) : null}
    </div>}
  </div>)

  const board = await getTournamentStandingsBoard(tournamentId, userId)
  if (!board) notFound()

  return shell(<TournamentStandingsBoard board={board} embedded />)
}
