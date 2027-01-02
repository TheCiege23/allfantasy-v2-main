'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { startTransition, useOptimistic, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import '@/components/core-app/af-core.css'
import { PlayerLeagueSwitch, type PlayerLeague } from '../player-finder/PlayerLeagueSwitch'
import '@/components/core-app/af-league-directory.css'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import { StatStrip, type StatItem } from '@/components/core-app/primitives/StatStrip'
import '@/components/core-app/af-player-finder.css'
import '@/components/core-app/af-core-redraft-waivers-finder.css'
import '@/components/core-app/af-player-finder-redesign.css'
import '@/components/core-app/player-finder/af-finder-guide.css'
import '@/components/core-app/player-finder/af-player-workspace.css'
import { finderGuideMessages } from '@/lib/core-app/messages/finderGuide'
import { leagueCountOf } from '@/lib/core-app/finderGuide'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { DynastyMarkersScope, DynastyNameLine } from '@/components/core-app/screens/DynastyRosterMarkers'
import { markerKeyFor, type DynastyRosterMarker } from '@/lib/core-app/dynastyRosterMarkers'
import { PlayerVerdict } from '@/components/core-app/player-finder/PlayerVerdict'
import { SwapCandidates } from '@/components/core-app/player-finder/SwapCandidates'
import { RecommendedMoves } from '@/components/core-app/player-finder/RecommendedMoves'
import { LeagueOwnershipCard } from '@/components/core-app/player-finder/LeagueOwnershipCard'
import { StickyActionBar } from '@/components/core-app/player-finder/StickyActionBar'
import { TradeVisual } from '@/components/core-app/player-finder/TradeVisual'
import { TradeWindow } from '@/components/core-app/player-finder/TradeWindow'
import { TradeWindows } from '@/components/core-app/player-finder/TradeWindows'
import { BoardValue, BoardValueNote } from '@/components/core-app/player-finder/BoardValue'
import { HelpDot } from '@/components/core-app/player-finder/HelpDot'
import { TopicTip } from '@/components/core-app/TopicTip'
import { PlayerSearchBox } from '@/components/core-app/player-finder/PlayerSearchBox'
import type { FinderSport } from '@/lib/core-app/finderSports'
import { PlayerAvatar, TeamLogo } from '@/components/core-app/player-finder/PlayerMarks'
import { PlayerCompare } from '@/components/core-app/player-finder/PlayerCompare'
import { GameDayBanner, type GameDayLeague } from '@/components/core-app/player-finder/GameDayBanner'
import { GameDayTriage } from '@/components/core-app/player-finder/GameDayTriage'
import type { GameDayTriage as GameDayTriageData } from '@/lib/core-app/gameDayTriage'
import { LockClock } from '@/components/core-app/player-finder/LockClock'
import { playerRef } from '@/lib/core-app/playerRef'
import { composePlayerMoves, readiness, type PlayerMove } from '@/lib/core-app/playerMoves'
import { lineupFixLink, lineupLink, platformLabel } from '@/lib/core-app/platformLinks'
import { reportedLabel } from '@/lib/core-app/injuryReport'
import { pregameInactive } from '@/lib/core-app/pregameInactive'
import { byeChip, byeStatus } from '@/lib/core-app/byeStatus'
import { CoreDepthGate, CoreDepthLock, FreeUntilNote } from '@/components/core-app/CoreDepthLock'
import { lockSubjectText, tradingForSubject } from '@/lib/core-app/coreDepthLockCopy'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { ageText } from '@/lib/core-app/shellCopy'
import { slotText } from '@/lib/core-app/playerMovesCopy'
import { designationText, finderCopy, platformListText, reasonText, type FinderCopy } from '@/lib/core-app/playerFinderCopy'

/** The loader hands a Date across the server boundary; tests and fixtures may hand an ISO string. */
function asIso(v: Date | string | null | undefined): string | null {
  if (!v) return null
  return v instanceof Date ? v.toISOString() : v
}
import type { LeagueImpact } from '@/lib/core-app/playerImpact'
import { afEngineForLeague } from '@/lib/core-app/afEngineCarry'
import type { LeagueSlot, PlayerDetail, PlayerMatch } from '@/lib/core-app/playerFinder'
import type { PlayerBoardValues } from '@/lib/core-app/playerBoardValues'
import type { PlayerLeagueView } from '@/lib/core-app/playerLeagueView'
import type { PlayerTradeVisual } from '@/lib/core-app/playerTradeVisual'
import { usesNflPrices } from '@/lib/trade-intel/nflPrices'
import type { ManagerPresence } from '@/lib/core-app/managerPresence'
import type { PitchPackage } from '@/lib/core-app/tradePitch'
import type { RecentPlayerSearch } from '@/lib/core-app/recentPlayerSearches'
import { TrendingAdds } from '@/components/core-app/player-finder/TrendingAdds'
import type { TrendingAdds as TrendingAddsData } from '@/lib/core-app/trendingAdds'
import type { SectionState } from '@/lib/core-app/leagueHome'
import type { PlayerDepth } from '@/lib/core-app/playerDepth'
import type { PlayerShares } from '@/lib/core-app/playerShares'
import type { LeagueShareView } from '@/lib/core-app/playerSharesLeague'
import { PlayerSharesBoard } from '@/components/core-app/player-finder/PlayerSharesBoard'
import { LiveGameBadge } from '@/components/core-app/player-finder/LiveGameBadge'
import type { LiveGameBadge as LiveGameBadgeData } from '@/lib/core-app/liveGameBadge'
import { InjuryTimelineChip } from '@/components/core-app/player-finder/InjuryTimelineChip'
import { LeaguePicker } from '@/components/core-app/player-finder/LeaguePicker'
import { LeagueCalls } from '@/components/core-app/player-finder/LeagueCalls'
import { LeagueStrip } from '@/components/core-app/player-finder/LeagueStrip'
import { FollowButton } from '@/components/core-app/player-finder/FollowButton'
import { ActionButton, LeagueActionCards, Say } from '@/components/core-app/player-finder/LeagueActionCards'
import { PhoneFold } from '@/components/core-app/player-finder/PhoneFold'
import { PhoneSearchDock } from '@/components/core-app/player-finder/PhoneSearchDock'
import { MatchPositionFilter, matchPositions } from '@/components/core-app/player-finder/MatchPositionFilter'
import { redraftCorePosTone } from '@/lib/core-app/redraftCoreMyTeam'
import { buildLeagueCards, cardForYours, needOf, type LeagueActionCard, type LeagueCardAdvice } from '@/lib/core-app/leagueActions'
import { leagueCardAdvice, lineupStanding, lineupTone } from '@/lib/core-app/leagueCardAdvice'
import { NOT_PLAYING_REASON, withoutHisPoints } from '@/lib/core-app/notPlaying'
import { playerPageMessages } from '@/lib/i18n/player-page-copy'
import { isTeamDefense } from '@/lib/player-page/positions'
import { ExposureChip, FormSpark } from '@/components/core-app/player-finder/PlayerFunChips'
import { CoinFlips, type FlipLink } from '@/components/core-app/player-finder/CoinFlips'
import { WeeklyMvpCard } from '@/components/core-app/player-finder/WeeklyMvpCard'
import { coinFlipsOf, exposureOf, formOf } from '@/lib/core-app/playerFun'
import type { WeeklyMvp } from '@/lib/core-app/weeklyMvp'
import type { TrendingFreeIn } from '@/lib/core-app/trendingFree'
import { leagueActionsCopy } from '@/lib/core-app/leagueActionsCopy'
import { FollowingBoard } from '@/components/core-app/player-finder/FollowingBoard'
import { HomeSportTabs } from '@/components/core-app/player-finder/HomeSportTabs'
import type { HomeSport } from '@/lib/core-app/finderHomeSports'
import { PushAsk } from '@/components/core-app/player-finder/PushAsk'
import type { FollowingCardData } from '@/lib/core-app/followingCard'
import { FreeAgentBids } from '@/components/core-app/player-finder/FreeAgentBids'
import type { FreeAgentBids as FreeAgentBidsData } from '@/lib/core-app/freeAgentBids'
import { DepthChartBackups } from '@/components/core-app/player-finder/DepthChartBackups'
import type { DepthChartView } from '@/lib/core-app/depthChart'
import { WhoStartsHim } from '@/components/core-app/player-finder/WhoStartsHim'
import type { WhoStartsHim as WhoStartsHimData } from '@/lib/core-app/whoStartsHim'
import { ValueTrend } from '@/components/core-app/player-finder/ValueTrend'
import type { ValueTrend as ValueTrendData } from '@/lib/core-app/valueTrend'
import type { MatchupOutlook } from '@/lib/core-app/matchupOutlook'
import { buildLeagueStrip } from '@/lib/core-app/leagueStrip'
import { leagueCall } from '@/lib/core-app/leagueCall'
import { PlayerSeasonCard } from '@/components/core-app/player-finder/PlayerSeasonCard'
import { PlayerNextGames } from '@/components/core-app/player-finder/PlayerNextGames'
import { PlayerNextDates } from '@/components/core-app/player-finder/PlayerNextDates'
import { PlayerSeasonLine, seasonLineText, seasonName } from '@/components/core-app/player-finder/PlayerSeasonLine'
import { PlayerNews } from '@/components/core-app/player-finder/PlayerNews'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'

/**
 * Screen 3 — Player Finder.
 *
 * "One name in — every platform, league, slot, injury and the move to make."
 *
 * The handoff prints a line under the search box that is really a promise:
 * "Stats, injuries and news come from live sports data — never an invented
 * number." This screen keeps it literally — every figure shown is read from an
 * ingested row, and everything we cannot compute says so in words instead of
 * rendering a dash that looks like a measurement.
 *
 * ── THREE VIEWS, ONE DOM ─────────────────────────────────────────────────────
 *
 *   CORE     /core/players — every league you play, at once. The 360 | 1fr | 384
 *            grid: search rail, main column, decision column.
 *   LEAGUE   /core/players?league=… — the same screen with `leagueView` on top:
 *            in THIS league, is he yours, someone's (named), or free. It is a
 *            promotion, not a filter (38a·4): the cross-league table stays.
 *   MOBILE   ≤720px — search, player card, the league list, the verdict with
 *            its "Open in <platform>" buttons. The stat tiles, move cards and
 *            season table are desktop-only; the verdict card carries the move.
 *            Same DOM, ordered so the phone reads top-to-bottom without a
 *            second copy of anything — see af-player-finder.css.
 *
 * ⚠ TWO PANELS IN THE DESIGN ARE NOT BUILT, ON PURPOSE, BECAUSE NOTHING BACKS
 * THEM — and two more were built only as far as the data goes. Measured before
 * building rather than discovered afterwards:
 *
 *   - INJURY TIMELINE (WED DNP / THU LP / FRI FP). No provider we ingest carries
 *     practice participation; `sportsInjury` holds a status and a description and
 *     nothing else. The status we DO have renders as the readiness chip.
 *   - SEASON AVG. `PlayerGameStat.fantasyPoints` defaults to 0 and is written
 *     under whichever scoring the importer used — not this league's, not
 *     standard. An average of that would be a number with no name.
 *   - TRADE WINDOW · WHO'S AROUND NOW — built as "when they move" (2026-09-05).
 *     The usual window, the last move, the need and the record are real:
 *     managerPresence.ts reads them from the league's own transaction history
 *     and rosters. "Online now" is NOT claimed, because nothing we hold records
 *     when a manager is in the app; the dot pulses only for a move in the last
 *     day. ESPN and Yahoo activity is not ingested, so those rows carry the need
 *     and record and say the window is missing.
 *   - RECENTLY SEARCHED — built 2026-09-02, per account (`recent_player_searches`).
 *
 * ⚠ THE CHIMMY CARD IS COMPUTED, NOT GENERATED — see PlayerVerdict for why a
 * page-load LLM call was rejected.
 *
 * Spanish (2026-10-04): the screen's own words come from lib/core-app/playerFinderCopy.ts, built at
 * render from `useOptionalLanguage`, which starts at English on server and client alike, so the
 * first paint agrees. What the loaders hand over stays English in the data — the readiness label,
 * the bye chip, the report time, the reasons — and is translated only where it is drawn, by the
 * shared translators (`coreUiCopy`, `ageText`, `slotText`, `reasonText`). The subcomponents carry
 * their own copy.
 */

