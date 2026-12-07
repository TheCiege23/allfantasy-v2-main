'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { ComparisonGame, GameLogComparison, GameLogPlayer } from '@/lib/player-comparison-lab/gameLogTypes'
import type { ScoringFormat } from '@/lib/player-comparison-lab/types'

function GameCell({ game }: { game: ComparisonGame }) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-medium">
          {game.date ? <time dateTime={game.date}>{game.date}</time> : game.week > 0 ? `${game.season} · Week ${game.week}` : game.season}
          {game.opponent && ` · ${game.opponent.startsWith('@') ? game.opponent : `vs ${game.opponent}`}`}
        </span>
        {game.points != null && <span className="font-semibold tabular-nums">{game.points.toFixed(1)} FP</span>}
      </div>
      <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/80">
        {(game.categories.length ? game.categories : game.stats).map(({ label, value }, index) => (
          <div className="inline-flex gap-1" key={index}>
            <dt>{label}</dt>
            <dd className="font-medium tabular-nums">{value == null ? '—' : Number(value.toFixed(3))}</dd>
          </div>
        ))}
      </dl>
      {game.categories.length > 0 && (
        <details className="text-xs text-white/75">
          <summary className="cursor-pointer py-1">Box score</summary>
          <dl className="flex flex-wrap gap-x-3 gap-y-1">
            {game.stats.map(({ label, value }, index) => (
              <div className="inline-flex gap-1" key={index}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </details>
      )}
    </div>
  )
}

export function ComparisonGameLogs({ players, sport, scoringFormat, leagueId, strictLeague = false }: {
  players: GameLogPlayer[]
  sport: string
  scoringFormat: ScoringFormat
  leagueId: string | null
  strictLeague?: boolean
}) {
  const [data, setData] = useState<GameLogComparison | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError(null)
    const request = (context: string | null) => fetch('/api/player-comparison/game-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ players: players.map(({ name, team, position }) => ({ name, team, position })),
        sport, scoringFormat, leagueId: context }),
      signal: controller.signal,
    })
    async function load() {
      let response = await request(leagueId)
      if (!strictLeague && leagueId && [401, 403, 404].includes(response.status)) response = await request(null)
      if (!response.ok) throw new Error('Game logs could not be loaded.')
      const result: GameLogComparison = await response.json()
      if (!controller.signal.aborted) setData(result)
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setError('Game logs could not be loaded.')
    })
    return () => controller.abort()
  }, [attempt, leagueId, players, scoringFormat, sport, strictLeague])

  const rows = data ? Math.max(1, ...data.players.map((player) => player.games.length)) : 0
  return (
    <Card className="min-w-0 border-white/10 bg-white/5">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Recent game logs</CardTitle>
        {data && <p className="text-sm text-white/75">{data.scoringLabel} · Up to five recent games per player</p>}
      </CardHeader>
      <CardContent>
        {!data && !error && <p role="status" className="text-sm text-white/75">Loading game logs…</p>}
        {error && <p role="alert" className="text-sm text-white/75">{error}{' '}
          <button type="button" className="underline" onClick={() => setAttempt((previous) => previous + 1)}>Retry</button>
        </p>}
        {data && (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Side-by-side game logs">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>{players.map((player, index) => (
                  <th scope="col" key={index} className="min-w-36 border-b border-white/15 p-2 align-bottom font-semibold">
                    {player.name}
                    {(player.team || player.position) && <span className="block text-xs font-normal text-white/75">
                      {[player.position, player.team].filter(Boolean).join(' · ')}
                    </span>}
                  </th>
                ))}</tr>
              </thead>
              <tbody>
                {Array.from({ length: rows }, (_, row) => (
                  <tr key={row} className="border-b border-white/10 last:border-0">
                    {data.players.map(({ games, status }, index) => (
                      <td key={index} className="p-2 align-top">
                        {games[row] ? <GameCell game={games[row]} /> : <span className="text-xs text-white/70">
                          {row > 0 || games.length ? '—' : status === 'unmatched' ? 'Player could not be matched to game logs' : 'No recent game logs available'}
                        </span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
