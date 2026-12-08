'use client'
import { SeasonRuleLabels } from './SeasonRuleLabels'
import { useState } from 'react'
import { SeasonIdentityHero } from './SeasonIdentity'
import { SeasonLeagueReveal } from './SeasonLeagueReveal'
import { SeasonDraftScheduleRows } from './SeasonDraftScheduleRows'
import { SeasonLiveCutPanel } from './SeasonLiveCutPanel'
import { SeasonReportsPanel } from './SeasonReportsPanel'
import { SeasonAssistantPanel } from './SeasonAssistantPanel'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { SeasonEntryView } from '@/lib/tournament/seasonRegistration'
import { buildSeasonBlueprint } from '@/lib/tournament/seasonBlueprint'
import { KBI_FORMAT } from '@/lib/tournament/seasonKbi'
import { nbaStartCap } from '@/lib/tournament/seasonRules'

export function SeasonTournamentEntry({ entry, token = '' }: { entry: SeasonEntryView; token?: string }) {
  const router = useRouter()
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [withdrawReason, setWithdrawReason] = useState('')
  const [withdrawing, setWithdrawing] = useState(false)
  const rules = entry.config.rules!
  const kbi = entry.config.competition?.format === KBI_FORMAT
  const isFull = entry.registered >= entry.capacity
  const format = (date: string) => new Intl.DateTimeFormat('en', { timeZone: rules.calendar.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date))
  async function act(action: 'join' | 'withdraw') {
    if (busy) return
    setWithdrawing(action === 'withdraw')
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/tournament/season-registration', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, tournamentId: entry.tournamentId, ...(action === 'join' ? { token, publicationId: entry.publicationId, acceptedHash: entry.hash, acceptedRules: accepted } : {}) }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not update your entry.')
      setNotice(action === 'withdraw' ? 'You have withdrawn.' : body.status === 'waitlisted' ? 'You joined the waitlist. Your place will update when a seat opens.' : 'Your tournament place is reserved.')
      router.refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update your entry.') }
    finally { setBusy(false) }
  }
  async function requestWithdrawal() {
    if (busy || !withdrawReason.trim()) return
    setWithdrawing(true)
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/tournament/' + encodeURIComponent(entry.tournamentId) + '/season-recovery', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'withdraw', reason: withdrawReason }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Withdrawal review could not be opened.')
      setNotice(result.reused ? 'A review already exists for this entry.' : 'Withdrawal request sent to the tournament owner for review.')
      setWithdrawReason('')
    } catch (error) { setError(error instanceof Error ? error.message : 'Withdrawal review could not be opened.') }
    finally { setBusy(false) }
  }
  const feedback = <>{error && <p role="alert" className="text-red-200">{error}</p>}{notice && <p role="status" className="text-cyan-200">{notice}</p>}</>
  const canManageEntry = entry.canWithdraw || entry.canRequestWithdrawal
  return <main className="mx-auto min-h-screen max-w-3xl space-y-4 bg-slate-950 px-4 py-4 text-white sm:space-y-5 sm:py-6">
    <Link className="text-cyan-200" href="/tournament-hub">Tournament Hub</Link>
    <SeasonIdentityHero config={entry.config} compact><p className="text-sm text-cyan-200">{entry.sport} tournament</p><h1 className="break-words text-2xl font-bold sm:text-3xl">{entry.name}</h1><p>{entry.registered} of {entry.capacity} places reserved</p>{entry.waitlistPosition !== null && <p className="font-semibold text-amber-200">Waitlist position: {entry.waitlistPosition}</p>}{entry.canJoin && entry.closesAt && <p className="text-sm text-slate-300">Registration closes {format(entry.closesAt)} ({rules.calendar.timezone})</p>}<div className="h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Tournament places reserved" aria-valuenow={entry.registered} aria-valuemin={0} aria-valuemax={entry.capacity}><div className="h-full bg-amber-300" style={{ width: Math.min(100, 100 * entry.registered / entry.capacity) + '%' }} /></div></SeasonIdentityHero>
    {entry.championName && <p role="status" className="font-semibold text-amber-200">Champion · {entry.championName}</p>}
    {entry.assignment && <SeasonLeagueReveal assignment={entry.assignment} timezone={rules.calendar.timezone} />}
    {entry.canJoin && <section aria-labelledby="tournament-entry-action" className="space-y-2 rounded-2xl border border-white/15 p-4">
      <h2 id="tournament-entry-action" className="text-lg font-semibold">{isFull ? 'The field is full' : 'Reserve your place'}</h2>
      <p className="text-sm text-slate-300">{isFull ? 'Join the waitlist for a chance to play if a place opens.' : 'Accept the rules to join. Your league and draft details will appear here once assigned.'}</p>
      <a href="#published-tournament-rules" className="inline-flex min-h-11 items-center text-sm text-cyan-200 underline">Read the published rules</a>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} disabled={busy} />I accept this published tournament rule version</label>
      <button type="button" className="min-h-12 w-full rounded-xl bg-cyan-300 px-4 font-bold text-slate-950 disabled:opacity-40" disabled={!accepted || busy} onClick={() => act('join')}>{busy ? 'Joining…' : isFull ? 'Join waitlist' : 'Join tournament'}</button>
    </section>}
    {(!withdrawing || !canManageEntry) && feedback}
    {!entry.canJoin && !entry.assignment && entry.status !== 'champion' && <div className="rounded-2xl border border-white/15 p-4">
      {entry.status === 'registered' ? <p>Your place is reserved. Check back here for your league and draft details.</p>
        : entry.status === 'waitlisted' ? <p>You’re on the waitlist. Check back here to see if a place opens.</p>
        : entry.status === 'removed' ? <p>Contact the tournament owner to restore your eligibility.</p>
        : entry.status === 'eliminated' ? <p>Your tournament run is complete. You can still follow the standings below.</p>
        : <p>Registration is closed for this invite. Contact the tournament owner if you need a current link.</p>}
    </div>}
    {['registered', 'eliminated', 'champion'].includes(entry.status) && <SeasonAssistantPanel tournamentId={entry.tournamentId} />}
    {(entry.assignment || entry.status === 'eliminated') && <><SeasonLiveCutPanel tournamentId={entry.tournamentId} /><SeasonReportsPanel tournamentId={entry.tournamentId} /></>}
    <section id="published-tournament-rules" aria-labelledby="tournament-entry-rules" tabIndex={-1} className="scroll-mt-4 space-y-3 rounded-2xl border border-white/15 p-5">
      {entry.fieldFrozen && <p role="status" className="text-amber-200">The opening field is frozen. Registration and withdrawals are closed.</p>}
      <h2 id="tournament-entry-rules" className="text-xl font-semibold">Published tournament rules</h2>
      <p className="text-sm text-slate-300">{kbi
        ? 'Two qualifying cuts, three drafts and a 12-manager ' + (entry.config.mlbRoto ? 'roto' : 'points') + ' final. Scores reset at every redraft.'
        : 'Two qualifying cuts, three drafts and one final cross-league bracket. Final leagues use separate player pools, so opponents can roster the same athlete. Scores reset at every redraft.'}
        {' Final-stage rosters are never released to waivers.'}</p>
      <ul className="space-y-2 text-sm">{buildSeasonBlueprint(entry.config).stages.map(s => <li key={s.number}>Stage {s.number}: {s.participants} entrants, {s.leagueCount} {s.leagueCount === 1 ? 'league' : 'leagues'}, scoring {s.startWeek === s.endWeek ? 'period ' + s.startWeek : 'periods ' + s.startWeek + '–' + s.endWeek}.{s.qualification && (kbi ? ' ' + s.qualification.advance + ' advance.' : ' ' + s.qualification.advance + ' advance, including ' + s.qualification.automaticPerLeague + ' automatic berths per league and ' + s.qualification.wildcards + ' wildcards.')}</li>)}</ul>
      <p className="text-sm">Draft: {entry.config.draftType}. {entry.config.mlbRoto && 'MLB roto standings use cumulative categories within each round. Totals reset at every redraft. '}Trading: {entry.config.trades ? 'qualifiers only' : 'disabled'}.{rules.leagueMedian && ' Each scoring period also counts a game against your league median.'}</p>
      {kbi
        ? entry.config.mlbRoto ? <p className="text-sm">Round roto points determine who advances and who wins the final. A draw based on the frozen field settles ties. The two redraft weeks are breaks in scoring.</p>
        : <p className="text-sm">Qualifiers rank teams by win rate, then points scored, then higher points against. The final ranks teams by points scored, then win rate, then higher points against. A draw based on the frozen field settles any remaining ties. The two redraft weeks are breaks in scoring.</p>
        : <p className="text-sm">Ties: stage points → {entry.config.tiebreakers.map(s => s === 'wins' && entry.config.competition ? 'win rate' : s.replaceAll('_', ' ')).join(' → ')} → {entry.config.competition?.finalTiebreaker === 'frozen_draw' ? 'repeatable draw from the frozen field' : 'hold for commissioner review'}. {entry.config.competition && 'Bye periods count for points and are excluded from win rate.'}</p>}
      <p className="text-sm">Draft order: {rules.draftPolicy?.openingOrder === 'shuffle_within_signup_groups' ? 'opening leagues grouped by signup order with an audited shuffle inside each league' : 'opening audited shuffle'}; later stages use previous seed, {entry.config.competition?.draftOrder === 'best_seed_last' ? 'best last' : 'best first'} within each pool. Autodraft chooses the best available legal player. Pick clock: {rules.draftPolicy?.pickClockSeconds ?? 'not specified'} seconds. Auction budget: {rules.draftPolicy?.auctionBudget ?? 'not specified'}, minimum bid one dollar; nomination clock {rules.draftPolicy?.nominationClockSeconds ?? 'not specified'} seconds, bid extension {rules.draftPolicy?.bidExtensionSeconds ?? 'not specified'} seconds. An expired nomination clock selects a legal player and opens at one dollar for the nominator; manual nominations with no bids return to the pool.</p>
      <p className="text-sm">Divisions: {entry.config.divisions.length ? entry.config.divisions.join(', ') + ' (opening leagues; qualification follows the published cut rules)' : 'none'}. Opening league names: {entry.config.leagueNames.length ? entry.config.leagueNames.join(', ') : 'generated by opening league number'}.</p>
      <SeasonRuleLabels config={entry.config} /><details><summary className="min-h-11 cursor-pointer py-2 text-cyan-200">Scoring and rosters</summary><p className="my-3 text-sm">Starters: {rules.starters.filter(s => s.count).map(s => s.count + ' ' + s.position).join(', ')}. Bench: {rules.bench}. Additional IR: {rules.ir}. Eligible IR statuses: {rules.transactionPolicy?.irEligibleStatuses.join(', ') ?? 'not specified'}. Ineligible IR blocks adds until corrected.</p><p className="mb-3 text-sm">Each round scores the starting lineup assigned from its draft.{entry.sport === 'NBA' && <> NBA game policy: {rules.nbaGames.mode === 'all_scheduled' ? 'all scheduled starter games count' : rules.nbaGames.startsPerPeriod + ' counted starter games per seven days; ' + (rules.nbaGames.shortPeriods === 'same_cap' ? 'same cap for every period' : 'cap scales by period duration, rounded down')}. Capped games count in actual start order, with lineup-slot order breaking simultaneous starts.</>}</p>{entry.config.mlbRoto ? <p className="text-sm">Roto categories include runs, home runs, runs batted in, steals, batting average, wins, saves, strikeouts, ERA and WHIP.{entry.config.mlbRoto === 'mlb_6x6_roto' && ' Total bases and holds also count.'}</p> : <ul className="grid gap-2 text-sm sm:grid-cols-2">{rules.weights.map(w => <li key={w.statKey}>{w.statKey.replaceAll('_', ' ')}: {w.points}</li>)}</ul>}</details>
      <details><summary className="min-h-11 cursor-pointer py-2 text-cyan-200">Waivers, trades and corrections</summary><p className="text-sm">Waivers: {rules.waivers.mode === 'faab' ? 'FAAB, budget ' + rules.waivers.budget + ' per draft' : 'rolling priority'}. Process daily at {rules.waivers.processingHourUtc}:00 UTC. Dropped-player hold: {rules.waivers.holdHours} hours. {rules.transactionPolicy?.zeroDollarBids ? 'Zero-dollar bids allowed.' : 'Zero-dollar bids disabled.'} Priority begins in reverse draft order and winning claims move to the back; equal bids use rolling priority. Budget and priority reset each draft.</p><p className="mt-3 text-sm">Qualifier trades, when enabled, close {rules.tradeDeadlineHoursBeforeCut} hours before each cut, with {rules.tradeReviewHours} hours for review. Final-stage trades are disabled. Score corrections have at least {rules.correctionHours} hours; corrections after finalization require an audited dispute. Postponed games count in their actual start period.</p></details>
      <details><summary className="min-h-11 cursor-pointer py-2 text-cyan-200">Scoring and draft schedule ({rules.calendar.timezone})</summary><ul className="space-y-3 text-sm"><SeasonDraftScheduleRows config={entry.config} format={format} />{rules.calendar.periods.map(p => <li key={p.number}>Period {p.number}: {format(p.startsAt)} to {format(p.endsAt)}; scores finalize {format(p.finalizesAt)}.{entry.sport === 'NBA' && rules.nbaGames.mode === 'capped_starts' && ' Counted starts: ' + nbaStartCap(rules, p.number) + '.'}</li>)}</ul></details>
      <p className="text-sm text-slate-300">Waitlist: first in, first promoted when a seat opens before the registration deadline. Withdrawing and rejoining puts you at the back. The owner can remove entries with an audited reason; removed entries need restored eligibility before rejoining.</p>
      {entry.scheduleExceptions.pendingGames > 0 && <p className="text-sm text-amber-200">{entry.scheduleExceptions.pendingGames} NBA Cup-dependent games are pending. The schedule must be rechecked before scoring opens.</p>}
      {entry.scheduleExceptions.excludedGames.length > 0 && <details><summary className="min-h-11 cursor-pointer py-2 text-amber-200">{entry.scheduleExceptions.excludedGames.length} games excluded during scoring gaps</summary><ul className="space-y-2 text-sm">{entry.scheduleExceptions.excludedGames.map(g => <li key={g.gameId}>{g.gameId}: {format(g.startsAt)} — will not count</li>)}</ul></details>}
      <p className="break-all text-xs text-slate-400">Accepted rule version: {entry.hash}</p>
    </section>
    {canManageEntry && <section className="space-y-3 rounded-2xl border border-white/15 p-5" aria-label="Manage your entry">
      {withdrawing && feedback}
      {entry.canWithdraw && <button className="min-h-11 w-full rounded-xl border border-red-300/30 px-4 text-red-200" disabled={busy} onClick={() => act('withdraw')}>Withdraw my entry</button>}
      {entry.canRequestWithdrawal && <details><summary className="min-h-11 cursor-pointer py-2 text-cyan-200">Request withdrawal after freeze</summary>
        <p className="mb-2 text-sm text-slate-300">The owner reviews the request and any effect on assigned rooms or saved picks.</p>
        <label className="block text-sm">Withdrawal reason<input className="mt-1 min-h-11 w-full rounded-lg border border-white/20 bg-slate-900 px-3" value={withdrawReason} maxLength={500} onChange={e => setWithdrawReason(e.target.value)} /></label>
        <button type="button" className="mt-2 min-h-11 rounded-lg border border-cyan-300/40 px-3 text-cyan-200 disabled:opacity-40" disabled={busy || !withdrawReason.trim()} onClick={requestWithdrawal}>Send withdrawal request</button>
      </details>}
    </section>}
  </main>
}
