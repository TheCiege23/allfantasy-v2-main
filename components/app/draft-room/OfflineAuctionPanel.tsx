'use client'

import '@/components/core-app/af-core.css'
import './af-draft-room.css'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { ContractBidNote, ContractYearsPicker, type ContractTerms } from '@/components/salary-cap/ContractYearsPicker'
import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import type { OfflineAuctionSale } from '@/hooks/useOfflineAuctionSale'
import { draftRoomRedesignMessages } from '@/lib/core-app/messages/draftRoomRedesign'
import { offlineAuctionMessages } from '@/lib/core-app/messages/offlineAuction'
import { buildAuctionTeamLines, type AuctionTeamLine } from '@/lib/draft-room/auctionTeamLines'
import { poolPlayerSide } from '@/lib/draft-room/draftSides'
import { defaultAuctionYears } from '@/lib/salary-cap/contractTerms'
import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'
import { AuctionTeamsPanel, type AuctionSpotlightPanelProps } from './AuctionSpotlightPanel'
import type { PlayerEntry } from './PlayerPanel'

const LABEL = 'mb-1.5 block text-[13px] font-bold text-white/80'
const FIELD =
  'h-12 w-full min-w-0 rounded-xl border border-[#3a4a6b] bg-[#070c18] px-3 text-base text-white outline-none focus-visible:border-cyan-400 disabled:opacity-50'

export type OfflineAuctionPanelProps = {
  /** The same facts the live auction stage reads: budgets, picks, roster size. */
  panel: AuctionSpotlightPanelProps
  paused: boolean
  /** The sale being entered; null for everyone but the commissioner. */
  sale: OfflineAuctionSale | null
  /** Players not sold yet, in list order. */
  players: PlayerEntry[]
  /** Salary Cap startup auction: the contract lengths a sale may sign. */
  contractTerms?: ContractTerms | null
  /** Says a server refusal in the reader's language. */
  errorText?: (error: string) => string
}

/** An auction held in person: the commissioner enters each sale here, and everyone else sees what was sold. */
export function OfflineAuctionPanel({ panel, paused, sale, players, contractTerms = null, errorText }: OfflineAuctionPanelProps) {
  const m = useMessages(offlineAuctionMessages)
  const room = useMessages(draftRoomRedesignMessages)
  const { auction, picks, rosterSize, minimumBid, currentUserRosterId } = panel
  const teams = useMemo(
    () => buildAuctionTeamLines({ auction, rosterSize, picks, minimumBid }),
    [auction, rosterSize, picks, minimumBid],
  )
  const mine = teams.find((line) => line.rosterId === currentUserRosterId) ?? null
  const last = (picks ?? []).reduce<DraftPickSnapshot | null>((best, pick) => (pick.playerName.trim() && pick.overall > (best?.overall ?? 0) ? pick : best), null)
  const lastSale = last?.amount != null ? last : null
  const teamName = (rosterId: string) => teams.find((line) => line.rosterId === rosterId)?.displayName ?? '—'

  return (
    <section className="af-core af-dr flex flex-col gap-2.5 px-3 pb-2.5 pt-2.5 text-white md:px-4" aria-label={sale ? m.enterTitle : m.memberTitle} data-testid="offline-auction-panel">
      <div className="rounded-2xl border border-white/10 bg-[#0b1426] px-4 py-3 md:px-5 md:py-4">
        <h2 className="m-0 text-lg font-extrabold text-white">{sale ? m.enterTitle : m.memberTitle}</h2>
        {sale ? (
          <SaleForm sale={sale} teams={teams} players={players} paused={paused} contractTerms={contractTerms} errorText={errorText} />
        ) : (
          <p className="m-0 mt-1 text-sm text-white/75">{m.memberBody}</p>
        )}
        <div className="mt-3 flex min-h-11 items-center gap-3 border-t border-white/10 pt-3" role="status" data-testid="offline-auction-last-sale">
          <p className="m-0 min-w-0 flex-1 text-sm text-white/85">
            {lastSale ? (
              <>
                <b className="text-emerald-300">{m.lastSale}:</b> {m.sold(lastSale.playerName, lastSale.displayName ?? teamName(lastSale.rosterId), lastSale.amount ?? 0)}
              </>
            ) : (
              m.noSales
            )}
          </p>
          {sale && lastSale ? (
            <button
              type="button"
              onClick={() => void sale.undo(lastSale)}
              disabled={sale.saving != null}
              className="min-h-11 shrink-0 rounded-xl border border-[#3a4a6b] bg-[#111c31] px-4 text-sm font-bold text-white hover:border-cyan-400 disabled:opacity-50"
              data-testid="offline-auction-undo"
            >
              {sale.saving === 'undo' ? m.undoing : m.undo}
            </button>
          ) : null}
        </div>
      </div>

      {!sale && mine ? (
        <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[13px] text-white/75" data-testid="offline-auction-viewer-stats">
          <b className="text-white">{room.youLabel}:</b>
          <b className="text-emerald-300">{room.viewerLeft(mine.left, auction.budgetPerTeam)}</b>
          {mine.sides ? <span>· {room.viewerSides(mine.sides.pro, mine.sides.college)}</span> : mine.spots != null ? <span>· {room.viewerSpots(mine.spots)}</span> : null}
        </p>
      ) : null}

      {/* Phone: budgets fold here (desktop has the Teams tab). */}
      <details className="rounded-xl border border-white/10 bg-[#0b1426] px-3 py-2 md:hidden" data-testid="auction-teams-fold">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-white/85">{room.teamsFold}</summary>
        <AuctionTeamsPanel {...panel} />
      </details>
    </section>
  )
}

