'use client'

import { PlayerAvatar } from '@/components/league/native/screens/NativeScreenParts'

export type PlayerScoreRowProps = {
  playerId: string
  points: number
  isStarter: boolean
  name?: string | null
  position?: string | null
  sport?: string | null
  team?: string | null
  headshotUrl?: string | null
  teamLogoUrl?: string | null
  statsSummary?: string[]
}

export default function PlayerScoreRow({
  playerId, points, isStarter, name, position, sport, team, headshotUrl, teamLogoUrl, statsSummary,
}: PlayerScoreRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${
        isStarter ? 'border-white/10 bg-black/30' : 'border-white/5 bg-black/10 opacity-70'
      }`}
      data-testid={`player-score-row-${playerId}`}
    >
      <span className="flex min-w-0 items-center gap-3">
        {name ? (
          <PlayerAvatar name={name} headshotUrl={headshotUrl} teamLogoUrl={teamLogoUrl} team={team} sport={sport} />
        ) : null}
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-white/90">{name ?? playerId}</span>
            {isStarter ? <span className="text-[11px] font-bold uppercase text-cyan-300/90">Start</span> : null}
          </span>
          {position || team ? <span className="block text-xs text-white/55">{[position, team].filter(Boolean).join(' · ')}</span> : null}
          {statsSummary?.length ? <span className="block text-xs tabular-nums text-white/65">{statsSummary.join(' · ')}</span> : null}
        </span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums text-white">{points.toFixed(2)}</span>
    </div>
  )
}
