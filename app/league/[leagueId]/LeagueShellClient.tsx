'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { RailScoresContext, type RailScores } from '@/components/core-app/railScores'
import { LeagueShell, type LeagueShellProps } from './LeagueShell'

/**
 * Client-boundary wrapper for the LeagueShell.
 * Keeping this boundary explicit lets the Server Component pass only serialized
 * league data while the interactive shell mounts as a normal client tree.
 *
 * The league list's scores arrive after the page paints, as on /core (railScores.tsx): `railScores` is the
 * streamed slot that publishes them, and they are laid over the list here, once, for everything that reads it.
 */
export function LeagueShellClient({ railScores, leagueRail, ...props }: LeagueShellProps & { railScores?: ReactNode }) {
  const [scores, setScores] = useState<RailScores | null>(null)
  const rail = useMemo(
    () => (leagueRail && scores ? { ...leagueRail, matchups: scores.byLeague, weekLabel: scores.weekLabel } : leagueRail),
    [leagueRail, scores],
  )
  return (
    <RailScoresContext.Provider value={setScores}>
      {railScores}
      <LeagueShell {...props} leagueRail={rail} />
    </RailScoresContext.Provider>
  )
}
