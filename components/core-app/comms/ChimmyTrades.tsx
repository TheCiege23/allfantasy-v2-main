'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { readerLocale } from '@/lib/i18n/appLocale'
import { useEffect, useState } from 'react'
import type { TradeGradesPayload } from '@/lib/trade-intel/sleeperTradeGradeService'
import type { ImportedTradeLedgerPayload } from '@/lib/trade-intel/importedTradeLedgerService'
import type { LeagueTradeHistoryItem } from '@/components/league/types'
import { assetValues, gradeReasons, type importedTradeTimelineRows } from '@/lib/core-app/importedTradeTimeline'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chimmyTradesMessages } from '@/lib/core-app/messages/chimmyTrades'
import { gradeReasonCopy } from '@/lib/core-app/gradeReasonCopy'
import { tradeUiCopy } from '@/lib/core-app/tradeUiCopy'
import { messagesFor } from '@/lib/i18n/messages'
import { gradeMoment, type GradeMomentInput } from '@/lib/decision-os/trade/gradeMoment'

type Proposal = { id: string; title: string; status: string; involvesYou: boolean; assets: string[]; grade: string | null; explanation: string }
type History = { supported: boolean; grades?: TradeGradesPayload; ledger?: ImportedTradeLedgerPayload; viewerSleeperUserId?: string | null; sync?: { incomplete: boolean } }
/** A completed trade on THE grade, as `trades-panel?history=1` returns it (the Trade Center's rows). */
type GradedHistoryRow = ReturnType<typeof importedTradeTimelineRows>[number]
type TradeCenter = {
  activeTrades?: LeagueTradeHistoryItem[]
  historyTrades?: LeagueTradeHistoryItem[]
  pending?: { scanned: boolean; reason?: string | null }
  importedHistory?: { rows: GradedHistoryRow[]; available: boolean }
}

/**
 * The one sentence Chimmy is handed about a trade's grade — the letters and values it was graded on,
 * so an answer explains THE grade instead of inventing one. Empty when there is no grade.
 */
function gradeFact(
  aName: string,
  bName: string,
  g: ({ letter: string; partnerLetter: string; getValue: number; giveValue: number } & GradeMomentInput) | null,
): string {
  if (!g) return ''
  // A completed trade's letter is its frozen original — tell Chimmy WHEN, so it does not call it today's.
  return ` The AllFantasy grade on this league's values ${gradeMoment(g)} is ${aName} ${g.letter} (got ${g.getValue.toLocaleString()} for ${g.giveValue.toLocaleString()}) and ${bName} ${g.partnerLetter}.`
}

/** "Not graded: <reason>" and the grade's own sentences, in the reader's language where we have them. */
function recommendationText(english: string, language: string): string {
  const why = /^Not graded: (.+)$/s.exec(english)?.[1]
  return why ? messagesFor(chimmyTradesMessages, language).notGradedWhy(gradeReasonCopy(why, language)) : gradeReasonCopy(english, language)
}

