'use client'

import { useState } from 'react'
import { formatCapMoney } from '@/lib/salary-cap/capMoney'
import { formatTagWindowEnd } from '@/lib/salary-cap/tagWindow'
import type { SalaryCapSummary } from './types'

type Tender = NonNullable<SalaryCapSummary['tenders']>[number]
const seasons = (n: number) => `${n} ${n === 1 ? 'season' : 'seasons'}`
const BUTTON = 'min-h-11 rounded-lg border border-[var(--line2)] px-4 text-sm font-semibold text-[var(--text)] disabled:opacity-50'

/** Every restricted free agent in the league, with the one thing this viewer can do about each. */
export function RestrictedFreeAgents({ summary, leagueId, onUpdated }: {
  summary: SalaryCapSummary
  leagueId: string
  onUpdated?: () => void
}) {
  const cfg = summary.config
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null)
  if (!cfg.restrictedFreeAgencyEnabled) return null

  const tenders = summary.tenders ?? []
  const canManage = summary.canManageContracts !== false
  const candidates = canManage ? summary.contracts.filter(c => c.tenderSalary != null) : []
  const year = (summary.league?.capYear ?? summary.ledger?.capYear ?? new Date().getFullYear()) + 1
  const space = summary.futureProjection.find(p => p.capYear === year)?.projectedSpace
  if (!tenders.length && !candidates.length) return null

  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/salary-cap/tender`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) return setMessage({ text: result.error ?? 'That was not saved. Try again.', bad: true })
      // A lost pick or cap space cancels the offer instead of moving the player.
      setMessage(body.action === 'decline' && result.outcome === 'offer_void'
        ? { text: 'The other team can no longer honor the offer, so it was cancelled. The player stays on your tender.' } : { text: done })
      onUpdated?.()
    } catch {
      setMessage({ text: 'Could not confirm that. Refresh to see where it stands.', bad: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6" aria-labelledby="cap-rfa" data-testid="cap-rfa">
      <h3 id="cap-rfa">Restricted free agents</h3>
      {tenders.length ? (
        <ul className="space-y-3">
          {tenders.map(t => <TenderCard key={t.id} tender={t} summary={summary} busy={busy} year={year} space={space}
            mine={canManage && t.ownerRosterId === summary.myRosterId} canOffer={canManage && !!summary.myRosterId && t.ownerRosterId !== summary.myRosterId} act={act} />)}
        </ul>
      ) : null}
      {candidates.length ? <TenderForm contracts={candidates} busy={busy} act={act} year={year}
        round={cfg.tenderCompensationRound ?? 1} /> : null}
      {message ? <p role={message.bad ? 'alert' : 'status'} className={`text-sm ${message.bad ? 'text-[var(--bad)]' : 'text-[var(--good)]'}`}>{message.text}</p> : null}
    </section>
  )
}

type Act = (body: Record<string, unknown>, done: string) => Promise<void>

function outcomeOf(t: Tender) {
  const deal = `${formatCapMoney(t.offerSalary ?? 0)} a season for ${seasons(t.offerYears ?? 1)}`
  if (t.status === 'matched') return `${t.ownerName} matched ${t.offerName}’s offer: ${deal}.`
  if (t.status === 'moved') return `Signed with ${t.offerName}: ${deal}.${t.pick ? ` ${t.fromName} gets the ${t.pick}.` : ''}`
  if (t.status === 'offered') {
    const past = !!t.matchDeadline && Date.parse(t.matchDeadline) <= Date.now()
    return `${t.offerName} offered ${deal}. ${past ? 'The time to match has passed. The move is made overnight.'
      : `${t.ownerName} can match until ${t.matchDeadline ? formatTagWindowEnd(t.matchDeadline) : 'the deadline'}.`}`
  }
  return `${formatCapMoney(t.tenderSalary)} in ${t.capYear} unless another team offers more.`
}

function TenderCard({ tender: t, summary, mine, canOffer, busy, year, space, act }: {
  tender: Tender
  summary: SalaryCapSummary
  mine: boolean
  canOffer: boolean
  busy: boolean
  year: number
  space?: number
  act: Act
}) {
  const [offering, setOffering] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const name = t.playerName ?? t.playerId
  const open = summary.config.tenderWindowOpen === true
  const matchable = t.status === 'offered' && !!t.matchDeadline && Date.parse(t.matchDeadline) > Date.now()

  return (
    <li className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-3 text-sm sm:p-4">
      <p className="text-[var(--text2)]">
        <strong className="break-words text-base text-[var(--text)]">{name}</strong>{t.position ? ` · ${t.position}` : ''} · {t.ownerName}
      </p>
      <p className="mt-1 break-words text-[var(--text)]">{outcomeOf(t)}</p>
      {t.status === 'offered' && t.pick ? <p className="mt-1 text-[var(--text2)]">If it is not matched, {t.ownerName} gets the {t.pick}.</p> : null}

      {mine && matchable ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="cap-action" disabled={busy}
            onClick={() => void act({ action: 'match', tenderId: t.id }, `${name} stays with you.`)}>Match {formatCapMoney(t.offerSalary ?? 0)}</button>
          <button type="button" className={BUTTON} disabled={busy}
            onClick={() => (leaving ? void act({ action: 'decline', tenderId: t.id }, `${name} has moved to ${t.offerName}.`) : setLeaving(true))}>
            {leaving ? `Yes, let ${name} go now` : 'Let player go'}</button>
          {leaving ? <button type="button" className={BUTTON} disabled={busy} onClick={() => setLeaving(false)}>Keep deciding</button> : null}
        </div>
      ) : null}
      {mine && open && t.status === 'open' ? (
        <button type="button" className={`${BUTTON} mt-3`} disabled={busy}
          onClick={() => void act({ action: 'withdraw', tenderId: t.id }, `The tender for ${name} was withdrawn.`)}>Withdraw tender</button>
      ) : null}
      {canOffer && open && t.status === 'open' ? (offering
        ? <OfferForm tender={t} summary={summary} busy={busy} year={year} space={space} act={act} onCancel={() => setOffering(false)} />
        : <button type="button" className={`${BUTTON} mt-3`} onClick={() => setOffering(true)} aria-label={`Make an offer for ${name}`}>Make an offer</button>) : null}
      {summary.canEditRules && t.status === 'offered' ? (
        <button type="button" className={`${BUTTON} mt-3`} disabled={busy} aria-label={`Cancel as commissioner: the offer for ${name}`}
          onClick={() => void act({ action: 'cancel', tenderId: t.id }, 'Offer cancelled.')}>Cancel as commissioner</button>
      ) : null}
    </li>
  )
}

function OfferForm({ tender: t, summary, busy, year, space, act, onCancel }: {
  tender: Tender
  summary: SalaryCapSummary
  busy: boolean
  year: number
  space?: number
  act: Act
  onCancel: () => void
}) {
  const { contractMinYears: min, contractMaxYears: max, tenderMatchDays: days = 3 } = summary.config
  const [salary, setSalary] = useState(String(t.tenderSalary + 1))
  const [years, setYears] = useState(min)
  const amount = Number(salary)
  const name = t.playerName ?? t.playerId
  const ready = Number.isInteger(amount) && amount > t.tenderSalary

  return (
    <form className="mt-3 space-y-3" onSubmit={event => {
      event.preventDefault()
      if (ready && !busy) void act({ action: 'offer', tenderId: t.id, rosterId: summary.myRosterId, salary: amount, years },
        `Offer sent. ${t.ownerName} has ${days} ${days === 1 ? 'day' : 'days'} to match.`)
    }}>
      <div className="cap-filters">
        <label>Salary each season ($)
          <input type="number" inputMode="numeric" min={t.tenderSalary + 1} step={1} value={salary} disabled={busy} onChange={e => setSalary(e.target.value)} />
        </label>
        <label>Seasons
          <select value={years} disabled={busy} onChange={e => setYears(Number(e.target.value))}>
            {Array.from({ length: Math.max(1, max - min + 1) }, (_, i) => <option key={i} value={min + i}>{min + i}</option>)}
          </select>
        </label>
        <button className="cap-action" type="submit" disabled={busy || !ready}>{busy ? 'Sending…' : 'Send offer'}</button>
        <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      <p className="text-[var(--text2)]">
        {space != null ? `You have ${formatCapMoney(space)} of cap space in ${year}. ` : ''}
        If {t.ownerName} does not match, {name} is yours{t.compensationRound ? ` and you give up a ${year} round ${t.compensationRound} pick` : ''}. You cannot take an offer back.
      </p>
    </form>
  )
}

function TenderForm({ contracts, busy, year, round, act }: {
  contracts: SalaryCapSummary['contracts']
  busy: boolean
  year: number
  round: number
  act: Act
}) {
  const [selection, setSelection] = useState('')
  const player = contracts.find(c => c.id === selection) ?? contracts[0]
  return (
    <div className="space-y-3">
      <div className="cap-filters">
        <label>Ending contract
          <select disabled={busy} value={player.id} onChange={e => setSelection(e.target.value)}>
            {contracts.map(c => <option key={c.id} value={c.id}>{c.playerName ?? c.playerId}</option>)}
          </select>
        </label>
        <button className="cap-action" type="button" disabled={busy}
          onClick={() => void act({ action: 'tender', contractId: player.id }, `${player.playerName ?? 'Player'} is now a restricted free agent.`)}>
          Tender at {formatCapMoney(player.tenderSalary)}</button>
      </div>
      <p className="text-sm text-[var(--text2)]">
        Keeps {player.playerName ?? 'the player'} for {year} at {formatCapMoney(player.tenderSalary)}. Another team can offer more. You then match it, or let the player go{round ? ` for their round ${round} pick` : ''}.
      </p>
    </div>
  )
}