export type PlayerFinderProps = {
  query: string
  sport?: FinderSport | null
  matches: PlayerMatch[]
  detail: PlayerDetail | null
  leagueCount: number
  /**
   * The league held in the rail, when there is one.
   *
   * ⚠ IT FILTERS. Guap's decision, 2026-09-02, reversing the 38a·4 rule this
   * screen shipped with (promote and mark, never filter): with a league in
   * context the table, the moves, the verdict and the header numbers are that
   * league's alone, and "All leagues →" is the way out. Without one, the
   * cross-league view is unchanged.
   */
  selectedLeagueId?: string | null
  /**
   * The league-scoped answer for the held league — who has him there. Loaded
   * by the page only when a league is in context and the player resolved to a
   * platform id; null otherwise, and the screen renders no card.
   */
  leagueView?: PlayerLeagueView | null
  comparisonLeagueView?: PlayerLeagueView | null
  /** The account's recent searches for the rail, newest first. Empty when signed out. */
  recent?: RecentPlayerSearch[]
  /** Most added this week across Sleeper-synced leagues — an aggregate, shown to everyone (trendingAdds.ts). */
  trendingAdds?: TrendingAddsData | null
  /**
   * "Trade for him", as a visual: loaded by the page only when the held
   * league's card says another manager has him. Null otherwise.
   */
  tradeVisual?: SectionState<PlayerTradeVisual> | null
  /**
   * Who to pitch for him and when they move — the held league, or in the core
   * view the first league where someone else has him. Null when no league
   * applies; an unavailable state renders its reason.
   */
  presence?: SectionState<ManagerPresence> | null
  /**
   * Core view only: the presence of every league where someone ELSE has him,
   * for the cross-league "who's reachable" card. Loaded in place of `presence`
   * when there is at least one such league; `windowsUnread` counts the ones
   * whose presence could not be loaded.
   */
  windows?: ManagerPresence[] | null
  windowsUnread?: number
  /**
   * The finder's home before a search (2026-09-06): your flagged starters
   * across every league with their locks. Rendered only when no player is
   * open; the loader is not run when one is.
   */
  triage?: SectionState<GameDayTriageData> | null
  /**
   * A second player held beside the first (`?vs=`). When present the main
   * column shows the two side by side instead of the single detail card; the
   * decision column stays about the first.
   */
  compare?: PlayerDetail | null
  /** A `?vs=` was asked for — so a locked viewer is told why no comparison appeared. */
  compareRequested?: boolean
  /**
   * Player depth (AF Pro): compare, the trade visual, trade windows, pickups, the verdict and the
   * bench swaps. The page's loaders already skipped the data behind a lock; this decides what is
   * drawn. Null (the public page, tests) renders everything as before.
   */
  depthAccess?: CoreDepthAccess | null
  /**
   * The deeper card (Phase 1, lib/core-app/playerDepth.ts): this season against the projection,
   * next games with the market's read, news, and per-league value (`leagueValues` is null for a
   * viewer without AF Pro). Null renders the card exactly as before.
   */
  depth?: PlayerDepth | null
  /** "Your shares" (Phase 2): the players you roster most across the picked leagues; home only. */
  shares?: SectionState<PlayerShares> | null
  /** The sports the finder's leagues are in, with counts — the home's sport tabs (finderHomeSports.ts). Home only. */
  homeSports?: HomeSport[]
  /** "Following" on the "My players" home (2026-10-08); null = follows unavailable, and the board is hidden. Home only. */
  following?: FollowingCardData | null
  /** Is the open player followed? Null = follows unavailable, and "Alert me" is not offered. */
  followingPlayer?: boolean | null
  /** Last week's MVP for you, for the share card on the home (weeklyMvp.ts). Home only. */
  weeklyMvp?: WeeklyMvp | null
  /** Where each "Most added" player is free in your leagues (trendingFree.ts). Home only. */
  trendingFreeIn?: TrendingFreeIn | null
  /** League mode: the same players read in the held league (holder, value, season points). */
  leagueShares?: LeagueShareView | null
  /** Every league the account plays, for the "pick leagues" control. */
  pickLeagues?: PlayerLeague[]
  /** The account's saved pick (already intersected with `pickLeagues`); null = all. */
  savedPicks?: string[] | null
  /**
   * Every league where he is a free agent, with a claim link and — AF Pro — a suggested FAAB bid
   * (lib/core-app/freeAgentBids.ts). The page withholds the bids for a locked viewer.
   */
  freeAgentBids?: FreeAgentBidsData | null
  /** His team's depth chart at his spot, with where each player around him is in your leagues (depthChartBackups.ts). */
  depthChart?: DepthChartView | null
  /** Where he is yours: the other teams he would start for (AF Pro; whoStartsHimLoader.ts). */
  whoStartsHim?: WhoStartsHimData | null
  /** His market value over 30 days per book your leagues use; the nudge is AF Pro (valueTrendLoader.ts). */
  valueTrend?: ValueTrendData | null
  /**
   * NBA, NHL, MLB, college basketball and soccer: his value on each league's own board (playerBoardValues.ts), AF Pro.
   * A promise, so the page never waits for it. Null for football, which has `depth.leagueValues`.
   */
  boardValues?: Promise<PlayerBoardValues> | null
  /** Where each upcoming opponent ranks for points allowed to his position (matchupOutlookLoader.ts). */
  matchupOutlook?: MatchupOutlook | null
  /**
   * The server's clock, ISO. The trade window's "pitch now / not now" is read
   * against it so the sentence hydrates to what was rendered.
   */
  nowIso?: string
  /** His game this week, live or final, and his points in your leagues (liveGameBadgeLoader.ts). */
  liveGame?: LiveGameBadgeData | null
  /**
   * False on the public `/players/{slug}` surface when nobody is signed in.
   *
   * ⚠ THIS CHANGES WHY A SECTION IS EMPTY, WHICH IS THE WHOLE POINT. The
   * per-league loaders are handed no user and no league ids, so they correctly
   * report that they cannot cross-reference — but "we have no platform id for
   * this player" is a statement about our ingest, and to a signed-out visitor
   * the true statement is "you are not signed in". Showing the ingest reason to
   * a stranger reads as a broken product rather than as a locked door.
   *
   * Defaults to true so every existing signed-in call site is unchanged.
   */
  signedIn?: boolean
  /**
   * True on `/players/{slug}`, where this screen sits under the page's own heading and answer: no search rail
   * (the page has its own search and its own h1), and no phone sheet, which would cover the answer.
   */
  embedded?: boolean
  /**
   * A held DYNASTY league only: age / ROOKIE chips (and, devy / C2C, PROSPECT) beside each match, filed
   * under `markerKeyFor(match)`. One batched read by the page (lib/core-app/dynastyMarkerRead.ts); null
   * everywhere else, and the results render exactly as before.
   */
  dynastyMarkers?: Record<string, DynastyRosterMarker> | null
}

function Unavailable({ reason }: { reason: string }) {
  return <p className="af-pf-unavailable">{reason}</p>
}

/**
 * The detail headshot, with the one-letter placeholder as the fallback for a
 * missing image AND for one the CDN 404s. The failed src is remembered rather
 * than a boolean so a different player's image gets a fresh attempt.
 */
/**
 * The Sleeper CDN headshot, when the catalog row carries no image. Every NFL player with a Sleeper id
 * has one there; a miss falls through to the letter tile via `onError`, never a broken image.
 */
function headshotFor(player: { imageUrl: string | null; sleeperId?: string | null; sport: string }): string | null {
  if (player.imageUrl) return player.imageUrl
  return player.sport === 'NFL' && player.sleeperId ? `https://sleepercdn.com/content/nfl/players/thumb/${player.sleeperId}.jpg` : null
}

