'use client'

import { useMemo, useState } from 'react'
import { ComparisonGameLogs } from '@/components/player-comparison-lab/ComparisonGameLogs'
import type { GameLogPlayer } from '@/lib/player-comparison-lab/gameLogTypes'
import type { ScoringFormat } from '@/lib/player-comparison-lab/types'

export function TradeGameLogs({ players, leagueId, sport, scoringFormat = 'ppr' }: {
  players: GameLogPlayer[]; leagueId: string | null; sport: string; scoringFormat?: ScoringFormat
}) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState([0, 1])
  const compared = useMemo(() => selected.flatMap((index) => players[index] ?? []), [players, selected])
  if (players.length < 2) return null

  return <section className="mt-4 rounded-xl border border-white/15 p-3" aria-label="Trade player game logs">
    <button type="button" className="min-h-10 font-semibold underline" aria-expanded={open} onClick={() => setOpen(!open)}>
      Compare game logs
    </button>
    {open && <>
      {players.length > 2 && <fieldset className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-2 text-sm">Choose two or three players</legend>
        {players.map((player, index) => <label key={index} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={selected.includes(index)} disabled={!selected.includes(index) && selected.length >= 3}
            onChange={(event) => setSelected((current) => event.target.checked ? [...current, index] : current.filter((value) => value !== index))} />
          {[player.name, player.team].filter(Boolean).join(' · ')}
        </label>)}
      </fieldset>}
      {compared.length >= 2 ? <ComparisonGameLogs players={compared} leagueId={leagueId} sport={sport}
        scoringFormat={scoringFormat} strictLeague={Boolean(leagueId)} /> : <p className="text-sm">Select at least two players.</p>}
    </>}
  </section>
}
