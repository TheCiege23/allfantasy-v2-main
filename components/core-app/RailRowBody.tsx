'use client'

import { ProgressPill, useLeagueProgress } from '@/components/core-app/LeagueProgress'
import { Crown } from 'lucide-react'
import type { ReactNode } from 'react'
import { CommissionerBadge } from '@/components/core-app/CommissionerBadge'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { useMessages } from '@/components/i18n/useMessages'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { PlayoffBracketLabel, PlayoffPositionLabel } from './PlayoffPositionLabel'
import type { PlayoffPosition } from '@/lib/core-app/playoffPosition'
import type { LeagueListFact } from '@/lib/core-app/leagueListRank'
import { LeagueFactLabel, leagueSectionHeading } from './LeagueRankParts'
import { NEEDS_SECTION } from '@/lib/core-app/railArrange'
import type { RailAttention } from '@/lib/core-app/railAttention'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import type { RailMatchupSummary, RailSideProjectionSummary, RailStandingSummary } from './AfCoreShell'
import type { LiveRailScore } from './useLiveRailScores'
import type { ExileRailStatus } from '@/lib/core-app/survivorExileStatus'
import { mostHavePlayed } from '@/lib/core-app/liveRailScores'
import type { RailGuillotineLine } from '@/lib/core-app/railGuillotineLine'
import type { RailRecord } from '@/lib/core-app/railRecordRank'

/**
 * The expanded body of one league row in the league rail: name, platform, the
 * live-score status, and this week's head-to-head (both managers, VS between them,
 * each with their score and projection) or, with no opponent, where you sit
 * against the field.
 *
 * ⚠ ONE IMPLEMENTATION, TWO SHELLS. This lived inline in `AfCoreShell`'s rail, and
 * the /league/[leagueId] workspace drew its own rail of two-letter chips with none
 * of it (user report, 2026-10-18: "the league list doesn't show the whole league
 * list with the current score, projection, league name, manager names"). Both
 * rails now render this, so a fix to how a score or a projection reads lands in
 * both at once rather than drifting into two opinions.
 */

/**
 * The row's matchup: the server snapshot, overlaid with the live poll when one
 * has arrived. Moved verbatim from the core rail. Projections survive only for
 * the same week (and, for the opponent, the same opponent), because the live
 * route carries scores and never projections.
 */
export function mergeRailMatchup(
  saved: RailMatchupSummary | null | undefined,
  live: LiveRailScore | null | undefined,
): RailMatchupSummary | null | undefined {
  if (!live) return saved
  const sameWeek = saved?.season === live.season && saved?.week === live.week
  const fieldRace = saved?.standing?.elimination === true
  /*
   * ⚠ THE LIVE POLL CARRIES POINTS, NEVER PROJECTIONS. Until most of the field has played, a team that has
   * not kicked off sits at 0, so a points rank puts it at the cut line; the server row ranked that window
   * on projections (`standingIn`). Keep it until the live field says most have played.
   */
  const liveField = live.fieldStanding
  const keepProjected = fieldRace && sameWeek && (
    /* A best-ball rank is projected finals all week: a live best-ball score is only a floor (bestBallField.ts). */
    saved?.standing?.basis === 'best_ball' ||
    (saved?.standing?.basis === 'projected' && !(liveField && mostHavePlayed(liveField.played ?? liveField.outOf, liveField.outOf)))
  )
  const standing = keepProjected
    ? { ...saved!.standing!, weeksLeft: saved!.standing!.weeksLeft ?? liveField?.weeksLeft ?? null }
    : fieldRace ? live.fieldStanding : live.standing
  /* A native row is read from the database with its own projection and its own data stamp. */
  if (live.native) {
    return { ...live, freshAt: live.freshAt ?? null, source: 'live_cache' as const }
  }
  return {
    ...live,
    freshAt: live.updatedAt,
    source: 'live_cache' as const,
    byCategory: saved?.byCategory,
    unpaired: fieldRace || live.unpaired,
    yourProjection: sameWeek ? saved?.yourProjection : null,
    opponentProjection: sameWeek && saved?.opponentTeam === live.opponentTeam ? saved?.opponentProjection : null,
    standing: standing ? { ...standing, elimination: fieldRace || standing.elimination } : null,
  }
}

