'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { mayShowFantasyCalc } from '@/lib/fantasycalc-credit'
import '@/components/core-app/af-trades.css'
import '@/components/core-app/trades/af-trades-league-guide.css'
import { PickTermsCard } from '@/components/core-app/PickTermsCard'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { PlayerCardLeagueScope } from '@/components/core-app/player-card/PlayerCardProvider'
import { PlayerImage } from '@/app/components/PlayerImage'
import { TeamLogo } from '@/app/components/TeamLogo'
import type { TradesData, TradeRecord, PendingOffer, TradeAgentIdea } from '@/lib/core-app/trades'
import { useFocusTradeFromUrl } from '@/components/core-app/useFocusTradeFromUrl'
import { assetValues, gradeReasons } from '@/lib/core-app/importedTradeTimeline'
import { gradeMoment } from '@/lib/decision-os/trade/gradeMoment'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { tradesScreenMessages } from '@/lib/core-app/messages/tradesScreen'
import { tradeUiCopy } from '@/lib/core-app/tradeUiCopy'
import { TopicTip } from '@/components/core-app/TopicTip'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { RedraftTradeDeadlineBar } from '@/components/core-app/RedraftTradeDeadlineBar'
import { useEffect, useState } from 'react'
import { redraftGradeTone } from '@/lib/core-app/redraftCoreTrades'
import LocalDateTime from '@/components/core-app/LocalDateTime'
import { tradesLeagueGuideMessages } from '@/lib/core-app/messages/tradesLeagueGuide'
import { readHistoryNotice, realizedNet } from '@/lib/core-app/tradesLeagueGuide'
import { shortPickLabel } from '@/lib/core-app/messages/tradesActivity'

/**
 * The Sleeper transaction id a row stands for — the id a trade email or push links to.
 * History rows carry the graded ledger's `<leagueId>:<transactionId>`; offers carry it bare.
 */
/**
 * How many completed trades show before "Show all" (2026-11-06 phone pass). Live at 375px the history
 * was 2,500px, half of the Trades screen, below everything a manager acts on. The newest few are the
 * ones anyone reads; the rest are one tap away, and a `?trade=` link to an older one opens the list.
 */
export const HISTORY_PREVIEW = 5

function linkIdOf(id: string): string {
  return id.split(':').pop() ?? id
}

/**
 * Screen 6 — Trades.
 *
 * "Offer, grade, counter — all scored against this league's own rules."
 *
 * Sleeper trades include the same assets and grading inputs used by trade
 * emails. Each manager's projected or realized grade stays with their side.
 * Imported counts-only records retain their separate fallback presentation.
 */

type TradesProps = {
  data: TradesData
  /** The Trade Center already renders pending offers above its builder. */
  hidePending?: boolean
}

function Unavailable({ reason }: { reason: string }) {
  const language = useOptionalLanguage().language
  return <p className="af-tr-unavailable">{tradeUiCopy(reason, language)}</p>
}

/**
 * One offer waiting on the platform.
 *
 * ⚠ NO ACCEPT / REJECT / COUNTER, DELIBERATELY. Sleeper's public API has no
 * write endpoint, so a button here could not do what it says. The league's
 * `sourceLink` in the header is the way to go and answer it.
 */