function Headshot({ src, name }: { src: string | null; name: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (!src || src === failedSrc) {
    return (
      <div className="af-pf-headshot af-pf-headshot--none" aria-hidden>
        {name.charAt(0)}
      </div>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="af-pf-headshot"
      src={src}
      alt=""
      width={72}
      height={72}
      onError={() => setFailedSrc(src)}
    />
  )
}

/**
 * One stat tile as a StatStrip item (components/core-app/primitives): value first, then the label
 * with its `?`, then why it is missing or what it is out of. The tile keeps `af-pf-tile` for the
 * redraft stylesheet and the tests; layout and type are the shared strip's.
 */
function pfTile({
  label,
  help,
  tip,
  state,
  value,
  tone,
  why = (reason) => reason,
}: {
  label: string
  help?: string
  /** The `?` beside the label, per the handoff's tooltip pattern. */
  tip?: { title: string; body: string }
  state?: SectionState<unknown>
  value?: string | null
  tone?: 'good' | 'warn' | 'bad'
  /** A loader's reason in the reader's language (`reasonText`); English as written by default. */
  why?: (reason: string) => string
}): StatItem {
  const missing = state ? !state.available : value == null
  return {
    key: label,
    className: 'af-pf-tile',
    label: (
      <>
        {label}
        {tip ? <HelpDot title={tip.title} body={tip.body} /> : null}
      </>
    ),
    value: value ?? null,
    missing,
    tone,
    reason: missing && state && !state.available ? why(state.reason) : help,
  }
}

/*
 * The signed-out replacement for a per-league section's reason is `signInReason` in
 * playerFinderCopy.ts: one sentence, and it names what is behind the door rather than just asking
 * for a sign-in — the sections it covers are the reason this page is worth an account at all.
 */

/** "Sleeper and ESPN", "Sleeper, ESPN and Yahoo" — "y" in Spanish. */
function listPlatforms(platforms: string[], language: string): string {
  return platformListText([...new Set(platforms.map(platformLabel))], language)
}

/** Green is for a lineup that is right, so a starter who should come out is not green. */
function slotTone(r: LeagueRow): 'good' | 'warn' | 'bad' | 'none' {
  const tone = rowTone(r)
  if (tone === 'bad' || tone === 'warn') return tone
  if (r.slot.slot === 'STARTER') return 'good'
  return r.slot.slot === 'IR SLOT' ? 'warn' : 'none'
}

/**
 * One row of "Every platform, every league": the league slot joined to its
 * impact row (league-scored points) and, in a league of yours, to the phone's card for it.
 *
 * 🛑 THE CARD IS WHERE THE ROW'S ADVICE COMES FROM. Until 2027-01-01 the row worked out its own, and had no answer
 * for a starter who should come out: a man ruled out read "Nothing to do" on a laptop while the phone said to bench him.
 */
type LeagueRow = {
  slot: LeagueSlot
  impact: LeagueImpact | undefined
  card: LeagueActionCard | null
  held: boolean
}

const ROW_RANK: Record<string, number> = { bad: 0, warn: 1, none: 2, good: 3, other: 4 }

/** Up to this many "someone else has him" rows render inline in the cross-league table. */
export const OTHERS_FOLD_AFTER = 3

/**
 * The every-league list under one counting line that opens and closes it (2026-11-13 guide). Open by
 * default — an injury alert opens the page FOR this list. With no count to show (a held league, signed
 * out, rosters unread) the list renders as it always did.
 */
function EveryLeagueFold({ summary, toggleLabel, children }: { summary: string | null; toggleLabel: string; children: ReactNode }) {
  if (!summary) return <>{children}</>
  return (
    <details className="af-pfg-leagues" open data-testid="finder-every-league">
      <summary className="af-pfg-count" title={toggleLabel}>
        <span className="af-pfg-count-text">{summary}</span>
        <span className="af-pfg-count-caret" aria-hidden>
          ▾
        </span>
      </summary>
      {children}
    </details>
  )
}

function rowTone(r: LeagueRow): 'bad' | 'warn' | 'none' | 'good' | 'other' {
  if (!r.card) return 'other'
  const need = needOf(r.card)
  if (need === 'change') return r.card.say?.kind === 'offIr' ? 'warn' : 'bad'
  if (need === 'check') return 'warn'
  return r.slot.slot === 'STARTER' ? 'good' : 'none'
}

/** Advice with something to add under the league's name. "Nothing to do" in the last column says the rest. */
function rowSays(card: LeagueActionCard): boolean {
  const kind = card.say?.kind
  return needOf(card) !== 'settled' || kind === 'started' || kind === 'locked' || kind === 'partnerStarted'
}

function rowAction(r: LeagueRow, last: string, t: FinderCopy, language: string): ReactNode {
  if (!r.card) {
    return (
      <Link href={`/core/trades?league=${encodeURIComponent(r.slot.leagueId)}`} className="af-pf-link">
        {t.tradeFor(last)}
      </Link>
    )
  }
  const need = needOf(r.card)
  if (r.card.say?.kind === 'stayIr') return <span className="af-pf-nothing">{t.onIr}</span>
  if (need === 'settled') {
    const over = r.card.say?.kind === 'stayBench' ? r.impact?.startOver : null
    return over && over.delta <= 0 ? (
      <span className="af-pf-nothing" title={t.projectsHigher(over.name)}>
        {t.benchIsRight}
      </span>
    ) : (
      <span className="af-pf-nothing">{t.nothingToDo}</span>
    )
  }
  // The phone's button. Filled only when we recommend the change.
  if (r.card.primary) return <ActionButton a={r.card.primary} last={last} className={need === 'change' ? 'af-btn af-pf-row-go' : 'af-pf-link'} />
  // No screen to open. In a league that needs something, the line under its name says what.
  if (need !== 'unknown') return null
  return (
    <span className="af-pf-nothing" title={r.impact && !r.impact.afPoints.available ? reasonText(r.impact.afPoints.reason, language) : undefined}>
      {t.noCall}
    </span>
  )
}

/* 2026-11-20: what the player's "More detail" fold holds, named in a few words (MoreDetail `note`). */
const workspaceMessages = defineMessages({
  en: {
    compare: 'Compare', cancel: 'Cancel', choose: 'Choose', selected: 'Selected',
    pairing: (name: string) => 'Compare ' + name + ' with another player',
    clear: 'Clear search',
    comparePair: (name: string, other: string) => 'Compare ' + name + ' with ' + other,
  },
  es: {
    compare: 'Comparar', cancel: 'Cancelar', choose: 'Elegir', selected: 'Elegido',
    pairing: (name: string) => 'Compara a ' + name + ' con otro jugador',
    clear: 'Borrar búsqueda',
    comparePair: (name: string, other: string) => 'Comparar a ' + name + ' con ' + other,
  },
})

function matchRef(match: PlayerMatch) {
  return playerRef(match.sport, match.externalId, match.source)
}

const finderMoreDetailMessages = defineMessages({
  en: {
    note: 'Market value · this season · season stats',
    noteDated: (value: boolean): string => (value ? 'Market value · season stats' : 'Season stats'),
  },
  es: {
    note: 'Valor de mercado · esta temporada · estadísticas por temporada',
    noteDated: (value: boolean): string => (value ? 'Valor de mercado · estadísticas por temporada' : 'Estadísticas por temporada'),
  },
})

export function PlayerFinder({
  query,
  sport = null,
  matches,
  detail: loaded,
  leagueCount,
  selectedLeagueId = null,
  leagueView: loadedView = null,
  comparisonLeagueView = null,
  recent = [],
  trendingAdds = null,
  tradeVisual = null,
  presence = null,
  windows = null,
  windowsUnread = 0,
  triage = null,
  compare = null,
  compareRequested = false,
  depthAccess = null,
  depth = null,
  shares = null,
  homeSports = [],
  following = null,
  followingPlayer = null,
  weeklyMvp = null,
  trendingFreeIn = null,
  leagueShares = null,
  pickLeagues = [],
  savedPicks = null,
  freeAgentBids = null,
  depthChart = null,
  whoStartsHim = null,
  valueTrend = null,
  boardValues = null,
  matchupOutlook = null,
  nowIso = new Date().toISOString(),
  liveGame = null,
  signedIn = true,
  embedded = false,
  dynastyMarkers = null,
}: PlayerFinderProps) {
  const { language } = useOptionalLanguage()
  const injuryStatus = loaded?.injury.available ? loaded.injury.data.status : null
  // Not playing this week: a bye by the slate's shape, or absent from the schedule (byeStatus.ts keeps the two apart).
  const byeState = loaded ? byeStatus(loaded.player.team, loaded.kickoffs ?? {}, loaded.scheduleWeek?.week ?? null, loaded.kickoffsUnresolved ?? 0) : 'unknown'
  /*
   * What the week's kickoffs cannot tell a lineup call: his game is on now (a sport read by date has no kickoff
   * map), or he has none this week. Every start/sit answer on this page gets the same one, so no two can differ.
   */
  const gameState: 'live' | 'idle' | null =
    loaded?.nextGames?.available && loaded.nextGames.data.live ? 'live' : loaded && (!loaded.player.team || byeState === 'bye' || byeState === 'no-game') ? 'idle' : null
  // Can he play, for every start and sit answer below. The chip beside his name keeps its own words (`ready`).
  const standing = lineupStanding(injuryStatus, loaded?.injury.available === true)
  const playTone = lineupTone(standing)
  /*
   * He will not play, so nothing below may show the projection he had or compare anybody with it (notPlaying.ts). Decided
   * once, here, and everything reads `detail`.
   */
  const outThisWeek = playTone === 'bad' || gameState === 'idle'
  const detail = loaded && outThisWeek ? withoutHisPoints(loaded) : loaded
  const leagueView = loadedView && loadedView.afPoints.available && outThisWeek
    ? { ...loadedView, afPoints: { available: false as const, reason: NOT_PLAYING_REASON } } : loadedView
  const workspace = messagesFor(workspaceMessages, language)
  const t = finderCopy(language)
  const g = messagesFor(finderGuideMessages, language)
  const moreDetailCopy = messagesFor(finderMoreDetailMessages, language)
  const pageCopy = messagesFor(playerPageMessages, language)
  /* The home's headline: how many of your starters may not play, when the game-day read is on the page. */
  const flaggedStarters = triage?.available ? triage.data.rows.length : null
  const homeTitle = flaggedStarters == null ? g.homeTitle : flaggedStarters > 0 ? g.homeFlagged(flaggedStarters) : g.homeClear
  const [selection, setSelection] = useState<{ key: string; ref: string } | null>(null)
  const [position, setPosition] = useState<{ key: string; value: string | null } | null>(null)
  const resultKey = JSON.stringify([query, sport, selectedLeagueId, signedIn, detail?.player.externalId])
  const matchPos = position?.key === resultKey ? position.value : null
  function setMatchPos(value: string | null) { setPosition({ key: resultKey, value }) }
  /** A loader's reason, in the reader's language (whole, or English as written). */
  const why = (reason: string) => reasonText(reason, language)
  const depthLocked = depthAccess?.unlocked === false
  /*
   * Swap the ingest-level reason for the sign-in one on exactly the sections
   * that are gated. Everything else on this screen — bio, injury, projection,
   * season statistics — is public sports data and keeps its real reason.
   */
  const gatedReason = (state: SectionState<unknown> | { available: false; reason: string }) =>
    !signedIn ? t.signInReason : why((state as { reason: string }).reason)

  const leagueParam = selectedLeagueId ? `&league=${encodeURIComponent(selectedLeagueId)}` : ''
  const sportParam = sport ? `&sport=${sport}` : ''

  // ── Derived, once, from the loaders' output ──────────────────────────────
  /*
   * League mode: everything below is scoped to the held league. The page's
   * loaders already narrowed their reads to it; this filter is what keeps the
   * screen honest if a loader ever returns more than it was asked for.
   */
  const leagueMode = Boolean(signedIn && selectedLeagueId)
  // The signed-in home with no player open: "My players" (2026-10-08).
  const myPlayersHome = Boolean(signedIn && !detail && !compareRequested)
  const inScope = (leagueId: string) => !leagueMode || leagueId === selectedLeagueId
  // The table's "someone else has him" rows fold once there are more than OTHERS_FOLD_AFTER of them.
  const [showOtherRows, setShowOtherRows] = useState(false)

  /*
   * Compare links. `vs` holds the second player; Swap turns the pair round and
   * Clear drops back to the single card. Every match row offers itself as the
   * second name while a player is open.
   */
  const detailRef = detail ? playerRef(detail.player.sport, detail.player.externalId, detail.player.source) : null
  const compareRef = compare ? playerRef(compare.player.sport, compare.player.externalId, compare.player.source) : null
  const vsHref = (ref: string) =>
    detailRef ? `/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(detailRef)}&vs=${encodeURIComponent(ref)}${sportParam}${leagueParam}` : null
  const swapHref =
    detailRef && compareRef && compare
      ? `/core/players?q=${encodeURIComponent(compare.player.name)}&player=${encodeURIComponent(compareRef)}&vs=${encodeURIComponent(detailRef)}${sportParam}${leagueParam}`
      : '/core/players'
  const clearHref = detailRef ? `/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(detailRef)}${sportParam}${leagueParam}` : '/core/players'

  /** The trade visual's opening package, for the pitch on the trade-window card. */
  const pitchPackage: PitchPackage =
    tradeVisual?.available && tradeVisual.data.recommended
      ? { give: tradeVisual.data.recommended.give.map((a) => a.name), fairness: tradeVisual.data.recommended.fairness }
      : null
  const allLeaguesHref = detail
    ? `/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(playerRef(detail.player.sport, detail.player.externalId, detail.player.source))}${sportParam}`
    : '/core/players'

  const impactRows: LeagueImpact[] = (detail?.impact.available ? detail.impact.data : []).filter((i) =>
    inScope(i.leagueId)
  )
  const impactById = new Map(impactRows.map((i) => [i.leagueId, i]))
  const composedMoves: PlayerMove[] = detail
    ? composePlayerMoves({
        playerName: detail.player.name,
        injuryStatus,
        impact: impactRows,
        freeAgents: (detail.recommendedMoves.available ? detail.recommendedMoves.data : []).filter((m) =>
          inScope(m.leagueId)
        ),
        // Legal moves only (2026-09-06): a swap the platform would refuse right now is marked locked.
        kickoffs: detail.kickoffs ?? {},
        nowIso,
        playerTeam: detail.player.team,
        // Out, or mid-game when he cannot be moved: either way, not "swap him in".
        notPlaying: gameState !== null || playTone === 'bad',
      })
    : []
  // Off IR only when he can play now, which is what his league card says too.
  const moves = composedMoves.filter((m) => m.parts?.kind !== 'ir' || (gameState === null && playTone !== 'bad'))
  // What to do about him in each of your leagues: the phone's cards, the table and the boxes below all read this.
  const adviceByLeague = detail && signedIn ? leagueCardAdvice({ detail, standing, gameState, locked: depthLocked, nowIso }) : new Map<string, LeagueCardAdvice>()
  const readyBase = detail ? readiness(injuryStatus, detail.injury.available) : null
  // Basketball, hockey and baseball: the loader sends his games by date (finderNextGames.ts), and football's week, lock and inactive list do not apply.
  const byDate = Boolean(detail?.nextGames)
  // Out inside the last two hours before his kickoff is the inactive list; the chip says so (pregameInactive.ts).
  const inactive =
    detail?.injury.available && detail.game?.available && !byDate ? pregameInactive(detail.injury.data.status, asIso(detail.injury.data.reportedAt), detail.game.data.kickoff) : null
  const ready = inactive && readyBase ? { tone: 'bad' as const, label: 'Inactive' } : readyBase
  const last = detail ? (detail.player.name.trim().split(/\s+/).slice(-1)[0] ?? detail.player.name) : ''

  // Per-league value (AF Pro): null for a locked viewer, which drops the column entirely.
  const leagueValues = depth?.leagueValues ?? null
  const leagueRows: LeagueRow[] = (detail?.leagues.available ? detail.leagues.data : [])
    .filter((slot) => inScope(slot.leagueId))
    .map((slot) => ({
      slot,
      impact: impactById.get(slot.leagueId),
      card: slot.isYours ? cardForYours(slot, adviceByLeague.get(slot.leagueId)) : null,
      held: slot.leagueId === selectedLeagueId,
    }))
    /*
     * The held league first, then what needs you: a wrong slot outranks a right
     * one, and a league where someone else has him comes last — it is context
     * for a trade, not a lineup to fix.
     */
    .sort((a, b) => {
      if (a.held !== b.held) return a.held ? -1 : 1
      return ROW_RANK[rowTone(a)] - ROW_RANK[rowTone(b)]
    })

  const yoursCount = leagueRows.filter((r) => r.slot.isYours).length
  const yourCards = leagueRows.flatMap((r) => (r.card ? [r.card] : []))
  // "He is where he should be in every league" is said only when we know it of every league.
  const allSettled = yourCards.every((c) => needOf(c) === 'settled')
  /*
   * Guap, 2026-10-08: "I only need the few leagues I have him on my roster." A 65-league manager
   * read 4 rows of his and 52 of other people's. Yours (and the held league) always show; the rest
   * fold behind one toggle past OTHERS_FOLD_AFTER — still there for a trade, no longer the page.
   */
  const otherRowCount = leagueRows.filter((r) => !r.slot.isYours && !r.held).length
  const foldOtherRows = !leagueMode && otherRowCount > OTHERS_FOLD_AFTER
  const shownRows = foldOtherRows && !showOtherRows ? leagueRows.filter((r) => r.slot.isYours || r.held) : leagueRows
  const shownLeagueIds = shownRows.map((r) => r.slot.leagueId)
  /*
   * The phone's league cards (2026-10-08, leagueActions.ts): the same rows as the table plus every
   * league where he is free, each with its one-tap move. Cross-league view only — a held league
   * already has its ownership card and the sticky bar. On a phone they replace the table.
   */
  const leagueCards =
    detail && signedIn && !leagueMode && detail.leagues.available
      ? buildLeagueCards(shownRows.map((r) => r.slot), freeAgentBids?.rows ?? [], {
          advice: adviceByLeague,
          notExpected: standing === 'doubtful' ? 'doubtful' : playTone === 'bad' ? 'ruledOut' : null,
        })
      : []
  const cardProj: Record<string, string | null> = {}
  for (const r of leagueRows) cardProj[r.slot.leagueId] = r.impact?.afPoints.available ? r.impact.afPoints.data.points.toFixed(1) : null
  const ac = leagueActionsCopy(language)
  /*
   * The fun layer (2026-10-08, playerFun.ts): exposure across the leagues the finder reads (not in a
   * held league — "1 of 1" is not exposure), his form from the season the card already loaded, and
   * the coin flips in your non-best-ball leagues, each with that league's verified lineup screen.
   */
  const exposure = detail && signedIn && !leagueMode ? exposureOf(yoursCount, leagueCount) : null
  const form = depth?.season.available ? formOf(depth.season.data.weeks) : null
  const bestBallLeagues = new Set(leagueRows.filter((r) => r.slot.bestBall).map((r) => r.slot.leagueId))
  const flips = detail && signedIn ? coinFlipsOf(impactRows.filter((i) => !bestBallLeagues.has(i.leagueId)), detail.player.name) : []
  const flipLink = (leagueId: string): FlipLink | null => {
    const s = leagueRows.find((r) => r.slot.leagueId === leagueId)?.slot
    if (!s) return null
    const l = lineupFixLink({ id: s.leagueId, platform: s.platform, sport: s.sport, platformLeagueId: s.platformLeagueId, season: s.season, name: s.leagueName, teamId: s.teamExternalId })
    return l ? { href: l.href, external: l.external, platformLabel: l.platformLabel } : null
  }
  const unmatched = (detail?.rosterCoverage.unmatched ?? []).filter((u) => inScope(u.leagueId))

  // The league strip: every league in scope as one chip — cross-league view only (leagueStrip.ts).
  const stripChips =
    detail && signedIn && !leagueMode && detail.leagues.available
      ? buildLeagueStrip({
          leagues: pickLeagues,
          scope: savedPicks,
          slots: detail.leagues.data,
          unmatched: detail.rosterCoverage.unmatched,
          playerName: detail.player.name,
          readinessTone: ready?.tone ?? null,
        })
      : []
  const stripLeagueHref = (leagueId: string) =>
    detail
      ? `/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(playerRef(detail.player.sport, detail.player.externalId, detail.player.source))}${sportParam}&league=${encodeURIComponent(leagueId)}`
      : '/core/players'

  /*
   * Game day (2026-09-06). His kickoff is the lock every league row counts
   * down to; when the feed says Questionable / Doubtful / Out, the card leads
   * with it and one Open-lineup button per league where he is in YOUR
   * starting lineup. Starting is the impact row's word when it has one, else
   * the slot's.
   */
  // Football only: whether a basketball or hockey league locks him at his game or for the week is not on file here.
  const gameKickoff = detail?.game?.available && !byDate ? detail.game.data.kickoff : null
  const gameDayStatus = ready && (ready.tone === 'bad' || ready.tone === 'warn') ? ready : null
  const byeMarkBase = byeChip(byeState, detail?.scheduleWeek?.week ?? null)
  const byeMark = byeMarkBase && (byeState === 'bye' || byeState === 'no-game') ? { ...byeMarkBase, kind: byeState } : null
  const injuryReportedAt = detail?.injury.available ? asIso(detail.injury.data.reportedAt) : null
  const startingLeagues: GameDayLeague[] = leagueRows
    // Best ball has no lineup to open: the platform picks the scoring lineup itself (leagueBestBall.ts).
    .filter((r) => r.slot.isYours && !r.slot.bestBall && (r.impact ? r.impact.isStarting : r.slot.slot === 'STARTER'))
    .map((r) => ({
      leagueId: r.slot.leagueId,
      leagueName: r.slot.leagueName,
      platform: r.slot.platform,
      link: lineupLink({
        id: r.slot.leagueId,
        platform: r.slot.platform,
        sport: r.slot.sport,
        platformLeagueId: r.slot.platformLeagueId,
        season: r.slot.season,
        name: r.slot.leagueName,
        teamId: r.slot.teamExternalId,
      }),
    }))
  const benchedCount = yoursCount - startingLeagues.length
  /*
   * The every-league count (2026-11-13 guide). Starting counts every league where he is in your lineup,
   * best ball included — the game-day banner's list leaves best ball out because it has no lineup to open.
   */
  const leagueCount4 =
    detail && signedIn && !leagueMode && detail.leagues.available
      ? leagueCountOf({
          yours: yoursCount,
          of: leagueCount,
          starting: leagueRows.filter((r) => r.slot.isYours && (r.impact ? r.impact.isStarting : r.slot.slot === 'STARTER')).length,
          others: leagueRows.filter((r) => !r.slot.isYours).length,
        })
      : null
  const countPlatforms = detail && detail.player.platforms.length > 0 ? listPlatforms(detail.player.platforms, language) : null
  const leagueCountText = leagueCount4
    ? `${leagueCount4.yours > 0 ? g.countYours(leagueCount4) : g.countNone(leagueCount4.of)}${leagueCount4.yours > 0 && countPlatforms ? g.countOn(countPlatforms) : ''}${leagueCount4.others > 0 ? g.countOthers(leagueCount4.others) : ''}`
    : null
  const elsewhereCount = leagueRows.filter((r) => !r.slot.isYours).length
  // In league mode the header's numbers are the league's own, when we have them.
  const leagueProj = leagueMode && leagueView ? leagueView.afPoints : null
  /*
   * AllFantasy's own engine. League-free from the loader (PPR); carried into a league's scoring here
   * with the provider's generic and league numbers this screen already holds — the same carry-over
   * every /core surface uses, so the AF here matches the AF on My Team for the same league.
   */
  const afPpr = detail?.afProjection?.available ? detail.afProjection.data.points : null
  const providerGeneric = detail?.projection.available ? detail.projection.data.points : null
  const afIn = (leaguePoints: number | null | undefined): number | null =>
    afEngineForLeague(
      afPpr == null ? null : { projectedPoints: afPpr, position: detail?.player.position ?? null },
      providerGeneric,
      leaguePoints ?? null,
    )
  const afTile =
    afPpr == null
      ? null
      : leagueProj
        ? afIn(leagueProj.available ? leagueProj.data.points : null)
        : afPpr
  const leagueRank = leagueMode && leagueView ? leagueView.positionRank : null
  const otherMatches = detail
    ? matches.filter((m) => !(m.externalId === detail.player.externalId && m.sport === detail.player.sport))
    : matches

  const compareEntry = useRef<HTMLDivElement>(null)
  const router = useRouter()
  const [sheet, setSheet] = useOptimistic(Boolean(detail && signedIn && !embedded))
  const searchParams = new URLSearchParams()
  if (query.trim()) searchParams.set('q', query)
  if (sport) searchParams.set('sport', sport)
  if (selectedLeagueId) searchParams.set('league', selectedLeagueId)
  const sheetCloseHref = '/core/players' + (searchParams.size ? '?' + searchParams.toString() : '')
  // Release the scroll lock and chat immediately, even on a slow results fetch.
  // A cancelled transition restores the current sheet. Modified clicks stay native.
  const closeSheet = (event: { preventDefault(): void }) => {
    event.preventDefault()
    startTransition(() => {
      setSheet(false)
      router.push(sheetCloseHref, { scroll: false })
    })
  }
  searchParams.delete('q')
  const resetHref = '/core/players' + (searchParams.size ? '?' + searchParams.toString() : '')
  const searching = myPlayersHome && Boolean(query.trim())
  const first = searching && !depthLocked && selection?.key === resultKey
    ? matches.find(m => matchRef(m) === selection.ref) : null
  const pool = first ? matches.filter(m => m.sport === first.sport) : matches
  const comparable = new Set<string>()
  const seenSport = new Set<string>()
  for (const m of matches) {
    if (seenSport.has(m.sport)) comparable.add(m.sport)
    seenSport.add(m.sport)
  }
  const posOptions = matchPositions(pool)
  // A new search keeps the component mounted; a pick that matches nobody in it falls back to All.
  const activePos = matchPos && posOptions.includes(matchPos) ? matchPos : null
  /*
   * Your players first in a search (2026-11-13 guide): a team search lists the whole club, and the ones
   * you roster are the ones a game-day search is for. Marked from the shares board's rows, which are your
   * most-rostered players — a mark is a fact, its absence claims nothing.
   */
  const yourLeaguesBy = new Map<string, number>()
  if (shares?.available) for (const r of shares.data.rows) if (r.player.sleeperId) yourLeaguesBy.set(`${r.player.sport}|${r.player.sleeperId}`, r.leagues)
  const yourLeagues = (m: PlayerMatch) => (m.sleeperId ? yourLeaguesBy.get(`${m.sport}|${m.sleeperId}`) ?? 0 : 0)
  const filteredMatches = activePos ? pool.filter((m) => (m.position ?? '').trim().toUpperCase() === activePos) : pool
  const leagueSwitch = signedIn && (pickLeagues.length > 0 || selectedLeagueId) && (
    <PlayerLeagueSwitch key={resultKey} leagues={pickLeagues} selected={selectedLeagueId}
      saved={savedPicks} query={query} sport={sport} player={detailRef} vs={compareRef} />
  )
  const shownMatches = yourLeaguesBy.size > 0 ? [...filteredMatches].sort((a, b) => Number(yourLeagues(b) > 0) - Number(yourLeagues(a) > 0)) : filteredMatches
  return (
    <div className={`af-core af-pf af-pf--2a${myPlayersHome ? ' af-pf--home' : ''}`} data-workspace={myPlayersHome ? searching ? "results" : "home" : undefined} data-public={!signedIn} data-has-detail={Boolean(detail)} data-embedded={embedded || undefined} data-sheet={sheet || undefined}>
      {/* Phones: the search, within thumb reach once it scrolls away. The league-mode bar and the sheet own that lane. */}
      {(detail && leagueView) || sheet || embedded ? null : <PhoneSearchDock />}
      {/* ── Search rail (360px) ─────────────────────────────────────── */}
      {/*
        The rail owns the search, the matches and the live-data promise. h1 is
        "Player Finder" and the player name is h2 — the SEO order the handoff
        specifies.
      */}
      {embedded ? null : (
      <aside className="af-pf-rail" aria-label={t.railLabel}>
        <PageHeader className="af-pf-head" titleClassName="af-pf-title" title={t.h1} />
        {/*
          The search box: a GET form as before, with suggestions as you type
          layered on top (2026-09-05). See PlayerSearchBox for the rate-limit
          behaviour and why the form never depends on the suggestions.
        */}
        {!sheet && leagueSwitch}
        <PlayerSearchBox query={query} sport={sport} selectedLeagueId={selectedLeagueId} signedIn={signedIn} />

        {/*
          ── Matches ─────────────────────────────────────────────────
          Suppressed entirely on the public page, where there is no query and
          nothing to match: a "MATCHES · 0" header above "type at least two
          characters" is the search box restating itself, and on a page a
          stranger landed on from Google it reads as a failed search they never
          ran.

          On a phone with a player already resolved, the full card is hidden
          and the OTHER matches collapse to a chip row under the search — the
          player card is what the screen was opened for, and it goes first.
        */}
        {(signedIn || matches.length > 0) && !(myPlayersHome && matches.length === 0 && query.trim() === '') ? (
          <section className={`af-card af-pf-matches${detail ? ' af-pf-d-only' : ''}`}>
            <header className="af-pf-section-head">
              <h2 className="af-label">{t.matches(shownMatches.length)}</h2>
              {searching && <Link className="af-pick-reset" href={resetHref}>{workspace.clear}</Link>}
            </header>

            {matches.length === 0 ? (
              <p className="af-pf-unavailable">
                {query.trim().length < 2 ? t.typeTwo : t.noMatch(query)}
              </p>
            ) : (
              <>
              {first && (
                <div className="af-pick-pair">
                  <span role="status">{workspace.pairing(first.name)}</span>
                  <button type="button" onClick={() => setSelection(null)}>{workspace.cancel}</button>
                </div>
              )}
              {posOptions.length > 1 ? <MatchPositionFilter options={posOptions} value={activePos} onChange={setMatchPos} total={pool.length} /> : null}
              <DynastyMarkersScope markers={dynastyMarkers}>
              <ul className="af-pf-match-list">
                {shownMatches.map((m) => (
                  <li key={matchRef(m)} className="af-pf-match-li" data-selected={first === m || undefined}>
                    <Link
                      // Sport-qualified: `externalId` alone is ambiguous across
                      // sports and opened whichever athlete came back first.
                      href={`/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(playerRef(m.sport, m.externalId, m.source))}${sportParam}${leagueParam}`}
                      className="af-pf-match"
                      aria-label={[
                        m.name,
                        [m.position, m.team].filter(Boolean).join(' · ') || t.noPosition,
                        m.sport !== 'NFL' && m.sport,
                        yourLeagues(m) > 0 && g.yoursTag(yourLeagues(m)),
                      ].filter(Boolean).join(', ')}
                      data-active={
                        detail?.player.externalId === m.externalId && detail?.player.sport === m.sport
                      }
                    >
                      <span className="af-pf-match-pos" data-rd-pos={redraftCorePosTone(m.sport, m.position) ?? undefined}>
                        {m.position ?? '–'}
                      </span>
                      <PlayerAvatar src={m.imageUrl} name={m.name} size={32} />
                      <span className="af-pf-match-text">
                        {/* Held dynasty league: age / ROOKIE / PROSPECT after the name (the name alone otherwise). */}
                        <DynastyNameLine markerKey={markerKeyFor(m)}>
                          <span className="af-pf-match-name">{m.name}</span>
                        </DynastyNameLine>
                        <span className="af-pf-match-meta">
                          {m.position || m.team ? (
                            <>
                              <span className="af-pick-meta-position">{m.position ?? ''}{m.position && m.team ? ' · ' : ''}</span>
                              {m.team ? (
                                <>
                                  <TeamLogo sport={m.sport} team={m.team} />
                                  {m.team}
                                </>
                              ) : null}
                            </>
                          ) : (
                            t.noPosition
                          )}
                          {m.sport !== 'NFL' ? ` · ${m.sport}` : ''}
                          {yourLeagues(m) > 0 ? <span className="af-pfg-yours"> · {g.yoursTag(yourLeagues(m))}</span> : null}
                        </span>
                      </span>
                    </Link>
                    {searching && !depthLocked && comparable.has(m.sport) && (
                      first && first !== m ? (
                        <Link className="af-pick-compare" prefetch={false}
                          href={`/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(matchRef(first))}&vs=${encodeURIComponent(matchRef(m))}${sportParam}${leagueParam}`}
                          aria-label={workspace.comparePair(first.name, m.name)}>{workspace.choose} →</Link>
                      ) : (
                        <button type="button" className="af-pick-compare" aria-pressed={Boolean(first)}
                          aria-label={t.compareWithName(m.name)}
                          onClick={() => {
                            setMatchPos(null)
                            setSelection(first ? null : { key: resultKey, ref: matchRef(m) })
                          }}>{first ? workspace.selected : workspace.compare}</button>
                      )
                    )}
                    {/* The row as the second name — only while another player is open. */}
                    {detail && !(detail.player.externalId === m.externalId && detail.player.sport === m.sport) && vsHref(playerRef(m.sport, m.externalId, m.source)) ? (
                      <Link href={vsHref(playerRef(m.sport, m.externalId, m.source)) as string} className="af-pf-match-vs" aria-label={t.compareWithName(m.name)}>
                        vs
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
              </DynastyMarkersScope>
              </>
            )}
          </section>
        ) : null}

        {/*
          ── Recently searched ────────────────────────────────────────
          Per account (Guap, 2026-09-02), newest first, the player on screen
          excluded by the loader. Empty for a new account and when signed out,
          and then it renders nothing rather than an empty heading.
        */}
        {signedIn && recent.length > 0 ? (
          <section className="af-card af-pf-recent" aria-labelledby="af-pf-recent-h">
            <header className="af-pf-section-head">
              <h2 className="af-label" id="af-pf-recent-h">
                {t.recentlySearched}
              </h2>
            </header>
            <ul className="af-pf-match-list">
              {recent.map((r) => (
                <li key={`${r.sport}-${r.externalId}`}>
                  <Link
                    href={`/core/players?q=${encodeURIComponent(r.name)}&player=${encodeURIComponent(playerRef(r.sport, r.externalId))}${leagueParam}`}
                    className="af-pf-match af-pf-recent-row"
                  >
                    <PlayerAvatar src={r.imageUrl ?? null} name={r.name} size={32} />
                    <span className="af-pf-match-text">
                      <span className="af-pf-match-name">{r.name}</span>
                      <span className="af-pf-match-meta af-num">
                        {r.position || r.team ? (
                          <>
                            {r.position ?? ''}
                            {r.position && r.team ? ' · ' : ''}
                            {r.team ? (
                              <>
                                <TeamLogo sport={r.sport} team={r.team} />
                                {r.team}
                              </>
                            ) : null}
                          </>
                        ) : (
                          r.sport
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Most added this week across Sleeper-synced leagues (trendingAdds.ts) — everyone, signed in or not. */}
        <TrendingAdds data={trendingAdds} leagueParam={leagueParam} freeIn={trendingFreeIn} />

        {detail && otherMatches.length > 0 ? (
          <div className="af-pf-m-only af-pf-others" aria-label={t.otherMatches}>
            <span className="af-label">{t.alsoMatched}</span>
            {otherMatches.slice(0, 4).map((m) => (
              <span key={`${m.sport}-${m.externalId}`} className="af-pf-other-pair">
                <Link
                  href={`/core/players?q=${encodeURIComponent(query)}&player=${encodeURIComponent(playerRef(m.sport, m.externalId, m.source))}${sportParam}${leagueParam}`}
                  className="af-chip af-pf-other"
                >
                  {m.name}
                  {m.position ? <span className="af-pf-other-pos af-num">{m.position}</span> : null}
                </Link>
                {/* The same "vs" the desktop rows carry, joined to the chip so it reads as one pill. */}
                {vsHref(playerRef(m.sport, m.externalId, m.source)) ? (
                  <Link href={vsHref(playerRef(m.sport, m.externalId, m.source)) as string} className="af-chip af-pf-other-vs" aria-label={t.compareWithName(m.name)}>
                    vs
                  </Link>
                ) : null}
              </span>
            ))}
          </div>
        ) : null}

        {/*
          2026-11-14: the rail's foot no longer says "Stats, injuries and news come from live sports data —
          never an invented number." It is a claim about the product, not something a manager can use, and
          every number it vouched for already carries its own source line where it is drawn.
        */}
      </aside>
      )}

      {sheet ? <Link className="af-pf-psheet-backdrop" href={sheetCloseHref} onNavigate={closeSheet} aria-hidden tabIndex={-1} /> : null}
      <div className="af-pf-psheet" data-open={sheet || undefined}>
      {sheet ? (
        <div className="af-pf-psheet-bar">
          <span className="af-pf-psheet-grip" aria-hidden />
          <Link className="af-pf-psheet-close" href={sheetCloseHref} onNavigate={closeSheet}>
            {t.backToResults}
          </Link>
        </div>
      ) : null}
      <section className="af-pf-main" aria-label={t.mainLabel}>
        {sheet && leagueSwitch}
        {/* ── Game day home: your flagged starters, before any search ──── */}
        {/* Pick the leagues the finder reads — only on the all-leagues home; a held league is the switcher's. */}
        {/*
          "My players" (Guap, 2026-10-08): the home leads with YOUR players — who is flagged today, who
          you roster most, who you follow — instead of an empty search card. On a phone the rail's
          recent and trending lists drop below this (af-player-finder.css `.af-pf--home`).
        */}
        {myPlayersHome && (!searching || matches.length === 0 || flaggedStarters != null) && (!leagueMode || flaggedStarters != null) ? (
          <header className="af-pf-home-head">
            {/* What the page is for (2026-11-13 guide): game-day alerts land here; search by name or team. */}
            <h2 className="af-display af-pf-home-title" data-testid="pf-home-title">{homeTitle}</h2>
            {/* No sub-line (2026-11-24, the simplify pass): the search box right above says what it does. */}
          </header>
        ) : null}
        {/* Push reaches 2 of 42 managers (2026-10-10); ask here on the days the game-day banner does not. */}
        {/* One tab per sport your leagues are in (2026-11-11): every list below is read for that sport's leagues. */}
        {myPlayersHome ? <HomeSportTabs sports={homeSports} active={sport} leagueId={selectedLeagueId} /> : null}
        {/* Game day first (2026-11-13 guide): your flagged starters sit right under the search; extras below. */}
        {!detail && signedIn && triage ? <GameDayTriage state={triage} nowIso={nowIso} leagueCount={leagueCount} /> : null}
        {/* Keep search results ahead of optional notifications. */}
        {!detail && signedIn && shares ? <PlayerSharesBoard state={shares} league={leagueShares} valuesLocked={depthLocked} /> : null}
        {myPlayersHome ? <FollowingBoard data={following} /> : null}
        {!detail && signedIn && !selectedLeagueId && pickLeagues.length > 1 ? <LeaguePicker leagues={pickLeagues} saved={savedPicks} /> : null}
        {myPlayersHome ? <WeeklyMvpCard mvp={weeklyMvp} /> : null}
        {myPlayersHome && !searching ? <PushAsk placement="finder_home" notOnGameDays /> : null}

        {detail && compareRequested && depthAccess && depthLocked ? (
          <CoreDepthLock access={depthAccess} what={lockSubjectText('Side-by-side compare', language)} lang={language} />
        ) : null}

        {/* ── Detail ────────────────────────────────────────────────── */}
        {detail && compare ? (
          <CoreDepthGate access={depthAccess} lang={language}>
            <PlayerCompare
              a={detail}
              b={compare}
              sport={sport}
              viewA={leagueView}
              viewB={comparisonLeagueView}
              query={query}
              selectedLeagueId={selectedLeagueId ?? null}
              signedIn={signedIn}
              swapHref={swapHref}
              clearHref={clearHref}
            />
          </CoreDepthGate>
        ) : detail ? (
          <section className="af-card af-pf-detail">
            <header className="af-pf-detail-head">
              <Headshot src={headshotFor(detail.player)} name={detail.player.name} />

              <div className="af-pf-identity">
                <div className="af-pf-name-row">
                  <h2 className="af-display af-pf-name">{detail.player.name}</h2>
                  {/*
                    Readiness, from the injury feed. No row means no chip — the
                    injury section below says "no designation on file", which is
                    not the same claim as READY.
                  */}
                  {ready ? (
                    <span className="af-chip af-num af-pf-ready" data-tone={ready.tone}>
                      {designationText(ready.label, language)}
                      {detail.injury.available &&
                      detail.injury.data.description &&
                      detail.injury.data.description.length <= 28
                        ? ` · ${detail.injury.data.description}`
                        : ''}
                    </span>
                  ) : null}
                  {/* Which way the designation is moving, and ESPN's estimated return (injuryTimeline.ts). */}
                  {ready ? <InjuryTimelineChip timeline={detail.injuryTimeline} /> : null}
                  {/* Not playing this week — beside readiness, since a Ready player on bye still scores nothing. */}
                  {byeMark ? (
                    <span className="af-chip af-num af-pf-ready af-pf-bye" data-tone={byeMark.tone}>
                      {coreUiCopy(byeMark.label, language)}
                    </span>
                  ) : null}
                  {/* His form (🔥 / 🧊 with a sparkline) and how much of your fantasy life rides on him (2026-10-08). */}
                  <FormSpark form={form} />
                  <ExposureChip exposure={exposure} />
                  {/* Follow him across every league: news, and when he is free in one of yours (2026-10-08). */}
                  {signedIn && followingPlayer !== null ? (
                    <FollowButton
                      sport={detail.player.sport}
                      sleeperId={detail.player.sleeperId}
                      externalId={detail.player.externalId}
                      playerName={detail.player.name}
                      following={followingPlayer}
                    />
                  ) : null}
                </div>
                <div className="af-pf-line">
                  {detail.player.position ?? ''}
                  {detail.player.team ? (
                    <>
                      {detail.player.position ? ' · ' : ''}
                      <TeamLogo sport={detail.player.sport} team={detail.player.team} size={18} />
                      {detail.player.team}
                    </>
                  ) : null}
                  {detail.player.number != null
                    ? `${detail.player.position || detail.player.team ? ' · ' : ''}#${detail.player.number}`
                    : ''}
                  {leagueMode && pickLeagues.length ? null : leagueMode ? (
                    <span className="af-pf-rostered">
                      {' · '}
                      {leagueView ? t.inLeague(leagueView.leagueName) : t.inThisLeague}
                      {' · '}
                      <Link href={allLeaguesHref} className="af-pf-all-leagues">
                        {t.allLeaguesLink}
                      </Link>
                    </span>
                  ) : signedIn && detail.leagues.available && leagueCountText ? null : signedIn && detail.leagues.available ? (
                    /* Said once (2026-11-13 guide): with the every-league count under him, this line would repeat it. */
                    <span className="af-pf-rostered">
                      {' · '}
                      {yoursCount > 0
                        ? t.onLeagues(
                            yoursCount,
                            leagueCount,
                            detail.player.platforms.length > 0 ? listPlatforms(detail.player.platforms, language) : null,
                          )
                        : t.notOnAny(leagueCount)}
                      {leagueRows.some((r) => !r.slot.isYours)
                        ? t.rosteredByOthers(leagueRows.filter((r) => !r.slot.isYours).length)
                        : ''}
                    </span>
                  ) : !signedIn ? (
                    <span className="af-pf-rostered">{t.signInAcross}</span>
                  ) : (
                    <span className="af-pf-rostered">{t.crossLeagueUnavailable}</span>
                  )}
                </div>
                <LeagueStrip chips={stripChips} leagueHref={stripLeagueHref} />
              </div>

              <span className="af-sync af-num" data-stale={detail.freshness.stale}>
                {detail.freshness.stale ? '⚠ ' : ''}
                {ageText(detail.freshness.label, language)}
              </span>
            </header>

            {sheet && detailRef && <button type="button" className="af-profile-compare" onClick={() => {
              const box = compareEntry.current?.querySelector('input[type=search]')
              if (box instanceof HTMLInputElement) {
                box.focus({ preventScroll: true })
                box.scrollIntoView({ block: 'center' })
              }
            }}>{workspace.compare} ↓</button>}

            {/* ── The league in context: who has him HERE ─────────────────── */}
            {detail && leagueView ? <LeagueOwnershipCard view={leagueView} playerName={detail.player.name} /> : null}
            {/* Phones: the same next move, pinned above the tab bar once the card's buttons scroll away. */}
            {detail && leagueView ? <StickyActionBar view={leagueView} playerName={detail.player.name} /> : null}
            {/* The trade visual, under the ownership card, when someone else has him here. NFL only: its packages price on the NFL chart. */}
            {!detail || !usesNflPrices(detail.player.sport) ? null : leagueView?.ownership.kind === 'other' && depthAccess && depthLocked ? (
              <CoreDepthLock access={depthAccess} what={tradingForSubject(detail.player.name, language)} lang={language} />
            ) : leagueView?.ownership.kind === 'other' && tradeVisual ? (
              <CoreDepthGate access={depthAccess} lang={language}>
                <TradeVisual state={tradeVisual} playerName={detail.player.name} />
              </CoreDepthGate>
            ) : null}

            {/* Game day: at-risk or out, with a kickoff on the schedule — the lock and the lineup buttons first. */}
            {signedIn && ((gameDayStatus && detail.game?.available) || (byeMark && !detail.game?.available)) ? (
              <GameDayBanner
                playerName={detail.player.name}
                status={gameDayStatus ?? (byeMark ? ready : null)}
                detail={detail.injury.available && detail.injury.data.description && detail.injury.data.description.length <= 28 ? detail.injury.data.description : null}
                reportedAt={injuryReportedAt}
                game={detail.game?.available ? detail.game.data : null}
                byDate={byDate}
                bye={detail.game?.available ? null : byeMark}
                inactive={inactive}
                nowIso={nowIso}
                starting={startingLeagues}
                benched={benchedCount}
                elsewhere={elsewhereCount}
              />
            ) : null}

            {/* Live or final: his game this week and his points in your leagues, as each platform scored them. */}
            <LiveGameBadge data={liveGame} nowIso={nowIso} />

            {/*
              The every-league list, right under the player (2026-11-13 guide): this is what an injury alert
              opens the page for, so it comes before his stats and news, under one line that counts it —
              "In 4 of your 12 leagues · starting in 3 · benched in 1" — which opens and closes the list.
            */}
            {/* The ownership read can resolve the held league even when the list has no row. */}
            {!(leagueMode && leagueView && !shownRows.length && !unmatched.length) && (
            <EveryLeagueFold summary={leagueCountText} toggleLabel={g.listToggle}>
            {/* Phones: your move in each league, one tap each — in place of the table below. */}
            <LeagueActionCards
              cards={leagueCards}
              playerName={detail.player.name}
              isTeam={isTeamDefense(detail.player.sport, detail.player.position)}
              proj={cardProj}
              value={(id) =>
                leagueValues?.[id] ? (
                  <span className="af-pf-value-inline af-num"> · {t.valueInline(leagueValues[id]!.value.toLocaleString(getAppIntlLocale()))}</span>
                ) : boardValues ? (
                  <BoardValue key={detailRef} values={boardValues} leagueId={id} inline lead=" · " />
                ) : null
              }
              footer={
                <>
                  {/* The table and its credit are hidden on a phone, so the cards carry their own. */}
                  {shownLeagueIds.some((id) => leagueValues?.[id]) ? <FantasyCalcCredit /> : null}
                  {boardValues ? <BoardValueNote key={detailRef} values={boardValues} leagueIds={shownLeagueIds} /> : null}
                  {foldOtherRows ? (
                    <button type="button" className="af-pf-rows-toggle" aria-expanded={showOtherRows} onClick={() => setShowOtherRows((v) => !v)}>
                      {showOtherRows ? t.hideOtherRows : t.showOtherRows(otherRowCount)}
                    </button>
                  ) : null}
                  {unmatched.length > 0 ? (
                    <p className="af-pf-unavailable af-pf-unmatched">
                      {t.notChecked(
                        unmatched.map((u) => u.leagueName),
                        [...new Set(unmatched.map((u) => platformLabel(u.platform)))].join(` ${t.and} `),
                      )}
                    </p>
                  ) : null}
                </>
              }
            />

            {/* ── Every platform, every league ──────────────────────── */}
            {/*
              ⚠ THIS IS THE DECISION TABLE, NOT A REFERENCE LIST. Slot truth beats
              projection: a bench or IR row with a good number is the headline
              problem, and it is coloured as one. Each row carries the league's
              OWN scoring result — never the feed number — and ends in where to
              fix it, or "nothing to do", or "trade for him" when someone else
              has him.
            */}
            <section className={`af-pf-block af-pf-leagues${leagueCards.length > 0 ? ' af-pf-d-only' : ''}`} aria-labelledby="af-pf-leagues-h">
              <header className="af-pf-block-head">
                <h3 className="af-pf-h3" id="af-pf-leagues-h">
                  {leagueMode ? t.inThisLeagueHeading : t.everyLeagueHeading}
                </h3>
                {/* Beside the h3, not in it (aria-labelledby). Replaces the column titles a phone never showed. */}
                <TopicTip topic="leagueTableColumns" />
                <p className="af-pf-block-sub">
                  {leagueMode ? (
                    <>
                      {t.slotStatusHere}{' '}
                      <Link href={allLeaguesHref} className="af-pf-all-leagues">
                        {t.allLeaguesLink}
                      </Link>
                    </>
                  ) : (
                    t.slotStatusNow
                  )}
                </p>
              </header>
              {/*
                ⚠ SIGNED OUT, "AVAILABLE WITH ZERO ROWS" IS NOT AN ANSWER. The
                loader is handed an empty league list and correctly returns an
                empty array marked available — but rendering that as "he is not
                rostered in any league you have connected" tells a stranger a
                fact about leagues they do not have. The signed-out branch is
                checked first for that reason.
              */}
              {!signedIn ? (
                <>
                  <Unavailable reason={t.signInReason} />
                  <Link href="/signup" className="af-btn af-pf-signin">
                    {t.connectLeague}
                  </Link>
                </>
              ) : detail.leagues.available ? (
                shownRows.length === 0 && unmatched.length > 0 ? null : shownRows.length === 0 ? (
                  <p className="af-pf-unavailable">
                    {leagueRows.length > 0 ? t.notOnYourRosters : leagueMode ? t.notOnRosterHere : t.notOnAnyRoster(leagueCount)}
                  </p>
                ) : (
                  <table className="af-pf-table">
                    <thead>
                      <tr>
                        <th className="af-label">{t.colLeague}</th>
                        <th className="af-label">{t.colSlot}</th>
                        <th className="af-label af-pf-col-status">{t.colStatus}</th>
                        <th className="af-label af-pf-col-proj">{t.colProj}</th>
                        <th className="af-label af-pf-col-proj af-pf-col-af">AF</th>
                        {leagueValues || boardValues ? <th className="af-label af-pf-col-value">{t.colValue}</th> : null}
                        <th className="af-label" />
                      </tr>
                    </thead>
                    <tbody>
                      {shownRows.map((r) => {
                        const l = r.slot
                        const tone = rowTone(r)
                        return (
                          <tr key={l.leagueId} data-tone={tone} data-held={r.held}>
                            <td className="af-pf-col-league">
                              <Link href={`/core?league=${encodeURIComponent(l.leagueId)}`} className="af-pf-league-name">
                                {l.leagueName}
                              </Link>
                              <span className="af-pf-league-meta">
                                <span className="af-platform af-platform-chip af-pfind-platform" data-platform={l.platform}>
                                  {l.platform}
                                </span>
                                {l.format ? <span>{l.format}</span> : null}
                                {!l.isYours ? (
                                  <span className="af-pf-owner">
                                    {l.owner
                                      ? t.rosteredBy(l.owner.ownerName ? `@${l.owner.ownerName}` : l.owner.teamName)
                                      : t.rosteredByAnother}
                                  </span>
                                ) : null}
                                {r.held ? <span className="af-pf-impact-held af-label">{t.thisLeagueBadge}</span> : null}
                                {/* The phone table has no room for a Value column; the number rides in the league cell there. */}
                                {leagueValues?.[l.leagueId] ? (
                                  <span className="af-pf-value-inline af-num">{t.valueInline(leagueValues[l.leagueId]!.value.toLocaleString(getAppIntlLocale()))}</span>
                                ) : boardValues ? (
                                  <BoardValue key={detailRef} values={boardValues} leagueId={l.leagueId} inline />
                                ) : null}
                              </span>
                              {r.card && rowSays(r.card) ? (
                                <Say card={r.card} isTeam={isTeamDefense(detail.player.sport, detail.player.position)} className="af-pf-row-say" />
                              ) : null}
                            </td>
                            <td className="af-pf-col-slot">
                              <span className="af-chip af-num af-pf-slot" data-tone={slotTone(r)}>
                                {slotText(r.impact?.exactSlot ?? l.slot, language)}
                              </span>
                              {r.impact && !r.impact.slotConfirmed ? (
                                <span className="af-pf-impact-unconfirmed">{t.slotUnconfirmed}</span>
                              ) : null}
                              {/* The lineup lock, on every league where he is yours — a bench player can still be moved in. */}
                              {l.isYours && gameKickoff ? <LockClock kickoffIso={gameKickoff} nowIso={nowIso} /> : null}
                            </td>
                            <td className="af-pf-col-status">
                              {l.isYours && ready ? (
                                <span className="af-pf-status af-num" data-tone={ready.tone}>
                                  {designationText(ready.label, language)}
                                </span>
                              ) : (
                                <span className="af-pf-nothing">—</span>
                              )}
                            </td>
                            <td className="af-pf-col-proj">
                              {l.isYours && r.impact?.idle ? (
                                <span className="af-pf-nothing">{pageCopy.noGameHere(r.impact.idle)}</span>
                              ) : l.isYours && r.impact?.afPoints.available ? (
                                <span className="af-pf-proj af-num">
                                  {r.impact.afPoints.data.points.toFixed(1)}
                                </span>
                              ) : (
                                <span
                                  className="af-pf-nothing"
                                  title={l.isYours && r.impact && !r.impact.afPoints.available ? why(r.impact.afPoints.reason) : undefined}
                                >
                                  —
                                </span>
                              )}
                            </td>
                            <td className="af-pf-col-proj af-pf-col-af">
                              {(() => {
                                // Only where the provider figure beside it is priced — the carry needs it.
                                const af =
                                  l.isYours && r.impact?.afPoints.available ? afIn(r.impact.afPoints.data.points) : null
                                return af != null ? (
                                  <span className="af-pf-proj af-pf-af af-num">
                                    {af.toFixed(1)}
                                  </span>
                                ) : (
                                  <span className="af-pf-nothing">—</span>
                                )
                              })()}
                            </td>
                            {leagueValues ? (
                              <td className="af-pf-col-value">
                                {leagueValues[l.leagueId] ? (
                                  <span
                                    className="af-pf-value af-num"
                                    title={
                                      leagueValues[l.leagueId]!.fitNote != null
                                        ? why(leagueValues[l.leagueId]!.fitNote!)
                                        : t.valueBasis(leagueValues[l.leagueId]!.mode, leagueValues[l.leagueId]!.numQbs === 2)
                                    }
                                  >
                                    {leagueValues[l.leagueId]!.value.toLocaleString(getAppIntlLocale())}
                                    {leagueValues[l.leagueId]!.value !== leagueValues[l.leagueId]!.base ? <span className="af-pf-value-fit" aria-label={t.valueAdjusted}>*</span> : null}
                                  </span>
                                ) : (
                                  <span className="af-pf-nothing">—</span>
                                )}
                              </td>
                            ) : boardValues ? (
                              <td className="af-pf-col-value">
                                <BoardValue key={detailRef} values={boardValues} leagueId={l.leagueId} />
                              </td>
                            ) : null}
                            <td className="af-pf-table-action">{rowAction(r, last, t, language)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )
              ) : (
                <Unavailable reason={gatedReason(detail.leagues)} />
              )}
              {leagueValues && Object.values(leagueValues).some(Boolean) ? <FantasyCalcCredit /> : null}
              {boardValues ? <BoardValueNote key={detailRef} values={boardValues} leagueIds={shownLeagueIds} /> : null}
              {signedIn && foldOtherRows ? (
                <button
                  type="button"
                  className="af-pf-rows-toggle"
                  aria-expanded={showOtherRows}
                  onClick={() => setShowOtherRows((v) => !v)}
                >
                  {showOtherRows ? t.hideOtherRows : t.showOtherRows(otherRowCount)}
                </button>
              ) : null}
              {signedIn && detail.leagues.available && leagueRows.some((r) => r.slot.isYours) && !detail.impact.available ? (
                <p className="af-pf-unavailable">{why(detail.impact.reason)}</p>
              ) : null}
              {/*
                Leagues whose rosters do not speak Sleeper ids are named, not
                silently absent — their absence would otherwise read as "not
                rostered there", which is a claim we cannot make.
              */}
              {signedIn && unmatched.length > 0 ? (
                <p className="af-pf-unavailable af-pf-unmatched">
                  {t.notChecked(
                    unmatched.map((u) => u.leagueName),
                    [...new Set(unmatched.map((u) => platformLabel(u.platform)))].join(` ${t.and} `),
                  )}
                </p>
              ) : null}
            </section>
            </EveryLeagueFold>
            )}

            {/* Close start/sit calls as a quick pick — yours, then our lean and the lineup button (2026-10-08). */}
            <CoinFlips flips={flips} linkFor={flipLink} />

            {/* Compare: a second name beside this one. Suggestions link to ?vs= (2026-09-06). */}
            {detailRef ? (
              <div ref={compareEntry} className="af-pf-compare-entry">
                <span className="af-label">{t.compareWith}</span>
                <PlayerSearchBox query={query} sport={sport} selectedLeagueId={selectedLeagueId ?? null} signedIn={signedIn} variant="compare" compareWith={detailRef} />
              </div>
            ) : null}

            {/* Stat tiles — a missing one says why rather than showing a bare dash */}
            <StatStrip
              className="af-pf-tiles af-pf-d-only"
              order="value-first"
              items={[
                /*
                  ⚠ "STANDARD SCORING" IS SAID OUT LOUD BECAUSE THE FEED IS NOT
                  LEAGUE-SPECIFIC. This screen spans every league the user is in, and
                  the same player is worth different points in each. The per-league
                  number is in the table below; this tile is the one feed number.

                  In league mode both tiles switch to the league's own scoring
                  (Guap, 2026-09-02). Standard scoring is the cross-league number.
                */
                ...(detail.player.sport !== 'NFL' && !leagueProj
                  ? []
                  : [
                      leagueProj
                        ? pfTile({
                            label: leagueProj.available ? t.projWeek(leagueProj.data.week) : t.projThisWeek,
                            state: leagueProj,
                            value: leagueProj.available ? leagueProj.data.points.toFixed(1) : null,
                            tone: 'good',
                            tip: { title: t.projectionTitle, body: t.projectionLeagueBody },
                            help: leagueProj.available ? t.leagueScoringOf(leagueView?.leagueName ?? null) : undefined,
                            why,
                          })
                        : pfTile({
                            label: detail.projection.available ? t.projWeek(detail.projection.data.week) : t.projThisWeek,
                            state: detail.projection,
                            value: detail.projection.available ? detail.projection.data.points.toFixed(1) : null,
                            tone: 'good',
                            tip: { title: t.projectionTitle, body: t.projectionStandardBody },
                            help: detail.projection.available ? t.standardScoringSeason(detail.projection.data.season) : undefined,
                            why,
                          }),
                    ]),
                /*
                  AllFantasy's own projection, beside the provider's. In league mode it is carried into
                  this league's scoring; across leagues it is the engine's standard-scoring number, like
                  the tile beside it.
                */
                ...(detail.player.sport === 'NFL' && detail.afProjection
                  ? [
                      pfTile({
                        label: detail.afProjection.available ? t.afProjWeek(detail.afProjection.data.week) : t.afProj,
                        state: detail.afProjection,
                        value: afTile != null ? afTile.toFixed(1) : null,
                        tone: 'good',
                        tip: { title: t.afTitle, body: leagueProj ? t.afLeagueBody : t.afStandardBody },
                        help: detail.afProjection.available ? (leagueProj ? t.thisLeagueScoring : t.standardScoring) : undefined,
                        why,
                      }),
                    ]
                  : []),
                ...(detail.player.sport !== 'NFL' && detail.afBaseline
                  ? [
                      pfTile({
                        label: t.afBaselineLabel,
                        state: detail.afBaseline,
                        value: detail.afBaseline.available ? detail.afBaseline.data.pointsPerGame.toFixed(1) : null,
                        tone: 'good',
                        tip: { title: t.afBaselineLabel, body: t.afBaselineBody },
                        help: detail.afBaseline.available
                          ? t.perGameSeason(byDate ? seasonName(detail.player.sport, String(detail.afBaseline.data.season)) : detail.afBaseline.data.season)
                          : undefined,
                        why,
                      }),
                    ]
                  : []),
                /* The games his club really has left, never football's 17 (playerDepth.ts `loadRestOfSeason`). */
                ...(depth?.restOfSeason
                  ? [
                      pfTile({
                        label: t.restOfSeason,
                        state: depth.restOfSeason,
                        value: depth.restOfSeason.available ? depth.restOfSeason.data.points.toLocaleString('en-US') : null,
                        tone: 'good',
                        tip: { title: t.restOfSeason, body: t.restOfSeasonBody },
                        help: depth.restOfSeason.available ? t.restOfSeasonHelp(depth.restOfSeason.data.games) : undefined,
                        why,
                      }),
                    ]
                  : []),
                ...(leagueRank
                  ? [pfTile({
                      label: t.posRank,
                      state: leagueRank,
                      value: leagueRank.available ? `${leagueRank.data.position}${leagueRank.data.rank}` : null,
                      tone: 'warn',
                      help: leagueRank.available ? t.ofPricedHere(leagueRank.data.outOf, leagueRank.data.position) : undefined,
                      why,
                    })]
                  : detail.player.sport !== 'NFL' && !detail.positionRank.available
                    // The rank comes from football's weekly projections. For another sport the tile could only ever be empty.
                    ? []
                    : [pfTile({
                      label: t.posRank,
                      state: detail.positionRank,
                      value: detail.positionRank.available
                        ? `${detail.positionRank.data.position}${detail.positionRank.data.rank}`
                        : null,
                      tone: 'warn',
                      // The denominator lives here rather than in the value so the tile
                      // reads "WR12 / of 143 projected" — a rank AND its universe.
                      help: detail.positionRank.available
                        ? t.ofProjected(detail.positionRank.data.outOf, detail.positionRank.data.position)
                        : undefined,
                      why,
                    })]),
                /*
                  Only rendered when there IS a value. A defender with no cached board entry gets
                  no tile rather than an empty one — an unmeasured player and a worthless player
                  must not look the same, and "—" beside a value label reads as the latter.

                  ⚠ THE REFERENCE LEAGUE IS IN `help`, NOT OPTIONAL DECORATION. "3,284" is a fact
                  about a 12-team league starting three defenders, not about the world.
                */
                ...(detail.idpValue
                  ? [
                      pfTile({
                        label: t.idpValue,
                        value: detail.idpValue.value.toLocaleString(getAppIntlLocale()),
                        tone: 'good',
                        tip: { title: t.idpValue, body: t.idpBody(detail.idpValue.reference.numTeams, detail.idpValue.reference.idpStarters) },
                        help:
                          [
                            detail.idpValue.positionRank ? t.idpRank(detail.idpValue.positionRank) : null,
                            t.idpReference(detail.idpValue.reference.numTeams, detail.idpValue.reference.idpStarters),
                          ]
                            .filter(Boolean)
                            .join(' · ') || undefined,
                      }),
                    ]
                  : []),
                /* Snaps are a football count: no tile for a sport that has none. */
                ...(byDate
                  ? []
                  : [pfTile({
                      label: t.snapShare,
                      state: detail.snapShare,
                      value: detail.snapShare.available ? `${Math.round(detail.snapShare.data.share * 100)}%` : null,
                      tip: { title: t.snapShare, body: t.snapShareBody },
                      help: detail.snapShare.available ? t.snapsHelp(detail.snapShare.data.basis, detail.snapShare.data.games) : undefined,
                      why,
                    })]),
                pfTile({
                  label: t.age,
                  value: detail.bio.age != null ? String(detail.bio.age) : null,
                  help: detail.bio.age == null ? t.noBirthDate : undefined,
                }),
              ]}
            />

            {/* ── Injury ────────────────────────────────────────────── */}
            <section className="af-pf-block af-pf-d-only">
              <h3 className="af-label">{t.injury}</h3>
              {detail.injury.available ? (
                <div className="af-pf-injury">
                  <span className="af-chip af-pf-injury-status">
                    {detail.injury.data.status != null ? designationText(detail.injury.data.status, language) : t.noDesignation}
                  </span>
                  {detail.injury.data.description ? (
                    <p className="af-pf-injury-note">{detail.injury.data.description}</p>
                  ) : null}
                  {/* When the feed said it — the fact that tells a reader the news is fresh enough to act on. */}
                  {reportedLabel(asIso(detail.injury.data.reportedAt), nowIso) ? (
                    <span className="af-pf-injury-when af-num">
                      {coreUiCopy(reportedLabel(asIso(detail.injury.data.reportedAt), nowIso)!, language)}
                    </span>
                  ) : null}
                </div>
              ) : (
                <Unavailable reason={why(detail.injury.reason)} />
              )}
            </section>

            {/* ── Next game + news (Phase 1): every width — the late news IS the game-day story ── */}
            {detail.nextGames ? (
              <>
                <PlayerNextDates state={detail.nextGames} />
                <PlayerSeasonLine
                  sport={detail.player.sport}
                  position={detail.player.position}
                  stats={detail.seasonStats}
                  baseline={detail.afBaseline}
                  restOfSeason={depth?.restOfSeason}
                />
              </>
            ) : depth ? <PlayerNextGames next={depth.nextGame} upcoming={depth.upcoming} matchups={matchupOutlook} /> : null}
            {depth ? (
              <PhoneFold title={ac.foldNews}>
                <PlayerNews state={depth.news} nowIso={nowIso} />
              </PhoneFold>
            ) : null}

            {/*
              ── Available in your leagues ──: every league where he is a free agent, with where to
              claim him (free) and a suggested FAAB bid (AF Pro, withheld server-side when locked).
            */}
            {signedIn ? <FreeAgentBids data={freeAgentBids} playerName={detail.player.name} access={depthAccess} /> : null}

            {/* ── Next man up ──: his depth chart, and where each player around him is in your leagues (free). */}
            {depthChart && depthChart.entries.length >= 2 ? (
              <PhoneFold title={ac.foldDepth}>
                <DepthChartBackups
                  data={depthChart}
                  playerName={detail.player.name}
                  hrefFor={(ref, name) => `/core/players?q=${encodeURIComponent(name)}&player=${encodeURIComponent(ref)}${sportParam}${leagueParam}`}
                />
              </PhoneFold>
            ) : null}

            {/* ── Who'd start him ──: the sell side where he is yours (AF Pro, withheld server-side when locked). */}
            {signedIn && whoStartsHim ? (
              <PhoneFold title={ac.foldWhoStarts}>
                <WhoStartsHim data={whoStartsHim} playerName={detail.player.name} access={depthAccess} />
              </PhoneFold>
            ) : null}

            {/* ── Recommended moves ─────────────────────────────────── */}
            {/* With no move to list, this box only says everything is in order. It is left out when that is not so. */}
            {signedIn && (moves.length > 0 || allSettled || depthLocked || impactRows.length === 0) ? (
              <div className="af-pf-d-only">
                <CoreDepthGate access={depthAccess} what={lockSubjectText('Recommended moves', language)} lang={language}>
                  <RecommendedMoves
                    moves={moves}
                    emptyReason={
                      !detail.impact.available
                        ? detail.impact.reason
                        : impactRows.length === 0
                          ? 'He is not on any of your rosters, so there is no lineup to fix.'
                          : null
                    }
                  />
                </CoreDepthGate>
              </div>
            ) : null}

            {/*
              2026-11-20 — the page's one "More detail" fold (MoreDetail.tsx). The player, his leagues, the
              tiles, injury, next game and news, free-agent bids, the depth chart, who'd start him and the
              recommended moves stay on screen; the 30-day market value chart, the week-by-week season card
              and the season-stat history are reference, not the next move, so they moved in here unchanged.
            */}
            {/* With no value chart and no season card, only the desktop-only stats are inside: skip the fold on a phone. */}
            <MoreDetail
              note={byDate ? moreDetailCopy.noteDated(Boolean(valueTrend && valueTrend.books.length > 0)) : moreDetailCopy.note}
              testId="finder-more"
              className={(valueTrend && valueTrend.books.length > 0) || (depth && !byDate) ? undefined : 'af-pf-d-only'}
            >
              {/* ── Market value, last 30 days ──: facts free; the buy-low / sell-high call is AF Pro. */}
              {valueTrend && valueTrend.books.length > 0 ? (
                <PhoneFold title={ac.foldValue}>
                  <ValueTrend data={valueTrend} access={depthAccess} />
                </PhoneFold>
              ) : null}

              {/* ── This season: projected against scored, week by week (Phase 1) ── */}
              {depth && !byDate ? (
                <PhoneFold title={ac.foldSeason}>
                  <PlayerSeasonCard state={depth.season} name={detail.player.name} />
                </PhoneFold>
              ) : null}

              {/* ── Season stats ──────────────────────────────────────── */}
              <section className="af-pf-block af-pf-d-only">
                <h3 className="af-label">{t.seasonStatistics}</h3>
                {detail.seasonStats.available ? (
                  <ul className="af-pf-seasons">
                    {detail.seasonStats.data.map((s) => (
                      <li key={s.season} className="af-pf-season">
                        <span className="af-num af-pf-season-year">{byDate ? seasonName(detail.player.sport, s.season) : s.season}</span>
                        <span className="af-pf-season-stats">
                          {(byDate ? seasonLineText(detail.player.sport, detail.player.position, s, language) : null) ??
                            Object.entries(s.stats)
                              .slice(0, 6)
                              .map(([k, v]) => `${k} ${v}`)
                              .join(' · ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Unavailable reason={why(detail.seasonStats.reason)} />
                )}
              </section>
            </MoreDetail>
          </section>
        ) : myPlayersHome ? null : (
          <section className="af-card af-pf-detail af-pf-detail--empty">
            <p className="af-pf-unavailable">{t.pickAMatch}</p>
          </section>
        )}
      </section>

      {/*
        The decision column. It renders only when there is a resolved player AND
        real per-league impact behind it — an empty rail of headed cards would
        imply we looked and found nothing, which is different from not looking.
      */}
      {/*
        Locked (player depth is AF Pro): the column holds the lock instead. Its data — presence and
        windows — was never loaded; the verdict and the swaps are drawn from the impact rows the
        free table already shows, so for them the lock is the whole of the gate.
      */}
      {detail && depthAccess && depthLocked && signedIn ? (
        <aside className="af-pf-side" aria-label={t.sideLabel}>
          <CoreDepthLock access={depthAccess} what={lockSubjectText('The verdict, bench swaps and trade windows', language)} lang={language} />
        </aside>
      ) : detail && (impactRows.length > 0 || presence || (windows && windows.length > 0)) ? (
        <aside className="af-pf-side" aria-label={t.sideLabel}>
          {depthAccess ? <FreeUntilNote access={depthAccess} lang={language} /> : null}
          {impactRows.length > 0 ? (
            <PlayerVerdict
              playerName={detail.player.name}
              impact={impactRows}
              moves={moves}
              scope={leagueMode ? 'league' : 'all'}
              cards={yourCards}
              isTeam={isTeamDefense(detail.player.sport, detail.player.position)}
            />
          ) : null}
          {/*
            One computed call per league (Phase 3): sit / start / hold / locked, the reason it rests on,
            "Swap now" in an AllFantasy league, and Ask Chimmy scoped to that league. Best-ball leagues
            have no lineup decision and are left out.
          */}
          {impactRows.length > 0 && detail.player.sleeperId ? (
            <LeagueCalls
              key={`${detail.player.sport}:${detail.player.externalId}`}
              playerName={detail.player.name}
              onLineupChanged={() => router.refresh()}
              calls={impactRows
                .filter((i) => !leagueRows.some((r) => r.slot.leagueId === i.leagueId && r.slot.bestBall))
                .map((i) =>
                  leagueCall({
                    impact: i,
                    player: { sleeperId: detail.player.sleeperId!, name: detail.player.name, team: detail.player.team },
                    readinessTone: playTone,
                    kickoffs: detail.kickoffs ?? {},
                    nowIso,
                    gameState,
                    doubtful: standing === 'doubtful',
                  }),
                )}
            />
          ) : null}
          {/*
            The trade window: who to pitch and when they move. Grade it jumps to
            the trade visual when it is on the screen (someone else has him in
            the held league), else opens the Trade Center for that league.
          */}
          {/* Core view with him on other people's rosters: every owner, most reachable first. */}
          {!leagueMode && windows && windows.length > 0 ? (
            <TradeWindows presences={windows} playerName={detail.player.name} pkg={pitchPackage} nowIso={nowIso} unread={windowsUnread} />
          ) : presence ? (
            <TradeWindow
              state={presence}
              playerName={detail.player.name}
              pkg={pitchPackage}
              gradeHref={tradeVisual?.available && leagueView?.ownership.kind === 'other' ? '#af-pf-tv-h' : null}
              tradeCenterHref={
                presence.available
                  ? `/core/trades?league=${presence.data.leagueId}`
                  : selectedLeagueId
                    ? `/core/trades?league=${selectedLeagueId}`
                    : '/core/trades'
              }
              nowIso={nowIso}
            />
          ) : null}
          <SwapCandidates impact={impactRows} kickoffs={detail.kickoffs ?? {}} nowIso={nowIso} />
        </aside>
      ) : null}
      </div>
    </div>
  )
}

export default PlayerFinder
