'use client'

import { Fragment, useState, useEffect, type ReactNode } from 'react'
import { InfoTip } from '@/components/core-app/InfoTip'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { clubAbbr } from '@/components/core-app/boards/PlayerFace'
import { initialsFor } from '@/lib/draft-room/classify-avatar-source'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import type {
  MatchupPlayerCell,
  MatchupSlot,
  MatchupTeam,
} from '@/lib/core-app/matchup'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { useMessages } from '@/components/i18n/useMessages'
import { matchupScreenMessages } from '@/lib/core-app/messages/matchupScreen'
import { matchupDetailsMessages, statusLabel } from '@/lib/core-app/messages/matchupDetails'
import { playerStatusCode } from '@/lib/core-app/playerStatusTag'
import { playerGameMark } from '@/lib/core-app/redraftCoreScoreBug'
import { slotFamily } from '@/lib/core-app/matchupInsights'
import '@/components/core-app/af-matchup.css'
// The refresh control's own styles (`.af-mp-live*`) live with the all-leagues board it came from.
import '@/components/core-app/af-matchup-pulse.css'
// Redraft batch B3: the broadcast score bug, scoped to the /core shell's data-format="redraft".
import '@/components/core-app/af-core-redraft-matchup.css'
// The final-game result and box-score lines under each starter.
import '@/components/core-app/af-matchup-gamelines.css'
// One card per lineup slot: the one sheet that lays the board out, after everything that tints it.
import '@/components/core-app/af-matchup-rows.css'