function TradeCenterCard({ trade, active, onAsk }: { trade: LeagueTradeHistoryItem; active: boolean; onAsk: (question: string) => void }) {
  /*
   * 🛑 THE ONE GRADE FIRST (2026-09-27). A completed provider trade carries `leagueGrade` from the
   * panel — graded, from the viewer's side — but this card only trusted `currentPricingComplete`,
   * which those rows never set, so a graded trade read "Grade unavailable". Where the one grade is
   * on the row it is shown for BOTH teams; the older single letter is the fallback.
   */
  const { language } = useOptionalLanguage()
  const m = messagesFor(chimmyTradesMessages, language)
  const one = !active && trade.leagueGrade?.graded && trade.leagueGradeSide !== 'proposer' ? trade.leagueGrade : null
  const hasGrade = active ? (trade.decisionCoveragePct ?? 0) >= 60 : trade.currentPricingComplete === true
  const grade = hasGrade ? (active ? trade.proposalGrade : trade.currentGrade) : null
  const title = trade.proposerName && trade.receiverName ? `${trade.proposerName} → ${trade.receiverName}` : `Trade with ${trade.partnerName}`
  const shownTitle = trade.proposerName && trade.receiverName ? title : m.tradeWith(trade.partnerName)
  const sent = trade.sent.map(asset => asset.label).join(', ') || 'No recorded assets'
  const received = trade.received.map(asset => asset.label).join(', ') || 'No recorded assets'
  const shownSent = trade.sent.length ? sent : m.noAssets
  const shownReceived = trade.received.length ? received : m.noAssets
  const viewerIsParty = trade.viewerIsProposer || trade.viewerIsReceiver
  return <article>
    <strong>{shownTitle}</strong>
    <p>{trade.status ? tradeUiCopy(trade.status, language) : active ? m.openOffer : m.recordedTrade} · {one
      ? m.leagueGradeYou(one.letter, trade.partnerName, one.partnerLetter)
      : grade ? (active ? m.currentProposal : m.currentMarket)(grade) : m.noGrade}</p>
    {/*
      A completed trade reads as what each team RECEIVED (2026-10-01): `sent` left the viewer's
      roster, so it is what the partner got. An open offer keeps its send/receive wording.
    */}
    {active ? <>
      <p>{viewerIsParty ? m.youSend : m.sent}: {shownSent}</p>
      <p>{viewerIsParty ? m.youReceive : m.received}: {shownReceived}</p>
    </> : <>
      <p>{m.youReceived}: {shownReceived}</p>
      <p>{m.whoReceived(trade.partnerName || m.partner)}: {shownSent}</p>
    </>}
    <p>{active && trade.decisionRecommendation
      ? recommendationText(trade.decisionRecommendation, language)
      : one ? m.valueLine(one.getValue.toLocaleString(readerLocale()), one.giveValue.toLocaleString(readerLocale()), gradeMoment(one, language))
      : grade ? m.repriced : m.coverage}</p>
    {!active && trade.currentUnresolvedAssets?.length ? <p>{m.unpriced(trade.currentUnresolvedAssets.join(', '))}</p> : null}
    <button type="button" className="af-cm-quickbtn" onClick={() => onAsk(`Explain ${trade.status || 'recorded'} trade ${trade.id}: ${title}. ${active ? `Recorded sent assets: ${sent}. Recorded received assets: ${received}.` : `I received: ${received}. ${trade.partnerName || 'My trade partner'} received: ${sent}.`}${gradeFact('my side', trade.partnerName, one)} Verify which side is mine, then explain the grade and whether it fits my roster and this league's rules.${m.answerIn}`)}>{m.askChimmy}</button>
  </article>
}

/**
 * A completed trade on THE grade (2026-09-27): each team's letter, what each side got with its value,
 * and the grade's own reasons. Realized points, where the ledger has them, stay beside it as a FACT
 * with no letter — the realized letter is the second grade retired from every other surface.
 */
