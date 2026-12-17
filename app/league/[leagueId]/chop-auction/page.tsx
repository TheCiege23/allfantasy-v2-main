'use client'

/**
 * The chop-night auction room (lib/guillotine/chopAuction.ts): the chopped team's players, one at a time, for live
 * FAAB bids from the teams still alive. Polls the server every 2.5s (`GET …/guillotine/summary?view=chop_auction`,
 * which also moves the clock) and bids through `POST { action: 'chop_auction_bid' }`. The clock is the server's:
 * each read carries `serverNow`, so the countdown is the server's deadline whatever this device's clock says.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { toast } from 'sonner'
import { GuillyPage } from '@/components/guillotine/GuillyPage'
import type { ChopAuctionView } from '@/lib/guillotine/chopAuctionRun'

const POLL_MS = 2500

function mmss(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

function playerLine(p: { position: string | null; team: string | null }): string {
  return [p.position, p.team].filter(Boolean).join(' · ')
}

export default function ChopAuctionRoomPage() {
  const params = useParams<{ leagueId: string }>() ?? ({} as { leagueId: string })
  const leagueId = params.leagueId
  const [view, setView] = useState<ChopAuctionView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  /** Server clock minus this device's clock, from the last read. */
  const [skew, setSkew] = useState(0)
  const [tick, setTick] = useState(0)
  const [amount, setAmount] = useState('')
  const [drop, setDrop] = useState('')
  const [busy, setBusy] = useState(false)

  const apply = useCallback((next: ChopAuctionView) => {
    setView(next)
    setSkew(Date.parse(next.serverNow) - Date.now())
  }, [])

  const load = useCallback(async () => {
    if (!leagueId) return
    const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary?view=chop_auction`, { cache: 'no-store' }).catch(() => null)
    if (!res) return setError('Could not reach the auction. Retrying…')
    const json = (await res.json().catch(() => ({}))) as ChopAuctionView & { error?: string }
    if (res.status === 404) {
      setMissing(true)
      return
    }
    if (!res.ok) return setError(json.error ?? 'Could not load the auction.')
    setError(null)
    setMissing(false)
    apply(json)
  }, [apply, leagueId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (view?.status === 'done') return
    const id = window.setInterval(() => void load(), POLL_MS)
    return () => window.clearInterval(id)
  }, [load, view?.status])

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 250)
    return () => window.clearInterval(id)
  }, [])

  const current = view?.current ?? null
  const now = Date.now() + skew
  const msLeft = useMemo(() => (current?.endsAt ? Date.parse(current.endsAt) - (Date.now() + skew) : 0), [current?.endsAt, skew, tick])
  const msToStart = view?.status === 'scheduled' ? Date.parse(view.startsAt) - now : 0

  // A new player on the block: start the bid box at the lowest bid he takes.
  useEffect(() => {
    if (current) setAmount(String(current.minNextBid))
  }, [current?.playerId]) // eslint-disable-line react-hooks/exhaustive-deps

  const me = view?.me ?? null
  const needsDrop = me?.rosterFull === true
  const canBid = Boolean(me?.canBid && current && msLeft > 0 && !(current.highBid?.isMe))

  const bid = useCallback(
    async (value: number) => {
      if (!current || busy) return
      if (needsDrop && !drop) {
        toast.error('Your roster is full. Pick a player to drop if you win.')
        return
      }
      setBusy(true)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'chop_auction_bid', playerId: current.playerId, amount: value, dropPlayerId: needsDrop ? drop : null }),
        })
        const json = (await res.json().catch(() => ({}))) as { auction?: ChopAuctionView; error?: string }
        if (!res.ok || !json.auction) {
          toast.error(json.error ?? 'Your bid did not go through.')
          void load()
          return
        }
        apply(json.auction)
        toast.success(`You bid $${value} on ${current.playerName}.`)
      } finally {
        setBusy(false)
      }
    },
    [apply, busy, current, drop, leagueId, load, needsDrop],
  )

  const base = current ? (current.highBid ? current.highBid.amount : current.minNextBid - 1) : 0
  const quick = current ? [Math.max(current.minNextBid, base + 1), Math.max(current.minNextBid, base + 5)] : []
  const typed = Number(amount)

  return (
    <GuillyPage
      leagueId={leagueId}
      backLabel="Back to the league"
      title="Chop-night auction"
      intro={view ? `Week ${view.week} · ${view.minutesPerPlayer} min per player. A late bid adds 15 seconds. Highest bid wins.` : 'Loading…'}
      testId="chop-auction-room"
      aside={
        current ? (
          <div className="gpg-lot" data-testid="chop-auction-current">
            <div>
              <small>On the block</small>
              <strong data-testid="chop-auction-player">{current.playerName}</strong>
              <small>{playerLine(current)}</small>
            </div>
            <div>
              <span className="gpg-clock" data-low={msLeft <= 15_000 || undefined} data-testid="chop-auction-clock">{mmss(msLeft)}</span>
              <small style={{ textAlign: 'right' }}>{current.bidCount} bid{current.bidCount === 1 ? '' : 's'}</small>
            </div>
            <p data-testid="chop-auction-high">
              {current.highBid ? (
                <>
                  High bid <b>${current.highBid.amount}</b> · {current.highBid.isMe ? <em>You</em> : current.highBid.name}
                </>
              ) : (
                <>No bids yet. Opening bid ${current.minNextBid}.</>
              )}
            </p>
          </div>
        ) : null
      }
    >
      {missing ? (
        <p className="gpg-card" data-testid="chop-auction-missing">
          There is no chop-night auction in this league yet. One opens right after a chop when the commissioner has it on.
        </p>
      ) : null}
      {error ? <p role="alert" className="gpg-alert">{error}</p> : null}

      {view?.status === 'scheduled' ? (
        <section className="gpg-card" data-testid="chop-auction-scheduled">
          <p>
            Bidding opens in <b className="tabular-nums">{mmss(msToStart)}</b>. {view.upcoming.length} player{view.upcoming.length === 1 ? '' : 's'} up for auction.
          </p>
        </section>
      ) : null}

      {view && me ? (
        <section className="gpg-card" aria-label="Your bid">
          <p data-testid="chop-auction-my-faab">
            Your FAAB: <b>${me.faabRemaining}</b>
            {me.reason ? <> · {me.reason}</> : null}
          </p>
          {current && me.canBid ? (
            <>
              {needsDrop ? (
                <label className="gpg-label">
                  Your roster is full. Drop if you win:
                  <select className="gpg-field" value={drop} onChange={(e) => setDrop(e.target.value)} data-testid="chop-auction-drop">
                    <option value="">Pick a player…</option>
                    {me.dropOptions.map((p) => (
                      <option key={p.playerId} value={p.playerId}>
                        {p.name}
                        {p.position ? ` (${p.position})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <div className="gpg-row">
                {quick.map((v, i) => (
                  <button
                    key={i}
                    type="button"
                    className="gpg-btn"
                    data-primary={i === 0 || undefined}
                    disabled={!canBid || busy || v > me.faabRemaining}
                    onClick={() => void bid(v)}
                    data-testid={`chop-auction-quick-${i === 0 ? 'plus1' : 'plus5'}`}
                  >
                    Bid ${v}
                  </button>
                ))}
                <input
                  inputMode="numeric"
                  className="gpg-field"
                  style={{ width: 96 }}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  aria-label="Bid amount"
                  data-testid="chop-auction-amount"
                />
                <button
                  type="button"
                  className="gpg-btn"
                  disabled={!canBid || busy || !Number.isInteger(typed) || typed < current.minNextBid || typed > me.faabRemaining}
                  onClick={() => void bid(typed)}
                  data-testid="chop-auction-bid"
                >
                  Bid my amount
                </button>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {current?.recentBids.length ? (
        <section className="gpg-card">
          <h2>Bids so far</h2>
          <ol className="gpg-list" data-testid="chop-auction-bids">
            {current.recentBids.map((b, i) => (
              <li key={`${b.at}-${i}`}>
                <strong>{b.isMe ? 'You' : b.name}</strong>
                <span className="tabular-nums">${b.amount}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {view?.status === 'done' ? (
        <p className="gpg-card" data-testid="chop-auction-done">
          {view.cancelledReason === 'chop_undone'
            ? 'The auction was called off: the chop was undone.'
            : view.cancelledReason === 'not_faab'
              ? 'No auction this week: the league is not on FAAB waivers, so the players went to waivers.'
              : 'The auction is over. Players nobody bought are on waivers now.'}
        </p>
      ) : null}

      {view && view.upcoming.length ? (
        <section className="gpg-card" data-testid="chop-auction-upcoming">
          <h2>Up next · {view.upcoming.length}</h2>
          <ol className="gpg-list">
            {view.upcoming.map((p) => (
              <li key={p.playerId}>
                <strong>{p.playerName}</strong>
                <small>{playerLine(p)}</small>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {view && view.results.length ? (
        <section className="gpg-card" data-testid="chop-auction-results">
          <h2>Results</h2>
          <ol className="gpg-list">
            {view.results.map((r) => (
              <li key={r.playerId} data-testid={`chop-auction-result-${r.playerId}`}>
                <strong>{r.playerName}</strong>
                <span>
                  {r.winner ? (
                    <>
                      {r.winner.isMe ? <b>You</b> : r.winner.name} · <b>${r.winner.amount}</b>
                    </>
                  ) : (
                    <small>To waivers</small>
                  )}
                </span>
                {r.note && r.note !== 'No bids' ? <p>{r.note}</p> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </GuillyPage>
  )
}
