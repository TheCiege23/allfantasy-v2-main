'use client'

/**
 * The chop-night auction room (lib/guillotine/chopAuction.ts): the chopped team's players, one at a time, for live
 * FAAB bids from the teams still alive. Polls the server every 2.5s (`GET …/guillotine/summary?view=chop_auction`,
 * which also moves the clock) and bids through `POST { action: 'chop_auction_bid' }`. The clock is the server's:
 * each read carries `serverNow`, so the countdown is the server's deadline whatever this device's clock says.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { toast } from 'sonner'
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
    <main className="mx-auto w-full max-w-3xl px-4 py-5 text-white" data-testid="chop-auction-room">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold">Chop-night auction</h1>
          <p className="text-[12px] text-white/60">
            {view ? `Week ${view.week} · ${view.minutesPerPlayer} min per player · a late bid adds 15s · highest bid wins` : 'Loading…'}
          </p>
        </div>
        <Link href={`/league/${encodeURIComponent(leagueId)}`} className="shrink-0 rounded-lg border border-white/15 px-3 py-2 text-[12px] font-semibold text-white/85">
          Back to league
        </Link>
      </div>

      {missing ? (
        <p className="rounded-xl border border-white/10 p-4 text-sm text-white/70" data-testid="chop-auction-missing">
          There is no chop-night auction in this league yet. One opens right after a chop when the commissioner has it on.
        </p>
      ) : null}
      {error ? <p className="mb-3 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-[12px] text-red-200">{error}</p> : null}

      {view && me ? (
        <p className="mb-3 text-[13px] text-white/75" data-testid="chop-auction-my-faab">
          Your FAAB: <b className="text-white">${me.faabRemaining}</b>
          {me.reason ? <span className="text-white/50"> · {me.reason}</span> : null}
        </p>
      ) : null}

      {view?.status === 'scheduled' ? (
        <section className="mb-4 rounded-2xl border border-white/10 bg-white/5 p-4" data-testid="chop-auction-scheduled">
          <p className="text-sm">
            Bidding opens in <b className="tabular-nums">{mmss(msToStart)}</b>. {view.upcoming.length} player{view.upcoming.length === 1 ? '' : 's'} up for auction.
          </p>
        </section>
      ) : null}

      {current ? (
        <section className="mb-4 rounded-2xl border border-amber-300/30 bg-amber-400/5 p-4" data-testid="chop-auction-current">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wide text-amber-200/80">On the block</p>
              <p className="truncate text-xl font-bold" data-testid="chop-auction-player">{current.playerName}</p>
              <p className="text-[12px] text-white/60">{playerLine(current)}</p>
            </div>
            <div className="text-right">
              <p className={`text-2xl font-bold tabular-nums ${msLeft <= 15_000 ? 'text-red-300' : 'text-white'}`} data-testid="chop-auction-clock">
                {mmss(msLeft)}
              </p>
              <p className="text-[11px] text-white/50">{current.bidCount} bid{current.bidCount === 1 ? '' : 's'}</p>
            </div>
          </div>
          <p className="mt-3 text-sm" data-testid="chop-auction-high">
            {current.highBid ? (
              <>
                High bid <b>${current.highBid.amount}</b> · {current.highBid.isMe ? <b className="text-emerald-300">You</b> : current.highBid.name}
              </>
            ) : (
              <>No bids yet. Opening bid ${current.minNextBid}.</>
            )}
          </p>

          {me?.canBid ? (
            <div className="mt-3 space-y-2">
              {needsDrop ? (
                <label className="block text-[12px] text-white/60">
                  Your roster is full. Drop if you win:
                  <select
                    className="mt-1 w-full rounded-lg border border-white/15 bg-[#0d1526] px-3 py-2 text-sm text-white"
                    value={drop}
                    onChange={(e) => setDrop(e.target.value)}
                    data-testid="chop-auction-drop"
                  >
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
              <div className="flex flex-wrap items-center gap-2">
                {quick.map((v, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={!canBid || busy || v > me.faabRemaining}
                    onClick={() => void bid(v)}
                    className="rounded-lg bg-amber-400 px-3 py-2 text-[13px] font-bold text-black disabled:opacity-40"
                    data-testid={`chop-auction-quick-${i === 0 ? 'plus1' : 'plus5'}`}
                  >
                    {i === 0 ? '+$1' : '+$5'} · ${v}
                  </button>
                ))}
                <input
                  inputMode="numeric"
                  className="w-24 rounded-lg border border-white/15 bg-[#0d1526] px-3 py-2 text-sm text-white"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  aria-label="Bid amount"
                  data-testid="chop-auction-amount"
                />
                <button
                  type="button"
                  disabled={!canBid || busy || !Number.isInteger(typed) || typed < current.minNextBid || typed > me.faabRemaining}
                  onClick={() => void bid(typed)}
                  className="rounded-lg border border-amber-300/50 px-3 py-2 text-[13px] font-bold text-amber-200 disabled:opacity-40"
                  data-testid="chop-auction-bid"
                >
                  Bid ${Number.isInteger(typed) ? typed : '—'}
                </button>
              </div>
              {current.highBid?.isMe ? <p className="text-[12px] text-emerald-300">You have the high bid.</p> : null}
            </div>
          ) : null}

          {current.recentBids.length ? (
            <ol className="mt-3 space-y-1 border-t border-white/10 pt-2 text-[12px] text-white/70" data-testid="chop-auction-bids">
              {current.recentBids.map((b, i) => (
                <li key={`${b.at}-${i}`} className="flex justify-between gap-2">
                  <span className="truncate">{b.isMe ? 'You' : b.name}</span>
                  <span className="tabular-nums">${b.amount}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      ) : null}

      {view?.status === 'done' ? (
        <p className="mb-4 rounded-xl border border-white/10 p-4 text-sm text-white/75" data-testid="chop-auction-done">
          {view.cancelledReason === 'chop_undone'
            ? 'The auction was called off: the chop was undone.'
            : view.cancelledReason === 'not_faab'
              ? 'No auction this week: the league is not on FAAB waivers, so the players went to waivers.'
              : 'The auction is over. Players nobody bought are on waivers now.'}
        </p>
      ) : null}

      {view && view.upcoming.length ? (
        <section className="mb-4" data-testid="chop-auction-upcoming">
          <h2 className="mb-2 text-[13px] font-semibold text-white/80">Up next ({view.upcoming.length})</h2>
          <ol className="divide-y divide-white/5 rounded-xl border border-white/10 text-[13px]">
            {view.upcoming.map((p, i) => (
              <li key={p.playerId} className="flex justify-between gap-2 px-3 py-2">
                <span className="truncate">
                  {i + 1}. {p.playerName}
                </span>
                <span className="shrink-0 text-white/50">{playerLine(p)}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {view && view.results.length ? (
        <section data-testid="chop-auction-results">
          <h2 className="mb-2 text-[13px] font-semibold text-white/80">Results</h2>
          <ol className="divide-y divide-white/5 rounded-xl border border-white/10 text-[13px]">
            {view.results.map((r) => (
              <li key={r.playerId} className="px-3 py-2" data-testid={`chop-auction-result-${r.playerId}`}>
                <div className="flex justify-between gap-2">
                  <span className="truncate">{r.playerName}</span>
                  <span className="shrink-0">
                    {r.winner ? (
                      <>
                        {r.winner.isMe ? <b className="text-emerald-300">You</b> : r.winner.name} · <b>${r.winner.amount}</b>
                      </>
                    ) : (
                      <span className="text-white/50">To waivers</span>
                    )}
                  </span>
                </div>
                {r.note && r.note !== 'No bids' ? <p className="text-[11px] text-white/45">{r.note}</p> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  )
}
