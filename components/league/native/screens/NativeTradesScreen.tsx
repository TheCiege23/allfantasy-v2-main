'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { mayShowFantasyCalc } from '@/lib/fantasycalc-credit'
import { LeagueActions } from '@/components/core-app/LeagueActions'
import { isPirateLeague } from '@/lib/pirate/rules'
import { pirateKeeperCostLabel } from '@/lib/pirate/tradeViewTypes'
import { PirateTradeBlock } from '@/components/pirate/PirateTradeBlock'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LeagueTeamSlot, UserLeague } from '@/app/dashboard/types'
import type { LeagueTradeAsset, LeagueTradeBlockPanelItem, LeagueTradeHistoryItem } from '@/components/league/types'
import { ProposeTradeModal } from '@/app/league/[leagueId]/tabs/ProposeTradeModal'
import { openChimmyWithPrompt } from '@/lib/dashboard/open-chimmy-with-prompt'
import { reviewIdFor } from '@/lib/trade-review/reviewIdStore'
import { useVisibleRefresh } from '@/hooks/useVisibleRefresh'
import { Card, PlayerAvatar, ScreenHead, Segmented } from './NativeScreenParts'
import './native-trades.css'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { tradeCardState, tradeDeadlineState } from '@/lib/league-media/redraftScreens'
import { RedraftDeadlineBar, RedraftScreen, useRedraftScreen } from './RedraftScreenParts'
import { DynastyPickChip } from '@/components/dynasty/DynastyPickChip'
import { TradeDropsPicker } from '@/components/trades/TradeDropsPicker'
import { readTradeDropsNeeded, type TradeDropsNeeded } from '@/lib/league-trade-engine/tradeDropsClient'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { DealGrade, TradeSentence } from '@/components/trades/TradeParts'
import { gradeParts } from '@/lib/trades/gradeParts'
import { sentenceOfTrade } from '@/lib/trades/tradeSides'
import { mergeFinishedTrades, type GradedHistoryRow } from '@/lib/trades/finishedTradeRows'
import { ImpactNowReview } from '@/components/core-app/screens/ImpactNowReview'

/**
 * Trades — handoff §3, `Trades.png` / `MobileTrades.png`.
 *
 * One read, the same as the Trades tab: `/api/league/trades-panel`. The AF grade on an offer is the
 * panel's own `dealGrades`, a letter for each team (THE grade every trade surface shows — `lib/decision-os/trade/tradeGrade.ts`);
 * nothing is re-graded here. Accept / Decline / Cancel / commissioner review call the same routes as
 * the Trades tab, and building or countering an offer opens the existing `ProposeTradeModal`, which
 * owns rosters, picks, FAAB and its own grade preview.
 */
/**
 * A block listing with its face and crest. The route adds `headshotUrl` / `teamLogoUrl` (the player-media
 * round); read optionally so a response without them still draws initials and the registry crest.
 */
type BlockItem = LeagueTradeBlockPanelItem & { headshotUrl?: string | null; teamLogoUrl?: string | null }

type Panel = {
  tradeBlock?: BlockItem[]
  activeTrades?: LeagueTradeHistoryItem[]
  historyTrades?: LeagueTradeHistoryItem[]
  /** The league's graded history, earlier seasons included. Sent only on the first load (`history=1`). */
  importedHistory?: { rows: GradedHistoryRow[]; available: boolean }
}