/**
 * One team in a rail row, laid out the way Sleeper's league list reads: the manager's avatar,
 * their team name, and their points underneath — the score once the week is played, and this
 * league's projected total either way. The opponent mirrors it on the other side of the "VS".
 *
 * The league row shows the shared AF weekly total and the number of starters it covers. Where there is no
 * AF total, the league's own projection is shown instead of a dash (`shownProjection`).
 *
 * ⚠ THE AVATAR IS THE MANAGER'S, NOT THE LEAGUE'S. The league crest is already the 42px mark at
 * the head of the row; repeating it here would say nothing. The loader resolves both sides'
 * `avatarUrl` through `managerArtUrl` — Sleeper stores an avatar *id* where other platforms
 * store a link.
 *
 * ⚠ AND THE INITIAL IS `Array.from`, NOT `slice`. A team name starting with an emoji sliced
 * mid-surrogate serialises differently on server and client and takes hydration down — the same
 * trap the profile mark in the rail foot carries a note about, and half this account's league
 * names begin with 🪓.
 */
/**
 * The total to print for one side, and how many starters it covers.
 *
 * ⚠ AF'S OWN NUMBER, ELSE THE PLAIN ONE — NEVER A DASH WHEN THERE IS A NUMBER (owner, 2026-12-24: "not all leagues
 * show a projected points"). A plan without AF Intelligence has `afEngine` removed on the server
 * (afIntelligenceWithhold.ts) and keeps the provider's projection, which this list then drew as "—" in every
 * league. A starter known to be out is a priced zero, so a side with a number always has starters behind it.
 */
export function shownProjection(p: RailSideProjectionSummary | null | undefined): { points: number; from: number; own: boolean } | null {
  if (!p) return null
  if (p.afEngine != null) return { points: p.afEngine, from: p.afEngineFrom ?? 0, own: true }
  const plain = p.afProjected ?? p.projected
  return plain != null ? { points: plain, from: p.pricedFrom, own: false } : null
}

function RailSide({
  name,
  avatarUrl,
  score,
  projection,
  them,
  leading,
  byCategory,
}: {
  name: string
  avatarUrl: string | null
  /** Null while the fixture is unplayed, which draws no score rather than 0.0. */
  score: number | null
  projection: RailSideProjectionSummary | null
  them?: boolean
  /** Ahead on the scoreboard right now — the score is drawn in the winning colour. */
  leading?: boolean
  /** Won on categories: say so once, on your side, instead of drawing a dash for points nobody plays for. */
  byCategory?: boolean
}) {
  const msg = useMessages(railRowMessages)
  // The first letter or digit, so "(F) SF TEXANS" reads F rather than "(".
  const chars = Array.from(name.trim() || '•')
  const initial = (chars.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? chars[0] ?? '•').toUpperCase()
  /*
   * ⚠ `pricedFrom > 0` MATTERS: a side where NOTHING priced already draws a dash, and marking
   * that dash as partial read like a third state. Partial means "some of the lineup", which is
   * the only case the mark has anything to add.
   */
  const shown = shownProjection(projection)
  const partial = projection != null && shown != null && shown.from > 0 && shown.from < projection.starterCount

  return (
    <span
      className="af-rail-row-side"
      data-side={them ? 'them' : undefined}
      data-partial={partial ? 'true' : undefined}
      data-leading={leading ? 'true' : undefined}
      title={projection ? (shown && !shown.own ? msg.sideTitlePlain : msg.sideTitle)(shown?.from ?? null, projection.starterCount) : undefined}
    >
      <span className="af-rail-row-av" aria-hidden>
        <LeagueMark src={avatarUrl} letter={initial} />
      </span>
      <span className="af-rail-row-who">
        <span className="af-rail-row-team">{name}</span>
        <span className="af-rail-row-pts">
          {score != null ? <span className="af-rail-row-score">{score.toFixed(1)}</span> : null}
          {shown == null && byCategory ? (them ? null : <span className="af-rail-row-projected">{msg.byCategory}</span>) : (
            <span className="af-rail-row-projected">
              <span className="af-rail-row-proj-label">{msg.projShort}</span>
              {shown == null ? '—' : shown.points.toFixed(1)}
            </span>
          )}
        </span>
      </span>
    </span>
  )
}