function GradedHistoryCard({ row, realized, onAsk }: { row: GradedHistoryRow; realized: Map<string, number>; onAsk: (question: string) => void }) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(chimmyTradesMessages, language)
  const g = row.leagueGrade?.graded ? row.leagueGrade : null
  // The question below is written for the model, in English; `a` and `b` are its names for the sides.
  const a = row.sideAYou ? 'You' : row.sideAName
  const b = row.sideBYou ? 'You' : row.sideBName
  const shownA = row.sideAYou ? m.you : row.sideAName
  const shownB = row.sideBYou ? m.you : row.sideBName
  const sentValues = g ? assetValues(row.sent, g.lines, 'give') : []
  const receivedValues = g ? assetValues(row.received, g.lines, 'get') : []
  const list = (assets: GradedHistoryRow['sent'], values: Array<number | null>, none = m.noAssets) =>
    assets.map((asset, i) => `${asset.label}${values[i] != null ? ` (${Math.round(values[i]!).toLocaleString(readerLocale())})` : ''}`).join(', ') || none
  const net = (name: string) => realized.get(name)
  const when = row.timestamp ? new Date(row.timestamp).toLocaleDateString(readerLocale()) : 'Date unavailable'
  const none = 'No recorded assets'
  return <article>
    <strong>{row.timestamp ? when : m.noDate} · {shownA} ↔ {shownB}</strong>
    <p>{g ? m.leagueGrade(shownA, g.letter, shownB, g.partnerLetter) : row.leagueGrade && !row.leagueGrade.graded ? m.notGradedWhy(gradeReasonCopy(row.leagueGrade.reason, language)) : m.noGrade}</p>
    {/* What each team RECEIVED, under the name its letter is read against — as on the Trade Center card. */}
    <p>{m.whoReceived(shownA)}: {list(row.received, receivedValues)}</p>
    <p>{m.whoReceived(shownB)}: {list(row.sent, sentValues)}</p>
    {g ? gradeReasons(g, a, b).map(line => <p key={line}>{gradeReasonCopy(line, language)}</p>) : null}
    {[row.sideAName, row.sideBName].some(name => net(name) != null) ? (
      <p>{m.realized([row.sideAName, row.sideBName].filter(name => net(name) != null).map(name => m.net(name, net(name)!.toFixed(1))).join(' · '))}</p>
    ) : null}
    <button type="button" className="af-cm-quickbtn" onClick={() => onAsk(`Explain completed trade ${row.id} (${when}): ${a} received ${list(row.received, receivedValues, none)}; ${b} received ${list(row.sent, sentValues, none)}.${gradeFact(a, b, g)} Explain why it graded that way and how it affects my team in this league.${m.answerIn}`)}>{m.askChimmy}</button>
  </article>
}

