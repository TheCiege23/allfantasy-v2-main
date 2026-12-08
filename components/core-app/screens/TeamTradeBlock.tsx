'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  emptyTradePreferences, TRADE_BLOCK_ASSETS, type TeamTradePreferences, type TradeBlockInterest,
} from '@/lib/trade-block/teamTradePreferences'

type Player = { id: string; name: string; position: string | null }
type Team = { rosterId: string; teamName: string; players: Player[] }
type Post = Team & { details: TeamTradePreferences }
type Board = { positions: string[]; assets: TradeBlockInterest[]; editors: Team[]; posts: Post[] }

const pill = 'rounded-md border border-current/20 px-2.5 py-1.5 text-sm aria-pressed:bg-cyan-800 aria-pressed:text-white'

export function TeamTradeBlock({ leagueId }: { leagueId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="rounded-xl border border-current/15 p-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">League trade block</summary>
      {open && <TradeBlockBoard key={leagueId} leagueId={leagueId} />}
    </details>
  )
}

function TradeBlockBoard({ leagueId }: { leagueId: string }) {
  const [board, setBoard] = useState<Board | null>(null)
  const [editorId, setEditorId] = useState('')
  const [draft, setDraft] = useState(emptyTradePreferences)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const endpoint = '/api/leagues/' + encodeURIComponent(leagueId) + '/trades/block'

  const load = useCallback(async (signal?: AbortSignal): Promise<Board> => {
    const res = await fetch(endpoint, { cache: 'no-store', signal })
    if (!res.ok) throw Error('Could not load the league trade block.')
    return res.json()
  }, [endpoint])

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then((data) => setBoard(data)).catch(() => {
      if (!controller.signal.aborted) setError('Could not load the league trade block. Close and reopen it to try again.')
    })
    return () => controller.abort()
  }, [load])

  const editor = board?.editors.find((team) => team.rosterId === editorId)
  const existing = board?.posts.find((post) => post.rosterId === editorId)
  const activePlayers = new Set(editor?.players.map(({ id }) => id) ?? [])
  const start = (teamId: string) => {
    setEditorId(teamId)
    setDraft(board?.posts.find((post) => post.rosterId === teamId)?.details ?? emptyTradePreferences)
    setQuery('')
    setError('')
    setStatus('')
  }
  function toggle<K extends Exclude<keyof TeamTradePreferences, 'note'>>(key: K, value: TeamTradePreferences[K][number]) {
    setDraft((current) => {
      const selected: readonly string[] = current[key]
      return { ...current, [key]: selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value] }
    })
  }
  async function save(remove: boolean) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const res = remove
        ? await fetch(endpoint + '?rosterId=' + encodeURIComponent(editorId), { method: 'DELETE' })
        : await fetch(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rosterId: editorId, details: { ...draft, playerIds: draft.playerIds.filter((id) => activePlayers.has(id)) } }) })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw Error(body?.error ?? 'Could not update your trade block post.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your trade block post.')
      setBusy(false)
      return
    }
    setEditorId('')
    setStatus(remove ? 'Trade block post removed.' : 'Trade block post published.')
    try {
      setBoard(await load())
    } catch {
      setError('Close and reopen the trade block to refresh the latest posts.')
    } finally {
      setBusy(false)
    }
  }
  const filter = query.trim().toLowerCase()

  return (
    <div className="mt-4 space-y-4">
      {error && <p role="alert" className="text-sm">{error}</p>}
      {status && <p role="status" className="text-sm">{status}</p>}
      {!board && !error && <p role="status" className="text-sm">Loading trade block…</p>}
      {board && !editor && board.editors.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {board.editors.map((team) => (
            <button type="button" className={pill} key={team.rosterId} disabled={busy} onClick={() => start(team.rosterId)}>
              {board.posts.some((post) => post.rosterId === team.rosterId) ? 'Edit trade post' : 'Create trade post'}
              {board.editors.length > 1 ? ' · ' + team.teamName : ''}
            </button>
          ))}
        </div>
      )}
      {board && !editor && !board.editors.length && (
        <p className="text-sm opacity-80">Claim your team in AllFantasy to post.</p>
      )}
      {board && editor && (
        <form className="space-y-4 rounded-lg border border-current/15 p-4" onSubmit={(event) => { event.preventDefault(); void save(false) }}>
          <fieldset className="space-y-4" disabled={busy}>
            <legend className="font-semibold">{editor.teamName}</legend>
            {([
              { title: 'Offering', positions: 'offeringPositions', assets: 'offeringAssets' },
              { title: 'Looking for', positions: 'seekingPositions', assets: 'seekingAssets' },
            ] as const).map((group) => (
              <fieldset key={group.title} className="space-y-2">
                <legend className="text-sm font-semibold">{group.title}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {board.positions.map((position) => (
                    <button type="button" key={position} className={pill} aria-pressed={draft[group.positions].includes(position)}
                      onClick={() => toggle(group.positions, position)}>{position}</button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {board.assets.map((asset) => (
                    <button type="button" key={asset} className={pill} aria-pressed={draft[group.assets].includes(asset)}
                      onClick={() => toggle(group.assets, asset)}>{TRADE_BLOCK_ASSETS[asset]}</button>
                  ))}
                </div>
              </fieldset>
            ))}
            {!!editor.players.length && (
              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Players on the block</legend>
                <input type="search" className="w-full rounded-md border border-current/20 bg-transparent p-2 text-sm"
                  aria-label="Filter your roster" placeholder="Filter your roster" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
                <div className="mt-2 max-h-44 overflow-y-auto">
                  {editor.players.filter((player) => !filter || (player.name + ' ' + (player.position ?? '')).toLowerCase().includes(filter) ||
                    draft.playerIds.includes(player.id)).map((player) => (
                    <label className="flex items-center gap-2 py-1 text-sm" key={player.id}>
                      <input type="checkbox" checked={draft.playerIds.includes(player.id)} onChange={() => toggle('playerIds', player.id)} />
                      {player.name}{player.position ? ' · ' + player.position : ''}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <label className="block space-y-1 text-sm">
              <span className="font-semibold">Note <span className="font-normal opacity-70">(optional)</span></span>
              <textarea className="block w-full rounded-md border border-current/20 bg-transparent p-2" rows={3} maxLength={500}
                placeholder="Tell the league what kind of deal you’re open to."
                value={draft.note} onChange={(event) => { const note = event.currentTarget.value; setDraft((current) => ({ ...current, note })) }} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="rounded-md bg-cyan-800 px-3 py-2 text-sm font-semibold text-white">
                {busy ? 'Saving…' : 'Publish to league'}
              </button>
              <button type="button" className={pill} onClick={() => start('')}>Cancel</button>
              {existing && <button type="button" className={pill} onClick={() => void save(true)}>Remove post</button>}
            </div>
          </fieldset>
        </form>
      )}
      {board && !board.posts.length && <p className="text-sm opacity-80">No teams have posted trade preferences yet.</p>}
      {!!board?.posts.length && (
        <ul className="grid gap-3 lg:grid-cols-2">
          {board.posts.map(({ rosterId, teamName, players, details }) => {
            const offered = [...players.map((player) => player.name), ...details.offeringPositions,
              ...details.offeringAssets.map((asset) => TRADE_BLOCK_ASSETS[asset])]
            const sought = [...details.seekingPositions, ...details.seekingAssets.map((asset) => TRADE_BLOCK_ASSETS[asset])]
            return (
              <li key={rosterId} className="min-w-0 space-y-2 rounded-lg border border-current/15 p-3 text-sm">
                <h3 className="font-semibold">{teamName}</h3>
                {!!offered.length && <p><strong>Offering</strong> · {offered.join(', ')}</p>}
                {!!sought.length && <p><strong>Looking for</strong> · {sought.join(', ')}</p>}
                {details.note && <p className="whitespace-pre-wrap break-words">{details.note}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