/**
 * The rank block that replaces the opponent in a league with no head-to-head.
 *
 * ⚠ IT SAYS WHAT THE NUMBER IS MEASURED FROM, because before kickoff it is not
 * measured from points — every score in the league is 0 in that window and the
 * order comes entirely from the projections. Printing "14th of 18" without
 * saying so would present a projected ordering as a played one.
 */
function RailStanding({ standing }: { standing: RailStandingSummary | null }) {
  const msg = useMessages(railRowMessages)
  if (!standing) {
    return (
      <span className="af-rail-row-side" data-side="them">
        <span className="af-rail-row-team">
          {msg.noHeadToHead}
        </span>
      </span>
    )
  }

  const last = standing.overCut == null
  const tone = last ? 'bad' : standing.rank > standing.outOf * 0.75 ? 'warn' : undefined

  return (
    <span className="af-rail-row-rank" data-tone={tone}>
      <span className="af-rail-row-rank-pos">
        {standing.tied ? msg.tiedPrefix : ''}{msg.rank(standing.rank)}
        <span className="af-rail-row-rank-of">{standing.elimination ? msg.ofAlive(standing.outOf) : `${msg.of}${standing.outOf}`}</span>
      </span>
      <span className="af-rail-row-rank-cut">
        {standing.overCut == null
          ? standing.tied ? msg.tiedLowest : standing.elimination
            ? msg.onTheBlock
            : msg.bottomOfLeague
          : standing.elimination
            ? msg.overTheCut(standing.overCut.toFixed(1))
            : msg.overLast(standing.overCut.toFixed(1))}
      </span>
      <span className="af-rail-row-rank-space">
        {standing.placesAboveCut === 0 ? msg.cutPosition : msg.placesClear(standing.placesAboveCut)}
      </span>
      {/*
        WHO THE CUT FALLS ON (owner's ask, 2026-10-30): the lowest team other than you and their number on
        the same basis — the team you need to stay above, or the one you need to pass when it is you.
      */}
      {standing.elimination && standing.cutTeam && standing.cutTeamValue != null ? (
        <span className="af-rail-row-rank-low">
          {standing.overCut == null
            ? msg.toPass(standing.cutTeam, standing.cutTeamValue.toFixed(1))
            : msg.chopLine(standing.cutTeam, standing.cutTeamValue.toFixed(1))}
        </span>
      ) : null}
      <span className="af-rail-row-rank-basis">
        {standing.basis === 'best_ball'
          ? standing.provisional ? msg.onBestBallProvisional : msg.onBestBallFinal
          : standing.basis === 'points' ? msg.onPoints : msg.onProjection}
        {standing.elimination && standing.weeksLeft != null ? ` · ${msg.weeksLeft(standing.weeksLeft)}` : ''}
      </span>
    </span>
  )
}

/** "Mon 8pm" in the viewer's own zone. */
function draftWhen(iso: string, msg: { dateLocale: string; shortTime: (time: string) => string }): string {
  const at = new Date(iso)
  if (!Number.isFinite(at.getTime())) return ''
  const day = at.toLocaleDateString(msg.dateLocale, { weekday: 'short' })
  const time = at.toLocaleTimeString(msg.dateLocale, { hour: 'numeric', minute: at.getMinutes() ? '2-digit' : undefined })
  return `${day} ${msg.shortTime(time)}`
}

