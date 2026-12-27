'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { InventoryPick, ProposalSummary } from './DraftPickTradePanel'
import type { PickLabel } from './DraftPickTradePanelRoot'

const SELECT =
  'mt-1.5 min-h-[48px] w-full rounded-xl border border-white/[0.18] bg-[#0b1524] px-3 font-mono text-[16px] font-bold text-white outline-none transition ' +
  'focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-60'

/**
 * Countering an offer: the trade they offered, already filled in, with both picks open to change. Nothing is
 * sent and their offer stays open until "Send counter"; the server then closes it and sends this one together.
 */
export function DraftPickCounterForm(props: {
  offer: ProposalSummary
  pickLabel: PickLabel
  from: string
  /** Picks each side still owns, or null when they have not loaded. */
  mine: InventoryPick[] | null
  theirs: InventoryPick[] | null
  loading: boolean
  sending: boolean
  /** Any answer is being sent, or trades are locked. */
  off: boolean
  error: string | null
  onSend: (give: InventoryPick, get: InventoryPick) => void
  onCancel: () => void
  onReload: () => void
}) {
  const { offer, pickLabel, from, mine, theirs, loading, sending, off, error, onSend, onCancel, onReload } = props
  const labelOf = (pick: { round: number; slot: number }) => pickLabel(pick.round, pick.slot)
  const theyWant = pickLabel(offer.receiveRound, offer.receiveSlot)
  const theyOffer = pickLabel(offer.giveRound, offer.giveSlot)
  const [giveLabel, setGiveLabel] = useState(theyWant)
  const [getLabel, setGetLabel] = useState(theyOffer)
  const form = useRef<HTMLFormElement>(null)
  const firstField = useRef<HTMLSelectElement>(null)

  const ready = mine != null && theirs != null
  useEffect(() => {
    if (!ready) return
    firstField.current?.focus({ preventScroll: true })
    // The whole form, so "Send counter" is in view on a short screen too.
    form.current?.scrollIntoView?.({ block: 'nearest' })
  }, [ready])

  // Read from the live list, so a pick made while this is open drops out instead of being sent.
  const give = mine?.find((p) => labelOf(p) === giveLabel) ?? null
  const get = theirs?.find((p) => labelOf(p) === getLabel) ?? null
  const unchanged = giveLabel === theyWant && getLabel === theyOffer

  const hint = !ready
    ? null
    : !give || !get
      ? `${!give ? giveLabel : getLabel} can't be traded anymore. Choose another pick.`
      : unchanged
        ? 'Change at least one pick, then send.'
        : 'Their offer closes when you send this.'

  const field = (
    id: 'give' | 'get',
    label: string,
    picks: InventoryPick[] | null,
    chosen: InventoryPick | null,
    onChange: (value: string) => void,
  ) => (
    <label className="block min-w-0 text-[13px] font-semibold text-white/80">
      {label}
      <select
        ref={id === 'give' ? firstField : undefined}
        value={chosen ? labelOf(chosen) : ''}
        onChange={(e) => onChange(e.target.value)}
        disabled={!ready || sending}
        data-testid={`draft-trade-counter-${id}-${offer.id}`}
        className={SELECT}
      >
        {chosen ? null : <option value="">{ready ? 'Choose' : '…'}</option>}
        {(picks ?? []).map((p) => (
          <option key={p.overall} value={labelOf(p)}>
            {labelOf(p)}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <form
      ref={form}
      aria-label={`Counter the offer from ${from}`}
      data-testid={`draft-trade-counter-form-${offer.id}`}
      className="mt-5 scroll-my-4 rounded-2xl border border-cyan-400/30 bg-black/30 p-3 sm:max-w-md sm:p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (give && get && !unchanged && !off) onSend(give, get)
      }}
    >
      <p className="text-[15px] font-bold text-white">Your counter</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {field('give', 'You give', mine, give, setGiveLabel)}
        {field('get', 'You get', theirs, get, setGetLabel)}
      </div>

      {!ready && !loading ? (
        <p role="alert" className="mt-3 flex flex-wrap items-center gap-x-3 text-[13px] text-rose-100">
          The picks didn&apos;t load.
          <button type="button" onClick={onReload} className="min-h-[44px] font-bold text-white underline underline-offset-4">
            Try again
          </button>
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          data-testid={`draft-trade-answer-error-${offer.id}`}
          className="mt-3 rounded-xl border border-rose-400/45 bg-rose-500/15 px-3 py-2.5 text-[14px] font-medium leading-snug text-rose-50"
        >
          {error}
        </p>
      ) : hint ? (
        <p className="mt-3 text-[13px] leading-snug text-white/70" aria-live="polite">
          {hint}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2 sm:gap-3">
        <button
          type="submit"
          disabled={off || !give || !get || unchanged}
          data-testid={`draft-trade-counter-send-${offer.id}`}
          className="inline-flex min-h-[48px] flex-auto items-center justify-center whitespace-nowrap rounded-2xl bg-emerald-700 px-3 text-[15px] font-bold text-white shadow-lg transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-5 w-5 animate-spin" aria-label="Sending your counter" /> : 'Send counter'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={sending}
          data-testid={`draft-trade-counter-cancel-${offer.id}`}
          className="inline-flex min-h-[48px] flex-auto items-center justify-center whitespace-nowrap rounded-2xl border border-white/20 px-3 text-[15px] font-bold text-white/90 transition hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