export function ChimmyTrades({ leagueId, onAsk }: { leagueId: string; onAsk: (question: string) => void }) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(chimmyTradesMessages, language)
  const [expanded, setExpanded] = useState(false)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [draftProposals, setDraftProposals] = useState<Proposal[]>([])
  const [history, setHistory] = useState<History | null>(null)
  const [tradeCenter, setTradeCenter] = useState<TradeCenter | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [visible, setVisible] = useState(10)

  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    setBusy(true)
    setError(false)
    const read = async (url: string) => {
      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' })
      if (!res.ok) throw new Error('Trade activity could not be loaded. Please retry.')
      return res.json()
    }
    const base = `/api/league/trade-grades?leagueId=${encodeURIComponent(leagueId)}`
    const readProposals = async () => {
      const rows: Proposal[] = []
      let cursor: string | null = null
      do {
        const page = await read(`${base}&view=proposals${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
        rows.push(...page.proposals)
        cursor = page.nextCursor
      } while (cursor)
      return rows
    }
    const readDraftProposals = async () => {
      const rows: Proposal[] = []
      let cursor: string | null = null
      do {
        const page = await read(`${base}&view=draft-proposals${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
        rows.push(...page.proposals)
        cursor = page.nextCursor
      } while (cursor)
      return rows
    }
    Promise.allSettled([readProposals(), readDraftProposals(), read(base), read(`/api/league/trades-panel?leagueId=${encodeURIComponent(leagueId)}&history=1`)]).then(([offers, draftOffers, completed, center]) => {
      if (controller.signal.aborted) return
      setProposals(offers.status === 'fulfilled' ? offers.value : [])
      setDraftProposals(draftOffers.status === 'fulfilled' ? draftOffers.value : [])
      setHistory(completed.status === 'fulfilled' ? completed.value : null)
      setTradeCenter(center.status === 'fulfilled' ? center.value : null)
      if (offers.status === 'rejected' || draftOffers.status === 'rejected' || completed.status === 'rejected' || center.status === 'rejected') setError(true)
      setBusy(false)
    })
    return () => controller.abort()
  }, [expanded, leagueId, revision])

  const trades = history?.grades?.trades ?? []
  const graded = tradeCenter?.importedHistory?.available ? tradeCenter.importedHistory.rows : null
  /*
   * Realized points per trade and team, from the ledger — shown as a FACT beside THE grade, never as a
   * letter. Only where the ledger has a real scoring signal: zero credited points is not a result.
   */
  const realizedByTx = new Map<string, Map<string, number>>()
  for (const t of trades) {
    const signal = t.sides.some(s => [...s.playersIn, ...s.playersOut].some(p => Object.values(p.creditedBySeason).some(n => n !== 0)) || [...s.picksIn, ...s.picksOut].some(p => p.resolved && Object.values(p.resolved.creditedBySeason).some(n => n !== 0)))
    if (!signal) continue
    realizedByTx.set(t.id.split(':').at(-1)!, new Map(t.sides.map(s => [s.teamName ?? s.managerName, s.cumulativeNet] as const)))
  }
  return <section className="af-cm-trades" aria-label={m.label}>
    <button type="button" className="af-cm-trades-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
      <span>{m.heading}</span><span>{expanded ? '−' : '+'}</span>
    </button>
    {expanded && <div className="af-cm-trades-body">
      <p>{m.intro}</p>
      <button type="button" className="af-cm-linkbtn" disabled={busy} onClick={() => setRevision(v => v + 1)}>{m.refresh}</button>
      {busy && <p role="status">{m.loading}</p>}
      {error && <p role="alert">{m.failed}</p>}
      {!busy && <>
        <h3>{m.openOffers}</h3>
        {tradeCenter?.pending?.scanned === false && tradeCenter.pending.reason && <p>{gradeReasonCopy(tradeCenter.pending.reason, language)}</p>}
        {(tradeCenter?.activeTrades ?? []).slice(0, visible).map(trade => <TradeCenterCard key={trade.id} trade={trade} active onAsk={onAsk} />)}
        {tradeCenter && !tradeCenter.activeTrades?.length && <p>{m.noOpenOffers}</p>}
        <h3>{m.redraft}</h3>
        {proposals.length === 0 && <p>{m.noRedraft}</p>}
        {proposals.slice(0, visible).map(p => <article key={p.id}>
          <strong>{p.title}</strong><p>{tradeUiCopy(p.status, language)}{p.involvesYou ? m.yourTrade : ''} · {p.grade ? m.fairness(p.grade) : m.noGrade}</p>
          <p>{p.assets.join(' · ')}</p><p>{p.explanation}</p>
          <button type="button" className="af-cm-quickbtn" onClick={() => onAsk(`Explain proposal ${p.id}: ${p.title}, involving ${p.assets.join(', ')}. Does it fit my roster and this league's rules? Distinguish the historical fairness snapshot from a current recommendation.${m.answerIn}`)}>{m.askChimmy}</button>
        </article>)}
        <h3>{m.draftPicks}</h3>
        {draftProposals.length === 0 && <p>{m.noDraftPicks}</p>}
        {draftProposals.slice(0, visible).map(p => <article key={p.id}>
          <strong>{p.title}</strong>
          <p>{tradeUiCopy(p.status, language)}{p.involvesYou ? m.yourTrade : ''} · {p.grade ? m.receiverGrade(p.grade) : m.notGraded}</p>
          <p>{p.assets.join(' · ')}</p><p>{p.explanation}</p>
          <button type="button" className="af-cm-quickbtn" onClick={() => onAsk(`Explain draft-pick proposal ${p.id}: ${p.title}, involving ${p.assets.join(', ')}. ${p.grade ? `The AllFantasy league grade for the receiver is ${p.grade}; explain it and do not contradict it.` : 'AllFantasy did not grade it; do not call it good or bad.'} Does it fit my draft board, roster and this league's exact draft rules?${m.answerIn}`)}>{m.askChimmy}</button>
        </article>)}
        {!!tradeCenter?.historyTrades?.length && <>
          <h3>{m.decisions}</h3>
          <p>{m.decisionsNote}</p>
          {tradeCenter.historyTrades.slice(0, visible).map(trade => <TradeCenterCard key={trade.id} trade={trade} active={false} onAsk={onAsk} />)}
        </>}
        <h3>{m.completed}</h3>
        {history?.grades?.staleAsOf && <p>{m.cached}</p>}
        {history?.sync?.incomplete && <p>{m.syncing}</p>}
        {history?.grades?.missing.map(note => <p key={note}>{note}</p>)}
        {graded ? <>
          {/*
            🛑 THE ONE GRADE (2026-09-27). These rows are the Trade Center's own completed-trade rows,
            so a trade reads the same letters here, there, on the league page and in the grade email.
          */}
          <p>{m.completedNote}</p>
          {graded.slice(0, visible).map(row => <GradedHistoryCard key={row.id} row={row} realized={realizedByTx.get(row.id.split(':').at(-1)!) ?? new Map()} onAsk={onAsk} />)}
          {graded.length === 0 && <p>{m.noCompleted}</p>}
        </> : trades.slice(0, visible).map(t => {
          /*
           * The graded history could not be read: the ledger's rows, with realized points as a FACT.
           * ⚠ NO REALIZED LETTER — it is the second grade retired everywhere else (2026-09-25), and a
           * letter here would contradict the Trade Center for the same trade.
           */
          const hasSignal = t.sides.some(s => [...s.playersIn, ...s.playersOut].some(p => Object.values(p.creditedBySeason).some(n => n !== 0)) || [...s.picksIn, ...s.picksOut].some(p => p.resolved && Object.values(p.resolved.creditedBySeason).some(n => n !== 0)))
          return <article key={t.id}>
            <strong>{m.seasonWeek(t.season, t.week)}</strong>
            {t.sides.map(s => <div key={s.rosterId}>
              <p><b>{s.teamName || s.managerName}{s.ownerId && s.ownerId === history?.viewerSleeperUserId ? m.youTag : ''}</b> · {m.noGradeNow}</p>
              <p>{m.received}: {[...s.playersIn.map(p => p.name), ...s.picksIn.map(p => p.label), ...(s.faabIn ? [`$${s.faabIn} FAAB`] : [])].join(', ') || m.noAssets}</p>
              <p>{hasSignal ? m.realizedNet(s.cumulativeNet.toFixed(1)) : m.noRealized}</p>
            </div>)}
            <button type="button" className="af-cm-quickbtn" onClick={() => onAsk(`Explain completed trade ${t.id} (${t.season}, week ${t.week}): ${t.sides.map(s => `${s.teamName || s.managerName} received ${[...s.playersIn.map(p => p.name), ...s.picksIn.map(p => p.label), ...(s.faabIn ? [`$${s.faabIn} FAAB`] : [])].join(', ')}`).join('; ')}. How does it affect my team in this league?${m.answerIn}`)}>{m.askChimmy}</button>
          </article>
        })}
        {graded?.length ? <FantasyCalcCredit /> : null}
        {history?.ledger?.notes.map(note => <p key={note}>{note}</p>)}
        {history?.ledger?.trades.slice(0, visible).map(t => <article key={t.id}><strong>{m.seasonNoGrade(t.season)}</strong>{t.sides.map(s => <p key={s.teamId}>{m.whoReceived(s.managerName)} {s.received.map(p => p.name || p.playerId).join(', ')}</p>)}</article>)}
        {!graded && history && !trades.length && !history.ledger?.trades.length && <p>{m.noHistory}</p>}
        {Math.max(proposals.length, draftProposals.length, trades.length, graded?.length ?? 0, history?.ledger?.trades.length ?? 0, tradeCenter?.activeTrades?.length ?? 0, tradeCenter?.historyTrades?.length ?? 0) > visible && <button type="button" className="af-cm-linkbtn" onClick={() => setVisible(v => v + 10)}>{m.more}</button>}
      </>}
    </div>}
  </section>
}