/**
 * A native guillotine league's line, in the slot a head-to-head opponent would take.
 *
 * ⚠ THE SAME FOUR CLASSES AS `RailStanding`, ON PURPOSE: the tray layout check
 * (e2e/mobile/league-tray-layout.spec.ts) requires every class the row uses to exist in this file or
 * the shell, and the line is the same shape — a position, the distance to the cut, the space, the basis.
 */
function RailGuillotine({ line }: { line: RailGuillotineLine }) {
  const msg = useMessages(railRowMessages)
  const chopWeek = line.firstChopWeek
  let pos: ReactNode
  let cut: string
  let space: string | null = null
  let tone: 'bad' | 'warn' | undefined
  const basis = line.basis == null ? null : line.basis === 'points' ? msg.onPoints : msg.onProjection
  const aliveRank = line.rank != null ? (
    <>
      {msg.rank(line.rank)}
      <span className="af-rail-row-rank-of">{msg.ofAlive(line.aliveCount)}</span>
    </>
  ) : null
  switch (line.state) {
    case 'eliminated':
      tone = 'bad'
      pos = line.choppedWeek != null ? msg.choppedWeek(line.choppedWeek) : msg.chopped
      cut = msg.eliminated
      break
    case 'preseason':
      pos = line.draftAt ? `${msg.draft} ${draftWhen(line.draftAt, msg)}` : msg.seasonNotStarted
      cut = chopWeek != null ? msg.firstChopWeekLower(chopWeek) : 'Guilly'
      break
    case 'before_first_chop':
      pos = aliveRank ?? msg.aliveCount(line.aliveCount)
      cut = chopWeek != null ? msg.firstChopWeek(chopWeek) : msg.noChopsYet
      break
    case 'no_scores':
      pos = msg.aliveCount(line.aliveCount)
      cut = msg.noScoresYet
      break
    case 'chop_zone':
      tone = 'bad'
      pos = aliveRank
      cut = msg.inChopZone
      space = line.chopMargin != null && line.chopMargin < 0
        ? msg.toSafety(line.chopMargin.toFixed(1))
        : msg.tiedAtLine
      break
    default:
      tone = line.rank != null && line.rank > line.aliveCount * 0.75 ? 'warn' : undefined
      pos = aliveRank
      cut = line.chopMargin != null
        ? msg.aboveChop(line.chopMargin.toFixed(1))
        : msg.alive
  }
  return (
    <span className="af-rail-row-rank" data-tone={tone} data-guillotine={line.state}>
      <span className="af-rail-row-rank-pos" suppressHydrationWarning>{pos}</span>
      <span className="af-rail-row-rank-cut">{cut}</span>
      {space ? <span className="af-rail-row-rank-space">{space}</span> : null}
      {basis && (line.state === 'alive' || line.state === 'chop_zone' || line.state === 'before_first_chop')
        ? <span className="af-rail-row-rank-basis">{basis}</span>
        : null}
    </span>
  )
}

/**
 * A league's crest at the head of its row: the artwork, a crown on a dynasty league, the "needs you" dot and
 * the unread count. Shared by the list on /core and the one inside a league, so both mark a league the same way.
 */
export function RailCrest({ src, letter, dynasty, alertTone, flagged, unread, platform }: {
  src: string | null | undefined
  letter: string
  dynasty?: boolean
  /** The dot's colour (railTileFlag.ts), or null for no dot. */
  alertTone?: string | null
  /** The open row's pill says it in words, so the open rail hides this dot (CSS). */
  flagged?: boolean
  unread?: string | null
  /** Tints the crest itself, for a shell whose row carries no platform tint. */
  platform?: string
}) {
  const { language } = useOptionalLanguage()
  return (
    <span className={`af-rail-tile-art${platform ? ' af-platform' : ''}`} data-platform={platform}>
      <LeagueMark src={src} letter={letter} />
      {dynasty ? (
        <span className="af-rail-crown" data-testid="rail-dynasty-crown" title={coreUiCopy('Dynasty league', language)}>
          <Crown size={11} strokeWidth={2.4} aria-hidden />
        </span>
      ) : null}
      {alertTone ? <span className="af-rail-dot" data-tone={alertTone} data-flagged={flagged ? 'true' : undefined} /> : null}
      {unread ? <span className="af-rail-unread" aria-hidden>{unread}</span> : null}
    </span>
  )
}

