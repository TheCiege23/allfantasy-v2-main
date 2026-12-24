'use client'

import type { ComponentType } from 'react'
import { TournamentUiProvider } from '@/app/tournament/[tournamentId]/TournamentUiContext'
import { TournamentChrome } from '@/app/tournament/[tournamentId]/TournamentChrome'
import TournamentHomePage from '@/app/tournament/[tournamentId]/page'
import TournamentStandingsHubPage from '@/app/tournament/[tournamentId]/standings/page'
import TournamentMyLeaguePage from '@/app/tournament/[tournamentId]/league/page'
import TournamentProgressPage from '@/app/tournament/[tournamentId]/progress/page'
import TournamentDraftsPage from '@/app/tournament/[tournamentId]/drafts/page'
import TournamentForumPage from '@/app/tournament/[tournamentId]/forum/page'
import TournamentHistoryPage from '@/app/tournament/[tournamentId]/history/page'
import { TournamentCommissionerPageShell } from '@/app/tournament/[tournamentId]/commissioner/TournamentCommissionerPageShell'
import type { TournamentCommissionerTabId } from '@/components/tournament/TournamentCommissionerDashboard'
import { HubSkin } from '@/components/league/HubSkin'
import { isLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { HARNESS_USER_ID, layout } from './fixtures'
import type { TournamentHarnessScreen } from './screens'

const PAGES: Record<Exclude<TournamentHarnessScreen, 'commissioner'>, ComponentType> = {
  home: TournamentHomePage,
  standings: TournamentStandingsHubPage,
  league: TournamentMyLeaguePage,
  progress: TournamentProgressPage,
  drafts: TournamentDraftsPage,
  forum: TournamentForumPage,
  history: TournamentHistoryPage,
}

/**
 * Harness only (app/e2e is 404 in production). Mirrors app/tournament/[tournamentId]/layout.tsx — the same
 * provider, wrapper classes and chrome — around the REAL page, with the layout payload from fixtures.ts in place
 * of `loadTournamentLayoutPayload`. The pages read `useParams().tournamentId`, which this route provides.
 */
export default function TournamentHarnessClient({
  screen,
  commissionerTab,
  tournamentName,
  skin,
  commish,
}: {
  screen: TournamentHarnessScreen
  /** `?tab=` for the commissioner screen; the real page always opens on the overview. */
  commissionerTab?: string
  /** `?name=` renames the tournament, e.g. to see the King Buffalo Invitational's "Presented by" strip. */
  tournamentName?: string
  /** `?skin=` puts a league skin on the hub, as the real layout does. */
  skin?: string
  /** `?commish=1` (or `free`, without the plan) signs in as the commissioner, whose settings hold the skin picker. */
  commish?: string
}) {
  const shell = tournamentName ? { ...layout.shell, name: tournamentName } : layout.shell
  const leagueSkin = isLeagueCustomSkin(skin) ? skin : null
  return (
    <TournamentUiProvider value={{ ...layout, shell, viewerUserId: HARNESS_USER_ID, isCommissioner: Boolean(commish), skinPicker: { current: leagueSkin, hasPlan: commish !== 'free' } }}>
      <HubSkin hub="tournament" leagueSkin={leagueSkin}>
      <div className="af-draft-dark tournament-theme af-tournament-immersive relative min-h-dvh">
        <TournamentChrome>
          {screen === 'commissioner' ? (
            <TournamentCommissionerPageShell
              tournamentId={layout.shell.id}
              initialTab={(commissionerTab as TournamentCommissionerTabId | undefined) ?? 'overview'}
            />
          ) : (
            (() => {
              const Page = PAGES[screen]
              return <Page />
            })()
          )}
        </TournamentChrome>
      </div>
      </HubSkin>
    </TournamentUiProvider>
  )
}
