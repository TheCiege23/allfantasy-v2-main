'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { serverErrorText } from '@/lib/i18n/trade-center-server-text'
import { PlayerAvatar } from '@/components/league/native/screens/PlayerAvatar'
import type { PirateTradeBlockPanel } from '@/lib/pirate/tradeViewTypes'
import './pirate-trades.css'

const endpoint = '/api/redraft/trades/trade-block'
type Listing = PirateTradeBlockPanel['items'][number]

export function PirateTradeBlock({ leagueId, sport, onPropose, ideas = false }: {
  ideas?: boolean
  leagueId: string
  sport: string
  onPropose: (playerId: string, rosterId: string | null) => void
}) {
  const { t, language } = useOptionalLanguage()
  const [panel, setPanel] = useState<PirateTradeBlockPanel | null>(null)
  const [mine, setMine] = useState(false)
  const [eligibleOnly, setEligibleOnly] = useState(false)
  const [editing, setEditing] = useState<'new' | 'existing' | null>(null)
  const [playerId, setPlayerId] = useState('')
  const [positions, setPositions] = useState<string[]>([])
  const [wantsFaab, setWantsFaab] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint + '?view=pirate&leagueId=' + encodeURIComponent(leagueId), { cache: 'no-store', signal })
      if (!response.ok) throw new Error('Could not load On the Block.')
      const next = await response.json() as PirateTradeBlockPanel
      if (!signal?.aborted) {
        setPanel(next)
        setError(null)
      }
    } catch {
      if (!signal?.aborted) setError('Could not load On the Block.')
    }
  }, [leagueId])

  useEffect(() => {
    setPanel(null)
    setEditing(null)
    setMine(false)
    setEligibleOnly(false)
    const request = new AbortController()
    void load(request.signal)
    return () => request.abort()
  }, [load])

  function edit(listing?: Listing) {
    setPlayerId(listing?.playerId ?? '')
    setPositions(listing?.positions ?? [])
    setWantsFaab(listing?.wantsFaab ?? false)
    setNote(listing?.note ?? '')
    setEditing(listing ? 'existing' : 'new')
    setError(null)
  }

  async function save() {
    const player = panel?.myPlayers.find(item => item.id === playerId)
    if (!player || busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, playerId, playerName: player.name, position: player.position, team: player.team, askingForPositions: positions, wantsFaab, note: note.trim() || null }),
      })
      if (!response.ok) {
        const result = await response.json().catch(() => null)
        throw new Error(serverErrorText({ message: result?.error, code: result?.code }, 'Could not save the listing.', t, language))
      }
      setEditing(null)
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the listing.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(item: Listing) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(endpoint + '/' + encodeURIComponent(item.id), { method: 'DELETE' })
      if (!response.ok) throw new Error('Could not remove the listing.')
      if (playerId === item.playerId) setEditing(null)
      await load()
    } catch {
      setError('Could not remove the listing.')
    } finally {
      setBusy(false)
    }
  }

  // Matching a position is a starting point. The builder checks which players can move.
  const positionsOnRoster = new Set(panel?.myPlayers.map(player => player.position).filter(Boolean))
  const matches = (item: Listing) => item.positions.some(position => positionsOnRoster.has(position))
  const shown = ideas
    ? (panel?.items ?? []).filter(item => !item.mine && !item.tradeHold)
        .sort((a, b) => Number(matches(b)) - Number(matches(a)))
    : panel?.items.filter(item => (!mine || item.mine) && (!eligibleOnly || !item.tradeHold)) ?? []
  const title = ideas ? 'Available from other teams' : 'On the Block'
  return (
    <aside className="nls-trades-block pirate-trade-block" aria-label={title}>
      <div className="pirate-block-heading">
        <h3 className="nls-trades-title">{title}</h3>
        {!ideas && panel?.myPlayers.length && !editing ? <button type="button" onClick={() => edit()}>Post a listing</button> : null}
      </div>
      {error ? <p className="nls-muted" role="alert">{error}</p> : null}
      {editing && panel ? (
        <form onSubmit={event => { event.preventDefault(); void save() }} className="pirate-block-form">
          <label>Offering
            <select required disabled={editing === 'existing'} value={playerId} onChange={event => setPlayerId(event.target.value)}>
              <option value="">Choose your player</option>
              {panel.myPlayers.map(player => <option key={player.id} value={player.id}>{player.name}{player.position ? ' · ' + player.position : ''}</option>)}
            </select>
          </label>
          <fieldset>
            <legend>Looking for</legend>
            {panel.positions.map(position => <label key={position}><input type="checkbox" checked={positions.includes(position)}
              onChange={() => setPositions(previous => previous.includes(position) ? previous.filter(value => value !== position) : [...previous, position])} /> {position}</label>)}
            {panel.faabAllowed ? <label><input type="checkbox" checked={wantsFaab} onChange={event => setWantsFaab(event.target.checked)} /> FAAB</label> : null}
            {positions.length === 0 && !wantsFaab ? <span className="nls-muted">Open to offers</span> : null}
          </fieldset>
          <label>Note <span className="nls-muted">· Optional, visible to your league</span>
            <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={240} rows={3} />
          </label>
          <div className="pirate-block-actions">
            <button type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" disabled={busy || !playerId}>Save listing</button>
          </div>
        </form>
      ) : null}
      {panel ? (
        <>
          {!ideas && <div className="pirate-block-actions">
            <label><input type="checkbox" checked={mine} onChange={event => setMine(event.target.checked)} /> My listings</label>
            <label><input type="checkbox" checked={eligibleOnly} onChange={event => setEligibleOnly(event.target.checked)} /> Eligible only</label>
          </div>}
          {shown.length ? (
            <ul className="pirate-block-list">
              {shown.map(item => (
                <li key={item.id}>
                  <div className="pirate-block-player">
                    <PlayerAvatar name={item.name} headshotUrl={item.headshotUrl} teamLogoUrl={item.teamLogoUrl} team={item.team} sport={sport} />
                    <div>
                      <strong>{item.name}</strong>
                      <small>{[item.position, item.team, item.ownerName].filter(Boolean).join(' · ')}</small>
                      {item.seasonStatsSummary.length > 0 ? <small data-stats>{item.seasonStatsSummary.join(' · ')}</small> : null}
                    </div>
                  </div>
                  <p><strong>Looking for</strong> {[...item.positions, ...(item.wantsFaab ? ['FAAB'] : [])].join(', ') || 'Open to offers'}</p>
                  {ideas && matches(item) && <p className="pirate-fit">On your roster · {item.positions.filter(position => positionsOnRoster.has(position)).join(', ')}</p>}
                  {item.note ? <p className="pirate-block-note">{item.note}</p> : null}
                  {item.tradeHold ? <p className="nls-muted">{item.tradeHold}</p> : null}
                  <div className="pirate-block-actions">
                    {item.mine ? <>
                      <button type="button" disabled={busy} onClick={() => edit(item)}>Edit</button>
                      <button type="button" disabled={busy} onClick={() => void remove(item)}>Remove</button>
                    </> : <button type="button" disabled={!!item.tradeHold} onClick={() => onPropose(item.playerId, item.rosterId)}>Propose trade</button>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="nls-muted">{ideas ? 'No other team has an available listing right now. Check the trade center for offers.' : panel.items.length ? 'No listings match these filters.' : 'Nobody has listed a player yet.'}</p>}
        </>
      ) : !error ? <p className="nls-muted" role="status">Loading listings…</p> : null}
    </aside>
  )
}
