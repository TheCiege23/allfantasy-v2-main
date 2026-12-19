'use client'

import { LeagueProgress } from '@/components/core-app/LeagueProgress'
import { TopicTip } from '@/components/core-app/TopicTip'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LiveMatchupStrip, stripLead, useLiveMatchupStrip } from '@/components/core-app/screens/LiveMatchupStrip'
import { LiveLeaguesGlance } from '@/components/core-app/screens/LiveLeaguesGlance'
import { LiveNowStrip } from '@/components/core-app/screens/LiveNowStrip'
import { liveGameAnchor, liveSlateStrip } from '@/lib/live/liveSlateStrip'
import { buildLeaguesAtAGlance, type LeagueRef } from '@/lib/live/leaguesAtAGlance'
import type { RailMatchup } from '@/lib/core-app/railMatchups'
import { gameStage, groupByStage } from '@/lib/live/gameStage'
import type { MatchupStrip } from '@/lib/live/matchupStrip'
import type { LiveLeagueGames as LiveLeagueGamesData } from '@/lib/core-app/liveLeagueScoreboard'
import { LiveLeagueGames } from '@/components/core-app/screens/LiveLeagueGames'
import LocalDateTime from '@/components/core-app/LocalDateTime'
import { liveWorkspace, playBelongsToGame } from '@/lib/live/liveWorkspace'
import MiniPlayerImg from '@/components/MiniPlayerImg'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { gameDetailHref } from '@/lib/live/gameDetailLink'
import type { LiveGameCard, LivePageData } from '@/lib/live/liveScoresPage'
import { matchesLiveGameQuery } from '@/lib/live/liveGameSearch'
import { playAgeLabel, starterStageDetail } from '@/lib/live/liveImpact'
import { GameHighlight } from '@/components/live/GameHighlight'
import CfpBowlCrest from '@/components/brackets/playoffs/CfpBowlCrest'
import { collegeRivalry, RIVALRY_NAMES } from '@/lib/college/rivalryCrests'
import {
  formatLeagueProjection,
  formatStarterPoints,
  formatStarterProjection,
  groupStartersByPlayer,
  type StarterGroup,
} from '@/lib/live/liveTieInGroups'
import { buildLockAlerts, type LiveLockAlert } from '@/lib/live/lockAlerts'
import { connectionDetail, connectionLabel, resolveConnectionState } from '@/lib/live/connectionState'
import { useOnlineStatus } from '@/lib/live/useOnlineStatus'
import { LOW_DATA_POLL_MULTIPLIER } from '@/lib/live/lowDataMode'
import { activeFlashes, diffScores, mergeFlashes } from '@/lib/live/scoreChanges'
import { applyStableOrder, orderOf } from '@/lib/live/stableOrder'
import {
  LowDataProvider,
  LowDataToggle,
  useLowData,
  useLowDataController,
} from '@/components/live/LowDataProvider'
import {
  basketballPeriodLabel,
  isBasketballSport,
  type BaseballPlayer,
  type TeamShooting,
} from '@/lib/live/espnGamePresentation'
import '@/components/core-app/af-live.css'
import './dynasty-live.css'
import { LiveGuideChips, LiveGuideEyebrow, liveGuideTitle } from '@/components/core-app/live/LiveGuideHead'
import { liveChips, liveMoment, orderSportTabs, PLAYS_SHOWN } from '@/lib/live/liveGuide'
import { liveGuideMessages } from '@/lib/core-app/messages/liveGuide'
import { useMessages } from '@/components/i18n/useMessages'
// Redraft batch B3: broadcast score bugs, scoped to the /core shell's data-format="redraft".
import '@/components/core-app/af-core-redraft-matchup.css'
// Redraft: the "now" strip, the games strip and the matchup scoreboard card (design board LiveScores).
import '@/components/core-app/af-core-redraft-live.css'
import { liveGameBug } from '@/lib/core-app/redraftCoreScoreBug'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import {
  countSuffix,
  finalCount,
  highlightTitle,
  kicksOffIn,
  leagueCount as leagueCountCopy,
  lineupDecisionsClosing,
  liveScoresCopy as lsc,
  lockExposure,
  missingScores,
  noScoreboardMatch,
  noneOnField,
  playAgeCopy,
  pointsIn,
  projectionCopy,
  projectionTitle,
  runnersOn,
  showAllStarters,
  slateCountAria,
  starterCount,
  starterStageDetailCopy,
  startersPlayingNow,
  teamBall,
  teamLeaders,
  timeoutsLeft,
  top25EmptyBody,
  top25HiddenNote,
  topPrefix,
  updatedAgo,
  weekLabel as weekLabelCopy,
  yourStartersHead,
} from '@/lib/core-app/liveScoresCopy'

/**
 * Screen 38a·2 — Live Scores, inside the AF Core shell.
 *
 * ⚠ THIS IS A SECOND SKIN ON ONE DATA LAYER, NOT A SECOND LIVE PAGE. Everything
 * here comes from `getLivePageData` and refreshes from the same
 * `/api/dashboard/live-scores?view=live` endpoint the public `/live` page polls.
 * That page stays as it is — it renders signed-out, because scores are public
 * information and it is the surface that gets indexed. This one is the
 * signed-in, in-shell view with the league you are holding marked in it.
 *
 * Three rules the data layer imposes on this screen, not the other way round:
 *
 *   1. Win probability is `{ home, away, isEstimate: true }` and `isEstimate` is
 *      a literal `true` in the type specifically "so a consumer can never render
 *      this unlabelled by accident". So it renders labelled. Always.
 *   2. "Could not load" and "nothing is on" are different claims. On a live
 *      scoring page, an outage drawn as an empty slate tells someone their
 *      players are not playing, which is the worst lie this screen could tell.
 *   3. The freshness clock is client-only and ticks. The server cannot know how
 *      stale a payload will be by the time the browser paints it, and seeding
 *      the age on the server fails hydration outright.
 */

/** 20s while something is in progress, 2 minutes otherwise — the same cadence
 *  the server-side engine uses. Polling every 20s on a Tuesday burns requests
 *  re-fetching a slate that cannot change. */
const LIVE_POLL_MS = 20_000
const IDLE_POLL_MS = 120_000
/** Scores on screen older than this when the page opens are re-read at once (see the mount effect). */
const STALE_ON_OPEN_MS = 15_000
/** Starters listed under a slate card before "Show all" — see `MyStarters`. */
const STARTERS_SHOWN = 3

/**
 * Play-feed labels and tone.
 *
 * Kept local rather than imported from `dash-v2/LivePlays`: that component
 * renders a raw `LiveEvent` under the `af-d2-*` stylesheet, which this screen
 * does not load. Sharing it would mean pulling another screen's CSS onto this
 * one for two small maps.
 */
const PLAY_TYPE_LABEL: Record<string, string> = {
  TOUCHDOWN: 'TD',
  BIG_PLAY: 'BIG PLAY',
  TURNOVER: 'TURNOVER',
  FIELD_GOAL: 'FG',
  DEFENSIVE_SCORE: 'DEF TD',
  SPECIAL_TEAMS_SCORE: 'ST TD',
  TWO_POINT_CONVERSION: '2PT',
}

/** A score is good, a turnover costs someone, a big gain is merely notable. */
function playTone(type: string): 'good' | 'bad' | 'warn' {
  if (type === 'TURNOVER') return 'bad'
  if (type === 'BIG_PLAY') return 'warn'
  return 'good'
}

export type LiveScoresProps = {
  dynasty?: boolean
  native?: boolean
  data: LivePageData
  /** The league held in the rail, so its tie-ins can be marked. Null on the
   *  cross-league entry, which is the normal case for this screen. */
  selectedLeagueId?: string | null
  /** Your matchup in the held league, resolved on the server. Null when no league is held. */
  matchupStrip?: MatchupStrip | null
  /**
   * This week's matchup in every league — the shell rail's `getRailMatchups` read, handed down rather
   * than re-queried — plus the leagues to name. Drives the "your matchups" strip on the cross-league
   * view and the standing in an elimination league. Null when the rail read failed: the strip then
   * says nothing rather than claiming a quiet week.
   */
  leagueWeek?: { byLeague: Record<string, RailMatchup> | null; leagues: LeagueRef[] } | null
  /** The held league's OTHER games this week (your own is the strip above). Null: not read, or no league held. */
  leagueGames?: (LiveLeagueGamesData & { weekFinal: boolean }) | null
  /**
   * The next stated kickoff for the sport the page opened on (lib/core-app/seasonPhase.ts, cached), so
   * "Nothing of yours is playing right now" can say when something will be. Today's slate cannot answer
   * that on a Thursday night: Sunday is not in it. Ignored when the reader switches to another sport.
   */
  sportNextKickoff?: { sport: string; at: string } | null
}

export function scopeLiveGamesToLeague(
  games: LiveGameCard[],
  selectedLeagueId: string | null,
): LiveGameCard[] {
  if (!selectedLeagueId) return games
  return games
    .filter((game) => game.tieIns.some((tieIn) => tieIn.leagueId === selectedLeagueId))
    .map((game) => ({
      ...game,
      tieIns: game.tieIns.filter((tieIn) => tieIn.leagueId === selectedLeagueId),
      leaguesAffected: 1,
    }))
}

/* 2026-11-20: what the page's "More detail" fold holds, named in a few words (MoreDetail `note`). */
const liveMoreDetailMessages = defineMessages({
  en: { note: 'Contributions by league · where scores come from' },
  es: { note: 'Aportes por liga · de dónde vienen los marcadores' },
})

