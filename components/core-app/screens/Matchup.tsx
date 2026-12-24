'use client'

import { EmptyState } from '@/components/core-app/primitives/EmptyState'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'

import '@/components/core-app/af-empty-state.css'
import { MatchupPulseRefresh } from '@/components/core-app/MatchupPulseRefresh'
import { claimRouteRefresh } from '@/components/core-app/routeRefreshClaim'
import Link from 'next/link'
import { BannerTip, Kickoff, ProbabilityBar, StarterBoard, TeamCard, differentProjection } from './MatchupCards'
export { slotEdges, type SlotEdge } from './MatchupCards'
import { PlayerCardLeagueScope } from '@/components/core-app/player-card/PlayerCardProvider'

import { SourceActionLink } from '@/components/league-links/SourceActionLink'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { matchupConfidenceText, matchupReasonText } from '@/lib/core-app/matchupReasonText'
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { InfoTip } from '@/components/core-app/InfoTip'
import { MatchupMarketPanel } from '@/components/core-app/MatchupMarketPanel'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { defineMessages } from '@/lib/i18n/messages'
import { matchupHeadline, pct } from '@/lib/core-app/matchupGuide'
import { matchupGuideMessages } from '@/lib/core-app/messages/matchupGuide'
import { platformLabel } from '@/lib/core-app/platformLinks'
import '@/components/core-app/home/af-home-guide.css'
import '@/components/core-app/matchup/af-matchup-guide.css'
import type {
  MatchupData,
  MatchupPlayerCell,
  MatchupSlot,

} from '@/lib/core-app/matchup'

import { ReserveRows, SeriesHistory } from './MatchupDetails'
import { injuryTag } from '@/lib/injuries/afInjuryTag'
import { useMessages } from '@/components/i18n/useMessages'
import { matchupScreenMessages } from '@/lib/core-app/messages/matchupScreen'
import { matchupDetailsMessages } from '@/lib/core-app/messages/matchupDetails'
import { lineupHoles, swingGame, toWin, type WeekState } from '@/lib/core-app/matchupInsights'

/* The one "More detail" fold's note line (2026-11-20). */
const matchupMoreDetailMessages = defineMessages({
  en: { note: 'Game outlook and betting lines' },
  es: { note: 'Pronóstico y líneas de apuestas' },
})

/**
 * Screen 5 — Matchup.
 *
 * "Live head-to-head, what's left to play, and what decides it."
 *
 * The handoff centres a win probability between the two teams. That number is
 * the most authoritative-looking thing in the whole product, and it needs live
 * scores plus players yet to play — neither of which is ingested for imported
 * leagues. So the centre column states what it would take instead of printing a
 * percentage, and a ratio of current points is explicitly NOT substituted: that
 * would look like a probability without being one.
 *
 * ⚠ THE SLOT-BY-SLOT BOARD IS REAL NOW, AND IT IS NOT A LIVE SCOREBOARD. It
 * pairs the two stored lineups by slot with a headshot on each side, priced
 * under this league's own scoring. `playerScoring` says whether the numbers are
 * live points or projections, and the column header changes with it — a
 * projection sitting under a column labelled "PTS" is the one thing this screen
 * must never render.
 */

export type MatchupProps = {
  data: MatchupData
}

/**
 * How to read the slot-by-slot board. Beside the section's heading, never in a row or in the
 * `columnheader` (a button there would join the column's accessible name).
 *
 * ⚠ RESTATES `slotEdges` (Sleeper projection before kickoff, scored points live; no tint when either
 * side has no number) and the tally above the board.
 */
function BoardTip({ live }: { live: boolean }) {
  const m = useMessages(matchupScreenMessages)
  const t = m.boardTipTitle
  return (
    <InfoTip label={t} title={t}>
      <span className="af-info-para">
        {live
          ? m.boardTipLive
          : m.boardTipPre}
      </span>
      <span className="af-info-para">
        {m.boardTipRows(live)}
      </span>
      <span className="af-info-para">
        {m.boardTipTally}
      </span>
    </InfoTip>
  )
}

