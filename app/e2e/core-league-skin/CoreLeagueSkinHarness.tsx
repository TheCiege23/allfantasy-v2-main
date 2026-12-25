'use client'

import { LeagueSettingsModal } from '@/app/league/[leagueId]/components/LeagueSettingsModal'
import AfCoreShell from '@/components/core-app/AfCoreShell'
import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import { LeagueSettingsScreen } from '@/components/core-app/screens/LeagueSettingsScreen'
import { coreShellLeagueLook } from '@/lib/core-app/coreShellLeagueLook'
import { isLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { dynastyHomeFixture } from '../dynasty-core/home/fixture'
import { homeFixture } from '../redraft-core/home/fixture'

type WindowProps = Parameters<typeof LeagueSettingsModal>[0]
type Props = { type: string; sport: string; custom: string | null; personal: string | null; screen: 'home' | 'settings' | 'window' }

export default function CoreLeagueSkinHarness({ type, sport, custom, personal, screen }: Props) {
  const redraft = homeFixture(sport, { identity: type === 'redraft', leagueType: type === 'redraft' ? 'redraft' : 'keeper' })
  const data = type === 'dynasty' ? dynastyHomeFixture({ identity: true, sparse: false }) : redraft.data
  const league = { id: data.league.id, name: data.league.name, platform: 'sleeper', mark: 'SK', sport: data.league.sport, isCommissioner: true }
  const look = coreShellLeagueLook(
    { name: league.name, sport: league.sport, leagueType: type, leagueVariant: null, isDynasty: type === 'dynasty', guillotineMode: type === 'guillotine', bestBallMode: type === 'best_ball', settings: {} },
    isLeagueCustomSkin(custom) ? custom : null,
  )
  if (screen === 'window') {
    return (
      <LeagueSettingsModal
        open onClose={() => {}} userId="sample-viewer" userTeam={null} sleeperLeagueId="s1" isCommissioner isHeadCommissioner
        sleeperMemberMap={{} as WindowProps['sleeperMemberMap']} onGoToDraftTab={() => {}}
        league={{ id: league.id, platform: 'sleeper', platformLeagueId: 's1', leagueSize: 12, isDynasty: false, leagueType: type, scoring: 'PPR', status: 'in_season', settings: custom ? { af_league_skin: custom } : {} } as unknown as WindowProps['league']}
        displayLeague={{ id: league.id, name: league.name, season: 2026, teamCount: 12, format: 'Redraft', scoring: 'PPR', status: 'in_season' } as unknown as WindowProps['displayLeague']}
      />
    )
  }
  return (
    <AfCoreShell
      active={screen === 'settings' ? 'league-settings' : 'home'}
      leagues={[league]}
      selectedLeagueId={league.id}
      nativeLeague={false}
      redraftSport={type === 'redraft' ? redraft.redraftSport?.sport ?? null : null}
      dynastyEra={type === 'dynasty'}
      leagueTheme={type === 'survivor' ? 'survivor' : undefined}
      personalSkin={isLeagueCustomSkin(personal) ? personal : null}
      leagueLook={look}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
      scope={{ value: league.id, label: league.name, favoriteIds: [], leagues: [league] }}
      comms={{ leagues: [], chimmyTokenCost: null, dockable: false, supportEmail: null }}
    >
      {screen === 'settings' ? (
        <LeagueSettingsScreen league={league} userId="sample-viewer" />
      ) : (
        <LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />
      )}
    </AfCoreShell>
  )
}