export function LiveScores({ dynasty = false, native = false, data: initial, selectedLeagueId = null, matchupStrip = null, leagueWeek = null, leagueGames = null, sportNextKickoff = null }: LiveScoresProps) {
  const guide = useMessages(liveGuideMessages)
  const moreDetailCopy = useMessages(liveMoreDetailMessages)
  const [playsOpen, setPlaysOpen] = useState(false)
  const { language } = useOptionalLanguage()
  const [data, setData] = useState<LivePageData>(initial)
  const [scope, setScope] = useState<'my' | 'all'>(initial.scope)
  const [sport, setSport] = useState(initial.sport)
  const [now, setNow] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  /*
   * ⚠ A FAILED POLL WAS SWALLOWED ENTIRELY BEFORE THIS. Leaving the last good
   * data on screen was right; saying nothing about it was not, because a browser
   * that had lost the network kept displaying "Live" over numbers that had
   * stopped moving.
   */
  const [consecutiveFailures, setConsecutiveFailures] = useState(0)
  /*
   * ⚠ THE PREVIOUS PAYLOAD'S SCORES, HELD IN A REF. A ref rather than state
   * because nothing renders from it directly -- it exists only to be compared
   * against -- and putting it in state would re-run `load` on every poll and
   * restart the polling effect that depends on it.
   */
  const prevScoresRef = useRef<{ gameId: string; home: { score: number | null }; away: { score: number | null } }[] | null>(null)
  const [flashes, setFlashes] = useState<Map<string, number>>(() => new Map())
  /*
   * ⚠ THE ORDER THE READER IS CURRENTLY LOOKING AT. Reset when the VIEW
   * changes -- a new sport or scope is a new question and deserves the server's
   * fresh answer -- but never merely because the clock advanced.
   */
  const orderRef = useRef<string[] | null>(null)
  const online = useOnlineStatus()
  const { decision: lowData, setOverride: setLowData } = useLowDataController()
  /*
   * ⚠ THIS COMPONENT RENDERS THE PROVIDER, SO IT IS ABOVE ITS OWN CONTEXT AND
   * `useLowData()` here would read the default, not the decision. Every DESCENDANT
   * reads the context; only this one aliases the controller's own answer.
   */
  const lowDataOn = lowData.lowData
  const [query, setQuery] = useState('')
  // Guards against a slow response for an old sport landing after a new one.
  const seqRef = useRef(0)
  /*
   * The validator for the payload currently on screen, so an unchanged slate comes
   * back as a bodiless 304 rather than the whole scoreboard again.
   *
   * ⚠  A REF, NOT STATE, DELIBERATELY. Storing it in state would re-run the
   * `load` callback's identity on every poll and restart the polling effect that
   * depends on it -- a self-retriggering refresh loop, to cache a value no render
   * reads.
   */
  const etagRef = useRef<string | null>(null)
  useEffect(() => {
    seqRef.current++
    etagRef.current = null
    setData(initial); setSport(initial.sport); setScope(initial.scope)
    setRefreshing(false)
  }, [initial])

  const load = useCallback(async (nextSport: string, nextScope: 'my' | 'all') => {
    const seq = ++seqRef.current
    setRefreshing(true)
    try {
      // "Show all games" on a college tab is the page's own query (`?t25=off`); every refresh keeps it.
      const t25 = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('t25') === 'off' ? '&t25=off' : ''
      const res = await fetch(
        `/api/dashboard/live-scores?view=live&sport=${encodeURIComponent(nextSport)}&scope=${nextScope}${t25}`,
        {
          cache: 'no-store',
          signal: AbortSignal.timeout(15_000),
          headers: etagRef.current ? { 'If-None-Match': etagRef.current } : undefined,
        },
      )
      if (seq !== seqRef.current) return
      /*
       * ⚠  NOTHING CHANGED, SO NOTHING IS TOUCHED -- INCLUDING THE AGE LABEL.
       * A 304 means the payload is identical down to its `fetchedAt`, so the feed
       * was not re-read and "updated Ns ago" SHOULD keep climbing. Calling
       * `setNow` here would reset that clock and claim a freshness we did not get.
       *
       * Checked before `res.ok`, which is false for 304 -- without this branch a
       * 304 would fall into the failure path and be indistinguishable from an
       * outage.
       */
      if (seq !== seqRef.current) return
      if (res.status === 304) {
        // ⚠ A 304 IS A LANDING, NOT A MISS -- the server answered, it just had
        // nothing new. Counting it as a failure would show "Reconnecting" on the
        // quietest and healthiest slate of the week.
        setConsecutiveFailures(0)
        return
      }
      if (!res.ok) {
        setConsecutiveFailures((n) => n + 1)
        return
      }
      const json = (await res.json()) as LivePageData
      // A stale response must never overwrite a newer one.
      if (seq !== seqRef.current) return
      /*
       * ⚠ RECORDED ONLY ONCE THE DATA IS ACTUALLY APPLIED, AND AFTER THE
       * STALENESS GUARD FOR THAT REASON. Stamping the validator before this check
       * lets a slow response for an older view record a tag for a payload that
       * never reached the screen -- after which the server answers 304 ("you
       * already have this") about data the reader has never seen, and the slate
       * freezes with nothing to show why. The tag and the data on screen have to
       * move together or not at all.
       */
      const tag = res.headers.get('ETag')
      etagRef.current = tag
      /*
       * ⚠ DIFFED BEFORE `setData`, AGAINST THE PAYLOAD THAT WAS ON SCREEN. The
       * comparison has to happen here rather than in a render effect: by the time
       * React re-renders, the old scores are gone and there is nothing left to
       * compare against.
       */
      const at = Date.now()
      const changes = diffScores(prevScoresRef.current, json.games)
      prevScoresRef.current = json.games.map((g) => ({
        gameId: g.gameId,
        home: { score: g.home.score },
        away: { score: g.away.score },
      }))
      if (changes.length > 0) setFlashes((current) => mergeFlashes(current, changes, at))

      setData(json)
      setNow(at)
      setConsecutiveFailures(0)
    } catch {
      if (seq !== seqRef.current) return
      /*
       * A failed poll leaves the last good data on screen and the age label
       * keeps climbing. That is the honest signal — the numbers are getting
       * older and you can see it — where a silent retry would let them rot
       * behind a "just now". The badge now names it as well as showing it.
       */
      if (seq === seqRef.current) setConsecutiveFailures((n) => n + 1)
    } finally {
      if (seq === seqRef.current) setRefreshing(false)
    }
  }, [])

  /*
   * 🛑 "ALL GAMES" HAS TO BEAT THE LEAGUE FILTER, OR IT IS NOT ALL GAMES.
   * `selectedLeagueId` used to narrow this list unconditionally, while the
   * My/All control rendered only when NO league was selected — and the nav's
   * own href always carries `?league=`. So every route into this screen arrived
   * league-scoped with the one control that could widen it hidden, and the only
   * way to see real fixtures was to hand-edit the URL.
   *
   * Reported from a phone as "the live scores tab doesn't show the live sports,
   * only my team". It was not a data problem: the games were fetched and then
   * filtered away on the client.
   */
  const leagueFilterId = scope === 'all' ? null : selectedLeagueId
  const scopedGames = useMemo(
    () => scopeLiveGamesToLeague(data.games, leagueFilterId),
    [data.games, leagueFilterId],
  )
  const workspace = useMemo(() => liveWorkspace(data.games, data.impact.plays, leagueFilterId), [data.games, data.impact.plays, leagueFilterId])
  const impact = workspace.impact
  const anyLive = scopedGames.some((g) => g.isLive)
  /*
   * ⚠ THE CADENCE IS THE LARGEST SAVING HERE AND THE ONLY ONE THAT COMPOUNDS.
   * Images are paid once per player; the poll is paid every 20 seconds for as
   * long as the tab is open. `resolveConnectionState` derives its staleness bar
   * from this same number, so a slower cadence widens that bar rather than
   * reporting the feed as delayed for doing exactly what it was told.
   */
  const pollIntervalMs =
    (anyLive ? LIVE_POLL_MS : IDLE_POLL_MS) * (lowData.lowData ? LOW_DATA_POLL_MULTIPLIER : 1)
  /*
   * ⚠ THE SLATE HOLDS ITS ORDER WHILE YOU READ IT. The server's tiebreaker is
   * closeness, closeness comes from win probability, and win probability reads the
   * game CLOCK -- so two evenly matched games swap places every poll while nobody
   * scores, and the card under your thumb moves for a reason you cannot perceive.
   * `applyStableOrder` re-applies the order you are already looking at; the reset
   * below drops it when the view genuinely changes.
   */
  const orderedGames = useMemo(
    () => groupByStage(applyStableOrder(orderRef.current, scopedGames, (g) => g.gameId)),
    [scopedGames],
  )

  /*
   * "Live now" (the games strip's filter, redraft design board): a client-side narrowing of the slate
   * already held, on `gameStage`'s rule. It never changes what is loaded or polled.
   */
  const [liveOnly, setLiveOnly] = useState(false)
  const slateStrip = useMemo(() => liveSlateStrip(orderedGames), [orderedGames])
  const visibleGames = useMemo(
    () => orderedGames.filter((game) => matchesLiveGameQuery(game, query) && (!liveOnly || gameStage(game) === 'live')),
    [orderedGames, query, liveOnly],
  )
  /*
   * The college Top 25 filter emptied this slate, so EmptySlate says so and carries its own "Show all
   * games". The note above the slate stands down then, rather than offering the same link twice
   * (seen live 2026-10-08). The same conditions EmptySlate uses to pick its Top 25 branch.
   */
  const top25Hidden = data.top25 && !data.top25.showingAll ? data.top25.hidden : 0
  const top25Empty =
    visibleGames.length === 0 &&
    !query.trim() &&
    !data.loadFailed &&
    top25Hidden > 0 &&
    (scope === 'all' || !data.rosterFailed)

  /*
   * ⚠ REMEMBERED IN AN EFFECT, NOT DURING RENDER. Writing a ref while rendering
   * makes the memo above read the order it just produced, which pins the FIRST
   * render's order forever and would keep a finished game in place all afternoon.
   */
  useEffect(() => {
    orderRef.current = orderOf(orderedGames, (g) => g.gameId)
  }, [orderedGames])

  /*
   * ⚠ A NEW SPORT OR SCOPE IS A NEW QUESTION. Dropping the remembered order
   * here is what stops "hold it still" from meaning "hold it stale": the server's
   * ranking is right for deciding what you see when you ARRIVE at a view, and
   * wrong only as a thing to re-apply underneath you.
   */
  useEffect(() => {
    orderRef.current = null
  }, [sport, scope, selectedLeagueId])

  /* Highlights expire on the clock that is already ticking for the age label. */
  const litGames = useMemo(() => (now == null ? new Set<string>() : activeFlashes(flashes, now)), [flashes, now])

  /*
   * ⚠ BUILT FROM `scopedGames`, NOT `visibleGames`, AND NOT FROM
   * `data.lockAlerts`. Two separate reasons, both about not hiding a warning:
   *
   * - not `visibleGames`, because that applies the search box. Typing "mahomes"
   *   must not suppress the notice that a different game locks in four minutes.
   * - not `data.lockAlerts`, because when the rail scopes this screen to one
   *   league the server's cross-league list would warn about leagues this screen
   *   is not showing. `scopedGames` already has its tie-ins narrowed to that
   *   league, so recomputing here keeps the banner and the slate telling the same
   *   story. `buildLockAlerts` is pure and lives outside the server-only loader
   *   precisely so this is possible.
   *
   * Recomputed as `now` ticks, which is what lets an alert expire on screen.
   */
  const lockAlerts = useMemo(
    () => (now == null ? [] : buildLockAlerts(scopedGames, now)),
    [scopedGames, now],
  )

  useEffect(() => {
    const refresh = () => { if (!document.hidden && navigator.onLine !== false) void load(sport, scope) }
    const id = window.setInterval(refresh, pollIntervalMs)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('online', refresh) }
    /*
     * ⚠ `pollIntervalMs` REPLACES `anyLive` IN THE DEPS, AND IT HAS TO. It is
     * derived from `anyLive`, so nothing is lost -- but it also moves when
     * low-data mode is toggled, and depending on `anyLive` alone would leave the
     * old interval armed. The reader would turn the mode on and keep polling
     * every 20 seconds, which is the one thing they asked not to happen.
     */
  }, [load, sport, scope, pollIntervalMs])

  /*
   * ⚠ A STALE SCREEN POLLS ON OPEN, NOT A FULL INTERVAL LATER (2026-11-14). A tab revisited within
   * 30s now comes from the client router cache (`staleTimes.dynamic` in next.config.js), so the
   * scores it opens with can be up to 30s old — and the interval above would leave them there for
   * another 20s. If what is on screen is older than STALE_ON_OPEN_MS, read once now. Mount only.
   */
  useEffect(() => {
    const at = data.fetchedAt == null ? NaN : new Date(data.fetchedAt).getTime()
    if (!Number.isFinite(at) || Date.now() - at > STALE_ON_OPEN_MS) {
      if (!document.hidden && navigator.onLine !== false) void load(sport, scope)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, [])

  useEffect(() => {
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const pickSport = (next: string) => {
    setSport(next)
    setLiveOnly(false)
    syncViewToUrl(next, scope)
    void load(next, scope)
  }
  const pickScope = (next: 'my' | 'all') => {
    setScope(next)
    syncViewToUrl(sport, next)
    void load(sport, next)
  }

  const ageSeconds = useMemo(() => {
    /*
     * ⚠ NULL IS CHECKED BEFORE `new Date`, NOT AFTER. `new Date(null)` is the
     * epoch, not an invalid date, so it parses cleanly and would render an age
     * measured in decades. The loader now returns null when it cannot date the
     * feed — see `LivePageData.fetchedAt` — and this is what turns that into no
     * claim rather than an absurd one.
     */
    if (data.fetchedAt == null) return null
    const at = new Date(data.fetchedAt).getTime()
    // No age before mount, and none for an unparseable timestamp. Both render
    // without a freshness claim rather than with a wrong one.
    if (now == null || Number.isNaN(at)) return null
    return Math.max(0, Math.round((now - at) / 1000))
  }, [data.fetchedAt, now])

  /*
   * ⚠ RESOLVED ONCE SO THE BADGE AND THE NOTICE CANNOT DISAGREE. Deriving
   * "are we connected" separately in two places is two chances to drift, and the
   * visible failure would be a badge reading Reconnecting above a page with no
   * notice, or the reverse.
   */
  const connection = resolveConnectionState({
    online,
    consecutiveFailures,
    anyLive,
    ageSeconds,
    pollIntervalMs,
  })

  const activeSportLabel =
    data.counts.find((c) => c.sport === data.sport)?.label ?? data.sport
  /* Inside a league, its sport alone; across leagues (or on "All games") every sport, games first. */
  const sportTabs = useMemo(() => {
    const ordered = orderSportTabs(data.counts)
    if (!leagueFilterId) return ordered
    const own = ordered.filter((c) => c.sport === data.sport)
    return own.length > 0 ? own : ordered
  }, [data.counts, data.sport, leagueFilterId])

  const heldWeek = selectedLeagueId ? (leagueWeek?.byLeague?.[selectedLeagueId] ?? null) : null
  /*
   * ⚠ ONE READ OF YOUR MATCHUP FOR THE HEADLINE AND THE STRIP (2026-11-15). The headline now says the
   * score, so it polls with the strip rather than beside it — two polls could put 29.0 in the h1 and
   * 31.4 a line below it.
   */
  const [refreshLeague, setRefreshLeague] = useState(0)
  const heldStrip = useLiveMatchupStrip({
    dynasty,
    refresh: refreshLeague,
    initial: matchupStrip,
    leagueId: selectedLeagueId ?? '',
    pollMs: pollIntervalMs,
    standing: heldWeek?.unpaired ? heldWeek.standing : null,
    eliminated: heldWeek?.eliminated === true,
    enabled: selectedLeagueId != null,
  })
  const board = heldStrip.leagueGames === undefined ? leagueGames : heldStrip.leagueGames
  const scoredStrip = selectedLeagueId && heldStrip.strip?.kind === 'scored' ? heldStrip.strip : null
  /* Only this tab's sport: an NBA league has nothing to say about the NFL slate under it. */
  const glance = useMemo(
    () => (selectedLeagueId ? null : buildLeaguesAtAGlance(leagueWeek?.byLeague, leagueWeek?.leagues ?? [], data.sport)),
    [selectedLeagueId, leagueWeek, data.sport],
  )

  /*
   * The headline's moment. "Now" is the payload's own fetch time, not the ticking client clock, so the
   * server render and the first client render agree (a chip that flips between "Next kickoff" and
   * "Done today" during hydration would be a mismatch).
   */
  const sportNextAt = sportNextKickoff && sportNextKickoff.sport === data.sport ? sportNextKickoff.at : null
  const fetchedMs = data.fetchedAt ? Date.parse(data.fetchedAt) : NaN
  const moment = liveMoment({
    rosterFailed: data.rosterFailed,
    hasRosterData: data.hasRosterData,
    impact,
    sportNextAt,
    nowMs: Number.isFinite(fetchedMs) ? fetchedMs : 0,
  })
  const chips = liveChips(moment, glance)
  /*
   * The headline answer (2026-11-15). With a league held and its matchup scored, the page leads with the
   * score and how many of your starters are on the field: "You trail 29.0–41.7 · 3 starters playing now".
   * A roster failure or an empty roster keeps its own sentence — the score is not the news then.
   */
  const scoreInHeadline = scoredStrip != null && (moment.kind === 'live' || moment.kind === 'between')
  const headline =
    scoreInHeadline && scoredStrip
      ? guide.headScore(
          stripLead(scoredStrip),
          scoredStrip.isFinal,
          scoredStrip.you.points.toFixed(1),
          scoredStrip.opponent.points.toFixed(1),
          moment.kind === 'live' ? moment.playing : 0,
        )
      : liveGuideTitle(moment, guide)

  /*
   * Newest play per game, for the in-card panel.
   *
   * ⚠ FIRST WINS, BECAUSE THE FEED IS NEWEST-FIRST. `impact.plays` documents
   * itself as "the recent play feed for this slate, NEWEST FIRST", so the first
   * entry seen for a gameId is the latest one and later entries are older —
   * `has()` before `set()` keeps it rather than letting the oldest overwrite.
   * Reversing this silently shows a stale play beside a live score, which is
   * indistinguishable from a stuck feed.
   *
   * Memoised on `data.impact.plays` alone: it is rebuilt on every 20s poll and
   * the slate can hold a dozen cards, so re-deriving it per card per render is
   * the kind of quiet cost this screen's `contain: layout` note is about.
   *
   * ⚠ KEYED ON `slateGameId`, NEVER `gameId`. A play's `gameId` is the Rolling
   * Insights id; a card's is ESPN's. Keyed on `gameId` this map could never be
   * looked up by any ESPN card, so the fallback never rendered. `slateGameId` is
   * the card's own id, placed by team on the server (`attachSlateGames`).
   */
  const latestPlayByGame = useMemo(() => {
    const byGame = new Map<string, LivePageData['impact']['plays'][number]>()
    for (const p of data.impact.plays) {
      for (const game of scopedGames) {
        if (!byGame.has(game.gameId) && playBelongsToGame(p, game)) byGame.set(game.gameId, p)
      }
    }
    return byGame
  }, [data.impact.plays, scopedGames])

  /*
   * 🛑 WITH A LEAGUE HELD, THE SIDE PANEL DESCRIBES THAT LEAGUE TOO. The server
   * builds the panel across every league, so the slate narrowed to one league
   * while "fantasy pts scored live right now", Live plays and Up next still
   * counted the rest — two halves of one screen answering different questions.
   * Rebuilt here from `scopedGames` with the same pure rule the server uses.
   */

  return (
    <LowDataProvider decision={lowData}>
    {/*
      ⚠ `data-low-data` IS THE ANIMATION HALF ONLY. Suppressing an image has to
      happen in JSX -- a `display:none` rule still downloads the file, which saves
      the reader nothing and is the easy way to ship a low-data mode that is not
      one. CSS can only turn off motion, which costs no bytes but does cost battery
      and makes a struggling connection feel worse.
    */}
    <div
      className="af-live"
      data-dynasty-live={dynasty || undefined}
      data-league-scoped={leagueFilterId ? 'true' : undefined}
      data-low-data={lowData.lowData ? 'true' : undefined}
    >
      {/* The lede follows the EFFECTIVE scope, not the URL. Saying "only games
          affecting starters in this league" while showing every fixture is the
          same defect as the hidden toggle, wearing different clothes. */}
      {/*
        2026-11-13: the header says what is happening for YOU and why the page exists, not just what it
        lists. The old lede ("Games affecting your starters across all leagues…") moved to the slate's own
        heading below, which is where it describes something.
      */}
      <section className="af-hg-head af-lg-head" aria-labelledby="af-live-h1">
        <PageHeader
          className="af-live-head"
          eyebrowClassName="af-hg-eyebrow af-lg-eyebrow"
          titleClassName="af-live-title af-hg-title"
          subClassName="af-live-lede af-hg-intro"
          eyebrow={
            <>
              <LiveGuideEyebrow moment={moment} sportLabel={activeSportLabel} leagueScoped={leagueFilterId != null} />{' '}
              {/* What the page is for sits behind the "?" — it was a paragraph under every headline. */}
              <TopicTip topic="livePage" />
            </>
          }
          title={<span id="af-live-h1" data-testid="live-headline">{headline}</span>}
          sub={moment.kind === 'no-roster' ? guide.introNoRoster : null}
        />
        <LiveGuideChips chips={chips} />
      </section>

      <LiveNowStrip
        strip={slateStrip}
        now={now}
        sportLabel={activeSportLabel}
        hasRosterData={data.hasRosterData}
        startersInHeadline={moment.kind === 'live'}
        liveOnly={liveOnly}
        onLiveOnly={setLiveOnly}
      />

      {selectedLeagueId ? (
        <LiveMatchupStrip
          strip={matchupStrip}
          leagueId={selectedLeagueId}
          pollMs={pollIntervalMs}
          standing={heldWeek?.unpaired ? heldWeek.standing : null}
          eliminated={heldWeek?.eliminated === true}
          dynasty={dynasty}
          native={native}
          state={heldStrip}
          scoreInHeadline={scoreInHeadline}
        />
      ) : (
        <LiveLeaguesGlance glance={glance} sportLabel={activeSportLabel} guided />
      )}

      {selectedLeagueId && board ? <LiveLeagueGames leagueId={selectedLeagueId} data={board} dynasty={dynasty} native={native} /> : null}

      {/* ── Control bar ─────────────────────────────────────────────── */}
      <div className="af-live-bar">
        <div className="af-live-bar-top">

          {/*
            ⚠ ALWAYS RENDERED, INCLUDING WITH A LEAGUE SELECTED. It used to be
            `{!selectedLeagueId ? … : null}`, which hid the widening control in
            exactly the state that needed it — see the note on `leagueFilterId`.
          */}
          <div className="af-live-scope" role="group" aria-label={lsc('Which games to show', language)}>
            <button
              type="button"
              className="af-live-scope-btn"
              data-active={scope === 'my'}
              aria-pressed={scope === 'my'}
              onClick={() => pickScope('my')}
            >
              {lsc('My games', language)}
            </button>
            <button
              type="button"
              className="af-live-scope-btn"
              data-active={scope === 'all'}
              aria-pressed={scope === 'all'}
              onClick={() => pickScope('all')}
            >
              {lsc('All games', language)}
            </button>
          </div>

          <label className="af-live-search">
            <span aria-hidden>⌕</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={lsc('Search team, game, or your player', language)}
              aria-label={lsc('Search this live scoreboard by team, game, player, or league', language)}
            />
          </label>

          {/*
            ⚠ `data-state` CARRIES THE TONE, `data-live` STAYS FOR THE PULSE.
            Amber for a fault, red only for a genuinely live slate: red is this
            screen's live-broadcast convention, so painting "Reconnecting" red
            would read as a game kicking off.
          */}
          {/* In the bar only while it is ON (so it can be turned off); off, it waits in the footer note. */}
          {lowData.lowData ? (
            <LowDataToggle
              decision={lowData}
              onChange={setLowData}
              className="af-live-lowdata-toggle"
            />
          ) : null}

          {/* "Idle" is a polling state, not news: the badge appears only when it says something (live, delayed, offline). */}
          {connection === 'idle' ? null : (
          <span
            className="af-live-freshness"
            data-live={connection === 'live'}
            data-state={connection}
            title={connectionDetail(connection) != null ? lsc(connectionDetail(connection)!, language) : undefined}
          >
            {connection === 'live' ? <span className="af-live-pulse" aria-hidden /> : null}
            <span role="status">{lsc(connectionLabel(connection), language)}</span>
            {ageSeconds != null && connection !== 'live' ? <span>{updatedAgo(formatAge(ageSeconds), language)}</span> : null}
            {refreshing ? <span className="af-live-refreshing" aria-hidden> ·</span> : null}
          </span>
          )}
          <button type="button" className="af-btn af-live-refresh" aria-label={lsc(refreshing ? 'Refreshing scores' : 'Refresh scores', language)} disabled={refreshing} onClick={() => { if (dynasty) setRefreshLeague(n => n + 1); void load(sport, scope) }}><span className="af-live-refresh-icon" aria-hidden>↻</span><span className="af-live-refresh-label">{lsc(refreshing ? 'Refreshing…' : 'Refresh scores', language)}</span></button>
        </div>

        {/*
          Every sport is listed, including the ones at zero. A sport that
          disappears when nothing is on reads as "we stopped covering that",
          and the count is the answer to "is anything on?" — hiding it removes
          the answer.
        */}
        {/*
          ⚠ A TABLIST WHOSE TABS CONTROL NOTHING IS A LIE TO A SCREEN READER.
          These shipped as role="tab" with no aria-controls and no tabpanel,
          which announces "tab 3 of 7" and then gives the user nothing to move
          into. They genuinely do swap the slate below, so the slate is the
          panel and the wiring says so.
        */}
        {/*
          ⚠ ONE SPORT INSIDE A LEAGUE (2026-11-15). Scoped to one league the slate is that league's sport, and
          a row of every other sport's count (NBA 9, NHL 5…) answered a question the page was not asking.
          "All games" widens the scope and brings every sport back.
        */}
        <div className="af-live-sports" role="tablist" aria-label={lsc('Sport', language)}>
          {sportTabs.map((c) => (
            <button
              key={c.sport}
              type="button"
              role="tab"
              id={`af-live-tab-${c.sport}`}
              className="af-live-sport"
              data-active={c.sport === sport}
              data-quiet={c.slateCount === 0}
              aria-selected={c.sport === sport}
              aria-controls="af-live-slate"
              /* Only the selected tab is in the tab order; arrow keys are the
                 expected way through a tablist, and seven tab stops for a
                 filter is worse than one. */
              tabIndex={c.sport === sport ? 0 : -1}
              onClick={() => pickSport(c.sport)}
              onKeyDown={(event) => {
                const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
                if (!keys.includes(event.key)) return
                event.preventDefault()
                // Arrow keys move in the order the tabs are DRAWN (sports with games first).
                const tabs = sportTabs
                const index = tabs.findIndex(item => item.sport === c.sport)
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
                pickSport(tabs[next].sport)
                document.getElementById(`af-live-tab-${tabs[next].sport}`)?.focus()
              }}
            >
              {c.label}
              {/* Today's slate for this sport, not games in progress — a live
                  count reads 0 for most of the day and made the badge look broken. */}
              <span
                className="af-live-sport-count af-num"
                aria-label={slateCountAria(c.slateCount, language)}
              >
                {c.slateCount}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Slate + impact ──────────────────────────────────────────── */}
      {/*
        ⚠ PHONE ONLY (≤1080px, the breakpoint where the grid goes single-column). The side panel used to
        be pulled ABOVE every game there with `order: -1` (2026-10-06), so a manager saw their own
        numbers first — at the price of the first game card sitting a whole panel down. Since the
        matchups strip leads the page, only this one summary stays above the games; the rest of the
        panel follows them. The side copy is hidden on phones and this one on desktop, both with
        `display: none`, so a screen reader meets exactly one.
      */}
      {/* The starter count is the headline now; the panel stays only where it explains a failure or an empty roster. */}
      {data.hasRosterData && !data.rosterFailed ? null : (
        <ImpactSummary data={data} impact={impact} leagueScoped={leagueFilterId != null} placement="inline" />
      )}

      <div className="af-live-grid">
        <section
          className="af-live-slate"
          id="af-live-slate"
          role="tabpanel"
          aria-labelledby={`af-live-tab-${data.sport}`}
          /* Focusable so a keyboard user can actually land in the panel their
             tab points at; -1 keeps it out of the sequential tab order. */
          tabIndex={-1}
        >
          {connectionDetail(connection) ? (
            <p className="af-live-connection" role="status">
              {lsc(connectionDetail(connection)!, language)}
            </p>
          ) : null}

          <LockWarning alerts={lockAlerts} now={now} />

          <div className="af-lg-sec-head af-live-slate-head">
            <h2>
              {leagueFilterId ? guide.slateLeague : scope === 'my' ? guide.slateMine : guide.slateAll}{' '}
              <TopicTip topic="liveGameWinEstimate" />
            </h2>
            <p>{leagueFilterId ? guide.slateLeagueSub : scope === 'my' ? guide.slateMineSub : guide.slateAllSub}</p>
          </div>

          {data.top25 && (data.top25.hidden > 0 || data.top25.showingAll) && !top25Empty ? (
            /*
             * The college Top 25 filter says what it did (2026-10-08). A hidden game must be one tap
             * away: the rank book only knows teams it has seen, so early in a season a ranked team can
             * be missing from it.
             */
            <p className="af-live-top25-note">
              {data.top25.showingAll ? (
                <>
                  {lsc('Showing every game.', language)}{' '}
                  <a href={top25Href(data.sport, scope, false, dynasty ? selectedLeagueId : null, native)}>{lsc('Top 25 and your teams only', language)}</a>
                </>
              ) : (
                <>
                  {top25HiddenNote(data.top25.hidden, language)}{' '}
                  <a href={top25Href(data.sport, scope, true, dynasty ? selectedLeagueId : null, native)}>{lsc('Show all games', language)}</a>
                </>
              )}
            </p>
          ) : null}

          {visibleGames.length === 0 ? (
            liveOnly && !query.trim() ? (
              <div className="af-live-empty" data-testid="live-only-empty">
                <p className="af-live-empty-title">{lsc('No games are live right now.', language)}</p>
                <button type="button" className="af-btn af-live-empty-action" onClick={() => setLiveOnly(false)}>
                  {lsc('Show every game', language)}
                </button>
              </div>
            ) : query.trim() ? (
              <div className="af-live-empty">
                <p className="af-live-empty-title">{noScoreboardMatch(query.trim(), language)}</p>
                <p className="af-live-empty-body">
                  {lsc('Try a team name, abbreviation, rostered player, or league name.', language)}
                </p>
              </div>
            ) : (
              <EmptySlate
                scope={scope}
                hasRosterData={data.hasRosterData}
                loadFailed={data.loadFailed}
                rosterFailed={data.rosterFailed}
                top25Hidden={top25Hidden}
                showAllHref={top25Href(data.sport, scope, true, dynasty ? selectedLeagueId : null, native)}
              />
            )
          ) : (
            <>
              {visibleGames
                .filter((game) => gameStage(game) !== 'final')
                .map((game) => (
                  <GameCard
                    key={game.gameId}
                    game={game}
                    scope={scope}
                    selectedLeagueId={selectedLeagueId}
                    lastPlay={latestPlayByGame.get(game.gameId) ?? null}
                    detailHref={gameDetailHref(game, '/core/live', selectedLeagueId)}
                    scoreChanged={litGames.has(game.gameId)}
                    starterLimit={STARTERS_SHOWN}
                    foldDetails
                  />
                ))}
              <FinalGames
                games={visibleGames.filter((game) => gameStage(game) === 'final')}
                scope={scope}
                selectedLeagueId={selectedLeagueId}
                lastPlayByGame={latestPlayByGame}
              />
            </>
          )}
        </section>

        <aside className="af-live-side" data-roster={data.hasRosterData} aria-label={lsc('Your live impact', language)}>

          {data.hasRosterData && !data.rosterFailed ? null : (
            <ImpactSummary data={data} impact={impact} leagueScoped={leagueFilterId != null} placement="side" />
          )}

          {/*
            ⚠ UP NEXT LEADS THE PANEL BETWEEN GAMES (2026-11-13). It sat under the play feed, so on a
            Thursday night the panel was a finished game's plays and never said when your players are on
            again. When today's slate has none of your games left, it falls back to the sport's next
            stated kickoff — labelled as that, not as "yours".
          */}
          {impact.upNext.length > 0 || (moment.kind === 'between' && moment.nextAt) ? (
            <div className="af-live-card" id="af-live-next">
              <h2 className="af-label">{guide.upNextTitle}</h2>
              <ul className="af-live-next">
                {impact.upNext.length > 0
                  ? impact.upNext.map((u, i) => (
                      <li key={`${u.playerName}-${i}`}>
                        <span className="af-live-next-label">
                          {u.playerName} · {u.matchup}
                        </span>
                        <span className="af-live-next-time af-num"><LocalDateTime value={u.startTime} /></span>
                      </li>
                    ))
                  : moment.kind === 'between' && moment.nextAt ? (
                      <li>
                        <span className="af-live-next-label">{guide.nextSportKickoff(activeSportLabel)}</span>
                        <span className="af-live-next-time af-num"><LocalDateTime value={moment.nextAt} /></span>
                      </li>
                    ) : null}
              </ul>
              {moment.kind === 'between' ? (
                <Link className="af-lg-next-link" href="/core/week">
                  {guide.nextPlanLink}
                </Link>
              ) : null}
            </div>
          ) : null}

          {impact.biggestMover ? (
            <div className="af-live-card">
              {/* Renamed from "Biggest mover" (2026-10-11): it is the newest play, never a ranking. */}
              <h2 className="af-label">
                {lsc('Latest for you', language)} <TopicTip topic="biggestMover" />
              </h2>
              <div className="af-live-mover">
                <MiniPlayerImg
                  sleeperId={null}
                  name={impact.biggestMover.playerName}
                  avatarUrl={impact.biggestMover.imageUrl}
                  size={34} suppress={lowDataOn} />
                <div className="af-live-mover-text">
                  <span className="af-live-mover-name">{impact.biggestMover.playerName}</span>
                  <span className="af-live-mover-line">{impact.biggestMover.headline}</span>
                  {playAgeLabel(impact.biggestMover.detectedAt, now) ? (
                    <span className="af-live-mover-age af-num">{playAgeCopy(playAgeLabel(impact.biggestMover.detectedAt, now)!, language)}</span>
                  ) : null}
                  {impact.biggestMover.leagues.length > 0 ? (
                    <span className="af-live-mover-leagues">
                      {impact.biggestMover.leagues.join(' · ')}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {impact.plays.length > 0 ? (
            <div className="af-live-card">
              {/*
                Conditional, not empty-stated, because both cards either side of
                it behave that way — an aside stacked with "nothing yet"
                placeholders is noise on a Tuesday. `impact.plays` is NFL-only by
                construction, so on any other tab this card is simply absent.
              */}
              <h2 className="af-label">{anyLive ? guide.playsLive : guide.playsToday}</h2>
              <ul className="af-live-plays">
                {/* Five, then "Show more": a finished game's whole feed ran a screen and a half. */}
                {(playsOpen ? impact.plays : impact.plays.slice(0, PLAYS_SHOWN)).map((p) => (
                  /* Keyed on the feed's own idempotency key — the same key it
                     dedupes on, so re-polling cannot duplicate a row. */
                  <li key={p.id} className="af-live-play" data-tone={playTone(p.type)}>
                    {/* The Sleeper id is the headshot fallback for the ~85% of players
                        with no image on file; without it every row was a letter. */}
                    <MiniPlayerImg
                      sleeperId={p.sleeperId}
                      name={p.playerName}
                      avatarUrl={p.imageUrl}
                      size={28} suppress={lowDataOn} />
                    <span className="af-live-play-text">
                      <span className="af-live-play-head">
                        <span className="af-live-play-type af-num" data-tone={playTone(p.type)}>
                          {lsc(PLAY_TYPE_LABEL[p.type] ?? p.type, language)}
                        </span>
                        {/*
                          Logo when we resolved one, the abbreviation when we
                          only know the team, nothing when we know neither —
                          the same ladder the headshot uses. `teamLogoUrl` is
                          null unless a team was actually resolved, so this
                          never renders a badge for a guessed abbreviation.
                        */}
                        {!lowDataOn && p.teamLogoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            className="af-live-play-logo"
                            src={p.teamLogoUrl}
                            alt={p.team ?? ''}
                            width={14}
                            height={14}
                            loading="lazy"
                          />
                        ) : p.team ? (
                          <span className="af-live-play-team af-num">{p.team}</span>
                        ) : null}
                      </span>
                      {/*
                        The name, then what he did: "Ashton Jeanty (RB) 34-yard
                        rushing TD". The name is a player-card button; `action`
                        already carries the yardage, the play type and the passer,
                        so `yards` is not printed again beside it.
                      */}
                      <span className="af-live-play-line">
                        <PlayerName
                          sport="NFL"
                          sleeperId={p.sleeperId}
                          name={p.playerName}
                          position={p.position}
                          team={p.team}
                          imageUrl={p.imageUrl}
                          className="af-live-play-name"
                        />
                        {p.position ? <span className="af-live-play-pos"> ({p.position})</span> : null}
                        {p.action ? ` ${p.action}` : null}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {impact.plays.length > PLAYS_SHOWN ? (
                <button type="button" className="af-lg-plays-more" aria-expanded={playsOpen} onClick={() => setPlaysOpen((o) => !o)}>
                  {playsOpen ? guide.playsLess : guide.playsMore(impact.plays.length - PLAYS_SHOWN)}
                </button>
              ) : null}
            </div>
          ) : null}

          {/*
            2026-11-20 — the page's one "More detail" fold (MoreDetail.tsx). The games on now and your
            own panel (up next, latest, plays) stay on screen; the per-league contribution breakdown
            (this was its own fold, same class and open rule), the "why" note under the slate, the
            data-source note and the low-data switch moved in here, unchanged.
          */}
          <MoreDetail
            className="af-live-card af-live-contributions"
            open={!!leagueFilterId}
            note={moreDetailCopy.note}
            testId="live-more"
          >
            <p>{lsc('Actual points from games on this slate. Remaining is a player count, not a projection. Different league scoring totals are not comparable.', language)}</p>
            {workspace.leagues.map(league => <div key={league.id} className="af-live-league-contribution">
              <Link href={`/core/matchup?league=${encodeURIComponent(league.id)}`}>{league.name}</Link><LeagueProgress id={league.id} />
              <dl><div><dt>{lsc('Live', language)}</dt><dd>{league.live.toFixed(1)}</dd></div><div><dt>{lsc('Completed', language)}</dt><dd>{league.completed.toFixed(1)}</dd></div><div><dt>{lsc('Remaining', language)}</dt><dd>{league.remaining}</dd></div></dl>
              {league.missing > 0 && <small>{missingScores(league.missing, language)}</small>}
            </div>)}
            {!workspace.leagues.length && <p>{lsc('No roster contributions available for this view.', language)}</p>}
            {/* Across leagues only: with one league held there is only one league’s scoring to compare. */}
            {visibleGames.length > 0 && !leagueFilterId ? (
              <p className="af-lg-teach">
                <b>{guide.why}</b> {guide.slateTeach}
              </p>
            ) : null}
            <p className="af-live-note">
              {lsc('Scores come from the official feed. AllFantasy only reads your leagues — nothing here changes anything on your platform.', language)}
            </p>
            {lowData.lowData ? null : (
              <p className="af-lg-lowdata">
                <span>{guide.lowDataHint}</span>
                <LowDataToggle decision={lowData} onChange={setLowData} className="af-live-lowdata-toggle" />
              </p>
            )}
          </MoreDetail>
        </aside>
      </div>
    </div>
    </LowDataProvider>
  )
}

/**
 * "Your live impact": your starters playing now, still to play, and done. Rendered twice — in the side
 * panel (desktop) and above the games (phone) — and CSS shows one; see the note where it is placed.
 */
function ImpactSummary({
  data,
  impact,
  leagueScoped,
  placement,
}: {
  data: Pick<LivePageData, 'rosterFailed' | 'hasRosterData'>
  impact: LivePageData['impact']
  leagueScoped: boolean
  placement: 'side' | 'inline'
}) {
  const { language } = useOptionalLanguage()
  return (
    <div className="af-live-impact" data-placement={placement} data-roster={data.hasRosterData || data.rosterFailed}>
      <h2 className="af-label">
        {lsc('Your live impact', language)} <TopicTip topic="liveImpactTotal" />
      </h2>
      {data.rosterFailed ? (
        /*
         * ⚠ THE SAME RULE AS THE BRANCH BELOW, FOR A DIFFERENT REASON.
         * The em dash is right — we have no number we can stand behind —
         * but "claim your team" is the wrong explanation and an actively
         * misleading instruction: the team IS claimed, the read failed.
         * "We could not read it" and "you have not created one" are
         * different facts, exactly as that branch argues about 0.0.
         */
        <>
          <p className="af-live-impact-total" data-missing="true">
            <span className="af-num">—</span>
            <span>{lsc('we could not read your rosters', language)}</span>
          </p>
          <p className="af-live-impact-sub">
            {lsc('This is a problem on our end, not an empty roster. The scores themselves are fine.', language)}
          </p>
        </>
      ) : data.hasRosterData ? (
        <>
          {/*
            ⚠ A COUNT OF YOUR STARTERS, NOT SUMMED POINTS — see `starterStageCounts`. The old
            headline added one player once per league and only counted live games, so it fell
            when a game ended. Points are per league, in "Contributions by league" below.
          */}
          <p className="af-live-impact-total">
            <span className="af-num">{impact.livePlayers}</span>
            <span>{startersPlayingNow(impact.livePlayers, leagueScoped, language)}</span>
          </p>
          <p className="af-live-impact-sub">
            {impact.livePlayers === 0 && !impact.upcomingPlayers && !impact.finishedPlayers
              ? lsc('None of your starters are on this slate.', language)
              : impact.livePlayers === 0
                ? noneOnField(starterStageDetailCopy(impact, starterStageDetail(impact), language), language)
                : starterStageDetailCopy(impact, starterStageDetail(impact), language)}
          </p>
        </>
      ) : (
        /*
         * ⚠ NOT "0.0 PTS". Nobody has claimed a team, so there is no
         * roster to score — which is a different fact from scoring
         * nothing, and the em dash is the house rule for exactly this.
         */
        <>
          <p className="af-live-impact-total" data-missing="true">
            <span className="af-num">—</span>
            <span>{lsc('no roster to score against yet', language)}</span>
          </p>
          <p className="af-live-impact-sub">
            {lsc('Claim your team in one of your leagues and this fills in automatically.', language)}
          </p>
        </>
      )}
    </div>
  )
}

/**
 * One game.
 *
 * ⚠ THE CARD'S STRUCTURE IS FIXED EVEN WHEN ITS DATA IS NOT. Scores, clock and
 * win probability all change under a poll; if a missing top performer collapsed
 * its row, arriving data would shove every card below it down the page while
 * someone was reading. Optional blocks reserve their space, and scores are
 * tabular so a 7→14 does not re-centre the row.
 */
/**
 * Exported because the public `/live` page renders this same card
 * (`components/live/MatchupCard.tsx`) inside an `.af-core` wrapper — one game
 * card for both surfaces, so the two cannot drift apart again.
 */
export function GameCard({
  game,
  scope,
  selectedLeagueId,
  lastPlay,
  detailHref = null,
  scoreChanged = false,
  starterLimit,
  foldDetails = false,
}: {
  game: LiveGameCard
  /** "My games" adds your starters under the game; "All games" is the game alone. */
  scope: 'my' | 'all'
  /** Link to the clicked-game view; null when this game has none (see `gameDetailHref`). */
  detailHref?: string | null
  selectedLeagueId: string | null
  /*
   * The newest play from THIS game, or null. The handoff puts the last play
   * inside the card it belongs to, and that is the one structural thing it gets
   * righter than what shipped: the feed already carries `gameId`, but the plays
   * rendered only in the sidebar, so reading "T. Hill 42-yd TD" and finding
   * which of six cards it happened in was a manual name-match every time.
   *
   * ⚠ NFL-ONLY BY CONSTRUCTION, and that is the data layer's decision, not a
   * gap here. `impact.plays` is fed from the literal cache key `pbp:feed:NFL`
   * and every LiveEventType is an NFL play, so this panel is simply absent on
   * the MLB and NCAAF tabs rather than captioning real plays with wrong games.
   */
  lastPlay: LivePageData['impact']['plays'][number] | null
  /**
   * A score in THIS game moved since the last payload.
   *
   * MARK OPTIONAL AND DEFAULTED OFF SO EVERY OTHER CALLER IS UNCHANGED. `GameCard`
   * is exported and rendered by the clicked-game view too, which has no diff to
   * offer and must not start claiming scores changed.
   */
  scoreChanged?: boolean
  /** Show this many of your starters before "Show all". Omitted shows every one (the public page). */
  starterLimit?: number
  /**
   * Live scores' slate (2026-11-15): your starters right under the score, and the box score — periods,
   * field, last play, leaders, win estimate, venue — folded under "Box score". A game that has not kicked
   * off shows only its time and your starters' projections. Off for the public page and the clicked-game
   * view, which are the game itself and keep every block in view.
   */
  foldDetails?: boolean
}) {
  const lowDataOn = useLowData().lowData
  const { language } = useOptionalLanguage()
  const wp = game.winProbability
  const weekLabel = game.week != null && game.week > 0 ? weekLabelCopy(game.sport, game.week, language) : game.sport
  const isFootball = game.sport === 'NFL' || game.sport === 'NCAAF'
  const isBasketball = isBasketballSport(game.sport)
  const situation = game.situation
  /*
   * Baseball is recognised by its DATA, not by `sport === 'MLB'` (2026-09-13):
   * runners/count from the feed, or hits reported per team (only a baseball
   * scoreboard sends those). College baseball is not a sport in the app yet; when
   * it is added, its cards get the diamond and the R-H-E box with no change here.
   */
  const isBaseball =
    game.sport === 'MLB' || situation?.baseball != null || game.home.hits != null || game.away.hits != null
  const starters = scope === 'my' ? groupStartersByPlayer(game.tieIns) : []
  const pregame = !game.isLive && !game.completed
  const startersList =
    starters.length > 0 ? (
      <MyStarters
        gameId={game.gameId}
        sport={game.sport}
        groups={starters}
        selectedLeagueId={selectedLeagueId}
        limit={starterLimit}
        upcoming={pregame}
      />
    ) : null
  /* The status bar's tone, lead word and period text (lib/core-app/redraftCoreScoreBug.ts). */
  const bug = liveGameBug(game)
  /* A marquee college rivalry wears its own AllFantasy crest (never a school's logo). */
  const rivalry = collegeRivalry(game.sport, game.home.name, game.away.name)

  /*
   * ⚠ `data-changed` IS THE ONLY THING THAT MOVES. The card is not re-mounted
   * and nothing re-sorts; one attribute flips and CSS does the rest, so a
   * highlight cannot cost a layout pass on a phone mid-game. It is suppressed
   * under low-data mode, and by prefers-reduced-motion in the stylesheet.
   */
  return (
    <article
      id={liveGameAnchor(game.gameId)}
      className="af-live-game"
      data-live={game.isLive}
      data-state={bug.tone}
      data-changed={scoreChanged && !lowDataOn ? 'true' : undefined}
    >
      <div className="af-live-game-head">
        <span className="af-live-tag af-label">{weekLabel}</span>
        {game.isLive ? (
          <span className="af-live-clock">
            <span className="af-live-pulse" aria-hidden />
            {/* The bar's lead word. Redraft only — af-core-redraft-matchup.css hides it elsewhere. */}
            <span className="af-live-bug-word af-label">{lsc('Live', language)}</span>
            {/* Never "Q0": a period-zero placeholder is dropped, and nothing usable reads "Live". */}
            <span className="af-num" data-fallback={bug.label == null || undefined}>
              {bug.label ?? lsc('Live', language)}
            </span>
          </span>
        ) : (
          <span className="af-live-clock" data-idle="true">
            <span className="af-num">{game.statusDetail}</span>
          </span>
        )}
        {game.broadcast ? <span className="af-live-broadcast af-num">{game.broadcast}</span> : null}
        {detailHref ? (
          <Link className="af-live-detail-link" href={detailHref}>
            {lsc(game.isLive ? 'Gamecast →' : 'Game details →', language)}
          </Link>
        ) : null}
      </div>

      {rivalry ? (
        <div className="af-live-rivalry" data-rivalry={rivalry}>
          <CfpBowlCrest bowl={rivalry} size={34} decorative />
          <span className="af-live-rivalry-text">
            <span className="af-live-rivalry-kicker af-label">{lsc('Rivalry game', language)}</span>
            <span className="af-live-rivalry-name">{RIVALRY_NAMES[rivalry]}</span>
          </span>
        </div>
      ) : null}

      <div className="af-live-teams">
        <Side
          side={game.away}
          align="start"
          leading={leads(game.away.score, game.home.score)}
          hasBall={situation?.possession === 'away'}
        />
        <span className="af-live-at af-num" aria-hidden>
          @
        </span>
        <Side
          side={game.home}
          align="end"
          leading={leads(game.home.score, game.away.score)}
          hasBall={situation?.possession === 'home'}
        />
      </div>

      {foldDetails ? startersList : null}

      {/* Before kickoff a folded card has no box score to offer: the season-to-date leaders were not from this game. */}
      {foldDetails && pregame ? null : (
      <BoxScoreFold fold={foldDetails} label={messagesFor(liveGuideMessages, language).boxScore}>
      <Linescore game={game} isFootball={isFootball} isBaseball={isBaseball} />

      {/*
        The game's highlight package, finals only. Right under the score because
        that is where the eye is when a game ends; nothing loads until tapped.
      */}
      {game.completed && game.highlight ? (
        <div className="af-live-highlight">
          <GameHighlight
            youtubeId={game.highlight.youtubeId}
            title={highlightTitle(game.away.name, game.home.name, language)}
          />
        </div>
      ) : null}

      {/*
        ── Field strip ─────────────────────────────────────────────────────────
        This card used to carry a note refusing a field diagram because "the
        data layer has no yard line". The ESPN scoreboard we already fetch has
        one (`situation.possessionText`) — the mapper was discarding it. The
        strip is drawn only when `ballOn` could be PLACED from that text; an
        unplaceable position renders the down and distance with no ball rather
        than a ball at a guessed yard line.
      */}
      {isFootball && situation ? <FieldStrip game={game} /> : null}
      {situation?.baseball ? <Diamond game={game} /> : null}

      {/*
        Last play: ESPN's own play text when the scoreboard carries it — it is
        the play of THIS game by construction. The derived NFL play feed stays
        as the fallback, e.g. on a poll served from the cache.
      */}
      {situation?.lastPlay ? (
        <div className="af-live-lastplay">
          <span className="af-label af-live-lastplay-head">
            {lsc('Last play', language)}
            {situation.lastPlayType ? (
              <span className="af-live-lastplay-type af-num">{situation.lastPlayType}</span>
            ) : null}
          </span>
          <p className="af-live-lastplay-text">{situation.lastPlay}</p>
        </div>
      ) : lastPlay ? (
        <div className="af-live-lastplay" data-tone={playTone(lastPlay.type)}>
          <span className="af-label af-live-lastplay-head">
            {lsc('Last play', language)}
            <span className="af-live-lastplay-type af-num" data-tone={playTone(lastPlay.type)}>
              {lsc(PLAY_TYPE_LABEL[lastPlay.type] ?? lastPlay.type, language)}
            </span>
          </span>
          <p className="af-live-lastplay-text">{lastPlay.headline}</p>
          <span className="af-live-lastplay-who">
            <MiniPlayerImg
              sleeperId={lastPlay.sleeperId}
              name={lastPlay.playerName}
              avatarUrl={lastPlay.imageUrl}
              size={20} suppress={lowDataOn} />
            <PlayerName
              sport="NFL"
              sleeperId={lastPlay.sleeperId}
              name={lastPlay.playerName}
              position={lastPlay.position}
              team={lastPlay.team}
              imageUrl={lastPlay.imageUrl}
              className="af-live-lastplay-name"
            />
            {/* Only when the identity map actually resolved it — the feed sends
                team: null on every Rolling Insights event, so a blank chip here
                would be the normal case rather than the exception. */}
            {lastPlay.team ? (
              <span className="af-live-lastplay-team af-num">{lastPlay.team}</span>
            ) : null}
          </span>
        </div>
      ) : null}

      {/*
        Labelled "estimate" because the type makes it impossible to honestly do
        otherwise: `isEstimate` is a literal `true` on WinProbability precisely
        so this cannot be rendered as a measured number.
      */}
      <Leaders game={game} />
      {isBasketball ? <TeamBox game={game} /> : null}

      {/*
        Labelled "estimate" because the type makes it impossible to honestly do
        otherwise. Omitted before kickoff rather than drawn as a "not estimated"
        row — the card is the game, and an empty placeholder is not part of it.
      */}
      {wp ? (
        <div className="af-live-wp">
          <span className="af-label">{lsc('Win prob · est', language)}</span>
          <span className="af-live-wp-bar" aria-hidden>
            <span className="af-live-wp-away" style={{ width: `${wp.away}%` }} />
            <span className="af-live-wp-home" style={{ width: `${wp.home}%` }} />
          </span>
          <span className="af-live-wp-label af-num">
            {game.away.abbrev} {wp.away}% · {game.home.abbrev} {wp.home}%
          </span>
        </div>
      ) : null}

      {game.venue ? (
        <p className="af-live-venue">
          <span className="af-live-venue-name">{game.venue.name}</span>
          {game.venue.location ? <span> · {game.venue.location}</span> : null}
        </p>
      ) : null}
      </BoxScoreFold>
      )}

      {foldDetails ? null : startersList}
    </article>
  )
}

/** The box score behind one "Box score" line when `fold`; otherwise the blocks render in place, as before. */
function BoxScoreFold({ fold, label, children }: { fold: boolean; label: string; children: ReactNode }) {
  if (!fold) return <>{children}</>
  return (
    <details className="af-live-game-more" data-testid="live-box-score">
      <summary className="af-live-game-more-toggle">
        <span className="af-label">{label}</span>
        <span className="af-live-mine-chev" aria-hidden />
      </summary>
      <div className="af-live-game-more-body">{children}</div>
    </details>
  )
}

/**
 * Finished games, one line each, under the games still in play.
 *
 * ⚠ A FINAL CANNOT MOVE ANY MATCHUP OF YOURS, SO IT DOES NOT GET A FULL CARD BY DEFAULT. On a Sunday
 * afternoon most of the slate is final, and full cards — box score, leaders, venue, starters — put the
 * three live games under thousands of pixels of settled results. Each line opens the same `GameCard`
 * the live games use, so nothing a final showed before is gone; it is one tap away.
 */
function FinalGames({
  games,
  scope,
  selectedLeagueId,
  lastPlayByGame,
}: {
  games: LiveGameCard[]
  scope: 'my' | 'all'
  selectedLeagueId: string | null
  lastPlayByGame: Map<string, LivePageData['impact']['plays'][number]>
}) {
  const { language } = useOptionalLanguage()
  if (games.length === 0) return null
  return (
    <section className="af-live-finals" aria-label={lsc('Final games', language)}>
      <h3 className="af-label af-live-finals-head">
        {finalCount(games.length, language)}
      </h3>
      <ul className="af-live-finals-list">
        {games.map((game) => (
          <FinalGameRow
            key={game.gameId}
            game={game}
            scope={scope}
            selectedLeagueId={selectedLeagueId}
            lastPlay={lastPlayByGame.get(game.gameId) ?? null}
          />
        ))}
      </ul>
    </section>
  )
}

function FinalGameRow({
  game,
  scope,
  selectedLeagueId,
  lastPlay,
}: {
  game: LiveGameCard
  scope: 'my' | 'all'
  selectedLeagueId: string | null
  lastPlay: LivePageData['impact']['plays'][number] | null
}) {
  const lowDataOn = useLowData().lowData
  const { language } = useOptionalLanguage()
  const [open, setOpen] = useState(false)
  const panelId = `af-live-final-${game.gameId}`
  const starters = scope === 'my' ? groupStartersByPlayer(game.tieIns) : []
  /* Your best starter in this game, by this league's points when one is held, else the best of any. */
  const best = starters.reduce<{ group: StarterGroup; pts: number } | null>((top, group) => {
    const values = group.leagues
      .filter((l) => selectedLeagueId == null || l.leagueId === selectedLeagueId)
      .map((l) => l.points)
      .filter((p): p is number => p != null && Number.isFinite(p))
    if (values.length === 0) return top
    const pts = Math.max(...values)
    return top == null || pts > top.pts ? { group, pts } : top
  }, null)
  const team = (side: LiveGameCard['home'], other: LiveGameCard['home']) => (
    <span className="af-live-final-team" data-won={leads(side.score, other.score) ? 'true' : undefined}>
      {!lowDataOn && side.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={side.logo} alt="" width={18} height={18} loading="lazy" className="af-live-final-logo" />
      ) : null}
      <span className="af-live-final-abbrev">{side.abbrev}</span>
      <span className="af-num af-live-final-score">{side.score ?? '—'}</span>
    </span>
  )
  return (
    <li id={liveGameAnchor(game.gameId)} className="af-live-final" data-open={open}>
      <button
        type="button"
        className="af-live-final-toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="af-live-final-teams">
          {team(game.away, game.home)}
          <span className="af-live-final-at" aria-hidden>
            @
          </span>
          {team(game.home, game.away)}
        </span>
        <span className="af-live-final-status af-num">{game.statusDetail}</span>
        {starters.length > 0 ? (
          <span className="af-live-final-mine">
            {starterCount(starters.length, language)}
            {best ? (
              <>
                {topPrefix(language)}
                {best.group.playerName} {best.pts.toFixed(1)}
              </>
            ) : null}
          </span>
        ) : null}
        <span className="af-live-mine-chev" aria-hidden />
      </button>
      {open ? (
        <div id={panelId} className="af-live-final-card">
          <GameCard
            game={game}
            scope={scope}
            selectedLeagueId={selectedLeagueId}
            lastPlay={lastPlay}
            detailHref={gameDetailHref(game, '/core/live', selectedLeagueId)}
            starterLimit={STARTERS_SHOWN}
          />
        </div>
      ) : null}
    </li>
  )
}

/** Per-period scores with a total column — the "1 2 3 4 T" grid. */
function Linescore({
  game,
  isFootball,
  isBaseball,
}: {
  game: LiveGameCard
  isFootball: boolean
  isBaseball: boolean
}) {
  const { language } = useOptionalLanguage()
  const awayLines = game.away.linescores ?? []
  const homeLines = game.home.linescores ?? []
  const played = Math.max(awayLines.length, homeLines.length)
  if (played === 0) return null
  // Football, the NBA and the WNBA always show four quarters, baseball nine innings
  // and college basketball two halves, so an early grid is not one column wide.
  // Overtimes and extra innings simply add columns.
  const regulation = isBaseball ? 9 : game.sport === 'NCAAB' ? 2 : isFootball || isBasketballSport(game.sport) ? 4 : 0
  const columns = Math.max(played, regulation)
  const label = (i: number) =>
    basketballPeriodLabel(game.sport, i + 1) ??
    (isFootball && i >= 4 ? (i === 4 ? 'OT' : `OT${i - 3}`) : String(i + 1))

  return (
    <div className="af-live-linescore-wrap">
      <table className="af-live-linescore af-num">
        <thead>
          <tr>
            <th scope="col" aria-label={lsc('Team', language)} />
            {Array.from({ length: columns }, (_, i) => (
              <th key={i} scope="col">
                {label(i)}
              </th>
            ))}
            {isBaseball ? (
              <>
                <th scope="col">R</th>
                <th scope="col">H</th>
                <th scope="col">E</th>
              </>
            ) : (
              <th scope="col">T</th>
            )}
          </tr>
        </thead>
        <tbody>
          {[
            { side: game.away, lines: awayLines },
            { side: game.home, lines: homeLines },
          ].map(({ side, lines }) => (
            <tr key={side.abbrev}>
              <th scope="row">{side.abbrev}</th>
              {Array.from({ length: columns }, (_, i) => (
                <td key={i}>{lines[i] ?? ''}</td>
              ))}
              <td className="af-live-linescore-total">{side.score ?? '—'}</td>
              {isBaseball ? (
                <>
                  <td className="af-live-linescore-he">{side.hits ?? '—'}</td>
                  <td className="af-live-linescore-he">{side.errors ?? '—'}</td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const YARD_MARKS = [10, 20, 30, 40, 50, 60, 70, 80, 90]

/**
 * The field: away end zone on the left, home on the right, ball at `ballOn`
 * (0–100 from the away goal line), first-down line when the distance is known.
 */
function FieldStrip({ game }: { game: LiveGameCard }) {
  const { language } = useOptionalLanguage()
  const s = game.situation
  if (!s) return null
  const ball = s.ballOn
  const toward = s.possession === 'away' ? 1 : s.possession === 'home' ? -1 : 0
  const goalToGo = /goal/i.test(s.shortDownDistance ?? s.downDistance ?? '')
  const firstDown =
    ball != null && s.distance != null && toward !== 0 && !goalToGo
      ? Math.min(100, Math.max(0, ball + toward * s.distance))
      : null
  const offense = s.possession === 'away' ? game.away : s.possession === 'home' ? game.home : null

  return (
    <div className="af-live-field-block">
      <div className="af-live-field-meta">
        {s.downDistance || s.shortDownDistance ? (
          <span className="af-live-down af-num">{s.downDistance ?? s.shortDownDistance}</span>
        ) : null}
        {s.isRedZone ? <span className="af-live-redzone af-label">{lsc('Red zone', language)}</span> : null}
        <span className="af-live-timeouts">
          <Timeouts abbrev={game.away.abbrev} left={s.awayTimeouts} />
          <Timeouts abbrev={game.home.abbrev} left={s.homeTimeouts} />
        </span>
      </div>

      {ball != null ? (
        <div
          className="af-live-field"
          role="img"
          aria-label={`${offense ? teamBall(offense.abbrev, language) : lsc('Ball', language)}${s.downDistance ? `, ${s.downDistance}` : ''}`}
        >
          <EndZone side={game.away} />
          <div className="af-live-grass" data-redzone={s.isRedZone ? (toward > 0 ? 'home' : 'away') : undefined}>
            {YARD_MARKS.map((y) => (
              <span key={y} className="af-live-yard" style={{ left: `${y}%` }}>
                <span className="af-live-yard-num af-num">{y <= 50 ? y : 100 - y}</span>
              </span>
            ))}
            {firstDown != null ? <span className="af-live-firstdown" style={{ left: `${firstDown}%` }} /> : null}
            <span
              className="af-live-ball"
              data-dir={toward > 0 ? 'right' : toward < 0 ? 'left' : 'none'}
              style={{ left: `${ball}%` }}
            />
          </div>
          <EndZone side={game.home} />
        </div>
      ) : null}
    </div>
  )
}

/** Base centres on a 100×100 diamond: first on the right, second at the top, third on the left.
 *  Listed in base order so the spoken label reads "first and second". */
const BASES = [
  { key: 'first', cx: 86, cy: 50 },
  { key: 'second', cx: 50, cy: 14 },
  { key: 'third', cx: 14, cy: 50 },
] as const

/**
 * Baseball: runners on the diamond, balls/strikes/outs, and who is pitching to
 * whom. Everything is ESPN's `situation`; a count ESPN did not send is left
 * unlit rather than drawn as 0-0.
 */
function Diamond({ game }: { game: LiveGameCard }) {
  const { language } = useOptionalLanguage()
  const b = game.situation?.baseball
  if (!b) return null
  const on = { first: b.onFirst, second: b.onSecond, third: b.onThird }
  const runners = BASES.filter((base) => on[base.key]).map((base) => base.key)
  const basesLabel = runnersOn(runners, language)
  const countLabel =
    b.balls != null && b.strikes != null && b.outs != null
      ? countSuffix(b.balls, b.strikes, b.outs, language)
      : ''

  return (
    <div className="af-live-diamond-block">
      <svg className="af-live-diamond" viewBox="0 0 100 100" role="img" aria-label={`${basesLabel}${countLabel}`}>
        <path className="af-live-diamond-path" d="M50 86 L86 50 L50 14 L14 50 Z" />
        {BASES.map((base) => (
          <rect
            key={base.key}
            className="af-live-base"
            data-base={base.key}
            data-on={on[base.key]}
            x={base.cx - 8}
            y={base.cy - 8}
            width={16}
            height={16}
            transform={`rotate(45 ${base.cx} ${base.cy})`}
          />
        ))}
        <rect className="af-live-plate" x={44} y={80} width={12} height={12} transform="rotate(45 50 86)" />
      </svg>

      <div className="af-live-count" aria-hidden>
        <CountRow label="B" n={b.balls} max={3} tone="good" />
        <CountRow label="S" n={b.strikes} max={2} tone="bad" />
        <CountRow label="O" n={b.outs} max={2} tone="warn" />
      </div>

      {b.pitcher || b.batter ? (
        <ul className="af-live-atbat">
          {b.pitcher ? <AtBatRow role={lsc('Pitching', language)} player={b.pitcher} /> : null}
          {b.batter ? <AtBatRow role={lsc('At bat', language)} player={b.batter} /> : null}
        </ul>
      ) : null}
    </div>
  )
}

function CountRow({ label, n, max, tone }: { label: string; n: number | null; max: number; tone: 'good' | 'bad' | 'warn' }) {
  return (
    <span className="af-live-count-row" data-count={label}>
      <span className="af-label">{label}</span>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className="af-live-count-dot" data-tone={tone} data-on={n != null && i < n} />
      ))}
    </span>
  )
}

function AtBatRow({ role, player }: { role: string; player: BaseballPlayer }) {
  const lowDataOn = useLowData().lowData
  return (
    <li className="af-live-atbat-row">
      <MiniPlayerImg sleeperId={null} name={player.name} avatarUrl={player.headshot} size={30} suppress={lowDataOn} />
      <span className="af-live-atbat-text">
        <span className="af-label">{role}</span>
        <span className="af-live-atbat-name">
          {player.name}
          {player.position ? <span className="af-live-leader-meta"> {player.position}</span> : null}
        </span>
        {player.summary ? <span className="af-live-atbat-line af-num">{player.summary}</span> : null}
      </span>
    </li>
  )
}

function EndZone({ side }: { side: LiveGameCard['home'] }) {
  const lowDataOn = useLowData().lowData
  return (
    <span className="af-live-endzone">
      {!lowDataOn && side.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={side.logo} alt="" width={20} height={20} loading="lazy" />
      ) : (
        <span className="af-num">{side.abbrev}</span>
      )}
    </span>
  )
}

function Timeouts({ abbrev, left }: { abbrev: string; left: number | null }) {
  const { language } = useOptionalLanguage()
  if (left == null) return null
  return (
    <span className="af-live-to" aria-label={timeoutsLeft(abbrev, left, language)}>
      <span className="af-num">{abbrev}</span>
      {[0, 1, 2].map((i) => (
        <span key={i} className="af-live-to-dot" data-used={i >= left} aria-hidden />
      ))}
    </span>
  )
}

/**
 * What a pre-kickoff leaders strip is called.
 *
 * ⚠ THE WORDING IS WEEK-DEPENDENT BECAUSE THE TRUTH IS. The feed names these
 * from the teams' season to date. In week 2 that IS last week, so "last week's
 * highlight players" is exact — which is the week the report came from and the
 * phrase it asked for. By week 9 the same caption would be a confident
 * falsehood about a seven-game aggregate, so past week 2 it says what it is.
 *
 * ⚠ AND WEEK 1 IS ITS OWN CASE. There is no season to date, so anything the
 * feed names is from LAST SEASON. Calling that "last week" would be wrong by
 * about eight months.
 */
function pregameLeadersLabel(week: number | null): string {
  if (week == null) return 'Before kickoff · form so far'
  if (week <= 1) return "Last season's highlight players"
  if (week === 2) return "Last week's highlight players"
  return 'Season highlight players so far'
}

/**
 * PASS / RUSH / REC with headshots, the way ESPN's game strip lays them out.
 * Falls back to the single top performer when only that is known.
 *
 * ── 🛑 BEFORE KICKOFF THESE ARE AN EARLIER GAME'S NUMBERS ────────────────────
 *
 * The docstring here used to end "and to nothing at all before kickoff", which
 * described an intention rather than the code: the loader gated every OTHER
 * started-only field on `played` and left the game-level `leaders` array
 * ungated, so a card that had not kicked off rendered "—" for both scores and a
 * full stat strip underneath it. Screenshotted on a phone at week 2: Vikings at
 * Bears, 1:00 PM EDT, no score, and Caleb Williams for 269 yards and 2 TD from
 * the week before. Reported as "the scores from last week should be labelled so
 * users know it's not from this week".
 *
 * ⚠ THEY ARE CAPTIONED, NOT DROPPED, WHICH IS WHAT WAS ASKED FOR AND ALSO THE
 * BETTER CALL. Form before a game is worth showing — the defect was that it sat
 * unlabelled beside a blank scoreline where it read as live. See
 * `leadersArePregame` in lib/live/liveScoresPage.ts for the loader half.
 */
function Leaders({ game }: { game: LiveGameCard }) {
  const lowDataOn = useLowData().lowData
  const { language } = useOptionalLanguage()
  const leaders = game.leaders ?? []
  if (leaders.length > 0) {
    return (
      <div className="af-live-leaders-wrap" data-pregame={game.leadersArePregame || undefined}>
        {game.leadersArePregame ? (
          /*
           * ⚠ A REAL CAPTION ABOVE THE LIST, NOT A TOOLTIP OR A DIMMED STYLE.
           * The thing being corrected is a reader's belief that these numbers
           * are from the game in front of them, and only words can correct it.
           */
          <p className="af-live-leaders-note">
            <span className="af-label">{lsc(pregameLeadersLabel(game.week), language)}</span>
            <span>{lsc('Not from this game — it has not kicked off.', language)}</span>
          </p>
        ) : null}
        <ul
          className="af-live-leaders"
          aria-label={
            lsc(game.leadersArePregame ? pregameLeadersLabel(game.week) : 'Game leaders', language)
          }
        >
          {leaders.map((l) => (
            <li key={`${l.label ?? ''}-${l.name}`} className="af-live-leader">
              <span className="af-label af-live-leader-cat">{l.label ?? ''}</span>
              <MiniPlayerImg
                sleeperId={null}
                name={l.name}
                avatarUrl={l.headshot}
                size={34}
                className="af-live-leader-face" suppress={lowDataOn} />
              <span className="af-live-leader-text">
                <span className="af-live-leader-name">
                  {l.name}
                  {l.position || l.teamAbbrev ? (
                    <span className="af-live-leader-meta">
                      {' '}
                      {[l.position, l.teamAbbrev].filter(Boolean).join(' · ')}
                    </span>
                  ) : null}
                </span>
                <span className="af-live-leader-line af-num">{l.statLine}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (game.topPerformer) {
    return (
      <div className="af-live-top">
        <span className="af-label">{lsc('Top performer', language)}</span>
        <span className="af-live-top-name">{game.topPerformer.name}</span>
        <span className="af-live-top-line af-num">{game.topPerformer.statLine}</span>
      </div>
    )
  }
  return null
}

/**
 * Basketball: each team's points, rebounds and assists leader, and its shooting.
 *
 * ESPN's basketball scoreboard names no GAME leaders — the categories sit on each
 * team — so before this every NBA and college basketball card showed none. Away on
 * the left and home on the right, the same order as the score row above.
 */
function TeamBox({ game }: { game: LiveGameCard }) {
  const lowDataOn = useLowData().lowData
  const { language } = useOptionalLanguage()
  const sides = [game.away, game.home]
  if (!sides.some((s) => (s.leaders ?? []).length > 0 || s.shooting)) return null
  return (
    <div className="af-live-teambox">
      {sides.map((side) => (
        <section key={side.abbrev} className="af-live-teambox-side" aria-label={teamLeaders(side.abbrev, language)}>
          <span className="af-label af-live-teambox-team">{side.abbrev}</span>
          {(side.leaders ?? []).length > 0 ? (
            <ul className="af-live-teambox-leaders">
              {(side.leaders ?? []).map((l) => (
                <li key={`${l.label ?? ''}-${l.name}`} className="af-live-teambox-leader">
                  <span className="af-label af-live-teambox-cat">{l.label ?? ''}</span>
                  <MiniPlayerImg
                    sleeperId={null}
                    name={l.name}
                    avatarUrl={l.headshot}
                    size={22}
                    className="af-live-teambox-face" suppress={lowDataOn} />
                  <span className="af-live-teambox-name" title={l.name}>
                    {l.shortName ?? l.name}
                  </span>
                  <span className="af-live-teambox-val af-num">{l.statLine}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {side.shooting ? <Shooting shooting={side.shooting} /> : null}
        </section>
      ))}
    </div>
  )
}

const SHOOTING_ROWS = [
  ['FG', 'fieldGoals'],
  ['3PT', 'threePointers'],
  ['FT', 'freeThrows'],
] as const

function Shooting({ shooting }: { shooting: TeamShooting }) {
  return (
    <dl className="af-live-teambox-shooting af-num">
      {SHOOTING_ROWS.map(([label, key]) => {
        const line = shooting[key]
        if (!line) return null
        return (
          <div key={key} className="af-live-teambox-shot">
            <dt className="af-label">{label}</dt>
            <dd>
              {line.made}-{line.attempted}
              {line.pct ? <span className="af-live-teambox-pct"> {line.pct}%</span> : null}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

/**
 * "My games": your STARTERS in this game, one row per player, and the leagues
 * he starts in behind a disclosure. Bench, IR and taxi are not listed — user
 * decision 2026-09-13; the old list printed one row per league with bench
 * included, which is how one game card reached forty-six rows.
 */
export function MyStarters({
  gameId,
  sport,
  groups,
  selectedLeagueId,
  renderStatLine,
  limit,
  upcoming = false,
}: {
  gameId: string
  sport: string
  groups: StarterGroup[]
  selectedLeagueId: string | null
  /**
   * Rows shown before "Show all N". The slate passes `STARTERS_SHOWN`; the clicked-game view passes
   * nothing and lists everyone, because there the list IS the screen.
   */
  limit?: number
  /**
   * The clicked-game view passes each starter's live box-score line here; the
   * slate card passes nothing and renders exactly as before. One list component
   * for both, so the points and the league breakdown cannot drift apart.
   */
  renderStatLine?: (group: StarterGroup) => ReactNode
  /** The game has not kicked off: rows show this week's projection instead of points. */
  upcoming?: boolean
}) {
  /*
   * The whole list collapses (user request, 2026-09-13): on a game you start
   * eight players in, this list is most of the card, and someone following the
   * score does not always want it. It starts OPEN — the list is the reason
   * "My games" exists.
   */
  const [open, setOpen] = useState(true)
  const { language } = useOptionalLanguage()
  /*
   * ⚠ OPEN, BUT CAPPED. A Sunday slate carried 10–20 starters per card, all listed, and the page ran
   * to ~22,700px on a phone (measured 2026-10-11) — the games themselves were buried under the lists.
   * The list still opens by default (the 09-13 request stands); it shows the players in the most of
   * your leagues first (`groupStartersByPlayer`'s order) and the rest are one tap away.
   */
  const [showAll, setShowAll] = useState(false)
  const capped = limit != null && !showAll && groups.length > limit
  const shownGroups = capped ? groups.slice(0, limit) : groups
  const listId = `af-live-mine-list-${gameId}`
  const leagueCount = new Set(groups.flatMap((g) => g.leagues.map((l) => l.leagueId))).size
  /* With a league held and every starter here in it alone, "· 1 league" is always 1 — leave it out. */
  const leaguesShown = selectedLeagueId != null && leagueCount === 1 ? 0 : leagueCount
  return (
    <div className="af-live-tieins" data-open={open}>
      <button
        type="button"
        className="af-live-tieins-toggle"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="af-label af-live-tieins-head">
          {yourStartersHead(groups.length, leaguesShown, language)}
        </span>
        <span className="af-live-mine-chev" aria-hidden />
      </button>
      {open ? (
        <ul id={listId} className="af-live-mine">
          {shownGroups.map((g) => (
            <StarterRow
              key={g.playerId}
              gameId={gameId}
              sport={sport}
              group={g}
              selectedLeagueId={selectedLeagueId}
              statLine={renderStatLine ? renderStatLine(g) : null}
              upcoming={upcoming}
            />
          ))}
        </ul>
      ) : null}
      {open && limit != null && groups.length > limit ? (
        <button
          type="button"
          className="af-live-mine-more"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? lsc('Show fewer', language) : showAllStarters(groups.length, language)}
        </button>
      ) : null}
    </div>
  )
}

function StarterRow({
  gameId,
  sport,
  group,
  selectedLeagueId,
  statLine = null,
  upcoming = false,
}: {
  gameId: string
  sport: string
  group: StarterGroup
  selectedLeagueId: string | null
  statLine?: ReactNode
  upcoming?: boolean
}) {
  const lowDataOn = useLowData().lowData
  const { language } = useOptionalLanguage()
  const [open, setOpen] = useState(false)
  const panelId = `af-live-mine-${gameId}-${group.playerId}`
  const selected =
    selectedLeagueId != null ? (group.leagues.find((l) => l.leagueId === selectedLeagueId) ?? null) : null
  const n = group.leagues.length
  /*
   * Each league scores the same play its own way. With a league in hand the row
   * shows THAT league's points; across leagues it is a range, and the disclosure
   * lists every league's own number. An em dash when nobody has reported.
   */
  /*
   * ⚠ BEFORE KICKOFF A ROW SHOWED "0.0 pts" — a real-looking score for a game nobody has played
   * (17 of them on one card, 2026-10-11). It now shows this week's projection under each league's
   * own rules, labelled "proj", or a dash when it could not be priced.
   */
  const points = upcoming ? projectionCopy(formatStarterProjection(group, selectedLeagueId), language) : formatStarterPoints(group, selectedLeagueId)
  /*
   * ⚠ ONLY IN THE HELD LEAGUE: NO "1 league" CHIP AND NOTHING TO OPEN (2026-11-15). Inside a league every
   * row read "1 league", and opening it listed that same league with the same number. The points stay.
   */
  const onlyHeld = selected != null && n === 1
  const pointsTitle = upcoming
    ? projectionTitle(selected ? selected.leagueName : null, language)
    : selected
      ? pointsIn(selected.leagueName, language)
      : undefined

  return (
    <li className="af-live-mine-row" data-open={open} data-selected={selected != null}>
      <div className="af-live-mine-head">
        <MiniPlayerImg sleeperId={group.playerId} name={group.playerName} avatarUrl={group.imageUrl} size={30} suppress={lowDataOn} />
        {/*
          The name opens the player card; the rest of the row opens the leagues.
          Two separate buttons — a button inside a button is invalid HTML, and a
          screen reader could not tell the two actions apart.
        */}
        <span className="af-live-mine-name">
          <PlayerName
            sport={sport}
            sleeperId={group.playerId}
            name={group.playerName}
            position={group.position}
            imageUrl={group.imageUrl}
            leagueId={selected?.leagueId ?? null}
            className="af-live-mine-player"
          />
          {group.position ? <span className="af-live-mine-pos"> {group.position}</span> : null}
        </span>
        {onlyHeld ? (
          <span className="af-live-mine-toggle" data-static="true">
            <span className="af-live-mine-pts af-num" data-kind={upcoming ? 'projection' : undefined} title={pointsTitle}>
              {points}
            </span>
          </span>
        ) : (
        <button
          type="button"
          className="af-live-mine-toggle"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="af-live-mine-count">
            {leagueCountCopy(n, language)}
          </span>
          <span
            className="af-live-mine-pts af-num"
            data-kind={upcoming ? 'projection' : undefined}
            title={pointsTitle}
          >
            {points}
          </span>
          <span className="af-live-mine-chev" aria-hidden />
        </button>
        )}
      </div>
      {statLine}
      {open && !onlyHeld ? (
        <ul id={panelId} className="af-live-mine-leagues">
          {group.leagues.map((l) => (
            <li key={l.leagueId} data-selected={l.leagueId === selectedLeagueId}>
              <span className="af-live-mine-league">{l.leagueName}</span><LeagueProgress id={l.leagueId} />
              <span className="af-live-mine-league-pts af-num">
                {upcoming ? projectionCopy(formatLeagueProjection(l), language) : l.points == null ? '—' : `${l.points.toFixed(1)} pts`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}

function Side({
  side,
  align,
  leading,
  hasBall,
}: {
  side: LiveGameCard['home']
  align: 'start' | 'end'
  leading: boolean
  hasBall: boolean
}) {
  const lowDataOn = useLowData().lowData
  const { language } = useOptionalLanguage()
  return (
    <div className="af-live-side-team" data-align={align}>
      {/*
        The crest when we resolved one, the abbreviation when we did not. The
        logo already travelled on the card and this component simply never read
        it, so college slates rendered as text marks while the URL sat unused.
        Falling back to the abbreviation keeps the row readable rather than
        leaving a hole where an image failed.
      */}
      {!lowDataOn && side.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="af-live-team-crest" src={side.logo} alt="" width={38} height={38} loading="lazy" />
      ) : (
        <span className="af-live-team-mark af-num" aria-hidden>
          {side.abbrev}
        </span>
      )}
      <span className="af-live-team-text">
        <span className="af-live-team-name">
          {/* College Top 25: the poll rank leads the name, the way every scoreboard prints it. */}
          {side.rank != null ? <span className="af-live-team-rank af-num">{side.rank}</span> : null}
          {side.name}
          {hasBall ? (
            <span className="af-live-possession" role="img" aria-label={lsc('has the ball', language)} title={lsc('Possession', language)} />
          ) : null}
        </span>
        {/* Records are not published for every league/sport; withheld, not "0—0". */}
        <span className="af-live-team-record af-num">{side.record ?? '—'}</span>
      </span>
      {/* Withheld before kickoff, exactly like the record above — a scheduled
          game showed "0 @ 0", which is a result nobody played. */}
      <span className="af-live-team-score af-num" data-leading={leading}>
        {side.score ?? '—'}
      </span>
    </div>
  )
}

/**
 * Mirror the tab and scope into the address bar.
 *
 * ⚠ THE SERVER ALREADY READS `?sport=` AND `?scope=`, AND NOTHING WROTE THEM. So a
 * refresh or a shared link dropped the reader back onto the default tab and "My
 * games", whatever they had picked.
 *
 * `replaceState`, not the router: the client already fetched the new slate, and
 * a router navigation would re-render the whole server page to fetch it again.
 * Replace rather than push, so flicking through tabs does not fill the back
 * stack. `my` is the default and is left out, matching how the server reads it.
 */
export function liveViewUrl(current: string, sport: string, scope: 'my' | 'all'): string {
  const url = new URL(current)
  url.searchParams.set('sport', sport)
  if (scope === 'all') url.searchParams.set('scope', 'all')
  else url.searchParams.delete('scope')
  return `${url.pathname}${url.search}${url.hash}`
}

/** This slate with the college Top 25 filter on or off — a page load, so the server builds it. */
export function top25Href(sport: string, scope: 'my' | 'all', showAll: boolean, leagueId?: string | null, native = false): string {
  const q = new URLSearchParams({ sport })
  if (scope === 'all') q.set('scope', 'all')
  if (showAll) q.set('t25', 'off')
  if (leagueId && native) return '/league/' + encodeURIComponent(leagueId) + '?view=scores&' + q
  if (leagueId) q.set('league', leagueId)
  return '/core/live?' + q
}

function syncViewToUrl(sport: string, scope: 'my' | 'all') {
  try {
    // Let the App Router publish these filters to useSearchParams in the Open League link.
    window.history.replaceState(null, '', liveViewUrl(window.location.href, sport, scope))
  } catch {
    // An address bar we cannot write is a convenience lost, never a broken screen.
  }
}

function leads(a: number | null, b: number | null): boolean {
  // Nobody leads a game that has not started.
  if (a === null || b === null) return false
  return a > b
}

function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h`
}

/**
 * ⚠ THREE DIFFERENT REASONS FOR AN EMPTY SLATE, AND THEY ARE NOT
 * INTERCHANGEABLE. "We failed to load", "your players aren't on" and "nothing
 * is scheduled" each lead somewhere different, and collapsing them into one
 * blank panel is how a read failure gets read as a quiet Sunday.
 */
function EmptySlate({
  scope,
  hasRosterData,
  loadFailed,
  rosterFailed,
  top25Hidden = 0,
  showAllHref = null,
}: {
  scope: 'my' | 'all'
  hasRosterData: boolean
  loadFailed: boolean
  rosterFailed: boolean
  /** Games the college Top 25 filter hid from this slate — the reason it is empty, when > 0. */
  top25Hidden?: number
  showAllHref?: string | null
}) {
  const { language } = useOptionalLanguage()
  if (loadFailed) {
    return (
      <div className="af-live-empty" data-tone="bad">
        <p className="af-live-empty-title">{lsc('Scores could not be loaded.', language)}</p>
        <p className="af-live-empty-body">
          {lsc('This is a problem on our end, not an empty slate — there may well be games on. Retrying automatically.', language)}
        </p>
      </div>
    )
  }

  /*
   * The fourth distinct state this panel needs, by the same rule as the three
   * above: a failed ROSTER read is not a failed slate and not a quiet Sunday.
   * Without it, `scope: 'my'` falls through to "None of your players are playing
   * right now" over "Claim your team in one of your leagues" — both false, told
   * to someone who has already claimed a team and whose players may be on the
   * field. Below loadFailed because a dead slate is the larger fault; above the
   * normal state because that state asserts something we do not know.
   */
  /*
   * ⚠ THE TOP 25 FILTER EMPTIED IT — SAY THAT, NOT A ROSTER FAULT. On "All games" rosters decide
   * nothing about what shows, so a roster read that failed is not why the panel is empty; the filter
   * is. Measured 2026-10-08: an all-unranked Thursday slate read "We could not read your rosters.
   * Switch to All games" — on the All games tab.
   */
  if (top25Hidden > 0 && (scope === 'all' || !rosterFailed)) {
    return (
      <div className="af-live-empty">
        <p className="af-live-empty-title">{lsc('No Top 25 games on this slate.', language)}</p>
        <p className="af-live-empty-body">
          {top25EmptyBody(top25Hidden, language)}{' '}
          {showAllHref ? <a href={showAllHref}>{lsc('Show all games', language)}</a> : null}
          {' · '}
          <a href="/settings?tab=notifications">{lsc('Follow a team', language)}</a>{lsc(' to always see its games.', language)}
        </p>
      </div>
    )
  }

  if (rosterFailed && scope === 'my') {
    return (
      <div className="af-live-empty" data-tone="bad">
        <p className="af-live-empty-title">{lsc('We could not read your rosters.', language)}</p>
        <p className="af-live-empty-body">
          {lsc('The scores themselves are fine — this is a problem on our end, so we cannot say which games involve your players. Switch to All games to see the full slate meanwhile.', language)}
        </p>
      </div>
    )
  }

  return (
    <div className="af-live-empty">
      <p className="af-live-empty-title">
        {lsc(scope === 'my' ? 'None of your players are playing right now.' : 'No games on this slate.', language)}
      </p>
      <p className="af-live-empty-body">
        {lsc(scope === 'my' && !hasRosterData
          ? 'Claim your team in one of your leagues and this fills in automatically.'
          : scope === 'my'
            ? 'Switch to All games to see the rest of the slate.'
            : 'Nothing is scheduled in this window.', language)}
      </p>
    </div>
  )
}

export default LiveScores

/**
 * "Kicks off in 12m" -- the warning that a lineup decision is closing.
 *
 * ⚠ THE COUNTDOWN IS DERIVED FROM THIS BROWSER'S CLOCK, WHICH IS WHY THE
 * ALERT CARRIES AN ABSOLUTE INSTANT. A server-rendered "12m" is minted once and
 * then handed to every later reader and every 20-second poll, so it is wrong by
 * however long it sat there. On the one element of this screen where a stale
 * number changes what someone does, that is the worst failure available. Same
 * rule the freshness label already follows, higher stakes.
 *
 * ⚠ IT RE-FILTERS ON EVERY TICK RATHER THAN TRUSTING ITS INPUT. A tab left
 * open holds kickoffs that have since passed, and counting one of those down to
 * "0m" tells the reader they still have time to change a lineup that is already
 * locked. `buildLockAlerts` applies the same rule when it builds the list; this is
 * the second belt, because the list outlives the instant it was built for.
 *
 * Renders nothing before mount: `now` is null until then and every figure here is
 * relative to it, so there is no honest thing to show.
 */
export function LockWarning({ alerts, now }: { alerts: LiveLockAlert[]; now: number | null }) {
  const { language } = useOptionalLanguage()
  if (now == null) return null

  const closing = alerts
    .map((alert) => ({ alert, msLeft: new Date(alert.kickoffAt).getTime() - now }))
    // NaN fails this, so an unparseable kickoff drops out rather than rendering a
    // blank countdown.
    .filter(({ msLeft }) => msLeft > 0)

  if (closing.length === 0) return null

  return (
    <section
      className="af-live-lock"
      /* Announced, never interrupting -- it appears while the page is open and the
         reader may be mid-sentence on a score. */
      aria-live="polite"
    >
      <h2 className="af-label af-live-lock-head">
        {lineupDecisionsClosing(closing.length, language)}
      </h2>

      <ul className="af-live-lock-list">
        {closing.map(({ alert, msLeft }) => (
          <li key={alert.gameId} className="af-live-lock-row">
            <span className="af-live-lock-match">{alert.matchup}</span>
            <span className="af-live-lock-time">{kicksOffIn(lsc(formatLockCountdown(msLeft), language), language)}</span>
            <span className="af-live-lock-who">{describeLockExposure(alert, language)}</span>
          </li>
        ))}
      </ul>

      {/*
        ⚠ THIS LINE IS THE ACTION, NOT A DISCLAIMER. AllFantasy cannot write
        a lineup back to any platform we import -- Sleeper's API is read-only -- so
        a warning without it tells someone to hurry and not where to go. It also
        says "kicks off", never "locks": a league on a weekly lock rule closed
        earlier than this and we cannot tell which leagues those are.
      */}
      <p className="af-live-lock-foot">
        {lsc('Change it on your platform — AllFantasy cannot set your lineup for you. Leagues that lock weekly may already be closed.', language)}
      </p>
    </section>
  )
}

/**
 * Coarse on purpose: "43m", not "43m 12s". A ticking second counter on a warning
 * invites staring at it, and the figure is only actionable to the minute.
 */
function formatLockCountdown(msLeft: number): string {
  const totalMinutes = Math.floor(msLeft / 60_000)
  if (totalMinutes < 1) return 'under a minute'
  if (totalMinutes < 60) return `${totalMinutes}m`
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
}

/**
 * "2 benched, 1 starting · 2 leagues".
 *
 * ⚠ BENCH IS NAMED FIRST AND IS NEVER FOLDED INTO A TOTAL. It is the half
 * that is still a decision, where a starter is the choice already made. A bare
 * headcount would hide exactly the players the reader might still act on.
 */
function describeLockExposure(alert: LiveLockAlert, language: string): string {
  return lockExposure(alert, language)
}