function OfferCard({ offer }: { offer: PendingOffer }) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => tradeUiCopy(value, language)
  const side = (label: string, lines: PendingOffer['give']) => (
    <div className="af-tr-offer-side">
      <span className="af-label">{label}</span>
      {lines.length > 0 ? (
        <ul className="af-tr-offer-assets">
          {lines.map((l, i) => (
            <li key={`${l.label}:${i}`}>
              <span className="af-tr-offer-name">{l.label}</span>
              {l.sublabel ? <span className="af-tr-offer-sub">{l.sublabel}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        /* A real shape, not a rendering gap: a pick-only or FAAB-only side of a
           deal genuinely has nothing on it. An empty list would read as broken. */
        <p className="af-tr-offer-none">{copy('nothing')}</p>
      )}
    </div>
  )

  return (
    <li className="af-tr-offer" data-trade-id={linkIdOf(offer.id)}>
      <header className="af-tr-offer-head">
        <span className="af-tr-offer-partner">{offer.partnerName}</span>
        {offer.proposedAt ? (
          <time className="af-tr-offer-when" dateTime={offer.proposedAt}>
            {new Date(offer.proposedAt).toLocaleDateString(getAppIntlLocale())}
          </time>
        ) : null}
      </header>
      <div className="af-tr-offer-sides">
        {side(copy('You send'), offer.give)}
        {side(copy('You get'), offer.get)}
      </div>
      <div className="af-tr-offer-eval" data-graded={offer.evaluation.graded} data-rd-tone={offer.evaluation.graded ? redraftGradeTone(offer.evaluation.letter) ?? undefined : undefined}>
        {/* THE grade — the same letter this deal gets in the Trade Center and on the league page. */}
        {offer.evaluation.graded ? (
          <>
            <span className="af-tr-offer-grade af-num">{offer.evaluation.letter}</span>
            <span className="af-tr-offer-eval-copy">
              <strong>
                {copy(offer.evaluation.label)} · {copy('you get')} {offer.evaluation.getValue.toLocaleString(getAppIntlLocale())} {copy('for')}{' '}
                {offer.evaluation.giveValue.toLocaleString(getAppIntlLocale())}
              </strong>
              <span>{copy(offer.evaluation.recommendation)}</span>
              <small>{copy('Graded on league value')} · {copy(offer.evaluation.basis)}</small>
            </span>
          </>
        ) : (
          <span className="af-tr-offer-eval-copy">
            <strong>{copy('Grade withheld')}</strong>
            <span>{copy(offer.evaluation.reason)}</span>
            {offer.evaluation.basis ? <small>{copy(offer.evaluation.basis)}</small> : null}
          </span>
        )}
      </div>
    </li>
  )
}

/**
 * ⚠ "WE LOOKED AND FOUND NOTHING" AND "WE DID NOT LOOK" GET DIFFERENT SENTENCES.
 * They used to share one, and it claimed the second while meaning neither.
 */
function OfferColumn({
  title,
  state,
  empty,
}: {
  title: string
  state: TradesData['inbox']
  empty: string
}) {
  const language = useOptionalLanguage().language
  return (
    <section className="af-card af-tr-pending-col">
      <h2 className="af-label">{tradeUiCopy(title, language)}</h2>
      {state.available ? (
        state.data.length > 0 ? (
          <ul className="af-tr-offers">
            {state.data.map((o) => (
              <OfferCard key={o.id} offer={o} />
            ))}
          </ul>
        ) : (
          <Unavailable reason={empty} />
        )
      ) : (
        <Unavailable reason={state.reason} />
      )}
    </section>
  )
}

/** "Oct 30" from the agent's "2026-10-30" run date (read as a calendar day, not a UTC instant), in the app's locale. */
function ideaDate(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return day
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(getAppIntlLocale(), { month: 'short', day: 'numeric' })
}

const assetList = (assets: TradeAgentIdea['give']) => assets.map((a) => (a.position ? `${a.name} (${a.position})` : a.name)).join(', ')

/**
 * The nightly trade agent's ideas (design step 9). Suggest only: a deal both sides grade C on this
 * league's values, on which both rosters gain. Shown only to this manager — the partner is not told.
 */
function AgentIdeas({ state }: { state: NonNullable<TradesData['agentIdeas']> }) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => tradeUiCopy(value, language)
  return (
    <section className="af-card af-tr-ideas" aria-label={copy('Trade ideas')}>
      <h2 className="af-label">{copy('Trade ideas')} <TopicTip topic="tradeIdeas" /></h2>
      <p className="af-tr-ideas-why">
        {copy('Near-even on this league’s values, and each roster comes out ahead. Only you see these; nothing is sent.')}
      </p>
      {state.available ? (
        <ul className="af-tr-ideas-list">
          {state.data.map((idea) => (
            <li key={idea.id} className="af-tr-idea">
              <p className="af-tr-idea-deal">
                {copy('Give')} <strong>{assetList(idea.give)}</strong> {copy('for')} <strong>{assetList(idea.get)}</strong>
                {idea.partnerName ? <> {copy('with')} {idea.partnerName}</> : null}
              </p>
              <p className="af-tr-idea-grade">
                <span className="af-num">
                  {idea.letter}/{idea.partnerLetter}
                </span>{' '}
                · {copy('your roster')} <span className="af-num">+{idea.viewerFitPct}%</span> · {copy('theirs')}{' '}
                <span className="af-num">+{idea.partnerFitPct}%</span> · {copy('suggested')}{' '}
                <time dateTime={idea.runDate}>{ideaDate(idea.runDate)}</time>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <Unavailable reason={state.reason} />
      )}
    </section>
  )
}

function TradeCard({ trade, sport }: { trade: TradeRecord; sport: string }) {
  const language = useOptionalLanguage().language
  const m = useMessages(tradesScreenMessages)
  const lg = useMessages(tradesLeagueGuideMessages)
  const copy = (value: string) => tradeUiCopy(value, language)
  const assets = trade.playersIn + trade.playersOut + trade.picks
  /*
   * ⚠ PHONE ONLY: the grade explanations fold behind one button (2026-11-07 phone pass). Live at 375px a
   * card was 841px for a three-player swap — 134px of it the reasons list, plus two grade notes that end
   * in the same caveat on both sides. The letters and the first two lines of each note stay in view; the
   * stylesheet reads `data-why-open` only inside its phone query, so on a wide screen nothing changes.
   */
  const [whyOpen, setWhyOpen] = useState(false)
  /*
   * THE grade (see `TradeRecord.leagueGrade`) — the letter the Trade Center, the grade email and the
   * grade list below all show. It is taken from `players[0]`'s side: that side RECEIVED the grade's
   * `get` and sent its `give`, so `players[1]` reads the mirror (`partnerLetter` is exact).
   */
  const leagueGrade = trade.players.length === 2 ? trade.leagueGrade ?? null : null
  const graded = leagueGrade?.graded ? leagueGrade : null
  const labelOf = (i: number) => (trade.players[i]?.isYou ? copy('You') : trade.players[i]?.manager ?? copy('Another manager'))
  const reasons = graded ? gradeReasons(graded, labelOf(0), labelOf(1)) : []
  /*
   * 2026-11-13: the card says the result and the most valuable asset; HOW it was graded folds away on
   * every width. The last reason is the basis paragraph (on a guillotine league, nine lines defining
   * "Guilly value"), and it was printed in full on every card. It is the same text on each card of a
   * league, so it lives behind "How these were graded" with when it was graded and the realized caveat.
   */
  const headReasons = reasons.length > 2 ? reasons.slice(0, -1) : reasons
  const basisReason = reasons.length > 2 ? reasons[reasons.length - 1]! : null
  const anyRealized = trade.players.some((side) => side.gradeBasis === 'Realized' && realizedNet(side.gradeNote) != null)
  /* A side's grade note that is not the realized sentence still clamps to two lines on a phone; the toggle unclamps it. */
  const hasDetails = basisReason != null || graded != null || trade.players.some((side) => side.gradeBasis)
  const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1 })}`
  const sideValues = (side: TradeRecord['players'][number], i: number) =>
    graded
      ? assetValues(
          [
            ...side.received.map((p) => ({ id: p.sleeperId, label: p.name })),
            ...(side.picks ?? []).map((label, j) => ({ id: `pick:${j}`, label, gradedAs: side.pickDrafted?.[j] ?? null })),
          ],
          graded.lines,
          i === 0 ? 'get' : 'give',
        )
      : []

  return (
    <li className="af-card af-tr-card" data-trade-id={linkIdOf(trade.transactionId)} data-why-open={whyOpen || undefined}>
      <header className="af-tr-card-head">
        <span className="af-tr-when af-num">
          {trade.season ?? '—'}
          {trade.week != null ? ` · ${copy('wk')} ${trade.week}` : ''}
        </span>
        <span className="af-tr-partner">
          {trade.partnerTeamName ? `${copy('with')} ${trade.partnerTeamName}` : copy('partner not identified')}
        </span>
      </header>

      <div className="af-tr-sides" aria-label={trade.yourSide === 'unknown' ? m.perspectiveAria(trade.players[0]?.manager) : copy('Your trade')}>
        <div className="af-tr-side">
          <div className="af-label">{copy(trade.yourSide === 'unknown' ? 'Received' : 'In')}</div>
          <div className="af-tr-count af-num">{trade.playersIn}</div>
          <div className="af-tr-count-label">
            {copy(trade.playersIn === 1 ? 'player' : 'players')}
          </div>
        </div>

        <div className="af-tr-swap" aria-hidden>
          ⇄
        </div>

        <div className="af-tr-side">
          <div className="af-label">{trade.yourSide === 'unknown' ? copy('Sent') : m.out}</div>
          <div className="af-tr-count af-num">{trade.playersOut}</div>
          <div className="af-tr-count-label">
            {copy(trade.playersOut === 1 ? 'player' : 'players')}
          </div>
        </div>

        {trade.picks > 0 ? (
          <div className="af-tr-side">
            <div className="af-label">{copy('Picks')}</div>
            <div className="af-tr-count af-num">{trade.picks}</div>
            <div className="af-tr-count-label">{copy('included')}</div>
          </div>
        ) : null}
      </div>

      {/*
        Who received what. Each row is a SIDE, named by the manager who got those
        players — see `TradeRecord.players`. A side whose manager id did not
        resolve says "another manager" rather than printing a raw Sleeper user id.
      */}
      {trade.players.length > 0 ? (
        <div className="af-tr-players">
          {trade.players.map((side, i) => {
            const values = sideValues(side, i)
            const letter = graded ? (i === 0 ? graded.letter : graded.partnerLetter) : null
            return (
            <div className="af-tr-players-side" key={`${side.manager ?? 'unknown'}-${i}`}>
              <span className="af-tr-manager-identity">
                {side.avatarUrl ? <img className="af-tr-manager-avatar" src={side.avatarUrl} alt="" /> : null}
                <span className="af-label af-tr-players-who" data-you={side.isYou}>
                  {side.isYou ? copy('You got') : `${side.manager ?? copy('Another manager')} ${copy('got')}`}
                </span>
              </span>
              <span className="af-tr-players-list">
                {side.received.map((p, j) => (
                  <span className="af-tr-player-asset" key={p.sleeperId}>
                    <PlayerImage sleeperId={p.sleeperId} sport={sport} name={p.name} position={p.position ?? undefined} headshotUrl={p.headshotUrl} size={28} />
                    <PlayerName
                      sport={sport}
                      sleeperId={p.sleeperId}
                      name={p.name}
                      position={p.position}
                      team={p.team}
                    />
                    {p.team ? <TeamLogo teamAbbr={p.team} sport={sport} logoUrl={p.teamLogoUrl} size={20} /> : null}
                    {values[j] != null ? <em className="af-tr-asset-value af-num">{Math.round(values[j]!).toLocaleString(getAppIntlLocale())}</em> : null}
                  </span>
                ))}
                {side.picks?.map((pick, j) => {
                  const value = values[side.received.length + j] ?? null
                  const drafted = side.pickDrafted?.[j] ?? null
                  /*
                    A pick is its own chip, like a player (2026-11-14). It used to trail the players as
                    ", 2027 round 1" with its value right after, so the row read "2027 round 12,698" —
                    round 1, worth 2,698.
                  */
                  return (
                    <span className="af-tr-player-asset af-tr-pick-asset" key={`${pick}-${j}`} data-testid="trade-pick-asset">
                      <span className="af-tr-pick-label">{shortPickLabel(pick, language)}</span>
                      {drafted ? <span className="af-tr-pick-drafted"> ({copy('drafted')} {drafted})</span> : null}
                      {value != null ? <em className="af-tr-asset-value af-num">{Math.round(value).toLocaleString(getAppIntlLocale())}</em> : null}
                    </span>
                  )
                })}
              </span>
              {graded && letter ? (
                <div className="af-tr-leaguegrade" data-letter={letter} data-rd-tone={redraftGradeTone(letter) ?? undefined}>
                  <span className="af-tr-leaguegrade-letter af-num">{letter}</span>
                  <span className="af-tr-leaguegrade-line">
                    {headReasons.length > 0
                      ? lg.leagueGradeOnly
                      : lg.leagueGradeShort(
                          (i === 0 ? graded.getValue : graded.giveValue).toLocaleString(getAppIntlLocale()),
                          (i === 0 ? graded.giveValue : graded.getValue).toLocaleString(getAppIntlLocale()),
                        )}
                  </span>
                </div>
              ) : null}
              {/*
                ⚠ A 'Market' letter is a SECOND value grade from the email's projection, and it can
                disagree with the league letter above. Where the league grade exists it is the one
                shown; a 'Realized' letter stays, because points actually scored are a different fact.
              */}
              {side.gradeBasis && !(graded && side.gradeBasis === 'Market') ? (
                <div className="af-tr-grade" data-ungradable={!side.grade} data-rd-tone={redraftGradeTone(side.grade) ?? undefined}>
                  <span className="af-tr-grade-badge af-num">{side.grade ?? '—'}</span>
                  <span className="af-tr-grade-why">
                    {(() => {
                      const net = side.gradeBasis === 'Realized' ? realizedNet(side.gradeNote) : null
                      if (net != null && side.gradeWaitsOnPicks) return lg.realizedWaits(signed(net))
                      return net != null ? lg.realizedShort(signed(net)) : `${copy(side.gradeBasis)} · ${copy(side.gradeNote ?? '')}`
                    })()}
                  </span>
                </div>
              ) : null}
            </div>
            )
          })}
        </div>
      ) : null}

      {headReasons.length > 0 ? (
        <ul className="af-tr-leaguegrade-why" aria-label={copy('Why it graded this way')}>
          {headReasons.map((line) => <li key={line}>{copy(line)}</li>)}
        </ul>
      ) : null}
      {hasDetails ? (
        <>
          <button
            type="button"
            className="af-tr-why-toggle af-tlg-why-toggle"
            aria-expanded={whyOpen}
            aria-controls={`af-tr-why-${linkIdOf(trade.transactionId)}`}
            onClick={() => setWhyOpen((open) => !open)}
          >
            {whyOpen ? lg.hideGradeDetails : lg.whyTheseGrades}
          </button>
          {whyOpen && (graded || basisReason || anyRealized) ? (
            <div className="af-tlg-why" id={`af-tr-why-${linkIdOf(trade.transactionId)}`}>
              {/* The basis reason already says when ("Graded on this league's values from Oct 11…"); say it only without one. */}
              {graded && !basisReason ? <p>{lg.gradedWhen(gradeMoment(graded), copy(gradeMoment(graded)))}</p> : null}
              {basisReason ? <p>{copy(basisReason)}</p> : null}
              {anyRealized ? <p>{lg.realizedCaveat}</p> : null}
            </div>
          ) : null}
        </>
      ) : null}
      {leagueGrade && !leagueGrade.graded ? (
        <p className="af-tr-leaguegrade-withheld">{copy('League grade withheld:')} {copy(leagueGrade.reason)}</p>
      ) : null}

      {/*
        The grade slot. Kept in the layout the handoff specifies so the shape is
        right, but filled with the reason no letter can be issued — an empty
        badge would read as a pending grade, and a "C" would read as average.
      */}
      {!trade.players.some((side) => side.gradeBasis) && !leagueGrade ? <div className="af-tr-grade" data-ungradable="true">
        <span className="af-tr-grade-badge af-num">n/a</span>
        <span className="af-tr-grade-why">
          {assets > 0
            ? copy('Counts only in this view — see Trade grades below for the priced version.')
            : copy('Not gradable — nothing was recorded as moving in this trade.')}
        </span>
      </div> : null}
    </li>
  )
}

export function Trades({ data, hidePending = false }: TradesProps) {
  const language = useOptionalLanguage().language
  const m = useMessages(tradesScreenMessages)
  const lg = useMessages(tradesLeagueGuideMessages)
  /* "Grades updated 2026-11-14T04:17:38.300Z", said in the viewer's own clock (see readHistoryNotice). */
  const notice = readHistoryNotice(data.historyNotice)
  const copy = (value: string) => tradeUiCopy(value, language)
  const history = data.history.available ? data.history.data : []
  const [showAllTrades, setShowAllTrades] = useState(false)
  const [focusReady, setFocusReady] = useState(false)
  // A `?trade=` link to a trade past the preview opens the full list first, then the hook looks for it.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('trade')?.trim()
    if (wanted && history.findIndex((t) => linkIdOf(t.transactionId) === wanted) >= HISTORY_PREVIEW) setShowAllTrades(true)
    setFocusReady(true)
    // Once, on arrival: the link is read from the URL the page opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // A trade email or push lands here with `?trade=`; bring that trade into view.
  useFocusTradeFromUrl(focusReady)
  return (
    /*
      Names on this screen belong to THIS league, so the card opens in its
      league flavour — who holds him now, and what he costs here.

      ⚠ BLOCK COMMENT, NOT `//`. Two `//` lines in exactly this position pass
      `tsc --noEmit` and are REJECTED by SWC ("Unexpected token. Expected jsx
      identifier"), so the typecheck was clean while the Next build failed and
      took `app/core/(shell)/[[...screen]]/page.tsx` down with it.
    */
    <PlayerCardLeagueScope leagueId={data.league.id}>
    <div className="af-tr">
      {/*
        ── League-specific grading banner ──────────────────────────────
        Under the Trade Center (`hidePending`) the page's intro already says grades use this league's
        scoring (2026-11-13), so the banner is not said a second time there.
      */}
      {data.gradingContext.available && !hidePending ? (
        <div className="af-tr-context">
          <span className="af-label">{copy('Scored for this league only')}</span>
          <p className="af-tr-context-body">
            {m.gradingIntro}
            <strong>{data.gradingContext.data.leagueName}</strong>
            {data.gradingContext.data.format ? ` — ${data.gradingContext.data.format}` : ''}, {' '}
            {data.gradingContext.data.teamCount} {copy('teams')}. {copy('The same trade grades differently in a different league.')}
          </p>
        </div>
      ) : null}

      {/* ── Deadline ────────────────────────────────────────────────── */}
      {/*
        Inside a redraft /core shell the deadline is a bar (batch B4, RedraftTradeDeadlineBar). Under the
        Trade Center (`hidePending`) that bar is already at the top of the page, so this row steps aside
        rather than stating the deadline twice. Every other league renders the row exactly as before.
      */}
      {/*
        Under the Trade Center (`hidePending`) a known trade deadline is the page's headline (2026-11-13),
        so neither the bar nor this row repeats it there. When the deadline is NOT known the headline
        cannot say why, so this row keeps its sentence ("…not ingested") — nothing is dropped.
      */}
      {hidePending && data.deadline.available ? null : <RedraftTradeDeadlineBar
        countdown={data.deadlineCountdown}
        snapshot={data.deadline}
        omit={hidePending}
        fallback={
          <div className="af-tr-deadline">
            <span className="af-label">{copy('Trade deadline')}</span>
            {data.deadline.available ? (
              data.deadline.data.none ? (
                /*
                  The platform's sentinel for "trades stay open" (99, or any week past
                  the end of the regular season). Rendering it literally would print
                  "Week 99" on a screen people plan around.
                */
                <span className="af-tr-deadline-value">{copy('No deadline — trades stay open all season')}</span>
              ) : (
                <span className="af-tr-deadline-value">
                  {copy('Week')} <span className="af-num">{data.deadline.data.week}</span>
                  {data.deadline.data.regularSeasonLength != null ? (
                    <span className="af-tr-deadline-why">
                      {m.regularSeason(data.deadline.data.regularSeasonLength)}
                    </span>
                  ) : null}
                </span>
              )
            ) : (
              <span className="af-tr-deadline-why">{copy(data.deadline.reason)}</span>
            )}
          </div>
        }
      />}

      {/* ── Conditional and protected picks: every pick carrying terms (lib/league-trade-engine/pickTerms.ts) ── */}
      <PickTermsCard leagueId={data.league.id} />

      {/* ── Nightly trade ideas (absent until the agent's table exists) ── */}
      {/*
        Under the Trade Center an EMPTY nightly-ideas card ("No trade last night was near-even…") was a
        second "Trade ideas" heading with nothing in it; the page's own trade ideas live in its fold. It
        still shows whenever the agent has an idea.
      */}
      {data.agentIdeas && (data.agentIdeas.available || !hidePending) ? <AgentIdeas state={data.agentIdeas} /> : null}

      {/* ── Inbox / sent ────────────────────────────────────────────── */}
      {!hidePending ? <div className="af-tr-pending">
        <OfferColumn title="Inbox" state={data.inbox} empty="No offers waiting on you." />
        <OfferColumn title="Sent" state={data.sent} empty="You have no offers out." />
      </div> : null}

      {/* ── Completed trades ────────────────────────────────────────── */}
      <section className="af-tr-history">
        {notice ? (
          <p className="af-tr-grade-why" role="status">
            {lg.historyChecked(notice.refreshed)} <LocalDateTime value={notice.updatedAt} />.
          </p>
        ) : data.historyNotice ? (
          <p className="af-tr-grade-why" role="status">{copy(data.historyNotice)}</p>
        ) : null}
        <header className="af-tr-history-head">
          <h2 className="af-display af-tr-history-title">{copy('Completed trades')}</h2>
          {/*
            What a completed trade's letter and the number beside each asset are. The numbers used to
            carry a per-asset `title` saying so — hover-only, so a phone never showed it.
          */}
          <TopicTip topic="completedTradeGrade" />
          {data.history.available ? (
            <span className="af-chip af-num">{data.history.data.length}</span>
          ) : null}
        </header>

        {data.history.available ? (
          data.history.data.length > 0 ? (
            <>
              <ul className="af-tr-list" id="af-tr-history-list">
                {(showAllTrades ? history : history.slice(0, HISTORY_PREVIEW)).map((t) => (
                  <TradeCard key={t.transactionId} trade={t} sport={data.league.sport ?? 'NFL'} />
                ))}
              </ul>
              {history.length > HISTORY_PREVIEW ? (
                <button
                  type="button"
                  className="af-tr-history-more"
                  aria-expanded={showAllTrades}
                  aria-controls="af-tr-history-list"
                  onClick={() => setShowAllTrades((v) => !v)}
                >
                  {showAllTrades ? m.showFewerTrades : m.showAllTrades(history.length)}
                </button>
              ) : null}
            </>
          ) : (
            <Unavailable reason="No trades recorded in this league." />
          )
        ) : (
          <Unavailable reason={data.history.reason} />
        )}
      </section>

      {/* ── Grades ──────────────────────────────────────────────────── */}
      {!data.canonicalHistory ? <section className="af-card af-tr-section">
        <h2 className="af-label">{copy('Trade grades')} <TopicTip topic="tradeGrade" /></h2>
        {data.grades.available ? (
          <ul className="af-tr-graderows">
            {data.grades.data.slice(0, 12).map((g) => (
              <li key={g.transactionId} className="af-tr-graderow">
                {/*
                  ⚠ A LETTER OR A REASON — NEVER BOTH, AND NEVER A LETTER AS A
                  FALLBACK. A grade withheld for partial coverage must not render
                  as a dimmed "C"; that is the precise failure the engine exists to
                  prevent, and it would be reintroduced here in one line of JSX.
                */}
                {g.letter ? (
                  <span className="af-tr-graderow-letter" data-grade={g.letter} data-rd-tone={redraftGradeTone(g.letter) ?? undefined}>
                    {g.letter}
                  </span>
                ) : (
                  <span className="af-tr-graderow-letter" data-grade="none" aria-label={copy('not graded')}>
                    —
                  </span>
                )}
                <span className="af-tr-graderow-main">
                  <span className="af-tr-graderow-meta af-num">
                    {[g.season, g.week ? `${copy('WK')} ${g.week}` : null].filter(Boolean).join(' · ')}
                    {' · '}
                    {g.playersOut} {copy('out')} / {g.playersIn} {copy('in')}
                    {/*
                      ⚠ PICKS GET THEIR OWN CLAUSE RATHER THAN BEING FOLDED INTO THE
                      out/in COUNTS. Adding them there would silently change what those
                      two numbers mean on a row people already read; a "2 for 1" that was
                      really "2 for 1 plus a first" is a different trade, and this says so
                      without restating the old figures.
                    */}
                    {g.picksOut + g.picksIn > 0
                      ? ` · ${g.picksOut + g.picksIn} ${copy(g.picksOut + g.picksIn === 1 ? 'pick' : 'picks')}`
                      : ''}
                  </span>
                  <span className="af-tr-graderow-why">
                    {g.letter
                      ? m.sharePct(g.sharePct)
                      : copy(g.withheldReason ?? '')}
                  </span>
                  {/*
                    WHY it graded that way, the same sentences the cross-league board shows.

                    ⚠ EMPTY ON A TRADE THAT IS NOT THE VIEWER'S OWN, by construction in the
                    loader: this path holds a display name for one side only, and captioning
                    another manager's trade with a platform user id would be worse than the
                    line above it. Empty also for an ungraded trade, where the slot already
                    carries `withheldReason`.
                  */}
                  {g.breakdown.length > 0 ? (
                    <ul className="af-tr-graderow-breakdown">
                      {g.breakdown.map((line) => (
                        <li key={line}>{copy(line)}</li>
                      ))}
                    </ul>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Unavailable reason={data.grades.reason} />
        )}
      </section> : null}
      {mayShowFantasyCalc(data.league.sport) ? <FantasyCalcCredit /> : null}
    </div>
    </PlayerCardLeagueScope>
  )
}

export default Trades
