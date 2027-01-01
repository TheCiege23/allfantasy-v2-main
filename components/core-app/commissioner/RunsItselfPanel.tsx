'use client'

import { RunsItselfChores, RunsItselfDone, useRunsItself } from '@/components/league-settings/hub/RunsItself'
import { useMessages } from '@/components/i18n/useMessages'
import { runsItselfHeadings } from '@/components/league-settings/hub/runsItselfHeadings'
import type { Chore } from '@/lib/commissioner-hub/runsItself'
import { HubFold } from './HubFold'
import { openFoldFor } from './HubFoldOpener'

/**
 * "What runs itself" on /core's Commissioner Hub: the same section as the league page's Commissioner tab
 * (components/league-settings/hub/RunsItself.tsx), in this screen's folds. It replaced the Automations fold, the
 * automation list inside "Lineup and roster autopilot" and the automation status panel (2026-12-31). The fold keeps the
 * old `ch-recipes` id, so a saved link still lands on the switches.
 */
const ON_THIS_SCREEN: Record<string, string> = {
  managed_teams: 'ch-inactive-managers',
  auto_handover: 'ch-inactive-managers',
  eliminated_lineups: 'ch-eliminated-lineups',
  auto_subs: 'ch-native-settings',
}

export function RunsItselfPanel({ leagueId }: { leagueId: string }) {
  const h = useMessages(runsItselfHeadings)
  const run = useRunsItself(leagueId, true)
  const openHere = (chore: Chore) => {
    const id = ON_THIS_SCREEN[chore.key]
    return Boolean(id && openFoldFor(id))
  }
  return (
    <div className="af-lsh af-ch-runs">
      <section className="af-lsh-card" id="ch-done" aria-labelledby="ch-done-title">
        <div className="af-lsh-card-head"><div><h2 id="ch-done-title">{h.done}</h2></div></div>
        <RunsItselfDone leagueId={leagueId} run={run} />
      </section>
      <HubFold id="ch-recipes" title={h.runs} note={run.view ? h.on(run.view.on) : null}>
        <section id="ch-recipes" aria-label={h.runs}>
          <RunsItselfChores run={run} onOptions={openHere} />
        </section>
      </HubFold>
    </div>
  )
}
