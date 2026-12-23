'use client'

import { useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import { getLeagueTabsForViewer } from '@/app/league/[leagueId]/LeagueTabs'
import { ProgressPill } from '@/components/core-app/LeagueProgress'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { survivor as survivorProgress } from '@/lib/core-app/leagueProgress'
// LeagueShell loads /core's palette itself (the workspace does not), so the harness must too.
import '@/components/core-app/af-core.css'
import type { SurvivorHarnessPhase, SurvivorHarnessStatus } from './options'


/** What the survivor engine stores for each status the pill can show (lib/core-app/leagueProgress.ts `survivor`). */
const PLAYER_STATE: Record<Exclude<SurvivorHarnessStatus, 'none'>, { playerState: string; eliminatedWeek: number | null; hasImmunityThisWeek: boolean }> = {
  immune: { playerState: 'active', eliminatedWeek: null, hasImmunityThisWeek: true },
  out: { playerState: 'voted_out', eliminatedWeek: 5, hasImmunityThisWeek: false },
  finalist: { playerState: 'finalist', eliminatedWeek: null, hasImmunityThisWeek: false },
  winner: { playerState: 'survivor_winner', eliminatedWeek: null, hasImmunityThisWeek: false },
}

/** The tab list LeagueShell builds for a native Survivor league: its Survivor block after the format tab. */
function survivorTabs(isCommissioner: boolean) {
  const base = getLeagueTabsForViewer('NFL', isCommissioner)
  const block = [
    { id: 'survivor', label: 'Island' }, { id: 'survivor_tribal', label: 'Tribal' }, { id: 'survivor_challenges', label: 'Challenges' },
    { id: 'survivor_chimmy', label: 'League Guide' }, { id: 'survivor_exile', label: 'Exile' }, { id: 'survivor_jury', label: 'Jury' },
    ...(isCommissioner ? [{ id: 'survivor_command', label: 'Command' }] : []),
  ]
  const at = base.findIndex(tab => tab.id === 'redraft')
  const tabs = at >= 0 ? [...base.slice(0, at + 1), ...block, ...base.slice(at + 1)] : [...block, ...base]
  return [{ id: 'native_home', label: 'League home' }, { id: 'my_career', label: 'Your career' }, { id: 'league_rankings', label: 'Rankings' }, ...tabs, { id: 'settings', label: 'Settings' }]
}

/**
 * Harness only (app/e2e is 404 in production). The workspace chrome is the real component; the tab body is a
 * labelled FIXTURE, so this page judges the heading, the stage rail and the bars, not the Survivor screens
 * (those have their own harness, app/e2e/survivor).
 */
export default function SurvivorLeagueHarnessClient(props: { phase: SurvivorHarnessPhase; status: SurvivorHarnessStatus; member: boolean; name: string }) {
  const isCommissioner = !props.member
  const [activeTab, setActiveTab] = useState('survivor')
  const league: UserLeague = {
    id: 'e2e-survivor-league',
    name: props.name,
    platform: 'allfantasy',
    sport: 'NFL',
    format: 'survivor',
    scoring: 'PPR',
    teamCount: 18,
    season: 2026,
    lifecycleState: props.phase,
    currentWeek: 6,
    leagueType: 'survivor',
    leagueVariant: 'survivor',
    isCommissioner,
  }
  const status = props.status === 'none' ? null : survivorProgress(PLAYER_STATE[props.status])
  return (
    <NativeLeagueWorkspace
      native
      league={league}
      leagues={[league]}
      tabs={survivorTabs(isCommissioner)}
      activeTab={activeTab}
      isCommissioner={isCommissioner}
      onSelectTab={setActiveTab}
      onOpenSettings={() => setActiveTab('settings')}
      playoffIndicator={status ? <ProgressPill value={status} /> : null}
      leftPanel={null}
      rightPanel={null}
    >
      <div className="nl-home" data-testid="survivor-league-fixture">
        <div className="nl-home-primary">
          <section className="nl-card nl-next">
            <div className="nl-card-label"><span>Harness fixture</span><span>Week {league.currentWeek}</span></div>
            <h2>Survivor league workspace</h2>
            <p>The heading, the stage rail and the bars above are the real components. This card stands in for the tab.</p>
            <div className="nl-actions"><button type="button" className="nl-button nl-primary">Primary action</button><button type="button" className="nl-button">Secondary</button></div>
          </section>
        </div>
      </div>
    </NativeLeagueWorkspace>
  )
}