/**
 * The heading over a section of the league list, on /core and inside a league. Not a heading element: the
 * list is a list of links, and seven <h2>s would crowd the page outline every screen shares.
 *
 * A tap folds the section away and another brings it back (user call, 2026-10-30), remembered on this device.
 * "Needs you" never folds: one stray tap used to hide every league that needs you, and those leagues have
 * left their own sections, so folding it left them nowhere (audit, 2026-12-03).
 */
export function RailSectionHeading({ section, count, folded, open, onToggle }: {
  section: string | null
  count: number
  folded: boolean
  /** The open list prints the section's name; the 42px collapsed one only has room for the short word. */
  open: boolean
  onToggle: () => void
}) {
  const msg = useMessages(railRowMessages)
  const heading = leagueSectionHeading(section, msg)
  const key = section ?? 'other'
  const label = <span className="af-rail-sport-label">{open ? heading.label : heading.short}</span>
  const total = <span className="af-rail-sport-count af-num" aria-hidden>{count}</span>
  if (section === NEEDS_SECTION) {
    return (
      <p className="af-rail-sport" title={heading.name} data-testid="rail-sport-heading" data-section={key}>
        <span className="af-rail-sport-icon af-rail-needs-icon" aria-hidden />
        {label}
        {total}
      </p>
    )
  }
  return (
    <button
      type="button"
      className="af-rail-sport"
      title={heading.name}
      aria-expanded={!folded}
      aria-label={msg.sectionToggleAria(heading.name, count, folded)}
      data-testid="rail-sport-heading"
      data-section={key}
      onClick={onToggle}
    >
      {heading.icon ? <span className="af-rail-sport-icon" aria-hidden>{heading.icon}</span> : null}
      {label}
      {total}
      <span className="af-rail-sport-chevron" aria-hidden>{folded ? '▸' : '▾'}</span>
    </button>
  )
}

type RailRowBodyProps = {
  leagueId?: string
  name: string
  platform: string
  /** The merged matchup (see `mergeRailMatchup`); absent draws the "no head-to-head" line. */
  m: RailMatchupSummary | null | undefined
  /** The live poll's row for this league, when it has one. Drives the score-status line. */
  live?: LiveRailScore | null
  isCommissioner?: boolean
  syncPaused?: boolean
  delayed?: boolean
  /**
   * The list says "Updates delayed" once above its rows, so this row does not repeat it (the /core
   * shell, 2026-12-03). A paused sync is about one league and is still drawn on its row.
   */
  delayedShownAbove?: boolean
  /** Minutes since `m.freshAt` by the client clock; null before mount or with no stamp. */
  freshMinutes?: number | null
  /** Drawn only while the rail is expanded — a collapsed rail has nowhere to put it. */
  showScoreStatus: boolean
  swing?: number | null
  careerLine?: string | null
  /** Extra headline badges (platform chip, live dot) for shells that want them. */
  badges?: ReactNode
  /** This week's scores are still on their way (railScores.tsx): the row says so instead of "not available". */
  loading?: boolean
  /** Scores are moving right now (a fresh live poll on a played week). Draws the LIVE pill. */
  isLive?: boolean
  /** Your win probability this week, strictly between 0 and 1 — the odds bar. Absent draws none. */
  pWin?: number | null
  /** What needs you in this league (urgencyBadges.ts): an empty or ruled-out starter, an offer waiting. */
  attention?: ReadonlyArray<RailAttention>
  /**
   * Where a tap on the head-to-head goes — the league's Matchup screen. The row stays ONE link (a
   * link inside a link is invalid HTML and two tab stops per league); the shell reads this off the
   * tapped element with `railTapTarget` and routes there instead of the league.
   */
  matchupHref?: string | null
  /** Your record and place in this league ("6-3 · 2nd"). Absent or null draws no record. */
  record?: RailRecord | null
  playoffBracket?: PlayoffBracketStatus
  playoffPosition?: PlayoffPosition | null
  /** Why the league sits where it does in the playoff order: takes the place of the two lines above. */
  fact?: LeagueListFact | null
  /** An Exile Island row: drawn in place of "Matchup not available yet" when there is no matchup. */
  exileStatus?: ExileRailStatus | null
}

