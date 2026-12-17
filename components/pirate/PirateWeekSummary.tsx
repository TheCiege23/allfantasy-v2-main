'use client'

import { PirateActionLauncher } from './PirateActionLauncher'

export function PirateWeekSummary({ leagueId, onSelectTab }: { leagueId: string; onSelectTab: (tab: string) => void }) {
  return <PirateActionLauncher leagueId={leagueId} primary="protections" live home onSelectTab={onSelectTab} />
}
