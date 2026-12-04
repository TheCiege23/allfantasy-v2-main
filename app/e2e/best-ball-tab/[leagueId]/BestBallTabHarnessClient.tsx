'use client'

import { useState } from 'react'
import { BestBallTab } from '@/app/league/[leagueId]/tabs/BestBallTab'
import { PlayerStatCard } from '@/app/league/[leagueId]/components/PlayerStatCard'

/** The tab plus the league page's own player card, opened the way LeagueShell opens it. */
export function BestBallTabHarnessClient({ leagueId, sport }: { leagueId: string; sport: string }) {
  const [selectedPlayer, setSelectedPlayer] = useState<string | null>(null)
  return (
    <>
      <BestBallTab leagueId={leagueId} sport={sport} onPlayerClick={setSelectedPlayer} />
      {selectedPlayer ? (
        <PlayerStatCard playerId={selectedPlayer} leagueId={leagueId} sport={sport} onClose={() => setSelectedPlayer(null)} />
      ) : null}
    </>
  )
}