/**
 * The href a tap on a league row should open: the Matchup screen when the tap landed on the
 * head-to-head, else null (open the league). A modified click (new tab, new window) is left to the
 * browser, which opens the row's own link.
 */
export function railTapTarget(event: { target: EventTarget | null; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; button?: number }): string | null {
  if (event.metaKey || event.ctrlKey || event.shiftKey || (event.button ?? 0) !== 0) return null
  const el = event.target instanceof Element ? event.target.closest('[data-matchup-href]') : null
  return el?.getAttribute('data-matchup-href') || null
}

export function RailRowBody({
  leagueId,
  name,
  platform,
  m,
  live,
  isCommissioner,
  syncPaused,
  delayed,
  delayedShownAbove,
  showScoreStatus,
  swing,
  careerLine,
  badges,
  loading,
  isLive,
  pWin,
  attention,
  matchupHref,
  record,
  playoffBracket,
  playoffPosition,
  fact,
  exileStatus,
}: RailRowBodyProps) {
  const msg = useMessages(railRowMessages)
  /* ESPN knocked you out (railRecordRank.ts): there is no matchup left to show, only when you went. */
  const knockedOutWeek = record?.knockedOutWeek ?? null
  const saved = useLeagueProgress(leagueId)
  // League progress is resolved separately from matchup sync. A verified draft
  // phase still applies when the provider's matchup endpoint is down.
  const preDraft = saved?.label === 'Pre-Draft'
  const result = preDraft ? saved : m?.guillotine?.state === 'eliminated'
    ? { format: 'guillotine', label: msg.chopped, state: 'out' as const, detail: m.guillotine.choppedWeek ? 'Week ' + m.guillotine.choppedWeek : undefined }
    : knockedOutWeek != null ? saved ?? { format: 'elimination', label: msg.eliminated, state: 'out' as const, detail: 'Week ' + knockedOutWeek }
    : saved
  /* No game on file, only your projected lineup (railLineups.ts). An Exile Island's own line says more, so it stays. */
  const lineupOnly = m?.noGame === true
  const noMatchup = String(platform).toLowerCase() === 'espn' ? msg.espnUnavailable : msg.matchupNotAvailable
  const headToHead = knockedOutWeek == null && Boolean(m && !m.guillotine && !m.unpaired && !lineupOnly)
  /*
   * A result does not always end the week. A team that lost on the way to the title can still be playing for 3rd,
   * and a team on a bye still has a lineup to set, so a row with a projection keeps it: the game when there is one,
   * your side alone on a bye. A decided week, a title won and a team that is out for good have nothing to project.
   */
  const settled = result != null && ['bye', 'out', 'won', 'advanced'].includes(result.state)
  const alone = settled && result.state === 'bye' && !headToHead && !m?.guillotine
  const playsOn = settled && result.state !== 'won' && shownProjection(m?.yourProjection) != null &&
    (alone || (headToHead && !(result.state === 'advanced' && m?.scored)))
  const compact = leagueId && result && (preDraft || (settled && !playsOn)) && !exileStatus
  /* Only a played week has a leader; a level score has none. */
  const lead = headToHead && m?.scored ? Math.sign((m.yourScore ?? 0) - (m.opponentScore ?? 0)) : 0
  /* Once per row: the pill or the chop line may have said it already. */
  const repeated = fact == null || (fact.kind === 'place' && fact.final && (result?.state === 'won' || Boolean(result?.label.endsWith(' Place')))) ||
    (fact.kind === 'alive' && Boolean(m?.guillotine || m?.standing?.elimination))
  const factShown = repeated || preDraft || syncPaused || knockedOutWeek != null ? null : fact
  const odds = headToHead && pWin != null && pWin > 0 && pWin < 1 ? Math.round(pWin * 100) : null
  return (
    <span className="af-rail-row">
      <span className="af-rail-row-headline" style={result ? { flexWrap: 'wrap' } : undefined}>
        <span className="af-rail-row-name" style={result ? { flexBasis: 75 } : undefined}>{name}</span>
        {isCommissioner ? <CommissionerBadge /> : null}
        {badges}
        <ProgressPill value={result} />
        {!compact && !badges && isLive ? <span className="af-rail-live-state">{msg.live}</span> : null}
        {!compact && swing != null ? (
          <span className="af-rail-swing">
            {swing > 0 ? '+' : ''}{swing.toFixed(1)} swing
          </span>
        ) : null}
      </span>
      {/* On the Career screen only: your finished-season record and titles in this league. */}
      {careerLine ? <span className="af-rail-row-career">{careerLine}</span> : null}
      <span className="af-rail-row-meta">
        {/*
          The platform in its own colour (`.af-platform` in af-core.css), AllFantasy in AF blue, so a
          Sleeper league and a Fantrax one read apart before the name does. No week: every row in the
          list is the same week, so it said nothing per row (user call, 2026-10-30).
        */}
        {!badges ? (
          <span
            className="af-platform af-platform-chip af-rail-row-plat"
            data-platform={isNativePlatform(platform) ? 'native' : platform.toLowerCase()}
          >
            {platformLabel(isNativePlatform(platform) ? null : platform)}
          </span>
        ) : null}
        {record ? (
          <span className="af-rail-row-record af-num">
            {record.wins}-{record.losses}{record.ties ? `-${record.ties}` : ''}
            {record.rank != null ? ` · ${msg.rank(record.rank)}` : ''}
          </span>
        ) : null}
        {showScoreStatus && (syncPaused || (delayed && !delayedShownAbove)) ? <span className="af-rail-delayed">{syncPaused ? msg.syncPaused : msg.updatesDelayed}</span> : null}
        {!delayed && m?.source === 'history_fallback' ? <span>{msg.lastResult}</span> : null}
        {!preDraft && attention?.includes('lineup') ? (
          <span className="af-rail-row-flag" data-tone="bad">{msg.fixLineup}</span>
        ) : null}
        {!preDraft && attention?.includes('check') ? (
          <span className="af-rail-row-flag" data-tone="warn">{msg.checkLineup}</span>
        ) : null}
        {!preDraft && attention?.includes('drafting') ? (
          <span className="af-rail-row-flag" data-tone="draft">{msg.drafting}</span>
        ) : null}
        {attention?.includes('offer') ? (
          <span className="af-rail-row-flag" data-tone="warn">{msg.tradeOffer}</span>
        ) : null}
      </span>
      {factShown ? <LeagueFactLabel fact={factShown} /> : fact?.kind === 'alive' || preDraft || (result && result.state !== 'active') ? null : playoffBracket && !syncPaused ? <PlayoffBracketLabel status={playoffBracket} /> : playoffPosition && !m?.guillotine && !m?.standing?.elimination && !syncPaused && !knockedOutWeek ? (
        <PlayoffPositionLabel position={playoffPosition} />
      ) : null}
      {/* An odd-team league's extra game, in place of the bye (lib/redraft/oddTeamExtraMatchupRules.ts). */}
      {!compact && m?.extraMatchup ? (
        <span className="af-rail-row-career" data-testid="rail-extra-matchup">{m.extraMatchup.line}</span>
      ) : null}
      {compact ? null : knockedOutWeek != null ? (
        /*
          The knocked-out line of a native Guilly row (`RailGuillotine`, state 'eliminated'): the same
          classes and tone, so both read alike. It replaces "Matchup unavailable from ESPN", which
          was true and beside the point. `data-knocked-out` turns the words themselves red.
        */
        <span className="af-rail-row-line" data-testid="rail-knocked-out">
          <span className="af-rail-row-rank" data-tone="bad" data-guillotine="eliminated" data-knocked-out="">
            <span className="af-rail-row-rank-pos">{msg.knockedOutWeek(knockedOutWeek)}</span>
          </span>
        </span>
      ) : m && !(lineupOnly && exileStatus) ? (
        <span
          className="af-rail-row-line"
          data-vs={headToHead ? 'true' : undefined}
          data-no-game={lineupOnly && !alone ? 'true' : undefined}
          data-priced={shownProjection(m.yourProjection) != null || m.scored ? 'true' : undefined}
          data-matchup-href={headToHead && matchupHref ? matchupHref : undefined}
          title={headToHead && matchupHref ? msg.openMatchup : undefined}
        >
          <RailSide
            name={m.yourTeam ?? msg.yourTeam}
            avatarUrl={m.yourAvatarUrl}
            /*
              ⚠ NO SCORE, NOT 0.0, ON AN UNPLAYED FIXTURE. A scheduled row carries zeroes as soon
              as the schedule exists; printing them says the game was played and finished nil-all.
            */
            score={m.guillotine ? (m.guillotine.state === 'eliminated' ? null : m.guillotine.points) : m.scored ? m.yourScore : null}
            projection={m.yourProjection ?? null}
            leading={lead > 0}
            byCategory={m.byCategory}
          />

          {/*
            An elimination league has no opponent BY DESIGN — every roster writes its own
            matchupId — so "v opponent not named" was an honest answer to a question the league
            does not ask. What its manager wants is the distance between them and the cut.
          */}
          {alone ? null : lineupOnly ? (
            <span className="af-rail-row-side" data-side="them" data-testid="rail-no-game">
              <span className="af-rail-row-team">{noMatchup}</span>
            </span>
          ) : m.guillotine ? (
            <RailGuillotine line={m.guillotine} />
          ) : m.unpaired ? (
            <RailStanding standing={m.standing ?? null} />
          ) : (
            <>
              {/*
                Your chance sits where VS was, as on Sleeper's list: one number, said once. With no
                odds yet the pill stays VS. The bar under the pair carries the same number.
              */}
              {odds != null ? (
                <span className="af-rail-row-vs af-rail-row-odds-pct" data-odds="" data-tone={odds >= 50 ? 'up' : 'down'} aria-hidden>
                  {odds}%
                </span>
              ) : (
                <span className="af-rail-row-vs" aria-hidden>{msg.vs}</span>
              )}
              <RailSide
                them
                name={m.opponentTeam ?? msg.opponentNotNamed}
                avatarUrl={m.opponentAvatarUrl}
                score={m.scored ? m.opponentScore : null}
                projection={m.opponentProjection ?? null}
                leading={lead < 0}
                byCategory={m.byCategory}
              />
              {/*
                Your chance this week, from the same model the Matchup screen prints (rail-odds route).
                A finished game has no odds, only a result, so it draws no bar.
              */}
              {odds != null ? (
                <span className="af-rail-row-odds" role="img" aria-label={msg.winOdds(odds)}>
                  <span className="af-rail-row-odds-bar" aria-hidden>
                    <span className="af-rail-row-odds-fill" style={{ width: `${odds}%` }} />
                  </span>
                </span>
              ) : null}
            </>
          )}
        </span>
      ) : (
        <span className="af-rail-row-line">
          <span className="af-rail-row-team">
            {exileStatus
              ? <span data-testid="rail-exile-status">{exileStatus.kind === 'island'
                  ? msg.exileTokens(exileStatus.tokens, exileStatus.tokensToReturn, exileStatus.returnWeek)
                  : msg.exileOnIsland(exileStatus.onIsland)}</span>
              : loading ? msg.loadingWeek : noMatchup}
          </span>
        </span>
      )}
    </span>
  )
}