function AssetList({ assets, dynasty = false, teamName, sport }: { assets: LeagueTradeAsset[]; dynasty?: boolean; teamName?: (rosterId: string) => string | null; sport?: string | null }) {
  if (!assets.length) return <p className="nls-muted">Nothing</p>
  return (
    <ul>
      {assets.map((a) => {
        // A player carries his face and club; a pick or FAAB line stays text.
        const isPlayer = !a.pick && Boolean(a.playerId || a.headshotUrl)
        return (
          <li key={a.id} data-media={isPlayer || undefined}>
            {isPlayer ? <PlayerAvatar name={a.label} headshotUrl={a.headshotUrl} teamLogoUrl={a.teamLogoUrl} team={a.team} sport={sport} /> : null}
            <span className="nls-asset-text">
              {/* Dynasty only: a pick is drawn as its chip; everything else, and every other league, as before. */}
              {dynasty && a.pick ? <DynastyPickChip pick={a.pick} teamName={teamName} /> : a.label}
              {a.sublabel && !(dynasty && a.pick) ? <small>{a.sublabel}</small> : null}
              {a.seasonStatsSummary?.length ? <small>{a.seasonStatsSummary.join(' · ')}</small> : null}
              {a.keeperCost !== undefined ? <small>{pirateKeeperCostLabel(a.keeperCost)}</small> : null}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** "Kenneth Walker III" → "K. Walker III"; one word stays whole. */
function shortPlayerName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return parts.length < 2 ? name.trim() : `${parts[0]![0]}. ${parts.slice(1).join(' ')}`
}

/** Which history filter a finished trade falls under. */
export function historyKind(status: string | undefined): 'accepted' | 'declined' | 'other' {
  // A trade completed on Sleeper, ESPN or Yahoo happened, the same as one accepted here.
  if (status === 'processed' || status === 'accepted' || status?.startsWith('completed_on_')) return 'accepted'
  if (status === 'rejected') return 'declined'
  return 'other'
}
export function historyLabel(status: string | undefined): string {
  if (status?.startsWith('completed_on_')) return 'Completed'
  switch (status) {
    case 'processed':
    case 'accepted':
      return 'Accepted'
    case 'rejected':
      return 'Declined'
    case 'cancelled':
      return 'Cancelled'
    case 'countered':
      return 'Countered'
    case 'expired':
      return 'Expired'
    case 'vetoed':
      return 'Vetoed'
    case 'reversed':
      return 'Reversed'
    default:
      return 'Finished'
  }
}
/** An active trade that is not an offer to you or your own open offer: what it is waiting on. */
export function pendingLabel(t: Pick<LeagueTradeHistoryItem, 'status'>): string {
  switch (t.status) {
    case 'awaiting_votes':
      return 'League vote'
    case 'awaiting_commissioner':
      return 'Commissioner review'
    case 'accepted':
    case 'scheduled':
      return 'Accepted · processing'
    default:
      return 'Waiting on other teams'
  }
}
/** "You gave X · You got Y" for your own trade; "A gets X · B gets Y" for anyone else's. */
function tradeLine(t: LeagueTradeHistoryItem): string {
  const list = (assets: LeagueTradeAsset[]) => assets.map((a) => a.label).join(', ') || 'nothing'
  const mine = t.viewerIsParticipant || t.viewerIsProposer || t.viewerIsReceiver || t.direction !== 'complete'
  if (mine) return `With ${t.partnerName}: you gave ${list(t.sent)} · you got ${list(t.received)}`
  return `${t.proposerName ?? 'A team'} gets ${list(t.received)} · ${t.receiverName ?? t.partnerName} gets ${list(t.sent)}`
}

/** Whether the viewer is one side of this trade ("you gave / you got") or watching two other teams. */
function viewerSide(t: LeagueTradeHistoryItem): boolean {
  return Boolean(t.viewerIsParticipant || t.viewerIsProposer || t.viewerIsReceiver || t.direction !== 'complete')
}

/** Summarize the first three assets and let managers open the rest. */
function AssetFaces({ assets, sport }: { assets: LeagueTradeAsset[]; sport?: string | null }) {
  if (!assets.length) return <span className="nls-muted">Nothing</span>
  const summary = assets.slice(0, 3)
  const extra = assets.slice(3)
  return (
    <>
      <ul className="nls-trade-faces">
        {summary.map((asset) => {
          const isPlayer = !asset.pick && Boolean(asset.playerId || asset.headshotUrl)
          const stat = asset.seasonStatsSummary?.[0]
          return (
            <li key={asset.id} data-media={isPlayer || undefined}>
              {isPlayer ? <PlayerAvatar name={asset.label} headshotUrl={asset.headshotUrl} teamLogoUrl={asset.teamLogoUrl} team={asset.team} sport={sport} /> : null}
              <span className="nls-trade-face-text">
                <span>{isPlayer ? shortPlayerName(asset.label) : asset.label}</span>
                {isPlayer && stat ? <small>{stat}</small> : null}
                {/* A pick that has been used says who it became: what a look-back at an old trade turns on. */}
                {!isPlayer && asset.drafted ? <small>Drafted {asset.drafted}</small> : null}
                {asset.keeperCost !== undefined ? <small>{pirateKeeperCostLabel(asset.keeperCost)}</small> : null}
              </span>
            </li>
          )
        })}
      </ul>
      {extra.length ? (
        <details className="nls-trade-faces-more nls-givegets">
          <summary>+{extra.length} more</summary>
          <AssetList assets={extra} sport={sport} />
        </details>
      ) : null}
    </>
  )
}

/**
 * A trade row as two short sides with faces, as the offer card draws them (polish pass, 2026-12-02: open offers,
 * pending and history were one long sentence with no photos). `tense` picks "give / get" for an open offer and
 * "gave / got" for one that has happened.
 */
function TradeSides({ t, sport, tense }: { t: LeagueTradeHistoryItem; sport?: string | null; tense: 'open' | 'done' }) {
  const mine = viewerSide(t)
  const sides = mine
    ? [
        { key: 'give', label: tense === 'open' ? 'You give' : 'You gave', assets: t.sent },
        { key: 'get', label: tense === 'open' ? 'You get' : 'You got', assets: t.received },
      ]
    : [
        { key: 'a', label: `${t.proposerName ?? 'A team'} gets`, assets: t.received },
        { key: 'b', label: `${t.receiverName ?? t.partnerName} gets`, assets: t.sent },
      ]
  return (
    <div className="nls-trade-sides">
      {sides.map((side) => (
        <div key={side.key}>
          <small className="nls-trade-side-label">{side.label}</small>
          <AssetFaces assets={side.assets} sport={sport} />
        </div>
      ))}
    </div>
  )
}

/**
 * What a trade that happened adds under its two sides: a letter for each team with the reasons, and on the
 * reader's own trade the look at how it has turned out since (`ImpactNowReview`, the Trade Center's own).
 * A row with neither draws nothing.
 */
function FinishedTradeReview({ t, leagueId }: { t: LeagueTradeHistoryItem; leagueId: string }) {
  const review = t.impactRef && t.status !== 'reversed' ? t.impactRef : null
  if (!t.dealGrades?.teams.length && !review) return null
  const deal = sentenceOfTrade(t, { you: 'You', otherTeam: 'the other team' })
  // The row's own grade, read from the reader's side, is what the look-back compares today against.
  const original = t.leagueGrade && t.leagueGradeSide !== 'proposer' ? t.leagueGrade : null
  return (
    <div className="nls-trade-review" data-testid="trade-history-review">
      <DealGrade teams={deal.teams} grades={t.dealGrades} testId="trade-history-grade" />
      {review ? <ImpactNowReview leagueId={leagueId} trade={review} original={original} /> : null}
    </div>
  )
}

/** Finished trades drawn before "Show older trades". A row now holds letters and reasons, so ten fill a phone. */
export const HISTORY_PAGE = 10

/** Below this many finished trades the All / Accepted / Declined / Other filter is not drawn: there is nothing to sort. */
export const HISTORY_FILTER_MIN = 6

function ago(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const h = Math.round((Date.now() - t) / 3_600_000)
  if (h < 1) return 'just now'
  if (h < 48) return `${h}h ago`
  if (h < 60 * 24) return `${Math.round(h / 24)}d ago`
  // A trade from an earlier season reads as its date: nobody can place "812d ago".
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function NativeTradesScreen({ league, teams }: { league: UserLeague; teams: LeagueTeamSlot[] }) {
  const [panel, setPanel] = useState<Panel | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [counterTradeId, setCounterTradeId] = useState<string | null>(null)
  // A trade-block tile opens the builder on that player (the builder finds whose roster holds him).
  const [blockPlayerId, setBlockPlayerId] = useState<string | null>(null)
  const [blockRosterId, setBlockRosterId] = useState<string | null>(null)
  const openBuilder = (playerId: string | null = null, rosterId: string | null = null) => {
    setBlockRosterId(rosterId)
    setCounterTradeId(null)
    setBlockPlayerId(playerId)
    setBuilderOpen(true)
  }
  // Redraft (lib/league-media/redraftIdentity.ts): deadline bar from settings, proposal cards with their state.
  const rd = useRedraftScreen(league)
  const dynasty = usesDynastyBackground(league)
  // A pick's original team, by roster id. A native team's `externalId` is its roster id.
  const teamName = useCallback((rosterId: string) => teams.find((t) => t.externalId === rosterId || t.id === rosterId)?.teamName ?? null, [teams])

  const load = useCallback(
    async (background = false) => {
      if (!background) {
        setLoading(true)
        setError(null)
      }
      try {
        const res = await fetch(`/api/league/trades-panel?leagueId=${encodeURIComponent(league.id)}${background ? '' : '&history=1'}`, { credentials: 'include', cache: 'no-store' })
        const json = (await res.json().catch(() => null)) as Panel | null
        if (!res.ok) {
          if (!background) setError('We could not load trades.')
          return
        }
        setPanel((prev) => (background && prev ? { ...prev, activeTrades: json?.activeTrades ?? prev.activeTrades, tradeBlock: json?.tradeBlock ?? prev.tradeBlock } : json))
      } catch {
        if (!background) setError('We could not load trades.')
      } finally {
        if (!background) setLoading(false)
      }
    },
    [league.id],
  )
  useEffect(() => {
    void load()
  }, [load])
  useVisibleRefresh(() => load(true))

  const activeTrades = useRef<HTMLElement>(null)
  const active = useMemo(() => panel?.activeTrades ?? [], [panel])
  const offers = useMemo(
    () => active.filter((t) => (t.viewerIsReceiver && t.status === 'pending') || (t.viewerIsCommissioner && t.status === 'awaiting_commissioner')),
    [active],
  )
  const outgoing = useMemo(() => active.filter((t) => t.viewerIsProposer && t.status === 'pending'), [active])
  /*
   * Pending and history (owner, 2026-11-28: "missing the trade history so u can see what trades u said no to and
   * the ones u accepted in the past. its missing pending trades as well"). The trades panel already returns both:
   * every active trade the viewer is part of, and the terminal ones (a processed trade to every member; a declined,
   * cancelled, countered, expired or vetoed one to its own managers and the commissioner). The old "Recent" list
   * kept only `status === 'accepted'`, a status no history row ever has, so it showed nothing.
   */
  const pending = useMemo(() => {
    const shown = new Set([...offers, ...outgoing].map((t) => t.id))
    return active.filter((t) => !shown.has(t.id))
  }, [active, offers, outgoing])
  const [historyFilter, setHistoryFilter] = useState<'all' | 'accepted' | 'declined' | 'other'>('all')
  const [historyShown, setHistoryShown] = useState(HISTORY_PAGE)
  // This season's finished trades plus the league's graded history from earlier seasons, newest first.
  const finished = useMemo(
    () => mergeFinishedTrades(panel?.historyTrades ?? [], panel?.importedHistory?.available ? panel.importedHistory.rows : null),
    [panel],
  )
  const historyCount = finished.length
  const history = useMemo(() => finished.filter((t) => historyFilter === 'all' || historyKind(t.status) === historyFilter), [finished, historyFilter])
  const block = panel?.tradeBlock ?? []

  // Accepting would put this team over the roster limit: it chooses drops, then accepts again.
  const [dropsFor, setDropsFor] = useState<{ tradeId: string; needed: TradeDropsNeeded } | null>(null)
  const act = async (tradeId: string, path: 'accept' | 'reject' | 'cancel', drops?: string[]) => {
    setBusy(tradeId)
    setActionErr(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(league.id)}/trades/${encodeURIComponent(tradeId)}/${path}`, {
        method: 'POST',
        ...(drops ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ drops }) } : {}),
      })
      if (path === 'accept' && res.status === 409) {
        const needed = readTradeDropsNeeded(await res.json().catch(() => null))
        if (needed) {
          setDropsFor({ tradeId, needed })
          return
        }
      }
      setDropsFor(null)
      if (!res.ok) {
        setActionErr(`We could not ${path === 'reject' ? 'decline' : path} this trade. Nothing was changed.`)
        return
      }
      await load()
    } catch {
      setActionErr('That did not go through. Nothing was changed.')
    } finally {
      setBusy(null)
    }
  }
  const review = async (tradeId: string, decision: 'approve' | 'reject') => {
    setBusy(tradeId)
    setActionErr(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(league.id)}/trades/${encodeURIComponent(tradeId)}/commissioner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reviewId: reviewIdFor(tradeId) }),
      })
      if (!res.ok) {
        setActionErr('We could not save that commissioner decision. Nothing was changed.')
        return
      }
      await load()
    } finally {
      setBusy(null)
    }
  }
  const askChimmy = (t: LeagueTradeHistoryItem) =>
    openChimmyWithPrompt({
      leagueId: league.id,
      source: 'trade',
      prompt: `${t.partnerName} offered me ${t.received.map((a) => a.label).join(', ') || 'nothing'} for ${t.sent.map((a) => a.label).join(', ') || 'nothing'}. Should I accept, counter or decline?`,
    })

  const offerCards = offers.map((t) => {
        const isReview = t.status === 'awaiting_commissioner'
        const deal = sentenceOfTrade(t, { you: 'You', otherTeam: 'the other team' })
        return (
          <section key={t.id} className={`nls-card${rd ? ' nls-rd-offer' : ''}`} data-tone="warn" data-rd-state={rd ? (isReview ? 'review' : 'offer') : undefined} aria-label={`Offer from ${t.partnerName}`}>
            <div className="nls-offer-head">
              <span className="nls-chip" data-tone={rd && !isReview ? 'accent' : 'warn'}>{isReview ? 'Needs your review' : 'Offer received'}</span>
              <strong>{isReview ? `${t.proposerName ?? t.partnerName} ⇄ ${t.receiverName ?? 'partner'}` : t.partnerName}</strong>
              <small>{ago(t.timestamp)}</small>
            </div>
            <TradeSentence {...deal} />
            <div className="nls-givegets" data-neutral={isReview || undefined}>
              <div>
                <h4 className="nls-label">{isReview ? `${t.proposerName ?? 'Proposer'} gives` : 'You give'}</h4>
                <AssetList assets={t.sent} dynasty={dynasty} teamName={teamName} sport={league.sport} />
              </div>
              <div>
                <h4 className="nls-label">{isReview ? `${t.receiverName ?? 'Receiver'} gives` : 'You get'}</h4>
                <AssetList assets={t.received} dynasty={dynasty} teamName={teamName} sport={league.sport} />
              </div>
            </div>
            <DealGrade teams={deal.teams} grades={t.dealGrades} parts={isReview ? [] : gradeParts(t.leagueGrade)} />
            <div className="nls-actions nls-offer-actions">
              {isReview ? (
                <>
                  <button type="button" className="nls-btn" data-variant="primary" disabled={busy === t.id} onClick={() => void review(t.id, 'approve')}>Approve</button>
                  <button type="button" className="nls-btn" disabled={busy === t.id} onClick={() => void review(t.id, 'reject')}>Veto</button>
                </>
              ) : (
                /*
                 * One row, as Sleeper's offer card (polish pass, 2026-12-01: four buttons in a 2x2 grid made the card
                 * about a screen and a half on a phone). Accept and Decline are the decision; Counter and Ask Chimmy
                 * sit behind More.
                 */
                <>
                  <button type="button" className="nls-btn" data-variant="primary" disabled={busy === t.id} onClick={() => void act(t.id, 'accept')}>Accept</button>
                  <button type="button" className="nls-btn" disabled={busy === t.id} onClick={() => void act(t.id, 'reject')}>Decline</button>
                  <details className="nls-offer-more" data-testid="trade-offer-more">
                    <summary className="nls-btn" aria-label="More options for this offer">More</summary>
                    <div className="nls-offer-menu" role="group" aria-label="More options">
                      <button type="button" className="nls-btn" disabled={busy === t.id} onClick={() => { setBlockPlayerId(null); setCounterTradeId(isNativePlatform(league.platform) ? t.id : null); setBuilderOpen(true) }}>{isNativePlatform(league.platform) ? 'Counter' : 'Build new offer'}</button>
                      <button type="button" className="nls-btn" onClick={() => askChimmy(t)}>Ask Chimmy</button>
                    </div>
                  </details>
                </>
              )}
            </div>
            {dropsFor?.tradeId === t.id ? (
              <TradeDropsPicker
                needed={dropsFor.needed}
                busy={busy === t.id}
                confirmLabel="Accept"
                onConfirm={(ids) => void act(t.id, 'accept', ids)}
                onCancel={() => setDropsFor(null)}
              />
            ) : null}
          </section>
        )
      })

  const deadline = league.tradeDeadlineWeek ? `Deadline · Wk ${league.tradeDeadlineWeek}` : 'Deadline · none'
  const deadlineState = tradeDeadlineState(league.tradeDeadlineWeek, league.currentWeek)

  return (
    <RedraftScreen identity={rd}>
    <div className="nls" data-testid="native-trades-screen" data-rd-screen={rd ? 'trades' : undefined}>
      <ScreenHead eyebrow="Trades" title="Trade center">
        {!rd ? <span className="nls-chip">{deadline}</span> : null}
        <button type="button" className="nls-btn" data-variant="primary" onClick={() => openBuilder()}>Propose a trade</button>
      </ScreenHead>

      {isZombieLeagueLike(league) ? <p className="nls-zombie-trade-note">Survivors and Whisperers may trade. Zombies cannot trade.</p> : null}
      {rd ? <RedraftDeadlineBar state={deadlineState} currentWeek={league.currentWeek} /> : null}

      {error ? <p className="nls-error" role="alert">{error}</p> : null}
      {actionErr ? <p className="nls-error" role="alert">{actionErr}</p> : null}
      {loading && !panel ? <p className="nls-empty" role="status">Loading trades…</p> : null}

      {panel && !error && !loading && (
        <LeagueActions screen="trades" incoming={offers.filter(t => t.status === 'pending').length}
          outgoing={outgoing.length} approvals={offers.filter(t => t.status === 'awaiting_commissioner').length}
          review={() => {
            activeTrades.current?.focus({ preventScroll: true })
            activeTrades.current?.scrollIntoView({ block: 'start' })
          }} />
      )}
      {panel ? (
        <div className="nls-trades-wrap"><div className="nls-trades-split">
          <section ref={activeTrades} tabIndex={-1} className="nls-trades-active" aria-label="Active trades">
            <h3 className="nls-trades-title">Active trades <span className="nls-trades-count">{offers.length + outgoing.length}</span></h3>
            {offerCards}
            {outgoing.length ? (
              <Card label="Your open offers">
                <ul className="nls-list">
                  {outgoing.map((t) => {
                    const state = rd ? tradeCardState(t.status) : null
                    return (
                    <li key={t.id} className="nls-trade-row nls-offer-out" aria-label={`To ${t.partnerName}: ${t.sent.map((a) => a.label).join(', ') || 'nothing'} for ${t.received.map((a) => a.label).join(', ') || 'nothing'}`}>
                      <div className="nls-grow">
                        <div className="nls-trade-row-head">
                          {/* The status sits under the name so a long team name is not cut off beside it (polish pass, 2026-12-02). */}
                          <span className="nls-trade-row-who">
                            To <b>{t.partnerName}</b>
                            {state ? <small className="nls-offer-status" data-tone={state.tone}>{state.label}</small> : null}
                          </span>
                          <button type="button" className="nls-btn" data-size="sm" disabled={busy === t.id} onClick={() => void act(t.id, 'cancel')}>Cancel</button>
                        </div>
                        <TradeSides t={t} sport={league.sport} tense="open" />
                      </div>
                    </li>
                    )
                  })}
                </ul>
              </Card>
            ) : null}
            {offers.length + outgoing.length === 0 ? (
              <div className="nls-trades-empty" data-testid="trades-empty">
                <span className="nls-trades-empty-icon" aria-hidden>⇄</span>
                <p>No active trades yet.</p>
                <button type="button" className="nls-trades-link" onClick={() => openBuilder()}>Propose a trade</button>
              </div>
            ) : null}
            {pending.length ? (
              <Card label="Pending">
                <ul className="nls-list" data-testid="trades-pending">
                  {pending.map((t) => (
                    <li key={t.id} className="nls-trade-row" aria-label={tradeLine(t)}>
                      <div className="nls-grow">
                        <div className="nls-trade-row-head">
                          <span>{viewerSide(t) ? <>With <b>{t.partnerName}</b></> : <b>League trade</b>}</span>
                          <small className="nls-offer-status" data-tone="warn">{pendingLabel(t)}</small>
                        </div>
                        <TradeSides t={t} sport={league.sport} tense="open" />
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
            <section aria-label="Trade history" data-testid="trades-history">
              <h3 className="nls-trades-title">Trade history</h3>
              {historyCount >= HISTORY_FILTER_MIN ? (
              <Segmented
                label="Show"
                value={historyFilter}
                onChange={setHistoryFilter}
                options={[
                  { id: 'all', label: 'All' },
                  { id: 'accepted', label: 'Accepted' },
                  { id: 'declined', label: 'Declined' },
                  { id: 'other', label: 'Other' },
                ]}
              />
              ) : null}
              {history.length ? (
                <>
                <ul className="nls-list">
                  {history.slice(0, historyShown).map((t) => {
                    const k = historyKind(t.status)
                    return (
                      <li key={t.id} className="nls-trade-row" data-testid="trade-history-row" data-kind={k} aria-label={tradeLine(t)}>
                        <div className="nls-grow">
                          <div className="nls-trade-row-head">
                            <span>{viewerSide(t) ? <>With <b>{t.partnerName}</b></> : <b>League trade</b>} <small className="nls-muted">· {ago(t.timestamp)}</small></span>
                            <small className="nls-offer-status" data-tone={k === 'accepted' ? 'good' : k === 'declined' ? 'bad' : undefined}>{historyLabel(t.status)}</small>
                          </div>
                          <TradeSides t={t} sport={league.sport} tense="done" />
                          {k === 'accepted' ? <FinishedTradeReview t={t} leagueId={league.id} /> : null}
                        </div>
                      </li>
                    )
                  })}
                </ul>
                {history.length > historyShown ? (
                  <button type="button" className="nls-btn nls-trades-more" data-testid="trades-history-more" onClick={() => setHistoryShown((n) => n + HISTORY_PAGE)}>
                    Show older trades
                  </button>
                ) : null}
                </>
              ) : (
                <p className="nls-muted" data-testid="trades-history-empty">
                  {historyFilter === 'all' ? 'No finished trades yet. Accepted, declined, cancelled and expired trades show here.' : 'No trades here yet.'}
                </p>
              )}
            </section>
          </section>
          {isPirateLeague(league) ? <PirateTradeBlock leagueId={league.id} sport={league.sport} onPropose={openBuilder} /> : <aside className="nls-trades-block" aria-label="Trade block">
            <h3 className="nls-trades-title">Trade block</h3>
            {block.length ? (
              <ul className="nls-block-tiles" data-testid="trade-block-tiles">
                {block.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      className="nls-block-tile"
                      data-pos={b.position.toLowerCase()}
                      aria-label={`${b.name}, ${b.position}${b.team ? ` ${b.team}` : ''}, listed by ${b.ownerName}. Propose a trade`}
                      onClick={() => openBuilder(b.playerId)}
                    >
                      <span className="nls-block-tile-top">
                        <span className="nls-block-tile-text">
                          <small><b>{b.position}</b>{b.team ? ` · ${b.team}` : ''}</small>
                          <strong>{shortPlayerName(b.name)}</strong>
                          {b.seasonStatsSummary?.length ? (
                            <small data-stats className="nls-block-tile-stats">{b.seasonStatsSummary.join(' · ')}</small>
                          ) : null}
                        </span>
                        <PlayerAvatar name={b.name} headshotUrl={b.headshotUrl ?? null} teamLogoUrl={b.teamLogoUrl ?? null} team={b.team} sport={league.sport} />
                      </span>
                      <span className="nls-block-owner">{b.ownerName}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="nls-trades-block-empty">Nobody has listed a player yet.</p>
            )}
          </aside>}
        </div></div>
      ) : null}
      {mayShowFantasyCalc(league.sport) ? <FantasyCalcCredit /> : null}

      <ProposeTradeModal open={builderOpen} counterTradeId={counterTradeId} initialGetPlayerId={blockPlayerId} initialPartnerRosterId={blockRosterId} onClose={() => setBuilderOpen(false)} leagueId={league.id} teams={teams} platform={league.platform} leagueSettings={league.settings} sport={league.sport} onSubmitted={() => { setBuilderOpen(false); void load() }} />
    </div>
    </RedraftScreen>
  )
}