function SaleForm({ sale, teams, players, paused, contractTerms, errorText }: {
  sale: OfflineAuctionSale
  teams: AuctionTeamLine[]
  players: PlayerEntry[]
  paused: boolean
  contractTerms: ContractTerms | null
  errorText?: (error: string) => string
}) {
  const m = useMessages(offlineAuctionMessages)
  const id = useHydrationSafeId()
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const team = useRef<HTMLSelectElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const { player, rosterId, price, saving } = sale

  // A draft is well over a hundred sales, so the cursor moves on by itself: player, team, and back to the next player.
  const had = useRef(player != null)
  useEffect(() => {
    if (had.current === (player != null)) return
    had.current = player != null
    if (player) {
      setQuery('')
      // "Sell" in the player list lands here too: show the whole form, not just the field the browser would scroll to.
      team.current?.focus({ preventScroll: true })
      form.current?.scrollIntoView?.({ block: 'nearest' })
    } else if (window.matchMedia('(pointer: fine)').matches) {
      search.current?.focus()
    }
  }, [player])

  const typed = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (typed.length < 2) return []
    const found: PlayerEntry[] = []
    for (const entry of players) {
      if (entry.name.toLowerCase().includes(typed)) found.push(entry)
      if (found.length === 6) break
    }
    return found
  }, [players, typed])

  // A Devy or C2C auction fills pro spots and college seats separately: a team can have room, and none for this player.
  const chosen = player ? players.find((entry) => entry.name === player.playerName && entry.position === player.position) : undefined
  const side = chosen ? poolPlayerSide(chosen) : null
  const full = (line: AuctionTeamLine) =>
    line.spots === 0 ? m.teamFull(line.displayName) : side && line.sides && line.sides[side] <= 0 ? m.teamSideFull(line.displayName, side) : null

  const winner = teams.find((line) => line.rosterId === rosterId) ?? null
  const winnerFull = winner ? full(winner) : null
  const amount = Number(price)
  const priceOk = price.trim() !== '' && Number.isInteger(amount) && amount >= 1
  const tooMuch = priceOk && winner?.max != null && amount > winner.max
  const years = contractTerms ? sale.years ?? defaultAuctionYears(contractTerms) : null
  const locked = paused || saving != null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!locked && player && winner && !winnerFull && priceOk && !tooMuch) void sale.save()
  }

  return (
    <form ref={form} onSubmit={submit} className="mt-3 scroll-mb-4 scroll-mt-40" data-testid="offline-auction-form">
      <div className="grid grid-cols-[minmax(0,1fr)_92px] items-end gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_112px_auto]">
        <div className="relative col-span-2 min-w-0 md:col-span-1">
          <label className={LABEL} htmlFor={idPart(id, 'player')}>{m.player}</label>
          {player ? (
            <button
              type="button"
              id={idPart(id, 'player')}
              onClick={() => sale.change({ player: null })}
              disabled={locked}
              aria-label={`${player.playerName}. ${m.changePlayer}`}
              title={m.changePlayer}
              className={`${FIELD} flex items-center gap-2 border-cyan-400/60 text-left`}
              data-testid="offline-auction-player"
            >
              <span className="min-w-0 flex-1 truncate font-extrabold">{player.playerName}</span>
              <span className="shrink-0 text-xs text-white/75">{[player.position, player.team].filter(Boolean).join(' · ')}</span>
              <span aria-hidden className="shrink-0 text-lg leading-none text-white/75">×</span>
            </button>
          ) : (
            <input
              ref={search}
              id={idPart(id, 'player')}
              type="search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                if (matches[0]) sale.choose(matches[0])
              }}
              placeholder={m.playerPlaceholder}
              disabled={locked}
              className={`${FIELD} placeholder:text-white/60`}
              data-testid="offline-auction-search"
            />
          )}
          {!player && typed.length >= 2 ? (
            <ul className="m-0 mt-1 list-none overflow-hidden rounded-xl border border-[#3a4a6b] bg-[#0d1628] p-0 md:absolute md:inset-x-0 md:top-full md:z-40 md:shadow-[0_16px_40px_rgba(0,0,0,0.55)]" data-testid="offline-auction-matches">
              {matches.map((entry) => (
                <li key={entry.id ?? `${entry.name}|${entry.position}|${entry.team ?? ''}`} className="border-t border-white/10 first:border-t-0">
                  <button type="button" onClick={() => sale.choose(entry)} className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-bold text-white hover:bg-white/10 focus-visible:bg-white/10">
                    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    <span className="shrink-0 text-xs font-semibold text-white/75">{[entry.position, entry.team].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
              {matches.length === 0 ? <li className="px-3 py-3 text-sm text-white/75">{m.noMatch}</li> : null}
            </ul>
          ) : null}
        </div>

        <div className="min-w-0">
          <label className={LABEL} htmlFor={idPart(id, 'team')}>{m.team}</label>
          <select
            ref={team}
            id={idPart(id, 'team')}
            value={rosterId}
            onChange={(event) => sale.change({ rosterId: event.target.value })}
            disabled={locked}
            className={FIELD}
            data-testid="offline-auction-team"
          >
            <option value="">{m.chooseTeam}</option>
            {teams.map((line) => (
              <option key={line.rosterId} value={line.rosterId} disabled={full(line) != null}>
                {full(line) ?? m.teamOption(line.displayName, line.left)}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label className={LABEL} htmlFor={idPart(id, 'price')}>{m.price}</label>
          <div className="relative">
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base font-extrabold text-white/75">$</span>
            <input
              id={idPart(id, 'price')}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              value={price}
              onChange={(event) => sale.change({ price: event.target.value.replace(/\D/g, '').slice(0, 6) })}
              disabled={locked}
              aria-invalid={tooMuch || undefined}
              aria-describedby={winner ? idPart(id, 'limit') : undefined}
              className={`${FIELD} pl-7 font-extrabold`}
              data-testid="offline-auction-price"
            />
          </div>
        </div>

        {contractTerms && years != null ? (
          <div className="col-span-2 text-white md:order-last md:col-span-4">
            <ContractYearsPicker terms={contractTerms} years={years} onChange={(next) => sale.change({ years: next })} bid={null} disabled={locked} />
            {priceOk ? <p className="m-0 mt-1.5 text-xs text-white/85"><ContractBidNote terms={contractTerms} bid={amount} years={years} /></p> : null}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={locked || !player || !winner || winnerFull != null || !priceOk || tooMuch}
          className="col-span-2 h-12 rounded-xl bg-cyan-400 px-6 text-base font-extrabold text-[#04121a] hover:bg-cyan-300 disabled:bg-[#1c2a44] disabled:text-white/75 md:col-span-1"
          data-testid="offline-auction-save"
        >
          {saving === 'sale' ? m.saving : m.save}
        </button>
      </div>

      {winner?.max != null && winner.spots != null ? (
        <p id={idPart(id, 'limit')} className={`m-0 mt-2.5 text-[13px] ${winnerFull || tooMuch ? 'font-bold text-amber-300' : 'text-white/75'}`} role={winnerFull || tooMuch ? 'alert' : undefined} data-testid="offline-auction-limit">
          {winnerFull ?? (tooMuch ? m.tooMuch(winner.displayName, winner.max) : m.canPay(winner.displayName, winner.max, winner.spots))}
        </p>
      ) : null}
      {paused ? <p className="m-0 mt-2.5 text-[13px] font-bold text-amber-300">{m.paused}</p> : null}
      {sale.error ? (
        <p className="m-0 mt-2.5 text-sm font-bold text-rose-300" role="alert" data-testid="offline-auction-error">
          {errorText ? errorText(sale.error) : sale.error}
        </p>
      ) : null}
    </form>
  )
}

export default OfflineAuctionPanel
