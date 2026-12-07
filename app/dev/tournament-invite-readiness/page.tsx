/** Development-only synthetic entry and commissioner surfaces for browser-size audits. */
import { notFound } from 'next/navigation'
import { SeasonTournamentEntry } from '@/components/tournament/SeasonTournamentEntry'
import { SeasonNativeSetup } from '@/components/tournament/SeasonNativeSetup'
import { nba2026PilotProposal } from '@/artifacts/tournament-nba-2026-pilot-proposal'
import { defaultKbiSeasonBlueprint } from '@/lib/tournament/seasonBlueprint'
import { defaultSeasonRules } from '@/lib/tournament/seasonRules'
import type { SeasonEntryView } from '@/lib/tournament/seasonRegistration'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Tournament invite preview (dev)', robots: { index: false, follow: false } }

export default async function TournamentInvitePreview({ searchParams }: { searchParams: Promise<{ view?: string; sport?: string }> }) {
  if (process.env.NODE_ENV !== 'development') notFound()
  const { view, sport } = await searchParams
  const compactSport = sport === 'NFL' || sport === 'MLB' ? sport : null
  const config = compactSport ? defaultKbiSeasonBlueprint(36, compactSport) : nba2026PilotProposal()
  if (compactSport) {
    config.name = 'Synthetic ' + compactSport + ' 36-manager pilot'
    config.rules = defaultSeasonRules(compactSport, config.scoring)
  }
  const assigned = view === 'assigned'
  const entry = {
    tournamentId: 'synthetic-tournament', name: config.name, sport: config.sport, publicationId: 'synthetic-publication', hash: 'synthetic-rule-version', config,
    scheduleExceptions: { pendingGames: compactSport ? 0 : 30, excludedGames: [{ gameId: 'synthetic-excluded-game', startsAt: '2026-12-30T23:00:00Z' }] },
    registered: config.participants - (assigned ? 0 : 1), capacity: config.participants, status: assigned ? 'registered' : 'not_joined', participantId: assigned ? 'synthetic-member' : null,
    waitlistPosition: null, canJoin: !assigned, canWithdraw: false, fieldFrozen: assigned, closesAt: '2026-10-19T16:00:00Z',
    ...(assigned ? { assignment: { key: 'stage-1-league-1', name: 'Opening League with a Very Long Name for Phone Width', division: 'Gold', art: { sideId: 'gold', emblemId: compactSport === 'NFL' ? 'football' : compactSport === 'MLB' ? 'baseball' : 'basketball' }, teams: compactSport ? 12 : 8, draftSlot: 3, startsAt: '2026-10-19T22:00:00Z', draftId: 'synthetic-draft' } } : {}),
  } as SeasonEntryView
  return <div className="min-h-screen bg-slate-950 text-white">
    <p className="mx-auto max-w-3xl px-4 pt-4 text-sm font-semibold text-amber-200" role="note">Synthetic browser preview — no tournament, invite, or draft is created.</p>
    {view === 'commissioner' ? <main className="mx-auto max-w-3xl px-4 py-6"><SeasonNativeSetup tournamentId="synthetic-tournament" /></main> : <SeasonTournamentEntry entry={entry} token={'a'.repeat(64)} />}
  </div>
}