/** Two letters for a team with no crest. Never blank, never a broken image. */
function initialsOf(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return '—'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

/**
 * One manager's half of the banner.
 *
 * ⚠ THE NUMBER AND THE TEAM COME FROM DIFFERENT SECTIONS ON PURPOSE. The crest,
 * name and record are known days before kickoff; the score is not. `points` is
 * the scored total when there is one, and `projected` stands in when there is
 * not — labelled, never silently. A projection rendered as a score is the one
 * mistake this banner cannot make, and a blank banner over an unplayed week was
 * the overcorrection it used to make instead.
 */
export function TeamCard({
  team,
  points,
  projected,
  afProjected = null,
  leftToPlay = null,
  liveNow = null,
  scoreProjected = null,
  align,
}: {
  team: MatchupTeam
  points: number | null
  projected: number | null
  /** AllFantasy's own engine total for this lineup. Shown only before a point is scored. */
  afProjected?: number | null
  /**
   * Starters still to play or playing now — live weeks only. Null when it is not known for EVERY
   * starter: a count that silently skipped the ones we could not place would read as "fewer left".
   */
  leftToPlay?: number | null
  /** Starters whose game is on right now — live weeks only, and only when it is known for every one. */
  liveNow?: number | null
  /**
   * The projected final UNDER a scored total — live weeks only. Labelled "proj" and never in the big
   * number, which is the score.
   */
  scoreProjected?: number | null
  align: 'left' | 'right'
}) {
  const { language } = useOptionalLanguage()
  const m = useMessages(matchupScreenMessages)
  const copy = (english: string) => coreUiCopy(english, language)
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
  const showing = points ?? projected
  return (
    <div className="af-mu-team" data-align={align} data-you={team.isYou}>
      {team.avatarUrl && team.avatarUrl !== failedAvatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="af-mu-crest af-mu-crest--img" src={team.avatarUrl} alt="" width={48} height={48} onError={() => setFailedAvatarUrl(team.avatarUrl!)} />
      ) : (
        <div className="af-mu-crest" aria-hidden>
          {initialsOf(team.teamName)}
        </div>
      )}
      <div className="af-mu-team-text">
        <div className="af-mu-team-name">{team.teamName}</div>
        <div className="af-mu-team-meta">
          {[team.isYou ? copy('You') : team.ownerName || null, team.record].filter(Boolean).join(' · ') ||
            copy('no record on file')}
        </div>
      </div>
      <div className="af-mu-score-stack" data-align={align}>
        <div className="af-mu-score af-num" data-basis={points != null ? 'scored' : 'projected'}>
          {showing == null ? '—' : showing.toFixed(1)}
        </div>
        {points == null && showing != null ? (
          <span className="af-mu-score-tag af-label">{copy('proj')}</span>
        ) : null}
        {points == null && afProjected != null ? (
          <span className="af-mu-score-af af-num" title={copy("AllFantasy engine projection for this lineup, adjusted to this league's scoring")}>
            AF {afProjected.toFixed(1)}
          </span>
        ) : null}
        {/* The live line under the score: proj · N left to play · N live, as the scoreboard reads it. */}
        {(points != null && scoreProjected != null) || leftToPlay != null || (liveNow ?? 0) > 0 ? (
          <div className="af-mu-score-line">
            {points != null && scoreProjected != null ? (
              <span className="af-mu-score-proj af-num">{m.scoreProj(copy('proj'), scoreProjected)}</span>
            ) : null}
            {leftToPlay != null ? (
              <span className="af-mu-left af-num" data-none={leftToPlay === 0 || undefined}>
                {leftToPlay === 0 ? copy('All played') : `${leftToPlay} ${copy('left to play')}`}
              </span>
            ) : null}
            {liveNow != null && liveNow > 0 ? (
              <span className="af-mu-live-n af-num">{m.liveCount(liveNow)}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
/**
 * "Sun 1:00 PM" — in the VIEWER's timezone.
 *
 * 🛑 FORMATTED AFTER MOUNT, ON PURPOSE. The server renders in UTC; a kickoff formatted there reads
 * "Sun 5:00 PM" to a manager in New York for a 1:00 PM game — the bug My Team shipped and fixed in
 * ae6425fc8. Formatting during render would also make server and client HTML disagree. So the
 * server sends the instant, and the browser names it.
 */
export function Kickoff({ iso }: { iso: string }) {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    const at = new Date(iso)
    if (Number.isNaN(at.getTime())) return
    setLabel(
      at.toLocaleString(getAppIntlLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
    )
  }, [iso])
  return label ? <time dateTime={iso}>{label}</time> : null
}
/**
 * One player in one half of a slot row.
 *
 * ⚠ AN EMPTY SLOT AND AN UNRESOLVED ID RENDER DIFFERENTLY ON PURPOSE. The first
 * is a hole in someone's lineup; the second is our identity bridge failing on a
 * player who is sitting in the slot. Showing the second as the first sends a
 * manager to their platform to fix nothing.
 */
export function differentProjection(af: number | null | undefined, base: number | null | undefined): number | null {
  return af != null && (base == null || af.toFixed(1) !== base.toFixed(1)) ? af : null
}

function PlayerHalf({
  cell,
  align,
  live,
  edge = null,
  nameSlot,
  providerLabel,
  extra,
}: {
  cell: MatchupPlayerCell | null
  align: 'left' | 'right'
  live: boolean
  /** Which side of this slot is ahead — tints the half so the board reads at a glance. */
  edge?: SlotEdge | null
  nameSlot?: ReactNode
  providerLabel?: string
  extra?: ReactNode
}) {
  const { language } = useOptionalLanguage()
  const m = useMessages(matchupScreenMessages)
  const details = useMessages(matchupDetailsMessages)
  const copy = (english: string) => coreUiCopy(english, language)
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null)
  const [failedOpponentLogo, setFailedOpponentLogo] = useState<string | null>(null)
  if (!cell) {
    return <div className="af-mu-half" data-align={align} data-state="none" />
  }

  if (cell.empty) {
    return (
      <div className="af-mu-half" data-align={align} data-state="empty">
        <span className="af-mu-portrait af-mu-portrait--empty" aria-hidden>
          —
        </span>
        <div className="af-mu-half-text">
          <div className="af-mu-half-name">{copy('Slot empty')}</div>
          <div className="af-mu-half-sub">{copy('nobody is started here')}</div>
        </div>
        <div className="af-mu-half-pts af-num">—</div>
      </div>
    )
  }

  const crest = cell.team ? teamLogoUrl(cell.sport ?? 'NFL', cell.team) : null
  const opponentCrest = cell.opponentClub ? teamLogoUrl(cell.sport ?? 'NFL', cell.opponentClub) : null
  const af = differentProjection(cell.afEngine, cell.projected)
  const imageUrl = cell.imageUrl && cell.imageUrl !== failedImageUrl ? cell.imageUrl : null
  /*
   * 🛑 A STARTER WHOSE GAME HAS NOT KICKED OFF HAS NO POINTS, NOT ZERO POINTS. Sleeper writes a 0
   * into `players_points` for every starter the moment the week opens, so on a Friday of week 4
   * (measured 2026-10-02, a 28-starter league) every one of the manager's unplayed starters read
   * "○ 0.0" — a yet-to-play marker beside what looks like a bust. A 0 on an upcoming game is the
   * platform's placeholder, so it renders as the absence it is.
   */
  const notYetPlayed = live && cell.gameState === 'upcoming' && (cell.actual == null || cell.actual === 0)
  const value = live ? (notYetPlayed ? null : cell.actual) : cell.projected

  return (
    <div
      className="af-mu-half"
      data-align={align}
      data-state="player"
      data-edge={edge ?? undefined}
      /* Live boards only: whose game is on, still to come, or over (the redraft bug tints by it). */
      data-gs={playerGameMark(cell, live) ?? undefined}
    >
      <span className="af-mu-portrait">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="af-mu-face" src={imageUrl} alt="" width={34} height={34} loading="lazy" onError={() => setFailedImageUrl(imageUrl)} />
        ) : (
          <span className="af-mu-face af-mu-face--none" aria-hidden>
            {initialsFor(cell.name)}
          </span>
        )}
        {/*
          The club crest overlaps the headshot rather than taking a column of
          its own — one object, "the player and who he plays for", which is how
          every sports app renders it and how MyTeam already does.
        */}
        {crest && crest !== failedLogoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="af-mu-club" src={crest} alt="" width={15} height={15} loading="lazy" onError={() => setFailedLogoUrl(crest)} />
        ) : clubAbbr(cell.team) ? (
          <span className="af-mu-club af-crest-abbr" aria-hidden>{clubAbbr(cell.team)}</span>
        ) : null}
      </span>
      <div className="af-mu-half-text">
        <div className="af-mu-half-name">
          {/*
            The name opens the player card. `PlayerName` degrades to plain text
            when there is no id, which is exactly the unresolved case below —
            an inert button on a row we could not identify would offer a lookup
            that cannot happen.
          */}
          {nameSlot ?? (cell.name ? (
            <PlayerName
              sport={cell.sport ?? 'NFL'}
              sleeperId={cell.sleeperId}
              name={cell.name}
              position={cell.position}
              team={cell.team}
              imageUrl={cell.imageUrl}
            />
          ) : (
            <span className="af-mu-half-unresolved">{copy('Unresolved player')}</span>
          ))}
          {cell.injury ? (
            <span className="af-mu-inj" title={cell.injury}>
              {statusLabel(cell.injury, playerStatusCode(cell.injury), details)}
            </span>
          ) : null}
        </div>
        <div className="af-mu-half-sub">
          {cell.name
            ? [cell.position, cell.team].filter(Boolean).join(' · ') || copy('no position on file')
            : `id ${cell.playerId}`}
        </div>
        {(cell.injury || cell.unavailable === 'out') && cell.injuryDetail ? (
          <div className="af-mu-reason">{cell.injuryDetail}</div>
        ) : null}
        {cell.designation && !/^out$/i.test(cell.designation) ? (
          <div className="af-mu-reason">{statusLabel(cell.designation, playerStatusCode(cell.designation), details)}</div>
        ) : null}
        {/*
          Once his game is FINAL: his club's result, then his box score (lib/core-app/matchupGameLine.ts).
          Final only — a live score in the schedule table can trail the game, so a starter still playing
          keeps the LIVE chip below instead. Either line is absent when its data is.
        */}
        {cell.result ? (
          <div className="af-mu-half-result">
            <span className="af-num" data-outcome={cell.result.outcome}>
              {cell.result.outcome} {cell.result.clubScore}–{cell.result.opponentScore}
            </span>
            {cell.opponentClub ? <span> {cell.home ? 'vs' : '@'} {cell.opponentClub}</span> : null}
          </div>
        ) : null}
        {extra}
        {cell.statLine ? <div className="af-mu-half-statline">{cell.statLine}</div> : null}
        {/*
          What that line is worth under this league's rules, worked out by AllFantasy. Only where the
          platform's own player scores are not on file, and named as an estimate: the platform's
          official number can differ.
        */}
        {!live && cell.ownPoints != null ? (
          <div className="af-mu-half-statline" data-testid="matchup-own-points">
            {copy('AllFantasy estimate')}: <span className="af-num">{cell.ownPoints.toFixed(1)}</span> {copy('pts')}
          </div>
        ) : null}
        {/*
          His game's state as a chip — live boards only. A starter ruled out or on bye is `final` in
          the game-state read, but he never played; the BYE / OUT flag beside his number says so, and a
          FINAL chip over it would say the opposite. A kickoff is the game line below.
        */}
        {live && !cell.unavailable && (cell.gameState === 'live' || cell.gameState === 'final') ? (
          <div className="af-mu-half-state">
            <span className="af-mu-chip af-num" data-state={cell.gameState}>
              {cell.gameState === 'live' ? m.chipLive : m.chipFinal}
            </span>
          </div>
        ) : null}
        {/*
          When and against whom — for a starter whose game is still to come. Once he has played, the
          number beside him is the story; before, "Sun 1:00 PM @ BUF" is what a manager checks.
        */}
        {(cell.gameState === 'upcoming' || (!live && cell.gameState !== 'final')) && (cell.kickoff || cell.opponentClub) && !cell.unavailable ? (
          <div className="af-mu-half-game">
            {/* The kickoff paints once the browser has named it, in its own time zone. */}
          {cell.kickoff ? <Kickoff iso={cell.kickoff} /> : null}
            {cell.opponentClub ? (
              <span className="af-mu-game-opponent">
                {opponentCrest && opponentCrest !== failedOpponentLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={opponentCrest} alt="" width={26} height={26} onError={() => setFailedOpponentLogo(opponentCrest)} />
                ) : null}
                {cell.kickoff ? ' ' : ''}
                {cell.home ? 'vs' : '@'} {cell.opponentClub}
                {cell.defenseRank ? (
                  <b title={cell.defenseRank.allowedPerGame + " points allowed per game over " + cell.defenseRank.games + " games"} className="af-mu-defense" data-tone={cell.defenseRank.rank <= cell.defenseRank.of / 3 ? 'tough' : cell.defenseRank.rank > cell.defenseRank.of * 2 / 3 ? 'easy' : 'mid'}>
                    DEF #{cell.defenseRank.rank} vs {cell.defenseRank.position}
                  </b>
                ) : null}
              </span>
            ) : null}
            {cell.weather ? (
              <span title={cell.weather.conditionLabel ?? undefined}>
                {cell.weather.symbol} {cell.weather.indoors ? 'Roofed' :
                  [cell.weather.temperatureF != null ? Math.round(cell.weather.temperatureF) + '°F' : null,
                    cell.weather.windSpeedMph != null ? Math.round(cell.weather.windSpeedMph) + ' mph' : null].filter(Boolean).join(' · ')}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {/*
        ⚠ "—" IS NOT 0.0. A player we could not price has no number. A 0.0 is a
        claim, and the only projected ones we make are a starter ruled out or on
        bye — which is why the reason sits beside the number rather than leaving
        a bare zero to be read as a bad projection. Here, not beside the name:
        the name truncates, and this column never does.
      */}
      <div className="af-mu-half-pts af-num" data-unpriced={value == null}>
        {/*
          ⚠ WHY A MARKER AND NOT HIS PROJECTION. Mid-week a starter who has not played reads "—",
          the same as one we could not price, and "who is still to play" is the question this
          board exists to answer. His projection would answer it too, but in a column headed PTS
          — the one thing this screen must never render. So the number stays honest and the
          marker says why it is empty. Live weeks only: before kickoff every starter is yet to
          play, and a dot on all of them says nothing.
        */}
        {live && (cell.gameState === 'live' || cell.gameState === 'upcoming') ? (
          <span
            className="af-mu-gs"
            data-state={cell.gameState}
            role="img"
            aria-label={copy(cell.gameState === 'live' ? 'Playing now' : 'Yet to play')}
            title={copy(cell.gameState === 'live' ? 'Playing now' : 'Yet to play')}
          />
        ) : null}
        {/*
          A starter whose game is over, on a live board — the third state beside the two markers
          above. Redraft only: af-core-redraft-matchup.css hides it everywhere else, so no other
          league's board changes.
        */}
        {playerGameMark(cell, live) === 'final' ? (
          <span className="af-mu-rd-final af-num" role="img" aria-label={copy('Final')} title={copy('Final')}>
            F
          </span>
        ) : null}
        {cell.unavailable ? (
          <span
            className="af-mu-flag"
            title={
              cell.unavailable === 'bye'
                ? copy('His team is not playing this week. A starter on bye is a guaranteed zero.')
                : copy('Unavailable this week. In Best Ball, another eligible roster player can replace this player automatically.')
            }
          >
            {cell.designation && /^(ir|injured reserve|reserve\/injured)$/i.test(cell.designation) ? 'IR' : copy(cell.unavailable === 'bye' ? 'BYE' : 'OUT')}
          </span>
        ) : null}
        {value == null ? '—' : value.toFixed(1)}
        {!live && providerLabel && value != null ? <small className="af-mu-half-proj">{providerLabel}</small> : null}
        {/*
          AllFantasy's own engine, under the provider's number, before kickoff only — once
          points are live the board is about what happened, not about either projection.
        */}
        {!live && !cell.unavailable && af != null ? (
          <span className="af-mu-half-af" title={copy("AllFantasy engine projection, adjusted to this league's scoring")}>
            AF {af.toFixed(1)}
          </span>
        ) : null}
        {/*
          What an unplayed starter is still expected to add — on its own line and LABELLED, so it is
          never read as points in the PTS column above it. "Who is still to play, and for how much"
          is the question a manager opens this board mid-week to answer.
        */}
        {notYetPlayed && cell.projected != null && !cell.unavailable ? (
          <span className="af-mu-half-proj" title={copy("Projected points still to come, under this league's scoring")}>
            {copy('proj')} {cell.projected.toFixed(1)}{providerLabel ? ' ' + providerLabel : ''}
          </span>
        ) : null}
      </div>
    </div>
  )
}
export type SlotEdge = 'ahead' | 'behind' | 'even'

/**
 * Who is winning ONE slot — scored points on a live board, projections before kickoff.
 *
 * Null when either side has no number to compare (an empty slot, an unpriced player, a starter
 * still to play on a live board): a tint over an unknown would claim a result that does not exist.
 */
export function slotEdges(
  slot: MatchupSlot,
  live: boolean,
): { you: SlotEdge; opponent: SlotEdge } | null {
  const valueOf = (c: MatchupPlayerCell | null): number | null => {
    if (!c || c.empty) return null
    if (!live) return c.projected
    if (c.gameState === 'upcoming' && (c.actual == null || c.actual === 0)) return null
    return c.actual
  }
  const a = valueOf(slot.you)
  const b = valueOf(slot.opponent)
  if (a == null || b == null) return null
  if (Math.abs(a - b) < 0.05) return { you: 'even', opponent: 'even' }
  return a > b ? { you: 'ahead', opponent: 'behind' } : { you: 'behind', opponent: 'ahead' }
}

/** "SUPER_FLEX" on a phone's 44px block: it may break after the underscore, not in the middle of a word. */
function SlotLabel({ label }: { label: string }) {
  return (
    <>
      {label.split('_').map((part, i, all) => (
        <Fragment key={i}>
          {i < all.length - 1 ? `${part}_` : part}
          {i < all.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  )
}
export function ProbabilityBar({ probability }: { probability: number }) {
  const { language } = useOptionalLanguage()
  const copy = (s: string) => coreUiCopy(s, language)
  const percent = Math.round(Math.min(1, Math.max(0, probability)) * 100)
  return <>
    <div className="af-mu-wp" role="img" aria-label={copy('Win probability') + ' ' + percent + '%'}>
      <span className="af-mu-wp-you" style={{ width: percent + '%' }} />
    </div>
    <div className="af-mu-percent af-num">
      <b>{copy('You')} {percent}%</b>
      <b>{copy('Opponent')} {100 - percent}%</b>
    </div>
  </>
}

type HalfExtras = Pick<Parameters<typeof PlayerHalf>[0], 'nameSlot' | 'providerLabel' | 'extra'>

export function StarterRow({ slot, live, sport, left, right }: {
  slot: MatchupSlot
  live: boolean
  sport?: string | null
  left?: HalfExtras
  right?: HalfExtras
}) {
  const edge = slotEdges(slot, live)
  return (
    <div className="af-mu-board-row" role="row">
      <PlayerHalf cell={slot.you} align="left" live={live} edge={edge?.you} {...left} />
      <span className="af-mu-slot" role="cell" data-pos={slotFamily(sport, slot.slotLabel) ?? undefined}>
        <SlotLabel label={slot.slotLabel} />
      </span>
      <PlayerHalf cell={slot.opponent} align="right" live={live} edge={edge?.opponent} {...right} />
    </div>
  )
}

export function StarterBoard({ slots, live, sport, bestBall, notes, extras }: {
  slots: MatchupSlot[]
  live: boolean
  sport?: string | null
  bestBall?: boolean
  notes?: ReactNode
  extras?: (index: number) => { left?: HalfExtras; right?: HalfExtras }
}) {
  const { language } = useOptionalLanguage()
  const m = useMessages(matchupScreenMessages)
  const copy = (english: string) => coreUiCopy(english, language)
  const hasAfComparison = slots.some(slot => [slot.you, slot.opponent].some(cell => cell && !cell.unavailable && differentProjection(cell.afEngine, cell.projected) != null))
  // Before kickoff each cell carries two projections: Sleeper's (SLPR) and AllFantasy's (AF).
  // "SLPR/AF", not "API · AF" (2026-10-03): named for who made it, and short enough for the 62px column.
  const heading = live ? 'PTS' : hasAfComparison ? 'Proj / AF' : 'Proj'
  /* Slot-by-slot tally — only slots where both sides have a number count. */
  const tally = { you: 0, opponent: 0, even: 0 }
  for (const s of slots) {
    const e = slotEdges(s, live)
    if (!e) continue
    if (e.you === 'ahead') tally.you += 1
    else if (e.you === 'behind') tally.opponent += 1
    else tally.even += 1
  }
  const tallied = tally.you + tally.opponent + tally.even

  return (
    <>
      {notes}
      {/* The key for the per-player markers — only when one is on the board. */}
      {live && slots.some((s) => [s.you, s.opponent].some((c) => c?.gameState === 'live' || c?.gameState === 'upcoming')) ? (
        <p className="af-mu-gs-key">
          <span><span className="af-mu-gs" data-state="live" aria-hidden /> {copy('playing now')}</span>
          <span><span className="af-mu-gs" data-state="upcoming" aria-hidden /> {copy('yet to play')}</span>
          {slots.some((s) => [s.you, s.opponent].some((c) => playerGameMark(c, live) === 'final')) ? (
            <span className="af-mu-rd-only">
              <span className="af-mu-rd-final af-num" aria-hidden>F</span> {copy('final')}
            </span>
          ) : null}
        </p>
      ) : null}
      {bestBall ? <p className="af-mu-note">{copy('Best Ball scores your eligible full roster automatically. This board shows provider-listed starters; eligible bench players can also contribute.')}</p> : null}

      {tallied > 0 ? (
        <p className="af-mu-tally" data-leader={tally.you > tally.opponent ? 'you' : tally.you < tally.opponent ? 'opponent' : 'tied'}>
          <span className="af-mu-tally-n af-num" data-side="you">{tally.you}</span>
          <span className="af-mu-tally-label">
            {m.tallyLabel(live, tally.opponent, tally.even)}
          </span>
          {tallied < slots.length ? (
            <span className="af-mu-tally-of">
              {m.tallyOf(tallied)}
            </span>
          ) : null}
        </p>
      ) : null}

      <div className="af-mu-board" data-best-ball={bestBall || undefined} role="table" aria-label={copy('Head to head, slot by slot')}>
        <div className="af-mu-board-head" role="row">
          <span className="af-label af-mu-board-side" role="columnheader">
            {copy('You')}
          </span>
          <span className="af-label af-mu-board-slot" role="columnheader">
            {heading}
          </span>
          <span className="af-label af-mu-board-side af-mu-board-side--right" role="columnheader">
            {copy('Opponent')}
          </span>
        </div>

        {slots.map((slot, i) => (
          <StarterRow key={i} slot={slot} live={live} sport={sport} {...extras?.(i)} />
        ))}

        {/*
          🛑 NO TOTAL ROW UNDER THE SLOTS (2026-11-23). It summed the player cells on file and sat under a
          scoreboard that prints the league's own score in large type, so at best it said that number twice
          — and whenever a cell was missing it said a DIFFERENT one: measured on the matchup harness, the
          scoreboard read 132.2–125.9 (projected to win) while this row read 53.6–61.9 (a loss), and live
          46.2 against 33.4 for the same side. The scoreboard is the score. The "Built from N of M starters"
          note went with it; it existed only to qualify this row.
        */}

      </div>

      {/*
        ⚠ COVERAGE SITS WITH THE TOTALS, BECAUSE THE TWO SIDES CAN BE SHORT BY
        DIFFERENT AMOUNTS. That does not merely make both columns low — it tilts
        the gap between them, which is the only thing anyone reads off this
        board.
      */}
    </>
  )
}

/**
 * How to read the banner: the two big numbers, the AF line, the win probability and the margin chip.
 * One "?" beside the "Win probability" label — the banner's centre — never one per team card.
 *
 * ⚠ EACH SENTENCE RESTATES CODE, so it changes with it: the score-vs-projection switch is `scored`
 * in `Matchup` (no score until a starter has played), "proj" is `projectedFinalFor` (banked points
 * plus non-AllFantasy — i.e. Sleeper — projections rescored by this league), the model and its
 * never-HIGH confidence are `lib/projections/winProbability.ts`. The AF sentence only appears when
 * an AF figure is on screen.
 */
export function BannerTip({ showsAf }: { showsAf: boolean }) {
  const m = useMessages(matchupScreenMessages)
  const t = m.bannerTipTitle
  return (
    <InfoTip label={t} title={t}>
      <span className="af-info-para">
        {/*
          The tag is quoted AS IT RENDERS — `copy('proj')`, the same lookup the banner uses — so the
          tip cannot drift from it. It said «proj» while the banner showed «proy.» (live check,
          2026-10-03).
        */}
        {m.bannerTipScore(coreUiCopy('proj', 'es'))}
      </span>
      {showsAf ? (
        <span className="af-info-para">
          {m.bannerTipAf}
        </span>
      ) : null}
      <span className="af-info-para">
        {m.bannerTipWinProbability}
      </span>
      <span className="af-info-para">
        {m.bannerTipChip}
      </span>
    </InfoTip>
  )
}