/**
 * The score, pinned to the top of a phone or tablet once the banner has scrolled away.
 *
 * ⚠ WHY THIS EXISTS. On a 375px phone the banner starts ~570px down and a 28-starter board runs
 * thousands of pixels below it — measured 2026-10-02, about three slot rows fit on a screen. Scrolling
 * the board to see who is playing meant losing the score, which is the one number the manager is
 * watching. Tapping the bar returns to the banner.
 *
 * Rendered only while the banner is OUT of view (an IntersectionObserver, no scroll listener), and
 * shown by CSS only while the matchup itself is narrow (≤760px of matchup, af-matchup.css) — a wide
 * matchup shows both at once. It repeats what the banner already says, so a screen reader is not
 * read it twice: it is a plain button labelled for its action.
 *
 * ⚠ IT SITS OVER THE MATCHUP, NOT THE WINDOW. Under a tablet's desktop shell a full-width fixed bar
 * covered the rail and nav, so the matchup's own box is measured into `--af-mu-sticky-left/-width`;
 * on a phone the CSS ignores both and goes full-bleed.
 */
function StickyScore({
  target,
  you,
  them,
  basis,
  pWin,
  leader,
}: {
  target: RefObject<HTMLElement | null>
  you: { name: string; value: number | null }
  them: { name: string; value: number | null }
  basis: 'scored' | 'projected'
  pWin: number | null
  leader: 'you' | 'opponent' | null
}) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const [show, setShow] = useState(false)
  useEffect(() => {
    const el = target.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setShow(!entry.isIntersecting && entry.boundingClientRect.top < 0), {
      threshold: 0,
    })
    io.observe(el)
    return () => io.disconnect()
  }, [target])
  const [box, setBox] = useState<{ left: number; width: number } | null>(null)
  useEffect(() => {
    if (!show) return
    const matchup = target.current?.closest('.af-mu')
    if (!matchup) return
    const measure = () => {
      const r = matchup.getBoundingClientRect()
      setBox((prev) =>
        prev && prev.left === Math.round(r.left) && prev.width === Math.round(r.width)
          ? prev
          : { left: Math.round(r.left), width: Math.round(r.width) },
      )
    }
    measure()
    /* The rail opening or closing moves the matchup without resizing the window. */
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(matchup)
    window.addEventListener('resize', measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [show, target])
  if (!show) return null
  const fmt = (v: number | null) => (v == null ? '—' : v.toFixed(1))
  return (
    <button
      type="button"
      className="af-mu-sticky"
      style={
        box
          ? ({ '--af-mu-sticky-left': `${box.left}px`, '--af-mu-sticky-width': `${box.width}px` } as CSSProperties)
          : undefined
      }
      data-leader={leader ?? undefined}
      data-basis={basis}
      onClick={() => target.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
      aria-label={copy('Back to the score')}
    >
      <span className="af-mu-sticky-side" data-side="you">
        <span className="af-mu-sticky-name">{you.name}</span>
        <span className="af-mu-sticky-n af-num">{fmt(you.value)}</span>
      </span>
      <span className="af-mu-sticky-mid">
        {pWin != null ? (
          <span className="af-mu-sticky-wp af-num" data-tone={pWin >= 0.5 ? 'good' : 'bad'}>
            {Math.round(pWin * 100)}%
          </span>
        ) : (
          <span className="af-mu-sticky-wp af-num">{basis === 'projected' ? copy('proj') : copy('vs')}</span>
        )}
      </span>
      <span className="af-mu-sticky-side" data-side="them">
        <span className="af-mu-sticky-n af-num">{fmt(them.value)}</span>
        <span className="af-mu-sticky-name">{them.name}</span>
      </span>
    </button>
  )
}

/**
 * "Q", "D", "DTD" — the injury feed's word for an UNCERTAINTY. Lives in lib/injuries/afInjuryTag.ts
 * so the league page's matchup and roster rows label a player exactly as this screen does.
 */
export { injuryTag }

/** Starters still to play for one side, or null when any of their game states is unknown. */
function leftFor(side: { upcoming: number; live: number; unknown: number } | undefined): number | null {
  if (!side || side.unknown > 0) return null
  return side.upcoming + side.live
}

/**
 * AllFantasy's own engine, totalled over one side's starters.
 *
 * A starter ruled out or on bye is a known 0 (his provider cell already says so); a starter the
 * engine never wrote is skipped rather than counted as zero. Null when the engine priced nobody,
 * so a lineup with no AF rows reads `—` instead of a confident 0.0.
 */
export function afEngineColumnTotal(slots: MatchupSlot[], key: 'you' | 'opponent'): number | null {
  let total = 0
  let rows = 0
  for (const s of slots) {
    const cell = s[key]
    if (!cell || cell.empty) continue
    if (cell.unavailable) continue
    if (cell.afEngine == null) continue
    total += cell.afEngine
    rows += 1
  }
  return rows > 0 ? Math.round(total * 10) / 10 : null
}

function LineupBoard({ data }: { data: MatchupData }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(matchupScreenMessages)
  if (!data.lineups.available) {
    return <p className="af-mu-unavailable">{matchupReasonText(data.lineups.reason, language)}</p>
  }

  const live = data.playerScoring.available
  const slots = data.lineups.data
  return (
    <StarterBoard slots={slots} live={live} sport={data.league.sport} bestBall={data.league.bestBall} notes={<>
      {data.identityNote ? (
        <p className="af-mu-identity-gap">{data.identityNote}</p>
      ) : null}

      {/*
        The basis is stated ABOVE the board, not under it. It changes what every
        number in the table means, and a note nobody reaches is the same as no
        note.
      */}
      <p className="af-mu-note af-mu-note--lead">
        {live
          ? m.livePoints(platformLabel(data.playerScoring.data.source), data.playerScoring.data.playersScored)
          : matchupReasonText(data.playerScoring.reason, language)}
      </p>
    </>} />
  )
}

/**
 * Swing game · lineup check · to win — the redesign's three cards under the scoreboard.
 *
 * 🛑 EACH CARD IS DRAWN ONLY WHEN THE STORED DATA ANSWERS IT, and the row is absent when none is
 * (`lib/core-app/matchupInsights.ts` owns the rules). The design's third card, "left on the bench",
 * is not here at all: the matchup loader carries no bench, and a bench total we did not measure is
 * the one number this screen must not print. The lineup check stands in its slot because the
 * starters CAN answer it — who in your lineup is certain to score nothing.
 */
function InsightCards({
  data,
  weekState,
  scored,
}: {
  data: MatchupData
  weekState: WeekState
  scored: { you: number; opponent: number } | null
}) {
  const m = useMessages(matchupScreenMessages)
  const swing = swingGame(data, weekState)
  const holes = lineupHoles(data, weekState)
  const win = toWin(data, weekState, scored)
  if (!swing && holes.length === 0 && !win) return null
  return (
    <section className="af-mu-insights" aria-label={m.insightsLabel}>
      {swing ? (
        <div className="af-mu-insight" data-kind="swing">
          <h2 className="af-mu-insight-label">{m.swingLabel}</h2>
          <p className="af-mu-insight-title af-num">
            {swing.label}
            {swing.live ? (
              <> · {m.swingOnNow}</>
            ) : swing.kickoff ? (
              <>
                {' · '}
                <Kickoff iso={swing.kickoff} />
              </>
            ) : null}
          </p>
          <p className="af-mu-insight-body">{m.swingBody(swing.yours, swing.theirs, swing.inGame, swing.remaining)}</p>
        </div>
      ) : null}
      {holes.length > 0 ? (
        <div className="af-mu-insight" data-kind="lineup">
          <h2 className="af-mu-insight-label">{m.lineupLabel}</h2>
          <p className="af-mu-insight-title">{m.lineupTitle(holes.length, holes[0].name, holes[0].slot)}</p>
          <p className="af-mu-insight-body">
            {holes.map((h) => m.lineupItem(h.name, h.slot, h.reason)).join(' · ')}. {m.lineupFix(holes.length)}
          </p>
        </div>
      ) : null}
      {win ? (
        <div className="af-mu-insight" data-kind="to-win">
          <h2 className="af-mu-insight-label">{m.toWinLabel}</h2>
          <p className="af-mu-insight-title af-num">{win.needed > 0 ? m.toWinNeed(win.needed, win.theirProjected) : m.toWinAhead}</p>
          {m.toWinBody(win.needed, win.theirProjected, win.yourScore, win.yourLeft, win.yourLeftProjected, win.short) ? (
            <p className="af-mu-insight-body" data-testid="matchup-to-win-body">
              {m.toWinBody(win.needed, win.theirProjected, win.yourScore, win.yourLeft, win.yourLeftProjected, win.short)}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

export function Matchup({ data }: MatchupProps) {
  const { language } = useOptionalLanguage()
  const m = useMessages(matchupScreenMessages)
  const copy = (english: string) => coreUiCopy(english, language)
  /*
   * The two numbers the banner compares: the scored totals when the week has
   * been scored, and the projected finals when it has not. Kept as one pair so
   * the margin chip below cannot end up comparing a score against a projection.
   */
  const scoredRaw = data.sides.available
    ? { you: data.sides.data.you.points, opponent: data.sides.data.opponent.points }
    : null
  /*
   * 🛑 0–0 BEFORE ANYONE HAS PLAYED IS NOT A SCORE. Once the NFL week opens on Thursday, the
   * platform publishes a matchup row at 0–0 for every league — including ones none of whose
   * starters play until Sunday. Treated as scored, that banner read "0.0 – 0.0 · Level" directly
   * under "Win probability 99%" (measured 2026-10-02, tablet, a 187–113 projected matchup). Until
   * a starter on either side has actually played, the banner compares the projections instead.
   */
  const anyStarterPlayed = data.lineups.available
    ? data.lineups.data.some((s) =>
        [s.you, s.opponent].some(
          (c) =>
            c != null &&
            !c.empty &&
            (c.gameState === 'live' || (c.gameState === 'final' && !c.unavailable) || (c.actual ?? 0) !== 0),
        ),
      )
    : data.starterCountsBySide != null
      ? data.starterCountsBySide.you.live + data.starterCountsBySide.you.final +
          data.starterCountsBySide.opponent.live + data.starterCountsBySide.opponent.final > 0
      : true
  const scored =
    scoredRaw && scoredRaw.you === 0 && scoredRaw.opponent === 0 && !anyStarterPlayed ? null : scoredRaw
  const projected = data.projectedFinal.available
    ? { you: data.projectedFinal.data.you, opponent: data.projectedFinal.data.opponent }
    : null
  const compared = scored ?? projected
  /* The AF engine's totals for the banner, from the same lineups the board below prices. */
  const afTotals = data.lineups.available
    ? { you: differentProjection(afEngineColumnTotal(data.lineups.data, 'you'), projected?.you), opponent: differentProjection(afEngineColumnTotal(data.lineups.data, 'opponent'), projected?.opponent) }
    : null
  const weekState: WeekState = !data.week.available
    ? 'upcoming'
    : data.week.data.isFinal
      ? 'final'
      : scored
        ? 'live'
        : 'upcoming'

  /* Who still has starters to play — the live banner's "N left to play" under each score. */
  const bySide = data.starterCountsBySide ?? null
  const yourLeft = weekState === 'live' ? leftFor(bySide?.you) : null
  const theirLeft = weekState === 'live' ? leftFor(bySide?.opponent) : null
  /* …and how many of them are on the field right now, under the same "known for every starter" rule. */
  const liveFor = (side: { live: number; unknown: number } | undefined) =>
    weekState === 'live' && side && side.unknown === 0 ? side.live : null
  /*
   * Can anything on this page move within seconds? A starter's game in progress — the same test the
   * all-leagues board applies (`MatchupPulse.liveNow`).
   *
   * 🛑 NOT "A STARTER LEFT". Counting starters still to kick off (and unknown states as "maybe") held
   * this page on the 20s cadence from Thursday night to Monday, a full re-render each tick. An idle
   * page still refreshes every two minutes, and once just after the next kickoff below — so an
   * unknown game state is refreshed, not frozen.
   */
  const inPlay = bySide != null && bySide.you.live + bySide.opponent.live > 0
  /* The earliest kickoff among starters still to play, either side — the refresh wakes for it. */
  const nextKickoffAt = data.lineups.available
    ? data.lineups.data
        .flatMap((s) => [s.you, s.opponent])
        .filter((c): c is MatchupPlayerCell => c != null && !c.empty && c.gameState === 'upcoming' && !!c.kickoff)
        .map((c) => c.kickoff as string)
        .sort()[0] ?? null
    : null
  /*
   * A finished week renders no refresh control, so nothing held the route — and the shell's own
   * game-day timer then re-rendered a FINAL matchup every 20s whenever any game anywhere was on.
   * Nothing on a final page moves; claim the route so neither timer spends a render on it.
   */
  useEffect(() => (weekState === 'final' ? claimRouteRefresh() : undefined), [weekState])

  const leader =
    compared && compared.you !== compared.opponent
      ? compared.you > compared.opponent
        ? 'you'
        : 'opponent'
      : null

  const bannerRef = useRef<HTMLElement | null>(null)

  /*
   * 2026-11-13 guide: the title said only "Matchup". It now says the answer people open the page for —
   * who's winning — by the same rule as the margin chip (scored once anyone has played, projected
   * before). One line says what the page is for; up to three numbers sit under it.
   */
  const g = useMessages(matchupGuideMessages)
  /* The head-to-head branch below (not empty, not an elimination league): the history's own condition. */
  const md = useMessages(matchupMoreDetailMessages)
  const details = useMessages(matchupDetailsMessages)
  const inHeadToHead = !data.league.elimination && (data.teams.available || data.lineups.available)
  const pWin = data.winProbability.available ? data.winProbability.data.pWin : null
  const head = matchupHeadline({ weekState, scored, projected, pWin })
  const winPct = pct(pWin)
  const suffix = winPct != null && head.kind !== 'final' ? g.toWinSuffix(winPct) : ''
  const f1 = (n: number) => n.toFixed(1)
  const headline =
    head.kind === 'final'
      ? (head.result === 'won' ? g.won : head.result === 'lost' ? g.lost : g.tied)(f1(head.you), f1(head.them))
      : head.kind === 'live'
        ? (head.leader === 'you' ? g.liveAhead(f1(head.margin)) : head.leader === 'them' ? g.liveBehind(f1(head.margin)) : g.liveLevel) + suffix
        : head.kind === 'projected'
          ? (head.leader === 'you' ? g.projWin : head.leader === 'them' ? g.projLose : g.projLevel)(f1(head.you), f1(head.them)) +
            (winPct != null ? g.chanceSuffix(winPct) : '')
          : g.unknown
  /*
   * 2026-11-14: the headline is the whole top. The intro ("Follow this week's head-to-head … Lineup
   * changes are made on Sleeper") is gone — the banner above every league tab says where changes
   * happen — and so are the win-chance, projected-final and players-left chips: the scoreboard right
   * below shows each of them.
   */

  return (
    /*
      Every name in this lineup belongs to THIS league, so the card opens in
      its league flavour. One wrap rather than a `leagueId` prop threaded
      through LineupBoard and both PlayerHalf columns.
    */
    <PlayerCardLeagueScope leagueId={data.league.id}>
    <div className="af-mu" data-week={weekState}>
      {data.teams.available ? (
        <StickyScore
          target={bannerRef}
          you={{ name: data.teams.data.you.teamName, value: scored?.you ?? projected?.you ?? null }}
          them={{ name: data.teams.data.opponent.teamName, value: scored?.opponent ?? projected?.opponent ?? null }}
          basis={scored ? 'scored' : 'projected'}
          pWin={data.winProbability.available ? data.winProbability.data.pWin : null}
          leader={leader}
        />
      ) : null}
      {/*
        The page title, through the shared header like every other /core screen: "Matchup", with the
        week as its eyebrow. The week banner and the head-to-head card follow directly, unchanged.
      */}
      <section className="af-hg-head af-mug-head" aria-labelledby="af-mug-title">
        <PageHeader
          className="af-mu-head"
          eyebrowClassName="af-hg-eyebrow"
          titleClassName="af-hg-title"
          subClassName="af-hg-intro"
          title={<span id="af-mug-title">{headline}</span>}
          eyebrow={data.week.available ? g.eyebrow(data.week.data.week) : null}
          eyebrowTestId="matchup-week-eyebrow"
        />
      </section>

      {/* ── Week banner ─────────────────────────────────────────────── */}
      <header className="af-mu-week">
        {/*
          The league's crest and name left this bar on 2026-11-14: the league bar above every league
          tab names it, and the rail highlights it. The bar is the week now.
        */}

        {data.week.available ? (
          <>
            {/*
              ‹ Week 4 › — last week's result and next week's matchup, one tap each. Links only to a
              week this league has results stored for (`weekNav`), so neither arrow can open a page
              that says "no weekly results stored".
            */}
            <span className="af-mu-weeknav">
              {data.weekNav?.prev != null ? (
                <Link
                  className="af-mu-weeknav-btn"
                  href={`/core/matchup?league=${encodeURIComponent(data.league.id)}&week=${data.weekNav.prev}`}
                  aria-label={`${copy('Week')} ${data.weekNav.prev}`}
                  prefetch={false}
                >
                  ‹
                </Link>
              ) : null}
              <span className="af-label af-mu-week-label">
                {copy('Week')} {data.week.data.week} · {data.week.data.season}
              </span>
              {data.weekNav?.next != null ? (
                <Link
                  className="af-mu-weeknav-btn"
                  href={`/core/matchup?league=${encodeURIComponent(data.league.id)}&week=${data.weekNav.next}`}
                  aria-label={`${copy('Week')} ${data.weekNav.next}`}
                  prefetch={false}
                >
                  ›
                </Link>
              ) : null}
            </span>
            {/*
              ⚠ "NOT SCORED" READ AS BROKEN. Before kickoff nothing is wrong: the
              week simply has not started, and the board below is a projection of
              it. Three states, named for what the manager is looking at.
            */}
            <span
              className="af-mu-week-state af-num"
              data-final={data.week.data.isFinal}
              data-state={weekState}
            >
              {copy(weekState === 'final' ? 'Final' : weekState === 'live' ? 'Live' : 'Upcoming')}
            </span>
            {/*
              ⚠ THIS PAGE USED TO BE A SNAPSHOT ON GAME DAY. The all-leagues board refreshed itself;
              the one-league board — the page someone actually watches during their game — sat on
              whatever it read at load until they pulled to reload. Same control, same cadence, same
              hidden-tab rule. A finished week has nothing left to move, so it gets none.
            */}
            {weekState !== 'final' ? (
              <MatchupPulseRefresh inPlay={inPlay} nextKickoffAt={nextKickoffAt} label={copy('Refresh this matchup')} />
            ) : null}
          </>
        ) : data.league.elimination ? (
          <span className="af-label af-mu-week-label">
            {copy(data.league.elimination === 'survivor_guillotine' ? 'Survivor Guilly' : 'Guilly')}
          </span>
        ) : data.teams.available || data.lineups.available ? (
          <span className="af-mu-unavailable">{matchupReasonText(data.week.reason, language)}</span>
        ) : null /* the empty card below says it once */}

      </header>

      {/*
        The provider hand-offs sit in their own row rather than inside the banner, so the
        league-first phone layout can drop them BELOW the lineup board (order in
        af-core-shell.css) — the score and both lineups first, "open it in Sleeper" after.
        Rendered only when there is a link: a native league has nothing to hand off to.
      */}
      {data.league.sourceLink || data.league.lineupLink ? (
        <div className="af-mu-handoff">
          {/*
            ⚠ THE ONLY PLACE ANYTHING CAN ACTUALLY CHANGE. AllFantasy is read-only
            for an imported league, so a screen that shows a losing matchup and no
            way to act on it is a dead end. The href is resolved server-side
            through one hardened resolver — never built here — and the component
            renders nothing at all for a native league.
          */}
          {/* One button (2026-11-14): "Set lineup in" when that link resolved, else the matchup itself. */}
          {data.league.sourceLink && !data.league.lineupLink ? (
            <SourceActionLink
              link={data.league.sourceLink}
              className="af-btn af-mu-source"
            />
          ) : null}

          {/*
            The one tap from a swing alert to the fix (2026-09-14): the provider's lineup
            screen for YOUR team. Resolved server-side and only when that format is
            verified — see MatchupData.league.lineupLink.
          */}
          {data.league.lineupLink ? (
            <a
              className="af-btn af-mu-source"
              data-handoff="lineup"
              href={data.league.lineupLink.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {copy('Set lineup in')} {data.league.lineupLink.platformLabel} <span aria-hidden>↗</span>
            </a>
          ) : null}
        </div>
      ) : null}

      {!data.league.elimination && !data.teams.available && !data.lineups.available ? (
        /*
          No matchup resolved yet — before the draft, before the schedule syncs. The head-to-head
          card, the slot board and "what decides it" each used to print the same refusal in turn
          ("no matchup resolved, so…") down an otherwise empty page. One titled card says it once,
          and says when the matchup will appear.
        */
        /* The raw reason ("no matchup resolved, so…") only restated the title; the hint says when. */
        <EmptyState
          testId="matchup-empty"
          mark="vs"
          title={m.noMatchupTitle}
          hint={m.noMatchupHint}
          links={[
            {
              href: `/core/my-team?league=${encodeURIComponent(data.league.id)}`,
              label: `${copy('Check your lineup')} →`,
              prefetch: false,
            },
          ]}
        />
      ) : data.league.elimination ? (
        /*
          🛑 NO VERSUS FOR AN ELIMINATION LEAGUE. The lowest score each week goes home, so the
          question is "am I above the chop line", which is a standings question — not "am I beating
          the roster a provider happened to pair me with". This page drew exactly that fake
          head-to-head, with a win probability, until 2026-10-02.
        */
        <section className="af-frame af-mu-section" aria-labelledby="af-mu-elim">
          <header className="af-mu-section-head">
            <h2 className="af-label" id="af-mu-elim">
              {copy('No head-to-head in this league')}
            </h2>
          </header>
          <p className="af-mu-basis">
            {m.guillyBasis}
          </p>
          <p className="af-mu-basis">
            <Link href={`/core/standings?league=${encodeURIComponent(data.league.id)}`} prefetch={false}>
              {copy('See where you stand against the chop line')} →
            </Link>
            {' · '}
            <Link href={`/core/my-team?league=${encodeURIComponent(data.league.id)}`} prefetch={false}>
              {copy('Check your lineup')} →
            </Link>
          </p>
        </section>
      ) : (
      <>
      {/* ── Head to head ────────────────────────────────────────────── */}
      <section className="af-frame af-mu-h2h" data-leader={leader ?? undefined} ref={bannerRef}>
        {data.teams.available ? (
          <>
            <TeamCard
              team={data.teams.data.you}
              points={scored?.you ?? null}
              projected={projected?.you ?? null}
              afProjected={afTotals?.you ?? null}
              leftToPlay={yourLeft}
              liveNow={liveFor(bySide?.you)}
              scoreProjected={weekState === 'live' ? projected?.you ?? null : null}
              align="left"
            />

            <div className="af-mu-centre">
              <div className="af-label af-mu-centre-label">
                {copy('Win probability')}
                <BannerTip showsAf={!scored && afTotals != null && (afTotals.you != null || afTotals.opponent != null)} />
              </div>
              {data.winProbability.available ? (
                <>

                  {/*
                    The same number as a bar — your share on the left, theirs on the right, matching
                    the two team cards either side of it. A percentage is read; a bar is SEEN, which
                    is what a glance at a phone mid-game needs.
                  */}
                  <ProbabilityBar probability={data.winProbability.data.pWin} />
                  {/*
                    ⚠ THE CONFIDENCE AND THE MODEL'S OWN SENTENCE STAY ATTACHED TO
                    THE NUMBER. A bare percentage reads as a measurement; this one
                    is a Gaussian over projected margins, and the detail line is
                    what stops it being mistaken for a count of simulated seasons.
                  */}
                  {/*
                    Folded (2026-11-13 guide): the model's own sentence — "17 yet to start · … · 250.7
                    projected points outstanding · LOW confidence" — stays attached to the number, one
                    tap away, rather than as four lines of counts under it.
                  */}
                  <details className="af-mu-centre-why af-mug-sure">
                    <summary>{g.howSure}</summary>
                    {matchupReasonText(data.winProbability.data.detail, language)} ·{' '}
                    {matchupConfidenceText(data.winProbability.data.confidence, language)}
                  </details>
                </>
              ) : (
                <>
                  {/*
                    No percentage, on purpose. The reason is shown in its place so
                    the gap reads as a known absence rather than a value still
                    loading.
                  */}
                  <div className="af-mu-centre-dash af-num" aria-hidden>
                    —
                  </div>
                  <p className="af-mu-centre-why">{matchupReasonText(data.winProbability.reason, language)}</p>
                </>
              )}

              {/*
                ⚠ THE CHIP SAYS WHICH OF THE TWO IT IS MEASURING. "Ahead by 62.9"
                over an unplayed week is a projection, and a manager who reads it
                as a live lead has been told something false by a screen that
                knew better.
              */}
              {/*
                During the week "Behind by 13.0" is the headline's, and the tag that repeated it here is gone
                (2026-11-14). On a finished week it stays: it is the result, and the redraft scoreboard
                hides everything else in this column then (af-core-redraft-matchup.css).
              */}
              {weekState === 'final' ? (
                <>
                {compared == null ? (
                  <div className="af-mu-margin af-num" data-leader="unknown">
                    {copy('No margin yet')}
                  </div>
                ) : leader ? (
                  <div className="af-mu-margin af-num" data-leader={leader}>
                    {scored
                      ? leader === 'you'
                        ? copy('You lead by ')
                        : copy('Behind by ')
                      : leader === 'you'
                        ? copy('Projected ahead by ')
                        : copy('Projected behind by ')}
                    {Math.abs(compared.you - compared.opponent).toFixed(1)}
                  </div>
                ) : (
                  <div className="af-mu-margin af-num" data-leader="tied">
                    {copy(scored ? 'Level' : 'Projected level')}
                  </div>
                )}
                </>
              ) : null}
            </div>

            <TeamCard
              team={data.teams.data.opponent}
              points={scored?.opponent ?? null}
              projected={projected?.opponent ?? null}
              afProjected={afTotals?.opponent ?? null}
              leftToPlay={theirLeft}
              liveNow={liveFor(bySide?.opponent)}
              scoreProjected={weekState === 'live' ? projected?.opponent ?? null : null}
              align="right"
            />

            {/*
              ⚠ THE UNSCORED-WEEK SENTENCE SURVIVES, IT JUST NO LONGER REPLACES
              THE BANNER. It is the reason the two numbers above it are
              projections, so it belongs UNDER them, inside the same frame —
              not in place of both crests.
            */}
            {data.sides.available ? null : (
              <p className="af-mu-basis">{matchupReasonText(data.sides.reason, language)}</p>
            )}
          </>
        ) : (
          <p className="af-mu-unavailable af-mu-unavailable--block">{matchupReasonText(data.teams.reason, language)}</p>
        )}
        {/* An odd-team league's extra game, in place of the bye (lib/redraft/oddTeamExtraMatchupRules.ts). */}
        {data.extraMatchup ? (
          <p className="af-mu-basis" data-testid="matchup-extra-matchup">{data.extraMatchup.line}</p>
        ) : null}
        {/* A league that plays several games a week: every one of them, the open one marked. */}
        {data.weekGames && data.weekGames.length > 1 ? (
          <nav aria-label={copy('This week\'s games')} data-testid="matchup-week-games" style={{ marginTop: 12 }}>
            <h3 className="af-label">{copy('This week\'s games')} ({data.weekGames.length})</h3>
            <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 6 }}>
              {data.weekGames.map((g) => (
                <li key={g.game}>
                  <Link
                    href={`/core/matchup?league=${encodeURIComponent(data.league.id)}${data.week.available ? `&week=${data.week.data.week}` : ''}&game=${g.game}`}
                    prefetch={false}
                    aria-current={g.selected ? 'true' : undefined}
                    data-testid={`matchup-week-game-${g.game}`}
                    style={{
                      display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                      minHeight: 44, padding: '8px 12px', borderRadius: 10, textDecoration: 'none', color: 'inherit',
                      border: g.selected ? '1px solid currentColor' : '1px solid rgba(127,127,127,0.35)',
                      fontWeight: g.selected ? 700 : 400,
                    }}
                  >
                    <span>{copy('Game')} {g.game} · {copy('vs')} {g.opponentName ?? copy('Opponent not identified')}</span>
                    <span>
                      {g.result == null
                        ? copy('Not scored yet')
                        : `${g.yourPoints.toFixed(2)} – ${g.opponentPoints.toFixed(2)} · ${copy(
                            /* A result only once the week is final. Production 2026-11-21: "0.00 – 25.40 · Loss"
                               on a Saturday, under a headline that read "Behind by 25.4 so far". */
                            weekState === 'final'
                              ? (g.result === 'win' ? 'Win' : g.result === 'loss' ? 'Loss' : 'Tie')
                              : (g.result === 'win' ? 'Ahead' : g.result === 'loss' ? 'Behind' : 'Level'),
                          )}`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </section>

      {/* ── What the week turns on: three cards, each only when the data answers it ── */}
      <InsightCards data={data} weekState={weekState} scored={scored} />

      {/* ── Per-player scoring ──────────────────────────────────────── */}
      <section className="af-frame af-mu-section">
        <header className="af-mu-section-head">
          <h2 className="af-label">{copy('Head to head, slot by slot')}</h2>
          {/* Only over a board: an unavailable lineup renders its reason instead, with nothing to read. */}
          {data.lineups.available ? <BoardTip live={data.playerScoring.available} /> : null}
        </header>
        {data.lineups.available && data.lineups.data.some(row => row.you?.defenseRank || row.opponent?.defenseRank) ? (
          <p className="af-mu-key">{details.defenseKey}</p>
        ) : null}
        <LineupBoard data={data} />
        <ReserveRows reserves={data.reserves} sport={data.league.sport}
          you={data.teams.available ? data.teams.data.you.teamName : null}
          opponent={data.teams.available ? data.teams.data.opponent.teamName : null} />
      </section>

      </>
      )}
      {inHeadToHead ? <SeriesHistory headToHead={data.headToHead} title={g.historyTitle}
        opponent={data.teams.available ? data.teams.data.opponent.teamName : details.opponent}
        season={data.week.available ? data.week.data.season : undefined} /> : null}
      <MoreDetail className="af-mu-more" testId="matchup-more" note={md.note}>
        {/* Your starters' scoring environment, from the stored odds. Self-contained: nothing off-NFL or once final. */}
        <MatchupMarketPanel data={data} />
      </MoreDetail>
    </div>
    </PlayerCardLeagueScope>
  )
}

export default Matchup
