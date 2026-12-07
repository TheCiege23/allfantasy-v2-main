'use client'

import { useRef, useState } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { GameLogPlayer } from '@/lib/player-comparison-lab/gameLogTypes'
import { matchImportedRanks, parseRankingCsv, type ImportedRank } from '@/lib/player-comparison-lab/importedRankings'

const MAX_CSV_BYTES = 1024 * 1024

export function ComparisonRankings({ players }: { players: GameLogPlayer[] }) {
  const id = useHydrationSafeId('comparison-rankings')
  const [source, setSource] = useState('')
  const [context, setContext] = useState('')
  const [board, setBoard] = useState<{ source: string; context: string; rows: ImportedRank[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)

  if (!players.length) return null
  const matches = board ? matchImportedRanks(board.rows, players) : []

  async function importFile(file: File) {
    const request = ++revision.current
    setError(null)
    try {
      if (file.size > MAX_CSV_BYTES) throw new Error('Choose a CSV under 1 MB.')
      const rows = parseRankingCsv(await file.text())
      if (revision.current === request) setBoard({ source: source.trim() || file.name, context: context.trim(), rows })
    } catch (error) {
      if (revision.current === request) {
        setError(error instanceof Error && error.message.startsWith('Choose a CSV') ? error.message :
          'Could not import the CSV. Include Player and Rank columns with positive whole-number ranks.')
      }
    }
  }

  return (
    <Card className="border-white/10 bg-white/5">
      <CardHeader className="pb-3"><CardTitle className="text-lg">External rankings</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {board && (
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="break-all text-sm text-white/80">{board.source}{board.context && ` · ${board.context}`}</p>
              <button type="button" className="min-h-10 text-sm underline" onClick={() => {
                revision.current += 1
                setBoard(null)
                setError(null)
              }}>Remove rankings</button>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {players.map((player, index) => {
                const rank = matches[index]
                return (
                  <li key={index} className="rounded-lg border border-white/10 px-3 py-2 text-sm">
                    <div className="font-medium">{player.name}</div>
                    <div className="text-white/75">
                      {rank ? [`#${rank.rank} overall`, rank.positionRank].filter(Boolean).join(' · ') : 'No matching rank'}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <details open={!board}>
          <summary className="cursor-pointer py-2 text-sm font-medium">Import rankings CSV</summary>
          <p id={`${id}-help`} className="mb-2 text-sm text-white/75">
            Use a CSV with Player and Rank columns. Team, Position and Position Rank are optional.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              Source
              <input className="mt-1 w-full rounded border border-white/20 bg-black/30 p-2" value={source}
                maxLength={80} placeholder="e.g. FantasyPros" onChange={(e) => setSource(e.target.value)} />
            </label>
            <label className="text-sm">
              Ranking format
              <input className="mt-1 w-full rounded border border-white/20 bg-black/30 p-2" value={context}
                maxLength={100} placeholder="e.g. Week 14 half-PPR" onChange={(e) => setContext(e.target.value)} />
            </label>
            <label className="text-sm sm:col-span-2">
              CSV file
              <input type="file" accept=".csv,text/csv" aria-describedby={`${id}-help`}
                className="mt-1 block w-full text-sm file:mr-2 file:rounded file:border-0 file:px-3 file:py-2"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void importFile(file)
                }} />
            </label>
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
        </details>
      </CardContent>
    </Card>
  )
}
