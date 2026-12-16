'use client'

import { ComparisonArrival } from '../ComparisonArrival'
import type { ComparisonIntent } from '@/lib/core-app/comparisonMove'
import { useLeagueJump } from '@/components/core-app/LeagueJump'
import Link from 'next/link'
import { ProjectionFactorLine } from '@/components/projections/ProjectionFactorLine'
import MyTeamHighlights from '@/components/core-app/MyTeamHighlights'
import MyTeamRecentClips from '@/components/core-app/highlights/MyTeamRecentClips'
import { irReturnPlayers } from '@/lib/core-app/teamWorkspace'
import { WaiverDecisionCard } from '@/components/waivers/WaiverDecisionCard'
import TeamRosterWorkspace from '@/components/core-app/TeamRosterWorkspace'
import { LineupVerification } from '@/components/core-app/LineupVerification'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { PlayerCardLeagueScope } from '@/components/core-app/player-card/PlayerCardProvider'
import { createContext, Fragment, useContext, useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { DynastyAgeKey, DynastyMarkersScope, DynastyRowMarkers } from './DynastyRosterMarkers'
import '@/components/core-app/af-my-team.css'
/* After af-my-team.css: the redraft batch's rules apply only under the shell's redraft stamp. */
import '@/components/core-app/af-core-redraft-myteam.css'
// The head-to-head row look (wide pages only); after the base and redraft sheets so it sizes over them.
import '@/components/core-app/af-my-team-h2h.css'
import { statusShorthand } from '@/lib/core-app/myTeamStatusShorthand'
import { lineupPeriodLabel, noGameBadge, redraftCorePosTone } from '@/lib/core-app/redraftCoreMyTeam'
import { lineupDecision } from '@/lib/core-app/lineupDecision'
import { BENCH_SWAP_POINTS } from '@/lib/core-app/rosterSlots'
import { summariseLineupCheck, type LineupCheck, type LineupCheckItem } from '@/lib/core-app/lineupCheck'
import { DISTANT_LOCK_DAYS } from '@/lib/core-app/lockLabel'
import { SourceActionLink } from '@/components/league-links/SourceActionLink'
import type { BenchCheck, LineupPlayer, LineupSlot, MyTeamData } from '@/lib/core-app/myTeam'
import { lineupReviewAt, reviewedSlots, type LineupReview } from '@/lib/decision-os/lineup/lineupReview'
import type { TaxiTenure } from '@/lib/core-app/taxiTenure'
import type { MatchupSide, NextMatchup } from '@/lib/core-app/nextMatchup'
import type { RosterGrade } from '@/lib/core-app/rosterGrade'
import { buildProjectionQuestion } from '@/lib/core-app/scoringNotes'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { clubAbbr } from '@/components/core-app/boards/PlayerFace'
import { initialsFor } from '@/lib/draft-room/classify-avatar-source'
import { leagueWorkspaceHref } from '@/lib/league/league-workspace-navigation'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { PROJECTION_PROVIDER_LABEL } from '@/lib/core-app/projectionProvider'
import {
  defaultProjectionKind,
  emptyProjectionColumns,
  projectionSourceKind,
  type ProjectionSourceKind,
} from '@/lib/core-app/projectionSourceLabel'
import { summarizeLineupChanges } from '@/lib/core-app/lineupChangeSummary'
import { InfoTip } from '@/components/core-app/InfoTip'
import { kickoffText } from '@/lib/core-app/kickoffText'
import { myTeamCardReasonText, myTeamReasonText, scoringNoteText } from '@/lib/core-app/myTeamReasonText'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { defineMessages, messagesFor, type Catalog } from '@/lib/i18n/messages'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { EvidenceLine } from '@/components/core-app/primitives'
import { useMessages } from '@/components/i18n/useMessages'
import { myTeamScreenMessages } from '@/lib/core-app/messages/myTeamScreen'
import { myTeamGuideMessages } from '@/lib/core-app/messages/myTeamGuide'
import {
  futurePicksSummary, kickoffCountdown, myTeamHeadline, showBenchCheck, showGradeDetail, winPercent, type MyTeamHeadline,
} from '@/lib/core-app/myTeamGuide'
import '@/components/core-app/home/af-home-guide.css'
import '@/components/core-app/myteam/af-my-team-guide.css'

type MyTeamScreenMessages = typeof myTeamScreenMessages extends Catalog<infer M> ? M : never

/* The one "More detail" fold's note line (2026-11-20): what the side column used to show open. */
const myTeamMoreDetailMessages = defineMessages({
  en: { note: 'Byes · scoring basis · positions · recent moves' },
  es: { note: 'Descansos · base de puntuación · posiciones · movimientos recientes' },
})

export type MyTeamProps = {
  comparison?: ComparisonIntent | null
  data: MyTeamData
  collegeRoster?: MyTeamData | null
  rosterOnly?: boolean
  pirate?: boolean
}

/** A section the loader could not fill, in the reader's language — `myTeamReasonText` has why. */
function Unavailable({ reason }: { reason: string }) {
  const { language } = useOptionalLanguage()
  return <p className="af-mt-unavailable">{myTeamReasonText(reason, language)}</p>
}

/**
 * Players on this list whose ids match nobody we hold. They are dropped from the rows (there is
 * no name to print), so without this line an ESPN bench of unmatched ids read as an empty bench.
 */
function UnidentifiedNote({ count }: { count: number }) {
  const m = useMessages(myTeamScreenMessages)
  if (count <= 0) return null
  return (
    <p className="af-mt-footnote af-mt-unidentified">
      {m.unidentifiedNote(count)}
    </p>
  )
}

/**
 * Which colour family a slot belongs to.
 *
 * Grouped rather than one colour per slot: a manager scanning a 16-slot IDP
 * lineup is looking for "where are my defenders", not for a unique hue per
 * label. FLEX and SUPER_FLEX take the group of whoever is actually in them,
 * which the caller passes.
 */
function posGroup(label: string | null | undefined): string {
  const p = (label ?? '').trim().toUpperCase()
  if (p.startsWith('QB')) return 'qb'
  if (p.startsWith('RB')) return 'rb'
  if (p.startsWith('WR')) return 'wr'
  if (p.startsWith('TE')) return 'te'
  if (p === 'K' || p.startsWith('PK')) return 'k'
  if (['DEF', 'DST'].includes(p)) return 'def'
  if (['DL', 'DE', 'DT'].includes(p)) return 'dl'
  if (['LB', 'ILB', 'OLB', 'MLB'].includes(p)) return 'lb'
  if (['DB', 'CB', 'S', 'SS', 'FS'].includes(p)) return 'db'
  if (p.includes('FLEX') || p === 'WRT' || p === 'WRTQ' || p === 'W/R') return 'flex'
  return 'other'
}

/**
 * "DEN @ SF · Sun 4:25p ET", as two pieces that each stay whole.
 *
 * ⚠ ON A PHONE THIS LINE NEVER FITS, SO THE QUESTION IS ONLY WHERE IT BREAKS. The
 * player column is ~112px at 375 and the whole line with weather is ~170, so it
 * wrapped wherever the text ran out — "WAS vs IND · Sun / 9:30a ET", the day
 * stranded from its time. Measured on the live page with this split: every row
 * reads "WAS vs IND" over "Sun 9:30a ET ☁ 61°" at the same 31px height, with no
 * overflow. Desktop keeps the one line and its separator (af-my-team.css).
 */
/**
 * "DEN vs MIA · Thu 10/1 8:15p ET". Built on the server (`formatKickoff` in myTeam.ts) with the
 * locale pinned so it hydrates, so the kickoff is translated here, at render — «jue 1/10 8:15p ET».
 * The team codes and "vs"/"@" read the same in Spanish.
 */
function GameContext({ text }: { text: string | null }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(myTeamScreenMessages)
  if (!text) return <>{m.noGameThisWeek}</>
  const at = text.indexOf(' · ')
  if (at < 0) return <>{kickoffText(text, language)}</>
  return (
    <>
      <span className="af-mt-opp">{text.slice(0, at)}</span>
      <span className="af-mt-sep"> · </span>
      <span className="af-mt-when">{kickoffText(text.slice(at + 3), language)}</span>
    </>
  )
}

/**
 * Where his game stands, in words a touch screen can read — not a `title` that only a mouse
 * ever sees.
 *
 * "Final" needs a final status; past kickoff with no fresh status says "Kicked off", never
 * "Final" (see `myTeamGameDay.ts`). Points are the platform's own, and appear only when a score
 * row is held — an ESPN league reads "Final" with no number rather than a guessed one.
 */
function GameDayChip({ day }: { day: NonNullable<LineupPlayer['gameDay']> }) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  if (day.state === 'upcoming') return null
  const label = day.state === 'final' ? copy('Final') : day.state === 'live' ? copy('Live') : copy('Kicked off')
  const pts = day.points != null ? `${day.points.toFixed(1)} ${copy('pts')}` : null
  const why =
    day.points == null
      ? copy('Points scored are not imported for this league yet.')
      : copy('Points as your platform scored them. Stat corrections can still move this.')
  return (
    <span className="af-mt-gameday" data-state={day.state} title={why}>
      <span className="af-mt-gameday-state">{label}</span>
      {pts ? <span className="af-mt-gameday-pts af-num">{pts}</span> : null}
    </span>
  )
}

/**
 * The week so far, over the starters: who has played and what they put up. The projected
 * totals above stay projections; this is the line that says some of the week is already in.
 */
function StarterGameDayLine({ summary }: { summary: NonNullable<MyTeamData['starterGameDay']> }) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const played = summary.final + summary.live + summary.started
  const parts = [
    summary.final ? `${summary.final} ${copy('final')}` : null,
    summary.live ? `${summary.live} ${copy('live')}` : null,
    summary.started ? `${summary.started} ${copy('kicked off')}` : null,
    summary.upcoming ? `${summary.upcoming} ${copy('to play')}` : null,
  ].filter(Boolean)
  const scored =
    summary.scored == null
      ? copy('points scored are not imported for this league yet')
      : `${summary.scored.toFixed(1)} ${copy('pts scored')}${
          summary.scoredCount < played ? ` (${summary.scoredCount} ${copy('of')} ${played})` : ''
        }`
  return (
    <p className="af-mt-gameday-line">
      <span className="af-label">{copy('This week so far')}</span> {parts.join(' · ')} · {scored}
    </p>
  )
}

/**
 * Weather, or the venue when there is no forecast yet.
 *
 * Two different statements, and they must not look alike: "roofed, so weather
 * cannot matter" is settled, while "open-air, and we have no forecast for a
 * game twelve days out" is a gap that will fill in. The forecast cron reaches
 * about a week ahead, so most of a preseason roster shows the second.
 */
function VenueMark({
  indoors,
  weather,
}: {
  indoors: boolean | null
  weather: LineupPlayer['weather']
}) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  if (weather?.indoors || indoors === true) {
    return (
      <span
        className="af-mt-venue"
        data-indoors="true"
        title={copy('Indoor or roofed stadium — weather is not a factor. Retractable roofs count as roofed; we do not track whether the roof is open.')}
        aria-label={copy('Indoor stadium')}
      >
        ⌂
      </span>
    )
  }

  if (weather && !weather.indoors) {
    const bits = [
      weather.temperatureF != null ? `${Math.round(weather.temperatureF)}°F` : null,
      weather.windSpeedMph != null && weather.windSpeedMph >= 8
        ? m.windMph(weather.windSpeedMph)
        : null,
      weather.precipChancePct != null && weather.precipChancePct >= 20
        ? m.precipPct(weather.precipChancePct)
        : null,
      weather.conditionLabel,
    ].filter(Boolean)
    return (
      <span
        className="af-mt-venue"
        data-indoors="false"
        data-forecast="true"
        title={bits.join(' · ') || copy('Open-air stadium')}
        aria-label={bits.join(', ') || copy('Outdoor stadium')}
      >
        {weather.symbol}
        {weather.temperatureF != null ? (
          <span className="af-mt-temp af-num">{Math.round(weather.temperatureF)}°</span>
        ) : null}
      </span>
    )
  }

  if (indoors === false) {
    return (
      <span
        className="af-mt-venue"
        data-indoors="false"
        title={copy('Open-air stadium — no forecast yet for this kickoff')}
        aria-label={copy('Outdoor stadium, forecast not available yet')}
      >
        ☁
      </span>
    )
  }

  return null
}

/**
 * The line under the roster rank.
 *
 * ⚠ NO LETTER GRADE. This repo shipped a "C" trade grade that meant "we priced
 * nothing", and nobody could tell it apart from a considered verdict. A rank
 * names its comparison; a letter invents a scale and hides its inputs. When
 * coverage is partial that is stated here rather than folded into the number.
 */
function gradeSubtitle(g: RosterGrade, language: string | null | undefined): string {
  const m = messagesFor(myTeamScreenMessages, language)
  const parts: string[] = []
  const vsMedian = g.value - g.median
  parts.push(
    Math.abs(vsMedian) < g.median * 0.03
      ? m.rightOnMedian
      : m.vsMedian(m.vsMedianAmount(Math.abs(vsMedian)), vsMedian > 0),
  )
  if (g.strongest) {
    parts.push(m.bestPosition(g.strongest.position, g.strongest.rank))
  }
  if (g.weakest && g.weakest.position !== g.strongest?.position) {
    parts.push(m.thinnestPosition(g.weakest.position, g.weakest.rank))
  }
  if (g.pricedPlayers < g.totalPlayers) {
    parts.push(m.pricedOf(g.pricedPlayers, g.totalPlayers))
  }
  /*
   * WHICH CLAIM THIS RANK IS MAKING. Repriced under your league's scoring is a
   * different and much stronger statement than a raw market ordering, and a
   * manager in a TE-premium or IDP league is entitled to know which one they
   * are reading. Both are honest; presenting them identically would not be.
   */
  parts.push(
    g.basis.source === 'nba_projection'
      ? 'AllFantasy projection estimate · fantasy points per game'
      : g.basis.leagueScored ? m.valuedUnderScoring : m.marketPricesUnadjusted,
  )
  return parts.join(' · ')
}

/**
 * Where your roster is deep and where it is thin, position by position, against THIS league.
 *
 * The header tile already names the two ends ("WR is your best (2nd)"); the ranks between them
 * were computed by `getRosterGrade` and thrown away. They are the part a manager uses to decide
 * what to trade from and what to trade for. Same values, same basis line as the tile.
 */
/** "Sep 28" in Eastern — the schedule's zone, and fixed so the server and client render alike. */
function shortDate(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(date)
}

const ACTIVITY_TAG: Record<string, string> = { trade: 'TRADE', waiver: 'CLAIM', roster_move: 'ADD/DROP' }

/**
 * Your own trades, claims and adds/drops in this league (`teamActivity.ts`). The league home has a
 * league-wide feed; this answers "what did I change?" without scanning everyone's moves for your
 * name. A bid shows only when the provider recorded one — null is unknown, never $0.
 */
function TeamActivityCard({ activity, myTeamName }: { activity: NonNullable<MyTeamData['teamActivity']>; myTeamName: string | null }) {
  const m = useMessages(myTeamScreenMessages)
  return (
    <section className="af-frame af-mt-moves" aria-label={m.recentMoves}>
      <h2 className="af-label">{m.recentMoves}</h2>
      {activity.items.length === 0 ? (
        <p className="af-mt-moves-note">
          {m.noMovesByYou}
          {activity.feedNewest ? m.activityThrough(shortDate(activity.feedNewest)) : ''}
        </p>
      ) : (
        <ul className="af-mt-moves-list">
          {activity.items.map((move) => {
            const partners = move.kind === 'trade' ? move.involvedTeams.filter((t) => t !== myTeamName) : []
            return (
              <li key={move.id} data-kind={move.kind}>
                <div className="af-mt-moves-head">
                  <span className="af-mt-moves-tag">{ACTIVITY_TAG[move.kind] ?? move.kind}</span>
                  <span className="af-mt-moves-date af-num">{shortDate(move.occurredAt)}</span>
                  {partners.length ? (
                    <span className="af-mt-moves-meta">{m.tradedWith} {partners.join(', ')}</span>
                  ) : null}
                  {move.bid != null ? <span className="af-mt-moves-bid af-num">${move.bid}</span> : null}
                </div>
                <div className="af-mt-moves-body">
                  {move.adds.map((p) => (
                    <span key={`a${p.id}`} className="af-mt-moves-add">+ {p.label}</span>
                  ))}
                  {move.drops.map((p) => (
                    <span key={`d${p.id}`} className="af-mt-moves-drop">− {p.label}</span>
                  ))}
                  {move.picks.map((pk) => (
                    <span key={`p${pk}`} className="af-mt-moves-meta">{pk}</span>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function PositionStrengthCard({ grade }: { grade: RosterGrade }) {
  const m = useMessages(myTeamScreenMessages)
  const positions = grade.positions ?? []
  return (
    <section className="af-frame af-mt-posstr" aria-label={m.positionalStrength}>
      <h2 className="af-label">{m.positionalStrength}</h2>
      <ul className="af-mt-posstr-list">
        {positions.map((p) => {
          // 1 of 12 fills the bar; 12 of 12 leaves a sliver, so last place is still visible.
          const pct = Math.max(4, Math.round(((p.outOf - p.rank + 1) / p.outOf) * 100))
          const tone = p.rank / p.outOf <= 1 / 3 ? 'good' : p.rank / p.outOf > 2 / 3 ? 'bad' : 'mid'
          return (
            <li key={p.position} data-tone={tone}>
              <span className="af-mt-posstr-pos af-num">{p.position}</span>
              <span className="af-mt-posstr-bar" aria-hidden>
                <span style={{ width: `${pct}%` }} />
              </span>
              <span className="af-mt-posstr-rank af-num">
                {m.ordinal(p.rank)} {m.of} {p.outOf}
              </span>
              {p.median != null ? (
                <span className="af-mt-posstr-meta">
                  {p.value.toLocaleString(getAppIntlLocale())} {m.vsMedianLabel} {p.median.toLocaleString(getAppIntlLocale())}
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
      <p className="af-mt-posstr-note">
        {grade.basis.leagueScored ? m.posStrNoteLeagueScored : m.posStrNoteMarket}
      </p>
    </section>
  )
}


/** One side of the projected matchup. */
/** Whose projection the provider column shows — decided from the rows (projectionSourceLabel.ts). */
const ProjectionSourceContext = createContext<ProjectionSourceKind>('sleeper')

function PlayerCell({ player, inIr = false, irReturn = false }: { player: LineupPlayer; inIr?: boolean; irReturn?: boolean }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(myTeamScreenMessages)
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  const [failedLogoUrls, setFailedLogoUrls] = useState<string[]>([])
  const imageUrl = player.imageUrl && player.imageUrl !== failedImageUrl ? player.imageUrl : null
  const registryLogoUrl = player.team ? teamLogoUrl(player.sport ?? 'NFL', player.team) : null
  const logoUrl = [player.logoUrl, registryLogoUrl].find((url) => url && !failedLogoUrls.includes(url)) || ''
  const showGame = !inIr && !player.onBye && !noGameBadge(player.noGamePeriod)
  return (
    <div className="af-mt-player">
      {/*
        ONE MARK, NOT TWO. The crest used to sit beside the headshot as a
        separate image, costing a whole column and reading as two unrelated
        things. Overlapped at the corner it becomes one object -- the player,
        and who he plays for -- which is how every sports app does it.
      */}
      <span className="af-mt-portrait">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="af-mt-avatar" src={imageUrl} alt="" width={36} height={36} onError={() => setFailedImageUrl(imageUrl)} />
        ) : (
          <span className="af-mt-avatar af-mt-avatar--none" aria-hidden>
            {initialsFor(player.name)}
          </span>
        )}
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="af-mt-teamlogo"
            src={logoUrl}
            alt=""
            width={16}
            height={16}
            loading="lazy"
            onError={() => setFailedLogoUrls((urls) => [...urls, logoUrl])}
          />
        ) : clubAbbr(player.team) ? (
          <span className="af-mt-teamlogo af-crest-abbr" aria-hidden>{clubAbbr(player.team)}</span>
        ) : null}
      </span>
      {/*
        The NFL team crest, beside the headshot. Two images that mean different
        things — who he is, and who he plays for — and the second is how a
        manager scanning sixteen rows finds the player they are thinking of.

        Sport is passed through rather than assumed: `teamLogoUrl` resolves a
        different CDN per sport and returns '' for one it does not know, which
        renders nothing rather than a broken image.
      */}
      <div className="af-mt-player-text">
        <div className="af-mt-player-name">
          {/*
            The name opens the player card (design handoff 2026-09-07, STATE 7).
            No `leagueId` prop: `PlayerCardLeagueScope` further down this file
            supplies it, so every name on this screen gets the LEAGUE flavour —
            who holds him here, this league's price, your roster at his position —
            without threading an id through PlayerCell and BenchRow.
          */}
          <PlayerName
            sport={player.sport ?? 'NFL'}
            sleeperId={player.sleeperId}
            name={player.name}
            position={player.position}
            team={player.team}
            imageUrl={player.imageUrl}
          />
          {player.nflDraftDeclarationYear != null ? (
            <span className="af-mt-draft-declared" aria-label={coreUiCopy('Declared for the NFL Draft', language)} title={coreUiCopy('Declared for the NFL Draft', language)}>D</span>
          ) : null}
          {/*
            ⚠ BESIDE THE NAME, NOT IN THE META LINE. A bye is the single most
            important fact about a player this week — it is the difference
            between a starter and a guaranteed zero — and buried on the second
            line next to a kickoff time it was being read last.
          */}
          {irReturn ? <span className="af-mt-ir-tag">IR ineligible</span> : null}
          {player.onBye ? (
            <span
              className="af-mt-bye"
              title={coreUiCopy('His team is not playing this week. A starter on bye is a guaranteed zero.', language)}
            >
              {m.byeTag}
            </span>
          ) : noGameBadge(player.noGamePeriod) ? (
            /*
             * NBA / NHL / MLB: his team's slate for the period was read and holds no game — an off day in
             * a daily-lineup league, an idle week in a weekly one. A bye's class, because it is the same
             * fact for the period (a starter here scores nothing); `data-kind` lets the redraft sheet tell
             * the two apart. Never shown when the slate was not read (myTeamDailySport.ts).
             */
            <span
              className="af-mt-bye"
              data-kind={noGameBadge(player.noGamePeriod)}
              data-testid="my-team-no-game"
              title={coreUiCopy(
                player.noGamePeriod === 'day'
                  ? 'His team has no game today. A starter with no game scores nothing for the day.'
                  : 'His team has no games this week. A starter with no games scores nothing this week.',
                language,
              )}
            >
              {coreUiCopy(player.noGamePeriod === 'day' ? 'Off day' : 'No games', language)}
            </span>
          ) : null}
        </div>
        {showGame ? <div className="af-mt-player-meta">
          {/*
            Dynasty leagues only: age on the career arc and ROOKIE (DynastyRosterMarkers.tsx). On the game
            line since 2026-11-24, not beside the name: there the chips took the name's room on a phone and
            pushed each row to three lines.
          */}
          <DynastyRowMarkers sleeperId={player.sleeperId} />
          <GameContext text={player.gameContext} />
          {player.latestCollegeBoxScore ? (
            <span>{coreUiCopy('Last game', language)} {player.latestCollegeBoxScore.date} · {player.latestCollegeBoxScore.stats.map(({ key, value }) => `${value} ${key.toUpperCase()}`).join(' · ')}</span>
          ) : null}
          {/* A forecast for a game already under way or over answers nothing. */}
          {player.gameDay && player.gameDay.state !== 'upcoming' ? (
            <GameDayChip day={player.gameDay} />
          ) : (
            <VenueMark indoors={player.indoors} weather={player.weather} />
          )}
          {player.preseason ? (
            <span
              className="af-mt-pre"
              title="Preseason game. Starters usually play a series or two, so a projection here does not describe a fantasy week."
            >
              PRESEASON
            </span>
          ) : null}
        </div> : null}
        {/* Why AF moved his weekly number (injury designation, rest, form …) — only for AF Intelligence viewers. */}
        {showGame && player.afFactors?.reasons.length ? <div className="af-mt-factor-wrap">
          <ProjectionFactorLine reasons={player.afFactors.reasons} testId={`my-team-factors-${player.sleeperId}`} />
        </div> : null}
      </div>
    </div>
  )
}

/* The designation's shorthand moved to lib/core-app/myTeamStatusShorthand.ts (tested there). */

function StatusChip({ status }: { status: string | null }) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  if (!status) {
    return (
      <span
        className="af-mt-status"
        data-tone="none"
        title={copy('No injury designation reported, which is not the same as confirmed healthy')}
      >
        &mdash;
      </span>
    )
  }
  const { short, tone, full: provider } = statusShorthand(status)
  const full = messagesFor(myTeamScreenMessages, language).statusFull(short, provider)
  return (
    <span className="af-mt-status" data-tone={tone} title={full} aria-label={full}>
      {short}
    </span>
  )
}

/**
 * The two projections, side by side.
 *
 * ⚠ THE EM DASH IS NOT DECORATION AND MUST NEVER BECOME "0.0" — except in the
 * one case where zero is a fact. Null means the feed does not carry this player;
 * zero means we expect him to score nothing. A player his league has ruled OUT
 * genuinely will score nothing, and `ruledOut` is how that case arrives here.
 * Every other absence stays an em dash.
 *
 * The AF column is the league-scored number. When it is missing but the generic
 * one is present, that is not a gap in the player's data — it means the league's
 * own scoring could not be applied, and the caveat under the roster says so.
 */
function Projections({ player }: { player: LineupPlayer }) {
  const sourceKind = useContext(ProjectionSourceContext)
  const afProvider = sourceKind === 'af'
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  const fmt = (v: number | null) =>
    v == null ? <span className="af-mt-proj--none">&mdash;</span> : v.toFixed(1)
  const pct = (v: number | null | undefined) =>
    v == null ? <span className="af-mt-proj--none">&mdash;</span> : `${Math.round(v * 100)}%`

  return (
    <div className="af-mt-projpair">
      {/*
        ⚠ THE LEAGUE-SCORED NUMBER LEADS, and the order carries meaning. Generic
        PPR was first and full weight, so the most prominent figure on every row
        was the one scored for a league nobody is in — while the column that
        matches what the platform itself displays sat behind it. Measured on a
        real roster: ours 30.0 against Sleeper's 29.98; generic said 20.5.
      */}
      <span
        className="af-mt-proj af-mt-proj--af af-num"
        title={afProvider ? copy("AllFantasy's own projection engine, adjusted to your league's scoring") : `${sourceKind === 'neutral' ? m.projNeutralTitle : copy("Provider (Sleeper) projection scored under YOUR league's rules")}${
          player.projectedPoints != null ? ` · ${copy('standard PPR')} ${player.projectedPoints.toFixed(1)}` : ''
        }`}
      >
        {fmt(player.afProjectedPoints)}
      </span>
      {/*
        AllFantasy's own engine, beside the provider's number — the second opinion. It took the
        generic-PPR column's place: that figure is scored for a league nobody is in, and it is
        still in the first cell's title for anyone comparing against the raw feed.
      */}
      <span
        className="af-mt-proj af-mt-proj--engine af-num"
        title={copy("AllFantasy's own projection engine, adjusted to your league's scoring")}
      >
        {afProvider ? null : fmt(player.afEngineProjectedPoints ?? null)}
      </span>
      {/*
        OWN and START are the app's own market, read from every roster we hold.
        They replaced a "share" column that divided this player's projection by
        his own team's total — a real number answering a question nobody asked.
      */}
      <span
        className="af-mt-share af-num"
        title={copy('Share of AllFantasy leagues rostering this player')}
      >
        {pct(player.market?.ownPct)}
      </span>
      <span
        className="af-mt-share af-num"
        title={copy('Of the leagues that roster him, how many are starting him this week. Byes and injuries move this on their own.')}
      >
        {pct(player.market?.startPct)}
      </span>
    </div>
  )
}

/**
 * What the two projection columns are, in sentences a manager can act on.
 *
 * ⚠ THE COLUMN WAS "API", AND THE OLD SENTENCE CREDITED SLEEPER WITH IDP SCORING. "API" named
 * nothing a manager recognises, and Sleeper's projection has no defensive line at all — in an IDP
 * league the defenders are priced by AllFantasy's own IDP model. Named now, and the defender case
 * said out loud. See `projectionProvider.ts` for the census behind the name.
 */
const AF_PTS_EXPLAINER =
  'SLEEPER is Sleeper’s own projection, re-scored under YOUR league’s settings — your reception ' +
  'value, TE premium and passing-TD value. Sleeper projects no defensive stats, so in an IDP league ' +
  'defenders are priced by AllFantasy’s IDP model instead. ' +
  'AF is AllFantasy’s own projection engine, adjusted to the same settings.'

/** The two market columns' headings, per language — one source for the header and the key. */
export const MARKET_COLUMN_LABELS = {
  en: { own: myTeamScreenMessages.en.marketOwn, start: myTeamScreenMessages.en.marketStart },
  es: { own: messagesFor(myTeamScreenMessages, 'es').marketOwn, start: messagesFor(myTeamScreenMessages, 'es').marketStart },
} as const

/** What OWN and START are — the two market columns the explainer used to leave to a hover title. */
const MARKET_COLUMNS_EXPLAINER =
  'OWN is the share of AllFantasy leagues that roster him. START is, of those leagues, how many ' +
  'start him this week — byes and injuries move it on their own. Both show on wide screens.'

function ProjHeader() {
  const sourceKind = useContext(ProjectionSourceContext)
  const afProvider = sourceKind === 'af'
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  return (
    <div className="af-mt-projhead">
      {/*
        No `title` on this heading: the popover is its descendant, and a title here would pop a
        second, hover-only copy of the same text over the popover itself.
      */}
      <span className="af-label af-mt-projhead--af">
        {afProvider ? 'AF' : sourceKind === 'neutral' ? m.projNeutralColumn : PROJECTION_PROVIDER_LABEL}
        {/*
          The question mark is the point: two numbers sitting side by side with
          no explanation reads as a bug, not a feature.

          ⚠ IT WAS A `span role="img"` WITH A TOOLTIP — the one explanation of the page's two
          numbers, and nothing could OPEN it but a mouse hovering a 12px circle. Not focusable,
          not tappable (audit 2026-10-02). Now the shared `InfoTip`, which keeps its popover inside
          its own wrapper — so the narrow page's `nth-child` rules still hide OWN and START, not AF.
          It explains all four columns: one "?" per header, never one per row.
        */}
        <InfoTip label={sourceKind === 'neutral' ? m.projNeutralKeyAria : copy(afProvider ? 'What these columns mean' : 'What Sleeper, AF, OWN and START mean')} title={copy('What these columns mean')}>
          <span className="af-info-para">{sourceKind === 'neutral' ? m.projNeutralExplainer : copy(afProvider ? "AllFantasy's own projection engine, adjusted to your league's scoring" : AF_PTS_EXPLAINER)}</span>
          <span className="af-info-para">{copy(MARKET_COLUMNS_EXPLAINER)}</span>
        </InfoTip>
      </span>
      <span className="af-label af-mt-projhead--engine" title={copy("AllFantasy's own projection engine, adjusted to your league's scoring")}>
        {afProvider ? null : 'AF'}
      </span>
      {/*
        «PROP.» (propiedad) and «TIT.» (titular) in Spanish — the abbreviations Spanish fantasy
        sites use for "% owned" / "% started". ⚠ MEASURED TO FIT, not guessed: these columns are
        44px and 46px, and on production at 1280px «TIENEN» needed 48px, «TITUL.» 48 and «TITULAR»
        55 (2026-10-03). The "?" above and the key below spell both out.
      */}
      <span className="af-label af-mt-projhead--market" title={copy('Share of AllFantasy leagues rostering this player')}>
        {m.marketOwn}
      </span>
      <span
        className="af-label af-mt-projhead--market"
        title={copy('Of the leagues rostering him, how many start him this week')}
      >
        {m.marketStart}
      </span>
    </div>
  )
}

/**
 * What every abbreviation on the roster means, in visible text.
 *
 * ⚠ A TOUCH SCREEN NEVER SHOWS A `title`. The status letters (H, Q, D, O, IR, DNP), the em dash,
 * the venue marks and the API / AF / OWN / START headings were each explained only by a hover
 * tooltip — which is to say, on a phone and an iPad, not at all (audit 2026-10-02). Collapsed by
 * default so it costs one line; the definitions reuse this file's own explainer strings, so the
 * key cannot drift from the tooltips it stands in for.
 */
function RosterKey({ children }: { children?: React.ReactNode }) {
  const sourceKind = useContext(ProjectionSourceContext)
  const afProvider = sourceKind === 'af'
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  const items: Array<[string, string]> = [
    ['H', m.keyHealthy], ['Q', m.keyQuestionable], ['D', m.keyDoubtful], ['O', m.keyOut], ['IR', m.keyInjuredReserve],
    ['DNP', m.keyDidNotPractice], ['—', m.keyNoDesignation],
    ['⌂', m.keyRoofed], ['☀ ☁', m.keyForecast],
  ]
  return (
    <details className="af-mt-key">
      <summary>{m.abbreviationsSummary}</summary>
      <dl>
        {items.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <div>
          <dt>{afProvider ? 'AF' : `${sourceKind === 'neutral' ? m.projNeutralColumn : PROJECTION_PROVIDER_LABEL} · AF`}</dt>
          <dd>{sourceKind === 'neutral' ? m.projNeutralExplainer : copy(afProvider ? "AllFantasy's own projection engine, adjusted to your league's scoring" : AF_PTS_EXPLAINER)}</dd>
        </div>
        <div>
          <dt>{m.marketOwn} · {m.marketStart}</dt>
          <dd>
            {m.keyMarketColumns}
          </dd>
        </div>
      </dl>
      {children}
    </details>
  )
}

/**
 * The bench check, joined under the starter it is about.
 *
 * ⚠ IT RENDERS FOR BOTH VERDICTS ON PURPOSE. A strip that only ever appears
 * when you are wrong teaches people to read its ABSENCE as "nothing to see" —
 * when absence actually means "nobody eligible outprojects him", which is a
 * different and much weaker statement than "we checked and he is the play".
 * Saying so out loud is the whole value of running the check every week.
 */
/* The lineup-check tags (OUT, BYE, …, and their Spanish) are `checkTag` in myTeamScreen.ts. */

/**
 * Draft capital and lineup age, side by side — the two facts that decide a dynasty team's next
 * three seasons, which this page never showed. See `dynastyOutlook.ts`. Each half degrades on its
 * own: no picks synced says so, no ages on file says so, neither hides the other.
 */
/**
 * A dynasty team's future draft picks (2026-11-14, owner's ask): their own section in the roster
 * column, under Taxi — picks are part of a dynasty roster. Each year's picks, with the team a
 * traded-in pick came from, how many and how many are first-rounders, and the way to trade them.
 */
function FutureDraftPicks({ outlook, leagueId }: { outlook: NonNullable<MyTeamData['dynasty']>; leagueId: string }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(myTeamScreenMessages)
  const g = useMessages(myTeamGuideMessages)
  const { picks } = outlook
  const summary = picks.available ? futurePicksSummary(picks.bySeason) : null
  return (
    <section className="af-frame af-mt-section af-mt-picks" aria-labelledby="af-mt-picks-title" data-testid="my-team-future-picks">
      <header className="af-mt-section-head af-mt-picks-head">
        <h2 id="af-mt-picks-title" className="af-label">{g.futurePicks}</h2>
        {summary && summary.total > 0 ? (
          <span className="af-mt-section-note" data-testid="my-team-picks-count">{g.picksCount(summary.total, summary.firstRounders)}</span>
        ) : null}
        <Link className="af-mt-picks-trade" href={`/core/trades?league=${encodeURIComponent(leagueId)}`}>
          {g.tradePicks} <span aria-hidden>→</span>
        </Link>
      </header>
      {picks.available ? (
        summary && summary.total === 0 ? (
          <p className="af-mt-dynasty-note">{m.noPicks}</p>
        ) : (
          <>
            <ul className="af-mt-picks-list">
              {picks.bySeason.filter((s) => s.picks.length > 0).map((s) => (
                <li key={s.season}>
                  <span className="af-mt-picks-season af-num">{s.season}</span>
                  <span className="af-mt-picks-chips">
                    {s.picks.map((p, i) => (
                      <span key={`${p.round}-${i}`} className="af-mt-pick" data-round={p.round} data-via={p.fromTeamName ? 'true' : undefined}>
                        {p.label}
                        {p.fromTeamName ? <small>{m.pickVia} {myTeamReasonText(p.fromTeamName, language)}</small> : null}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            {picks.coverage === 'traded_only' ? <p className="af-mt-dynasty-note">{m.tradedPicksOnly}</p> : null}
          </>
        )
      ) : (
        <p className="af-mt-dynasty-note">{myTeamReasonText(picks.reason, language)}.</p>
      )}
    </section>
  )
}

function DynastyCard({ outlook }: { outlook: NonNullable<MyTeamData['dynasty']> }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(myTeamScreenMessages)
  const { ages } = outlook
  return (
    <section className="af-frame af-mt-dynasty" aria-label={m.lineupAge}>

      <h2 className="af-label">{m.lineupAge}</h2>
      {ages.available ? (
        <>
          <p className="af-mt-dynasty-line">
            {m.startersMedianAge}{' '}
            <span className="af-num af-mt-dynasty-num">{ages.medianStarterAge}</span>
            {ages.known < ages.total ? (
              <span className="af-mt-dynasty-note"> ({ages.known} {m.of} {ages.total} {m.withAgeOnFile})</span>
            ) : null}
            {' · '}
            <span className="af-num">{ages.youngCore}</span> {m.youngCore}
          </p>
          {ages.aging.length === 0 ? (
            <p className="af-mt-dynasty-note">
              {m.noAgingStarters}
            </p>
          ) : (
            <ul className="af-mt-dynasty-aging">
              {ages.aging.map((a) => (
                <li key={a.sleeperId}>
                  <span className="af-mt-dynasty-name">{a.name}</span>{' '}
                  <span className="af-mt-dynasty-note">
                    {a.position} · {a.age} — {m.agingDecline(a.position, a.threshold)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="af-mt-dynasty-note">{myTeamReasonText(ages.reason, language)}.</p>
      )}
    </section>
  )
}

/** What `/api/idp/players?view=waiver-board` returns, as far as this card reads it. */
type WaiverBoardPayload = {
  state: string
  candidates: Array<{
    sleeperId: string | null
    name: string
    position: string | null
    team: string | null
    projectedPoints: number
    gain: number
    displaces: { name: string } | null
  }>
}

/**
 * Free agents who would START for you this week, when the roster has a hole nobody on the bench
 * fills — the one case the bench check cannot answer.
 *
 * ⚠ FETCHED ONLY THEN, AND AFTER RENDER. The waiver board reads the league's free-agent pool and
 * prices it; doing that inside My Team's server render would slow every visit to fix a case most
 * visits do not have. The OUT and bye starters are sent as `unavailable` so the board prices each
 * add against the hole, not against a ruled-out player's leftover projection.
 *
 * Ranked by the board's own rule (gain to your best lineup), and linked to the league's Waivers
 * screen, which carries bids, priority and the run clock.
 */
function FreeAgentFill({ check, leagueId }: { check: LineupCheck; leagueId: string }) {
  const m = useMessages(myTeamScreenMessages)
  const holes = check.items.filter((i) => (i.kind === 'out' || i.kind === 'bye' || i.kind === 'empty') && !i.replacement)
  const unavailable = check.items
    .filter((i) => (i.kind === 'out' || i.kind === 'bye') && i.playerId)
    .map((i) => i.playerId as string)
  const key = holes.length > 0 ? `${leagueId}|${unavailable.join(',')}` : null
  const [board, setBoard] = useState<{ key: string; data: WaiverBoardPayload | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let live = true
    const qs = new URLSearchParams({ leagueId, view: 'waiver-board', limit: '3' })
    if (unavailable.length) qs.set('unavailable', unavailable.join(','))
    fetch(`/api/idp/players?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: WaiverBoardPayload | null) => {
        if (live) setBoard({ key, data })
      })
      .catch(() => {
        if (live) setBoard({ key, data: null })
      })
    return () => {
      live = false
    }
    // `unavailable` is folded into `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, leagueId])
  if (!key) return null
  const waiversHref = `/core/waivers?league=${encodeURIComponent(leagueId)}`
  const current = board?.key === key ? board : null
  const picks = current?.data?.state === 'ok' ? current.data.candidates : []
  return (
    <div className="af-mt-check-fa" aria-live="polite">
      <span className="af-label">{m.faTitle}</span>
      {!current ? (
        <p className="af-mt-check-fa-note">{m.faChecking}</p>
      ) : picks.length === 0 ? (
        <p className="af-mt-check-fa-note">
          {m.faNone}
        </p>
      ) : (
        <ul className="af-mt-check-fa-list">
          {picks.map((c) => (
            <li key={c.sleeperId ?? c.name}>
              <span className="af-mt-check-fa-name">{c.name}</span>
              <span className="af-mt-check-fa-meta">
                {[c.position, c.team].filter(Boolean).join(' · ')}
              </span>
              <span className="af-mt-check-fa-gain af-num">+{c.gain.toFixed(1)} pts</span>
              {c.displaces ? (
                <span className="af-mt-check-fa-meta">
                  {m.faReplaces(c.displaces.name)}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Link className="af-mt-check-fa-link" href={waiversHref}>
        {m.faSeeAll}
      </Link>
    </div>
  )
}

function checkLine(item: LineupCheckItem, m: MyTeamScreenMessages): string {
  const r = item.replacement
  const pts = (n: number) => n.toFixed(1)
  const start = r ? m.checkReview(r.name, pts(r.projected)) : m.checkFindReplacement
  switch (item.kind) {
    case 'out':
      return m.checkRuledOut(item.name) + start
    case 'bye':
      return m.checkOnBye(item.name) + start
    case 'empty':
      return m.checkEmpty(item.slotLabel)
    case 'swap':
      return m.checkCompare(r!.name, item.name, pts(r!.gain ?? 0))
    case 'questionable':
      return m.checkQuestionable(item.name)
  }
}

/**
 * The roster's verdict, above the roster. Every line links to its row; the rows keep their own
 * detail (and the bench check strip keeps its Chimmy question). See `lineupCheck.ts`.
 */
/** Whether LineupCheckCard draws its own "Fix in <platform>" button — the same rule it renders by. */
export function checkDrawsFix(check: LineupCheck | null | undefined, fixHref: string | null | undefined): boolean {
  return Boolean(check && fixHref && check.items.length > 0 && check.items.some((i) => i.kind !== 'questionable'))
}

/**
 * `also`: the card's title already named one slot, so that item is left out of `check` and the list is
 * "Also check" (2026-11-24: "Cover Logan Kowalski's bye" then "Logan Kowalski is on bye — find a replacement").
 * With nothing else to name it draws only the kickoff note — never the all-clear under a problem title.
 */
function LineupCheckCard({ check, platform, fixHref, leagueId, embedded = false, also = false, fillFrom }: { check: LineupCheck; platform: string; fixHref: string | null; leagueId: string; embedded?: boolean; also?: boolean; fillFrom?: LineupCheck }) {
  const m = useMessages(myTeamScreenMessages)
  // The free-agent search reads the WHOLE check: the slot the title names is the hole it most needs to fill.
  const fill = fillFrom ?? check
  // So does the platform fix: the titled slot is a certain problem even when the list left under it is not.
  const certain = fill.items.some((i) => i.kind !== 'questionable')
  const fixButton = certain && fixHref ? (
    <a className="af-btn af-mt-check-fix" href={fixHref} target="_blank" rel="noopener noreferrer">
      {m.fixInPlatform(platform)}
    </a>
  ) : null
  if (also && check.items.length === 0) {
    const note = check.locked ? m.lockedNote(check.locked).trim() : ''
    return (
      <>
        {note ? <p className="af-mt-check-locked">{note}</p> : null}
        <FreeAgentFill check={fill} leagueId={leagueId} />
        {fixButton}
      </>
    )
  }
  const lockedNote = check.locked ? m.lockedNote(check.locked) : ''
  return (
    <section
      className={embedded ? 'af-mt-check af-mt-check--embedded' : 'af-frame af-mt-check'}
      aria-label={m.lineupCheck}
      data-clear={check.items.length === 0 && !check.unresolved}
    >
      <h2 className="af-label">
        {/* Shown only under the redraft stamp (af-core-redraft-myteam.css); the words carry the meaning. */}
        <span className="af-mt-check-icon" aria-hidden>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l9.5 17h-19z" />
            <path d="M12 10v4M12 17.5v.01" />
          </svg>
        </span>
        {also ? m.lineupCheckAlso : m.lineupCheck}
      </h2>
      {check.unresolved ? <p role="status">{m.unresolvedSlots(check.unresolved)}</p> : null}
      {embedded ? null : <p className="af-mt-footnote">{m.lineupCheckFootnote}</p>}
      {check.items.length === 0 ? (
        <p className="af-mt-check-clear">
          {m.lineupCheckClear}
          {lockedNote}
        </p>
      ) : (
        <>
          <ul className="af-mt-check-list">
            {check.items.map((item) => (
              <li key={`${item.kind}-${item.anchor}`} data-kind={item.kind}>
                <a href={`#${item.anchor}`} className="af-mt-check-item">
                  <span className="af-mt-check-tag">{m.checkTag(item.kind)}</span>
                  <span className="af-mt-check-slot af-num">{item.slotLabel}</span>
                  <span className="af-mt-check-text">{checkLine(item, m)}</span>
                </a>
              </li>
            ))}
          </ul>
          {lockedNote ? <p className="af-mt-check-locked">{lockedNote.trim()}</p> : null}
          <FreeAgentFill check={fill} leagueId={leagueId} />
          {fixButton}
        </>
      )}
    </section>
  )
}

function LineupOptimizerCard({ review, data, platform, fixHref }: {
  review: LineupReview
  data: MyTeamData
  platform: string
  fixHref: string | null
}) {
  const { result } = review
  const { language } = useOptionalLanguage()
  const checked = useLocalWhen(data.lineupReadAt != null ? new Date(data.lineupReadAt).toISOString() : null, language)
  const m = useMessages(myTeamScreenMessages)
  const g = useMessages(myTeamGuideMessages)
  const pts = (n: number) => n.toFixed(1)
  const evidence = (
    <footer className="af-mt-opt-source">
      <span>{m.lineupMethod}</span>
      {data.projections.available && <span>{m.lineupWeek(data.projections.data.week, String(data.projections.data.season))}</span>}
      {checked && <span>{m.lineupRead(checked)}</span>}
    </footer>
  )
  if (!result) {
    const why = review.reason === 'locked' ? m.lineupAllLocked
      : review.reason === 'identity' ? m.lineupIdentity
      : review.missing ? m.lineupMissing(review.missing) : m.lineupUnavailable
    return <section className="af-frame af-mt-opt" data-state="held" data-testid="mt-optimizer-held">
      <h2 className="af-mt-opt-title">{m.lineupHeld}</h2>
      <p className="af-mt-opt-clear">{why}</p>
      {evidence}
    </section>
  }
  return (
    <section className="af-frame af-mt-opt" aria-label={m.optimizerTitle} data-state={result.state} data-testid="mt-optimizer">
      <header className="af-mt-opt-head">
        <h2 className="af-mt-opt-title">{m.optimizerTitle}</h2>
        {result.state === 'improve' ? (
          <span className="af-mt-opt-gain af-num" data-verdict={result.verdict}>{m.optimizerGain(pts(result.gain))}</span>
        ) : null}
      </header>
      {result.state === 'optimal' ? (
        <p className="af-mt-opt-clear">{review.unpriced ? m.lineupPartial : g.bestAlready}</p>
      ) : (
        <>
          <p className="af-mt-opt-totals af-num">{m.optimizerTotals(pts(result.currentTotal), pts(result.bestTotal))}</p>
          {result.verdict === 'close' ? <p className="af-mt-opt-close">{m.optimizerClose}</p> : null}
          {(() => {
            /* Seat-by-seat changes regrouped into what you do: who starts, who sits, who only
               switches seats (lineupChangeSummary.ts). */
            const { starts, benches, moves } = summarizeLineupChanges(result.changes)
            return (
              <>
                <ul className="af-mt-opt-list">
                  {starts.map((s, i) => (
                    <li key={`in-${i}-${s.name}`} data-kind="start" data-testid="mt-optimizer-change">
                      <span className="af-mt-opt-tag">{m.optimizerStart}</span>
                      <span className="af-mt-opt-in">
                        <strong>{s.name}</strong>
                        <span className="af-num"> {pts(s.projected)}</span>
                      </span>
                      <span className="af-mt-opt-slot af-num">{s.emptySeat ? m.optimizerEmptySeatAt(s.slotLabel) : s.slotLabel}</span>
                    </li>
                  ))}
                  {benches.map((b, i) => (
                    <li key={`out-${i}-${b.name}`} data-kind="bench" data-testid="mt-optimizer-change">
                      <span className="af-mt-opt-tag">{m.optimizerBench}</span>
                      <span className="af-mt-opt-out">
                        {b.name}
                        {b.projected != null ? <span className="af-num"> {pts(b.projected)}</span> : null}
                      </span>
                      <span aria-hidden />
                    </li>
                  ))}
                </ul>
                {moves.length > 0 ? (
                  /* Seat-only shuffles ("Geno Smith QB → QB", twenty of them) folded: they change no score. */
                  <details className="af-mt-opt-moves-fold">
                    <summary>{g.everySeat(moves.length)}</summary>
                    <p className="af-mt-opt-moves">
                      {m.optimizerMoves(moves.map((mv) => m.optimizerMove(mv.name, mv.fromSlot, mv.toSlot)).join(', '))}
                    </p>
                  </details>
                ) : null}
              </>
            )
          })()}
          <p className="af-mt-opt-next">{m.lineupNext}</p>
          {fixHref ? (
            <a className="af-btn af-mt-check-fix" href={fixHref} target="_blank" rel="noopener noreferrer">
              {m.fixInPlatform(platform)}
            </a>
          ) : null}
        </>
      )}
      {review.unpriced > 0 && <p className="af-mt-footnote">{m.lineupExcluded(review.unpriced)}</p>}
      {review.unknownKickoff && <p className="af-mt-footnote">{m.lineupUnverified}</p>}
      {evidence}
      {result.lockedSeats > 0 ? <p className="af-mt-footnote">{m.optimizerLocked(result.lockedSeats)}</p> : null}
    </section>
  )
}

/**
 * A catalog sentence with `{token}` placeholders, each replaced by its node. The bench-check
 * sentences put the bench name in a <strong> and both projections in number spans, and the two
 * languages order those pieces differently — so the order lives in the catalog, not here.
 */
function fillTokens(template: string, nodes: Record<string, React.ReactNode>): React.ReactNode[] {
  return template.split(/\{(\w+)\}/).map((part, i) =>
    i % 2 === 1 ? <Fragment key={i}>{nodes[part]}</Fragment> : part,
  )
}

function BenchCheckStrip({ check, leagueId }: { check: BenchCheck; leagueId: string }) {
  const m = useMessages(myTeamScreenMessages)
  return (
    <div className="af-mt-bench-check" data-verdict={check.verdict}>
      <span className="af-label af-mt-bench-check-tag">{m.benchCheck}</span>
      <span className="af-mt-bench-check-text">
        {/*
          ⚠ NAMES THE GAP AND THE THRESHOLD. "Too close to call" with no
          numbers reads as a hedge; with them it is a statement the reader
          can check, and can disagree with. The same two numbers and the same
          threshold in Spanish, in Spanish word order.
        */}
        {fillTokens(check.verdict === 'swap' ? m.benchCheckSwap : m.benchCheckHold(BENCH_SWAP_POINTS), {
          bench: <strong>{check.benchName}</strong>,
          benchPts: <span className="af-num">{check.benchProjected.toFixed(1)}</span>,
          starter: check.starterName,
          starterPts: <span className="af-num">{check.starterProjected.toFixed(1)}</span>,
        })}
        {/* The bench check's graded record for a swap of this size — said beside the call, never changing it. */}
        {check.verdict === 'swap' && check.record ? (
          /* The shared measured line (primitives/EvidenceLine.tsx) — inline, because it sits inside the call's own span. */
          <EvidenceLine
            inline
            className="af-mt-bench-check-record"
            label={m.benchCheckRecordLabel}
            tone={check.record.level === 'low' ? 'low' : undefined}
            lines={[{
              text: m.benchCheckRecord(check.record.rightPct, check.record.decided, check.record.band, check.record.level === 'low', check.record.scale),
              data: { level: check.record.level },
            }]}
          />
        ) : null}
      </span>
      <button type="button" className="af-mt-bench-ask" onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: {
        tab: 'chimmy', leagueId,
        // No internal system names in text the user sends as their own question — see
        // LineupIntelligenceActions for the same correction.
        // In the reader's language too: it lands in their own composer as the question they send.
        prefill: m.benchAskPrefill(check.benchName, check.starterName),
      } }))}>{m.benchAskChimmy}</button>
    </div>
  )
}

function SlotRow({
  slot,
  platform,
  leagueId,
  sourceLink,
  anchor,
  automatic,
  sourceHref,
  sport,
}: {
  slot: LineupSlot
  /** The league's sport, for the redraft position chip (an empty slot has no player to read it from). */
  sport?: string | null
  automatic?: boolean
  sourceHref?: string
  anchor?: string
  platform: string
  leagueId: string
  sourceLink: MyTeamData['league']['sourceLink']
}) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  return (
    /*
      ⚠ A STARTER ON BYE IS TREATED LIKE AN EMPTY SLOT, because it is one — a
      guaranteed zero in a slot the manager still has time to fill. The empty
      state was already the loudest thing on the row; this is the same problem
      wearing a name.
    */
    <li id={anchor} className="af-mt-row" data-empty={slot.empty} data-bye={slot.player?.onBye === true} data-game={slot.player?.gameDay?.state}>
      <span
        className="af-mt-slot af-num"
        data-pos={posGroup(slot.slotLabel)}
        data-rd-pos={redraftCorePosTone(slot.player?.sport ?? sport, slot.slotLabel) ?? undefined}
      >
        {slot.slotLabel}
      </span>

      {slot.player ? (
        <>
          <PlayerCell player={slot.player} />
          <StatusChip status={slot.player.injuryStatus} />
          <Projections player={slot.player} />
        </>
      ) : slot.unresolvedId ? (
        <div className="af-mt-player af-mt-unresolved">
          <div>
            <div className="af-mt-player-name">Player we could not identify</div>
            <div className="af-mt-player-meta">
              This slot is filled, but id {slot.unresolvedId} does not match any player we hold.
            </div>
          </div>
        </div>
      ) : (
        <>
          {/*
            ⚠ THE BUTTON BELONGS INSIDE THIS CELL — af-my-team.css is written for exactly that ("a
            flex row holding the 'Empty' text block and this button"). Rendered as the cell's
            SIBLING it became a loose grid item, auto-placed into the 34–46px slot-badge column:
            measured 34px wide with its label overflowing by 26px at 375, 23 at 768, 20 at 1280.
          */}
          <div className="af-mt-player af-mt-empty-text">
            <div>
              <div className="af-mt-player-name">{copy('Empty')}</div>
              <div className="af-mt-player-meta">{copy('Nobody is starting in this slot')}</div>
            </div>
            {/*
              ⚠ NO LINK IS BETTER THAN THE WRONG ONE. With no platform link on file (a native
              league) this fell back to /core/sync, which re-imports a league and fixes nothing
              about an empty slot. Said in words instead, as the lock banner already does.
            */}
            {automatic ? null : sourceHref ? (
              <Link href={sourceHref} className="af-btn af-mt-fix">
                Fix in {platform}
              </Link>
            ) : (
              <span className="af-mt-player-meta af-mt-fix-none">Fill it where your league sets lineups — there is no platform link on file.</span>
            )}
          </div>
        </>
      )}

      {/*
        ⚠ SPANS FROM COLUMN 2, NOT COLUMN 1. This list is a TABLE, not the stack
        of separately-bordered cards the handoff draws, so the design's
        "joined box" treatment does not translate literally. Starting under the
        player rather than under the slot gutter is what makes it read as
        attached to THIS row in a table layout.
      */}
      {/* ⚠ NOT ON AN AUTOMATIC LINEUP. Best ball scores the strongest eligible lineup by itself, so
          "the stronger play" and "ask about this swap" advise a move nobody can make. */}
      {/* Only a swap earns a row between starters; "fine as-is" said nothing (2026-11-14). */}
      {slot.benchCheck && !automatic && showBenchCheck(slot.benchCheck) ? <BenchCheckStrip check={slot.benchCheck} leagueId={leagueId} /> : null}
    </li>
  )
}

/**
 * A taxi squad nobody is on yet. It vanished outright — before the draft, and whenever it was empty — so a
 * dynasty league's taxi spots looked like they did not exist (owner's test, 2026-12-01: NHL, 4 taxi spots, none
 * shown). One "Open taxi slot" row per spot, in the bench row's own shape.
 */
function EmptyTaxiSquad({ slots, preDraft }: { slots: number; preDraft: boolean }) {
  const m = useMessages(myTeamScreenMessages)
  if (slots <= 0) return null
  return (
    <section className="af-frame af-mt-section af-mt-taxi" data-testid="my-team-taxi-empty">
      <header className="af-mt-section-head">
        <h2 className="af-label">{m.taxiTitle}</h2>
        <span className="af-mt-section-note">
          {m.taxiOpenCount(slots)} · {preDraft ? m.taxiPreDraftNote : m.taxiEmptyNote}
        </span>
      </header>
      <ul className="af-mt-list" data-look="h2h">
        {Array.from({ length: slots }, (_, i) => (
          <li key={i} className="af-mt-row" data-empty="true">
            <span className="af-mt-slot af-num">TAXI</span>
            <div className="af-mt-player af-mt-empty-text">
              <div>
                <div className="af-mt-player-name">{m.taxiOpenSlot}</div>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A bench, IR or taxi row — every one priced, same as a starter. */
function BenchRow({
  player,
  slotLabel,
  trailing,
  irReturn = false,
}: {
  player: LineupPlayer
  slotLabel: string
  trailing?: React.ReactNode
  irReturn?: boolean
}) {
  return (
    <li id={`lineup-player-${player.sleeperId}`} className="af-mt-row" data-bye={player.onBye || undefined} data-ir-return={irReturn || undefined} data-game={player.gameDay?.state}>
      <span
        className="af-mt-slot af-num"
        data-pos={posGroup(player.position ?? slotLabel)}
        data-rd-pos={redraftCorePosTone(player.sport, player.position ?? slotLabel) ?? undefined}
      >
        {slotLabel}
      </span>
      <PlayerCell player={player} inIr={slotLabel === 'IR'} irReturn={irReturn} />
      <StatusChip status={player.injuryStatus} />
      {/*
        Bench players carry no lineup share on purpose — they contribute nothing
        to the projected starting total, and printing "0%" beside them would
        read as a judgement on the player rather than a fact about the lineup.
      */}
      <Projections player={player} />
      {trailing}
    </li>
  )
}

/**
 * How many taxi years are left, or an honest silence.
 *
 * "1 year left of 2", not "1 of 2 year left": the noun agrees with the count beside it. The old
 * order pluralised on the remaining years but printed the noun after the limit, so it read wrong
 * every time the two differed (audit, 2026-10-02, live on KBFL).
 */
function TaxiYears({ tenure, eligibilityYearsLeft }: { tenure: TaxiTenure | null; eligibilityYearsLeft?: number | null }) {
  const m = useMessages(myTeamScreenMessages)
  if (eligibilityYearsLeft != null && (!tenure || eligibilityYearsLeft <= tenure.yearsRemaining)) {
    return (
      <span className="af-mt-taxi-years af-num" data-last={eligibilityYearsLeft <= 1}>
        {eligibilityYearsLeft === 0 ? m.taxiNone : m.taxiExperienceLeft(eligibilityYearsLeft)}
      </span>
    )
  }
  if (!tenure) return null
  const n = tenure.yearsRemaining
  return (
    <span className="af-mt-taxi-years af-num" data-last={n <= 1}>
      {n === 0 ? m.taxiNone : m.taxiYearsLeft(n, tenure.yearsAllowed)}
    </span>
  )
}

/**
 * My Team between seasons: pre-draft, season complete, or eliminated.
 *
 * WHY. These three states used to end on a bare page — an unstyled league name, one sentence and a
 * link — while the loader had already computed the team's record, its roster value against the
 * league, its draft capital and its recent moves. A dynasty manager spends half the year here, and
 * the page had nothing to say to them. Same loader, same cards as the in-season screen; only the
 * weekly lineup machinery (lock, matchup, starters) is left out, because there is no week.
 *
 * The headline and sentence are unchanged (their Spanish copy already exists).
 */
function OffseasonView({ data }: MyTeamProps) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  const id = encodeURIComponent(data.league.id)
  const dynasty = data.dynasty != null || String(data.league.format ?? '').toLowerCase() === 'dynasty'
  const phase = data.preDraft ? 'predraft' : data.eliminated ? 'eliminated' : 'complete'
  /*
   * ⚠ OPTIONAL-CHAINED ON PURPOSE. The type marks these sections required, but the loader's early
   * returns (no claimed team, no roster) omit `rosterGrade` and friends — and the off-season is
   * exactly when a league is most often unclaimed. The in-season view never reaches here.
   */
  const team = data.team?.available ? data.team.data : null
  const grade = data.rosterGrade?.available ? data.rosterGrade.data : null
  /*
   * Rank only with a record behind it — before a scored game it is import order (see the in-season
   * header). A finished season's rank is the final standing, which is worth saying.
   */
  const standing = team && team.recordKnown
    ? `${team.record}${team.rank != null && phase === 'complete' ? m.finishedRank(team.rank, team.teamCount) : ''}`
    : null
  const actions: Array<{ href: string; label: string; primary?: boolean }> = []
  if (phase === 'predraft') actions.push({ href: `/core/draft-hq?league=${id}`, label: m.openDraftHq, primary: true })
  if (phase !== 'predraft' && dynasty) {
    actions.push({ href: `/core/draft-hq?league=${id}`, label: m.planRookieDraft, primary: true })
    actions.push({ href: `/core/trades?league=${id}`, label: m.tradeCenter })
  }
  actions.push({ href: `/core?league=${id}`, label: copy('Open league overview'), primary: actions.length === 0 })
  const showStrength = grade != null && (grade.positions?.length ?? 0) > 1
  return (
    <div className="af-mt af-mt-off" data-phase={phase}>
      <section className="af-frame af-mt-off-hero">
        <span className="af-label">{data.league.name}</span>
        <h1 className="af-display af-mt-off-title">
          {copy(data.preDraft ? 'Draft pending' : data.eliminated ? 'Team eliminated' : 'Season complete')}
        </h1>
        <p className="af-mt-off-lead">
          {copy(data.preDraft ? 'This league has not finished its draft. Empty roster slots do not need a lineup fix yet.' : data.eliminated ? 'This team is no longer competing. Empty roster slots do not need a lineup fix.' : 'This season has finished. There are no active weekly lineup tasks.')}
        </p>
        {team ? (
          <p className="af-mt-off-team">
            <span className="af-mt-off-team-name">{team.teamName}</span>
            {standing ? <span className="af-mt-off-team-meta af-num"> · {standing}</span> : null}
            {grade ? (
              <span className="af-mt-off-team-meta">
                {' · '}
                {m.rosterValue} {m.ordinal(grade.rank)} {m.of} {grade.outOf}
              </span>
            ) : null}
          </p>
        ) : null}
        <nav className="af-mt-off-actions" aria-label={m.nextSteps}>
          {actions.map((a) => (
            <a key={a.href + a.label} className={a.primary ? 'af-btn' : 'af-btn af-btn--ghost'} href={a.href}>
              {a.label}
            </a>
          ))}
        </nav>
      </section>
      <div className="af-mt-body">
        <div className="af-mt-main">
          {phase === 'predraft' ? <EmptyTaxiSquad slots={data.taxiSlots ?? 0} preDraft /> : null}
          {data.dynasty ? <FutureDraftPicks outlook={data.dynasty} leagueId={data.league.id} /> : null}
          {data.dynasty ? <DynastyCard outlook={data.dynasty} /> : null}
          {showStrength && grade ? <PositionStrengthCard grade={grade} /> : null}
        </div>
        <div className="af-mt-aside">
          {data.teamActivity ? <TeamActivityCard activity={data.teamActivity} myTeamName={team?.teamName ?? null} /> : null}
        </div>
      </div>
    </div>
  )
}

type WeekProjection = Extract<MyTeamData['projections'], { available: true }>['data']

/** Per-viewer convenience only: a cleared or blocked store just means "collapsed". */
const COMPARE_KEY = 'af-mt-compare'

/**
 * The week's projected total — ONE number, with the others one tap away.
 *
 * ⚠ THREE PROJECTIONS IN A ROW WAS TOO MANY (audit 2026-10-02). The header carried the provider's
 * total re-scored for this league (Sleeper's — labelled "API" until 2026-10-03), AllFantasy's
 * engine on the same starters (AF) and the generic standard total, at equal weight, beside the
 * record and the roster value — five slabs, three of them the same question. A manager wants one
 * answer; the comparison is for the one who asks for it. So the league-scored Sleeper total leads
 * (the same number the roster's accent column
 * carries, row by row), and AF and standard sit behind "Compare".
 *
 * ⚠ HIDDEN, NOT UNMOUNTED. The collapsed tiles stay in the DOM with `hidden`, so `aria-controls`
 * always names real elements and the comparison is one toggle away rather than a re-render.
 *
 * The choice is remembered per browser — someone who always compares should not click every
 * time — and read after mount, because the server cannot see it and first paint must match.
 * No button at all when there is nothing to compare against.
 */
/**
 * The period this lineup was priced for, when the daily-sport outlook priced one: "Today · Thu, Oct 30"
 * in a daily-lineup league, "Week 5 slate" in a weekly NBA / NHL / MLB one. One day, not a picker —
 * the loader prices one period and no other day reaches this page (redraftCoreMyTeam.ts).
 */
function LineupPeriodChip({ period }: { period: MyTeamData['lineupPeriod'] }) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const label = lineupPeriodLabel(period, getAppIntlLocale())
  if (!period || !label) return null
  return (
    <span className="af-mt-period" data-kind={period.kind} data-testid="my-team-lineup-period">
      {period.kind === 'day' ? (
        <>
          <span className="af-mt-period-tag">{copy('Today')}</span>
          <time dateTime={period.day ?? undefined}>{label}</time>
        </>
      ) : (
        <span className="af-mt-period-tag">{copy('Week')} {label}</span>
      )}
    </span>
  )
}

function ProjectionTiles({ proj, bestBall }: { proj: WeekProjection | null; bestBall: boolean }) {
  const sourceKind = useContext(ProjectionSourceContext)
  const afProvider = sourceKind === 'af'
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  const [compare, setCompare] = useState(false)
  useEffect(() => {
    try {
      if (window.localStorage.getItem(COMPARE_KEY) === '1') setCompare(true)
    } catch { /* blocked store — collapsed */ }
  }, [])
  const toggle = () => {
    setCompare((open) => {
      try {
        window.localStorage.setItem(COMPARE_KEY, open ? '0' : '1')
      } catch { /* the choice still holds for this page */ }
      return !open
    })
  }
  const engineId = useHydrationSafeId()
  const standardId = useHydrationSafeId()
  const canCompare = !afProvider && proj != null && (proj.afEngineTotal != null || proj.standardComparable)

  return (
    <div className="af-mt-projgroup" data-compare={compare ? 'true' : 'false'}>
      <div className="af-mt-tile af-mt-tile--proj af-mt-tile--af af-mt-tile--lead">
        <div className="af-mt-tile-value af-num">
          {proj?.afTotal != null ? proj.afTotal.toFixed(1) : '—'}
        </div>
        {/*
          Named for who made it. In an IDP league the total is Sleeper's offence plus AllFantasy's
          IDP model for the defenders, and the label says both rather than crediting Sleeper with
          numbers Sleeper never published.
        */}
        <div className="af-label">
          {sourceKind === 'neutral' ? (bestBall ? m.projNeutralTileBestBall : m.projNeutralTile) : copy(
            afProvider ? 'Projected · AF · your league' : proj?.defendersModelled
              ? bestBall ? 'Listed starters · Sleeper + AF IDP · your league' : 'Projected · Sleeper + AF IDP · your league'
              : bestBall ? 'Listed starters · Sleeper · your league' : 'Projected · Sleeper · your league',
          )}
        </div>
        {canCompare ? (
          <button
            type="button"
            className="af-mt-compare-btn"
            aria-expanded={compare}
            aria-controls={engineId && standardId ? `${engineId} ${standardId}` : undefined}
            onClick={toggle}
          >
            {compare ? m.hideComparison : m.compareProjections}
          </button>
        ) : null}
      </div>
      {/*
        AllFantasy's own engine over the same starters — the second projection, at
        the same weight as the provider's so neither reads as the footnote once shown.
      */}
      <div id={engineId} hidden={!compare || afProvider} className="af-mt-tile af-mt-tile--proj af-mt-tile--af af-mt-tile--engine">
        <div className="af-mt-tile-value af-num">
          {proj?.afEngineTotal != null ? proj.afEngineTotal.toFixed(1) : '—'}
        </div>
        <div className="af-label">{copy(bestBall ? 'Listed starters · AF · your league' : 'Projected · AF · your league')}</div>
      </div>
      {/*
        ⚠ WITHHELD WHEN IT IS NOT COMPARABLE. In an IDP league the
        generic line does not score defenders, so this total covers only
        the offensive half of the lineup — 53.0 sitting beside a league
        total of 166.7, two numbers that look like a pair and are
        measured over different players.
      */}
      <div
        id={standardId}
        hidden={!compare || afProvider}
        className="af-mt-tile af-mt-tile--proj"
        data-missing={proj ? !proj.standardComparable : undefined}
      >
        <div className="af-mt-tile-value af-num">
          {proj && proj.standardComparable ? proj.total.toFixed(1) : '—'}
        </div>
        <div className="af-label">{copy(bestBall ? 'Listed starters · standard' : 'Projected · standard')}</div>
        {proj && !proj.standardComparable ? (
          <div className="af-mt-tile-why">
            {copy('Standard scoring does not price defenders, so there is no like-for-like total in an IDP league.')}
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** Weekday and clock time in the reader's own zone — after hydration only, as the rest of /core does. */
function useLocalWhen(iso: string | null, language?: string | null): string | null {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!iso) return setText(null)
    try {
      /* In the page's language (it read "Sun 12:00 PM" on the Spanish page); the reader's own zone. */
      setText(new Intl.DateTimeFormat(language || undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)))
    } catch {
      setText(null)
    }
  }, [iso, language])
  return text
}

/**
 * The top of My team (2026-11-13, owner: "users should know exactly what they need to do"). One
 * sentence that answers "is my lineup OK?", one line on what the page is for, and up to three numbers
 * that each jump to the section explaining them. It replaced a "Chimmy's moves" card that listed the
 * same questionable starters the lineup check lists again below.
 */
function MyTeamGuide({
  head,
  leagueName,
  leagueId,
  kickoffAt,
  projected,
  winPct,
}: {
  head: MyTeamHeadline
  leagueName: string
  leagueId: string
  kickoffAt: string | null
  projected: { you: number; them: number | null } | null
  winPct: number | null
}) {
  const g = useMessages(myTeamGuideMessages)
  const { language } = useOptionalLanguage()
  const when = useLocalWhen(kickoffAt, language)
  /* Time left, after hydration only (the server cannot know the reader's clock). Whole minutes. */
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const title =
    head.kind === 'auto'
      ? g.headAuto
      : head.kind === 'fix'
        ? g.headFix(head.count)
        : head.kind === 'questionable'
          ? g.headQuestionable(head.count)
          : head.kind === 'better'
            ? g.headBetter(head.gain.toFixed(1))
            : head.kind === 'set'
              ? g.headSet
              : g.headUnknown
  /*
   * 2026-11-14: two numbers, each said once. The intro ("… Lineup changes are made on Sleeper") is gone
   * — the banner above every league tab says where changes happen — and so is "Starters to check",
   * which the headline already counts. The kickoff carries its time left, so the countdown card that
   * repeated it is gone; the projection carries the win chance and opens Matchup, so the matchup card
   * that repeated it (with a second, different margin) is gone.
   */
  const left = kickoffAt && now != null ? kickoffCountdown(Date.parse(kickoffAt), now) : null
  const kickoffLabel = !left
    ? g.chipKickoff
    : left.kind === 'started'
      ? g.kickoffStarted
      : g.kickoffIn(left.days > 0 ? g.spanDays(left.days, left.hours) : left.hours > 0 ? g.spanHours(left.hours, left.minutes) : g.spanMinutes(Math.max(1, left.minutes)))
  const chips: Array<{ key: string; value: string; label: string; href: string | null; tone: 'warn' | 'info' | 'ok' }> = []
  if (kickoffAt) chips.push({ key: 'kickoff', value: when ?? '—', label: kickoffLabel, href: null, tone: 'ok' })
  if (projected) {
    chips.push({
      key: 'projected',
      // One line on a phone (2026-12-02: "97.3 vs / 90.5").
      value: projected.them != null ? `${projected.you.toFixed(1)}\u00a0vs\u00a0${projected.them.toFixed(1)}` : projected.you.toFixed(1),
      label: winPct != null ? g.projectedWin(winPct) : g.chipProjected,
      href: `/core/matchup?league=${encodeURIComponent(leagueId)}`,
      tone: projected.them != null && projected.you < projected.them ? 'warn' : 'ok',
    })
  }
  return (
    <section className="af-hg-head af-mtg-head" aria-labelledby="af-mtg-title" data-testid="my-team-guide">
      <div className="af-hg-head-top">
        <p className="af-hg-eyebrow">{g.eyebrow(leagueName)}</p>
      </div>
      <h2 id="af-mtg-title" className="af-hg-title" suppressHydrationWarning>
        {title}
      </h2>
      {chips.length > 0 ? (
        <ul className="af-hg-chips">
          {chips.map((c) => {
            const body = (
              <>
                <b suppressHydrationWarning>{c.value}</b>
                <span suppressHydrationWarning>{c.label}</span>
              </>
            )
            return (
              <li key={c.key}>
                {c.href ? (
                  <a className="af-hg-chip" data-tone={c.tone} data-chip={c.key} href={c.href}>
                    {body}
                  </a>
                ) : (
                  <span className="af-hg-chip af-mtg-chip" data-tone={c.tone} data-chip={c.key}>
                    {body}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

export function MyTeam({ data, comparison, collegeRoster, rosterOnly = false, pirate = false }: MyTeamProps) {
  const leagueJump = useLeagueJump()
  const g = useMessages(myTeamGuideMessages)
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  const md = useMessages(myTeamMoreDetailMessages)
  const [proRosterOpen, setProRosterOpen] = useState(true)
  const proRosterId = useHydrationSafeId()
  const [decisionNow, setDecisionNow] = useState(() => data.lineupReadAt ?? (data.lock?.available ? data.lock.data.asOf : null) ?? Date.now())
  useEffect(() => {
    if (rosterOnly || data.preDraft || !data.starters?.available) return
    // Recheck at kickoff, when returning from a background tab, and on the countdown tick.
    let timer: ReturnType<typeof setTimeout>
    const players = [...(data.starters.available ? data.starters.data.map(s => s.player) : []),
      ...(data.bench?.available ? data.bench.data : [])]
    function tick() {
      clearTimeout(timer)
      const now = Date.now()
      setDecisionNow(now)
      let delay = 30_000
      for (const p of players) {
        if (p?.kickoff == null) continue
        const remaining = new Date(p.kickoff).getTime() - now
        if (remaining > 0) delay = Math.min(delay, remaining)
      }
      timer = setTimeout(tick, delay)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [rosterOnly, data])
  const review = useMemo(() => {
    if (data.lineupReadAt == null) return {
      result: data.lineupOptimizer ?? null, unpriced: 0, unknownKickoff: false, reason: null, missing: undefined,
    }
    return lineupReviewAt(data, Math.max(decisionNow, data.lineupReadAt))
  }, [data, decisionNow])
  const slots = data.starters?.available ? data.starters.data : []
  const visibleSlots = data.lineupReadAt == null ? slots : reviewedSlots(slots, review.result)
  // A streamed roster can arrive after the browser's native fragment lookup.
  // Re-check on mount/hash changes, never on routine lineup refreshes.
  useEffect(() => {
    if (rosterOnly) return
    let highlighted: HTMLElement | null = null
    const reveal = () => {
      highlighted?.removeAttribute('data-lineup-target')
      highlighted = null
      const id = window.location.hash.slice(1)
      const isStarterSection = id === 'af-mt-starters'
      if (!isStarterSection && !/^lineup-(player|slot)-[a-zA-Z0-9_-]+$/.test(id)) return
      const target = document.getElementById(id)
      if (!target || (!isStarterSection && !target.classList.contains('af-mt-row'))) return
      if (target.closest('.af-mt-paired-rows[hidden]')) {
        setProRosterOpen(true)
        requestAnimationFrame(() => target.scrollIntoView({ block: 'center' }))
      } else if (!isStarterSection) {
        target.scrollIntoView({ block: 'center' })
      }
      if (!isStarterSection) {
        highlighted = target
        target.setAttribute('data-lineup-target', 'true')
      }
    }
    reveal()
    window.addEventListener('hashchange', reveal)
    return () => {
      window.removeEventListener('hashchange', reveal)
      highlighted?.removeAttribute('data-lineup-target')
    }
  }, [data.league.id, rosterOnly])

  // "Sleeper", not "sleeper": the raw id read as a typo in "Fix in sleeper" and "Lineup from sleeper".
  /*
   * Whose projection the provider column shows, from the rows themselves: Sleeper's NFL feed, or
   * AllFantasy's own models (NBA/NHL/MLB daily form, college snapshots), or neutral when mixed.
   * It said Sleeper on every hockey player of a Fantrax NHL league (live check 2026-11-05).
   */
  const rosterPlayers = [
    // Optional reads: a preseason screen can arrive without starters or bench at all.
    ...(data.starters?.available ? data.starters.data.map((slot) => slot.player) : []),
    ...(data.bench?.available ? data.bench.data : []),
    ...(data.ir?.available ? data.ir.data : []),
    ...(data.taxi?.available ? data.taxi.data : []),
  ]
  const sourceKind = projectionSourceKind(
    rosterPlayers.map((p) => (p?.afProjectedPoints != null ? p.projectionSource : null)),
    defaultProjectionKind(data.league.sport, data.league.platform),
  )
  const afProvider = sourceKind === 'af'
  /** Per table: a projection column no row has a value in leaves the grid, header and all. */
  const offColumns = (players: ReadonlyArray<LineupPlayer | null | undefined>) => {
    const off = emptyProjectionColumns(players)
    return { 'data-proj-engine': off.engine ? 'off' : undefined, 'data-proj-market': off.market ? 'off' : undefined }
  }
  const platform = data.league.platform === 'manual' ? copy('your platform') : platformLabel(data.league.platform)
  const bestBall = data.bestBall === true || data.league.bestBall === true || data.league.lineupMode === 'automatic'
  const footballScoring = ['NFL', 'NCAAF'].includes((data.league.sport ?? '').toUpperCase())
  const declaresForNfl = (data.league.sport ?? '').toUpperCase() === 'NCAAF'

  const college = collegeRoster ? (
    <section className="af-mt-paired-roster" data-testid="my-team-college-roster">
      <h2 className="af-label">{collegeRoster.league.sport} · {collegeRoster.league.name}</h2>
      <MyTeam data={collegeRoster} rosterOnly />
    </section>
  ) : null

  const arrival = comparison && !rosterOnly && comparison.league === data.league.id && (
    <ComparisonArrival mode="lineup" move={comparison} players={[
      ...(data.starters.available ? data.starters.data.flatMap(s => s.player ? [s.player] : []) : []),
      ...(data.bench.available ? data.bench.data : []),
      ...(data.ir.available ? data.ir.data : []),
      ...(data.taxi.available ? data.taxi.data : []),
    ]} />
  )

  if (!rosterOnly && (data.preDraft || data.eliminated || data.completed)) {
    return college || comparison ? <div className="af-mt">{comparison && <ComparisonArrival mode="lineup" move={comparison} players={[]} />}<OffseasonView data={data} />{college}</div> : <OffseasonView data={data} />
  }

  const proj = data.projections.available ? data.projections.data : null
  const irReturns = irReturnPlayers(data)
  const irReturnIds = new Set(irReturns.map(player => player.sleeperId))
  const roster = (
    <>
        {/* ── Starters ────────────────────────────────────────────────── */}
        <section ref={rosterOnly ? null : leagueJump} id={rosterOnly ? undefined : 'af-mt-starters'} className="af-frame af-mt-section af-mt-starters" {...offColumns(data.starters?.available ? data.starters.data.map((slot) => slot.player) : [])}>
          <header className="af-mt-section-head">
            <h2 className="af-label">{copy('Starters')}</h2>
            <LineupPeriodChip period={data.lineupPeriod} />
            <span className="af-mt-section-note">
              {data.nativeLineup ? m.startersNoteNative : bestBall
                ? m.startersNoteBestBall(platform)
                : g.startersNote(platform)}
            </span>
            <ProjHeader />
          </header>
          {/* The dynasty age key folds in with the other abbreviations (2026-11-24): open, it was ~100px above every lineup. */}
          <RosterKey>
            <DynastyAgeKey />
          </RosterKey>

          {data.starterGameDay ? <StarterGameDayLine summary={data.starterGameDay} /> : null}

          {data.starters.available ? (
            <ul className="af-mt-list" data-look="h2h">
              {visibleSlots.map((slot, i) => (
                <SlotRow
                  key={`${slot.slotLabel}-${i}`}
                  anchor={rosterOnly ? undefined : slot.player ? `lineup-player-${slot.player.sleeperId}` : `lineup-slot-${i}`}
                  slot={slot}
                  automatic={bestBall}
                  sourceHref={data.league.sourceLink?.href}
                  platform={platform}
                  leagueId={data.league.id}
                  sourceLink={data.league.sourceLink}
                  sport={data.league.sport}
                />
              ))}
            </ul>
          ) : (
            <Unavailable reason={data.starters.reason} />
          )}
          {/*
            The table's footer: the league-scored total of the rows above, and how many of them it was
            built from — the same figure the lead tile shows, where the eye finishes the column. Only the
            league-scored total: with no league scoring there is no row rather than a standard number
            wearing its label. Shown under the redraft stamp only (af-core-redraft-myteam.css).
          */}
          {data.starters.available && proj?.afTotal != null ? (
            <div className="af-mt-total" data-testid="my-team-starters-total">
              <span className="af-mt-total-label">{m.startersTotal}</span>
              <span className="af-mt-total-cov">{m.startersTotalCoverage(proj.afProjected, proj.projected + proj.unprojected)}</span>
              <span className="af-mt-total-value af-num">{proj.afTotal.toFixed(1)}</span>
            </div>
          ) : null}
        </section>

        {/* ── Bench ───────────────────────────────────────────────────── */}
        <section className="af-frame af-mt-section af-mt-bench" {...offColumns(data.bench?.available ? data.bench.data : [])}>
          <header className="af-mt-section-head">
            <h2 className="af-label">{copy('Bench')}</h2>
            <ProjHeader />
          </header>
          {data.bench.available ? (
            <>
              <ul className="af-mt-list" data-look="h2h">
                {data.bench.data.map((p) => (
                  <BenchRow key={p.sleeperId} player={p} slotLabel="BN" />
                ))}
              </ul>
              <UnidentifiedNote count={data.unidentified?.bench ?? 0} />
            </>
          ) : (
            <Unavailable reason={data.bench.reason} />
          )}
        </section>

        {/* ── Injured reserve ─────────────────────────────────────────── */}
        {data.ir.available ? (
          <section className="af-frame af-mt-section af-mt-ir" {...offColumns(data.ir.data)}>
            <header className="af-mt-section-head">
              <h2 className="af-label" title={copy('Injured reserve')}>IR</h2>
            </header>
            <ul className="af-mt-list" data-look="h2h">
              {data.ir.data.map((p) => (
                <BenchRow key={p.sleeperId} player={p} slotLabel="IR" irReturn={irReturnIds.has(p.sleeperId)} />
              ))}
            </ul>
            <UnidentifiedNote count={data.unidentified?.ir ?? 0} />
          </section>
        ) : null}

        {/* ── Taxi squad ──────────────────────────────────────────────── */}
        {/*
          ⚠ SEPARATE FROM IR ON PURPOSE. These were one list and every row in it
          was labelled "IR", which says a healthy taxi rookie is injured.
        */}
        {data.taxi.available ? (
          <section className="af-frame af-mt-section af-mt-taxi" {...offColumns(data.taxi.data)}>
            <header className="af-mt-section-head">
              <h2 className="af-label">{copy('Taxi')}</h2>
              <span className="af-mt-section-note">
                {data.taxi.data.some((p) => p.tenure || p.eligibilityYearsLeft != null)
                  ? m.taxiTenureNote
                  : copy('Not eligible to start.')}
              </span>
            </header>
            <ul className="af-mt-list" data-look="h2h">
              {data.taxi.data.map((p) => (
                <BenchRow
                  key={p.sleeperId}
                  player={p}
                  slotLabel="TAXI"
                  trailing={<TaxiYears tenure={p.tenure} eligibilityYearsLeft={p.eligibilityYearsLeft} />}
                />
              ))}
            </ul>
            <UnidentifiedNote count={data.unidentified?.taxi ?? 0} />
          </section>
        ) : (
          <EmptyTaxiSquad slots={data.taxiSlots ?? 0} preDraft={false} />
        )}
        {declaresForNfl ? (
          <ul className="af-mt-matchup-legend" aria-label={copy('Roster legend')}>
            <li data-tone="easy">{copy('Favorable')}</li>
            <li data-tone="even">{copy('Average')}</li>
            <li data-tone="hard">{copy('Tough')}</li>
            <li><span className="af-mt-draft-declared" aria-hidden="true">D</span> {copy('Declared for the NFL Draft')}</li>
          </ul>
        ) : null}
    </>
  )

  if (rosterOnly) {
    return (
      <ProjectionSourceContext.Provider value={sourceKind}>
        <PlayerCardLeagueScope leagueId={data.league.id}>
          <DynastyMarkersScope markers={data.dynastyMarkers}>
            <div className="af-mt-paired-rows">{roster}</div>
          </DynastyMarkersScope>
        </PlayerCardLeagueScope>
      </ProjectionSourceContext.Provider>
    )
  }

  const { slot: decisionSlot, started: decisionStarted, replacementStarted, delta: leagueDelta } = lineupDecision(
    visibleSlots,
    data.bench.available ? data.bench.data : [],
    decisionNow,
  )
  /*
   * ONE LINEUP CARD, NOT TWO. "Lineup decision" named the most urgent slot and "Lineup check" sat
   * directly below it listing every slot, the first of which was the same one — so a bye read
   * "Cover Logan Kowalski's bye" and then "Logan Kowalski is on bye — find a replacement". The
   * check now renders inside the decision card as its list. Both were already shown only outside
   * Best Ball, so no league loses either.
   */
  const lineupCheck = !bestBall && data.starters.available ? summariseLineupCheck(data.starters.data, decisionNow) : null
  /*
   * 🛑 THE HEADLINE READS THE SAME CHECK AS THE "WHAT TO DO" CARD (2026-11-23). It used to read its own
   * pass frozen at the server's lock time while the card re-checked every 30s, so once a kickoff passed
   * with the page open the two disagreed on one screen: "Your lineup is set · 2 starters are
   * questionable" above a card saying "No issues were identified among the starters". `decisionNow`
   * STARTS at that same lock time, so the server render and the first client render still agree; after
   * that both move together.
   */
  /* The slot the "What to do" title names, left out of the list under it (see LineupCheckCard `also`). */
  const titledSlot =
    !decisionStarted && decisionSlot && (decisionSlot.empty || decisionSlot.player?.ruledOut || decisionSlot.player?.onBye || decisionSlot.benchCheck?.verdict === 'swap')
      ? decisionSlot
      : null
  const embeddedCheck = (() => {
    if (!lineupCheck || !titledSlot) return lineupCheck
    const i = lineupCheck.items.findIndex((it) =>
      titledSlot.player ? it.playerId === titledSlot.player.sleeperId : it.kind === 'empty' && it.slotLabel === titledSlot.slotLabel,
    )
    return i < 0 ? lineupCheck : { ...lineupCheck, items: lineupCheck.items.filter((_, k) => k !== i) }
  })()
  const guideHead = myTeamHeadline({ bestBall, check: lineupCheck, optimizer: review.result })
  const guideKickoff = data.lock?.available && data.lock.data.daysAway < DISTANT_LOCK_DAYS ? new Date(data.lock.data.at).toISOString() : null
  const guideProjected =
    data.nextMatchup.available && data.nextMatchup.data.you.projected != null
      ? { you: data.nextMatchup.data.you.projected, them: data.nextMatchup.data.opponent?.projected ?? null }
      : null



  /*
   * The per-lineup "share" helper lived here and has been DELETED, not merely
   * unused. It divided a player's projection by his own team's total, which is
   * a real number answering a question nobody asked — and left in place it
   * would invite someone to wire it back beside OWN and START, where two
   * different meanings of "share" would sit in adjacent columns.
   *
   * What replaced it is app-wide: see lib/core-app/rosteredMarket.ts.
   */

  const coverageFootnote = afProvider && data.projections.available ? null : data.projections.available && !data.projections.data.standardComparable && data.projections.data.unprojected > 0 ? null : data.projections.available ? (
        <p className="af-mt-footnote">
          {data.projections.data.unprojected === 0
            ? m.allStartersProjected(data.projections.data.projected, data.projections.data.season, data.projections.data.week)
            : m.standardBuiltFrom(data.projections.data.projected, data.projections.data.unprojected)}
        </p>
      ) : (
        <p className="af-mt-footnote">
          {copy('Projections are not shown because')} {myTeamReasonText(data.projections.reason, language)}.
        </p>
      )
  const hasMoreDetail =
    data.upcomingByes.length > 0 ||
    !!proj ||
    (data.rosterGrade.available && (data.rosterGrade.data.positions?.length ?? 0) > 1) ||
    !!data.teamActivity ||
    !!data.dynasty ||
    coverageFootnote != null

  function askChimmy() {
    window.dispatchEvent(
      new CustomEvent(COMMS_OPEN_EVENT, {
        detail: {
          tab: 'chimmy',
          leagueId: data.league.id,
          prefill: buildProjectionQuestion(data.league.name, proj?.week ?? null),
        },
      }),
    )
  }

  return (
    /*
      Every player name inside this screen belongs to THIS league, so the
      card opens in its league flavour. One wrap instead of a `leagueId`
      prop threaded through PlayerCell, BenchRow and three call sites —
      which is the version somebody silently half-applies.
    */
    <ProjectionSourceContext.Provider value={sourceKind}>
    <PlayerCardLeagueScope leagueId={data.league.id}>
    <DynastyMarkersScope markers={data.dynastyMarkers}>
    <div className="af-mt" data-pirate={pirate || undefined}>
      {arrival}
      {irReturns.length > 0 ? <aside className="af-mt-ir-alert" aria-label="Roster change needed">
        <strong>Roster change needed</strong>
        {irReturns.map(player => <div key={player.sleeperId}>
          <a href={`#lineup-player-${player.sleeperId}`}>{player.name}</a>
          <span>Move to the bench. Free a roster spot first if your bench is full.</span>
        </div>)}
        {data.league.sourceLink ? <a href={data.league.sourceLink.href} target="_blank" rel="noopener noreferrer">Open lineup in {platform} ↗</a>
          : isNativePlatform(data.league.platform) ? <Link href={leagueWorkspaceHref(data.league.id) + '?view=roster'}>Manage roster</Link> : null}
      </aside> : null}
      <MyTeamGuide
        head={guideHead.kind === 'set' && (review.reason || review.unpriced) ? { kind: 'unknown' } : guideHead}
        leagueName={data.league.name}
        leagueId={data.league.id}
        kickoffAt={guideKickoff}
        projected={guideProjected}
        winPct={data.nextMatchup.available ? winPercent(data.nextMatchup.data.forecast ?? null) : null}
      />
      <header className="af-frame af-mt-head">
        {data.team.available ? (
          <>
            {data.team.data.managerAvatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                className="af-mt-crest af-mt-crest--photo"
                src={data.team.data.managerAvatarUrl}
                alt=""
                width={48}
                height={48}
              />
            ) : (
              <div className="af-mt-crest" aria-hidden>
                {data.team.data.teamName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="af-mt-head-text">
              <h1 className="af-display af-mt-team-name">{data.team.data.teamName}</h1>
              <div className="af-mt-head-meta">
                {/* The manager's name was imported from day one and never shown. */}
                {data.team.data.ownerName} · {data.league.name}
                {/*
                  ⚠ A RANK BEFORE A SCORED GAME IS IMPORT ORDER. Every team is 0-0, so "3 of 12"
                  in preseason (or a guillotine week 1) printed the importer's row order as a
                  standing. Shown only once the record is.
                */}
                {data.team.data.rank != null && data.team.data.recordKnown
                  ? ` · ${data.team.data.rank} ${m.of} ${data.team.data.teamCount}`
                  : ` · ${data.team.data.teamCount} ${m.teams}`}
              </div>
              {/* One line where the Sleeper card took three (2026-11-14). */}
              {platform.toLowerCase() === 'sleeper' ? (
                <LineupVerification compact platform={platform} verification={data.lineupVerification} />
              ) : null}
            </div>

            {/*
              ⚠ WHERE THE BENCH CHECK ACTUALLY GETS ACTED ON. This screen can
              tell you the wrong player is starting; it can never fix it, because
              AllFantasy does not write lineups for an imported league. Without
              this the advice has nowhere to go. Resolved server-side through the
              one hardened resolver, and absent entirely for a native league.
            */}
            {data.league.sourceLink && !bestBall ? (
              <SourceActionLink
                link={data.league.sourceLink}
                className="af-btn af-mt-source"
              />
            ) : null}

            {/*
        ⚠ ABOVE THE ROSTER AND ABOVE THE TOTALS, because it explains BOTH — the
        nameless rows AND the absent bench advice. The bench check skips any
        player it cannot price, so on a league whose ids do not resolve it runs,
        finds nothing, and says nothing; that silence would otherwise read as
        "your lineup is fine".
      */}
      {data.identityNote ? (
        <p className="af-mt-identity-gap">{myTeamReasonText(data.identityNote, language)}</p>
      ) : null}

      {/* ── Both weekly totals, at the top where they belong ──── */}
            <div className="af-mt-tiles">
              {/*
                THE TWO TOTALS ARE ONE COMPARISON, NOT TWO FACTS, so they share a
                frame. As four equal slabs in a row nothing said which number
                applies to the reader, and the whole reason both are here is that
                they differ. Your league's total leads at full size; standard
                sits beside it, smaller, as the thing being compared against.
              */}
              {/* The projection is said once, at the top; the league-vs-standard comparison lives in the scoring card. */}
              {/*
                ⚠ THE ABSENT RECORD IS PROSE AND MUST NOT SIT IN THE VALUE SLOT.
                `af-mt-tile-value` is a 24px tabular figure; the preseason string
                went in there and rendered as the largest thing on the screen,
                wrapping across three lines of a numeric slab and shoving the
                roster-value tile onto its own row. Same treatment as the
                unavailable roster grade below: an em dash, and the reason under
                it in the caption.
              */}
              <div className="af-mt-tile" data-missing={!data.team.data.recordKnown || undefined}>
                <div className="af-mt-tile-value af-num">
                  {data.team.data.recordKnown ? data.team.data.record : '—'}
                </div>
                <div className="af-label">{copy('Record')}</div>
                {data.team.data.recordKnown ? null : (
                  <div className="af-mt-tile-why">{data.team.data.record}</div>
                )}
              </div>
              {data.rosterGrade.available ? (
                <div className="af-mt-tile af-mt-tile--grade">
                  <div className="af-mt-tile-value af-num">
                    {m.ordinal(data.rosterGrade.data.rank)}
                    <span className="af-mt-grade-of"> {copy('of')} {data.rosterGrade.data.outOf}</span>
                  </div>
                  <div className="af-label">{copy('Roster value in this league')}</div>
                  {/* The detail line repeated Positional strength; it stays only where that card is not drawn. */}
                  {showGradeDetail(data.rosterGrade.data) ? (
                    <div className="af-mt-tile-why">
                      {gradeSubtitle(data.rosterGrade.data, language)}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="af-mt-tile" data-missing="true">
                  <div className="af-mt-tile-value af-num">—</div>
                  <div className="af-label">{copy('Roster value')}</div>
                  <div className="af-mt-tile-why">{myTeamReasonText(data.rosterGrade.reason, language)}</div>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <Unavailable reason={data.team.reason} />
            {/* The Sleeper check still shows when the team row could not be read. */}
            {platform.toLowerCase() === 'sleeper' ? (
              <LineupVerification compact platform={platform} verification={data.lineupVerification} />
            ) : null}
          </>
        )}
      </header>

      {/* ── Lock banner ─────────────────────────────────────────────── */}
      {bestBall ? <div className="af-mt-lock" data-urgent={false}>
        <span className="af-label af-mt-lock-label">{copy('Best Ball · automatic lineup')}</span>
        {/* A league AllFantasy hosts is scored by AllFantasy, not by "your provider". */}
        <span className="af-mt-lock-note">{isNativePlatform(data.league.platform)
          ? copy('AllFantasy counts your highest-scoring legal lineup each week automatically. Review injuries and roster depth; no lineup changes are needed.')
          : copy('Your provider selects the scoring lineup. Review injuries and roster depth; manual start/sit swaps are not needed.')}</span>
      </div> : data.lock.available ? (
        data.lock.data.daysAway >= DISTANT_LOCK_DAYS ? (
          /*
            ⚠ A LOCK MORE THAN A WEEK OUT IS A COVERAGE GAP, NOT A DEADLINE, and
            counting down to it is how this banner spent weeks pointing at a
            November game. Saying so is more useful than a large number.
          */
          <div className="af-mt-lock" data-urgent={false} data-locked={false}>
            <span className="af-label af-mt-lock-label">{copy('Lineup lock')}</span>
            <span className="af-mt-lock-note">
              {m.distantLock(data.lock.data.daysAway, data.lock.data.week)}
            </span>
          </div>
        ) : (
          /* The next kickoff and its time left are the top number now (2026-11-14). */
          null
        )
      ) : (
        <div className="af-mt-lock" data-urgent={false} data-locked={false}>
          <span className="af-label af-mt-lock-label">{copy('Lineup lock')}</span>
          <span className="af-mt-lock-note">{myTeamReasonText(data.lock.reason, language)}</span>
        </div>
      )}

      {!bestBall ? (
        <section className="af-frame af-mt-decision" aria-labelledby="af-mt-decision-title">
          <div>
            {/* "Lineup decision" → "What to do" (2026-11-13 guide): the label says what the card is FOR. */}
            <span className="af-label">{g.whatToDo}</span>
            <h2 id="af-mt-decision-title">
              {decisionStarted
                ? m.decisionReviewLock(decisionSlot?.player?.name)
                : decisionSlot?.empty
                ? m.decisionFillSlot(decisionSlot.slotLabel)
                : decisionSlot?.player?.ruledOut
                  ? m.decisionReplace(decisionSlot.player.name)
                  : decisionSlot?.player?.onBye
                    ? m.decisionCoverBye(decisionSlot.player.name)
                    : decisionSlot?.benchCheck?.verdict === 'swap'
                      ? m.decisionReviewSwap(decisionSlot.benchCheck.starterName, decisionSlot.benchCheck.benchName)
                      : lineupCheck && lineupCheck.items.length > 0
                        ? g.checkStarters(lineupCheck.items.length)
                        : copy('Review your starting lineup')}
            </h2>
            <p>
              {decisionStarted || replacementStarted
                ? m.decisionKickoffReached
                : decisionSlot?.empty
                ? copy('This starting slot was empty when checked. Confirm the current lineup, eligibility, locks, and AutoSubs on your platform.')
                : decisionSlot?.player?.ruledOut || decisionSlot?.player?.onBye
                  ? m.decisionOutOrBye(decisionSlot.player.name, decisionSlot.player.onBye)
                  : decisionSlot?.benchCheck?.verdict === 'swap'
                    ? leagueDelta != null && leagueDelta > 0
                      ? m.decisionBenchProjectsMore(decisionSlot.benchCheck.benchName, leagueDelta)
                      : leagueDelta != null
                        ? m.decisionScoringDisfavors
                        : m.decisionUnconfirmed
                    : data.starters.available
                      ? /*
                         * Said by the embedded lineup check below whenever there is one — its clear line is the
                         * same "nothing found, confirm on your platform" (2026-11-23: the card said it twice).
                         */
                        lineupCheck
                        ? null
                        : copy('No empty, out, or bye slot was identified among the players we could read. Unresolved players and missing news may hide issues; confirm the lineup on your platform.')
                      : myTeamReasonText(data.starters.reason, language)}
            </p>
            <small>
              {proj
                ? m.decisionCoverage(proj.week, proj.afProjected, proj.projected + proj.unprojected)
                : copy('Projection coverage unavailable')}
            </small>
            {lineupCheck ? (
              <LineupCheckCard
                embedded
                also={embeddedCheck !== lineupCheck}
                check={embeddedCheck ?? lineupCheck}
                fillFrom={lineupCheck}
                platform={platform}
                leagueId={data.league.id}
                fixHref={data.league.sourceLink?.href ?? null}
              />
            ) : null}
          </div>
          <div className="af-mt-decision-actions">
            <a className="af-btn af-btn--ghost" href="#af-mt-starters">{copy('Review starters')}</a>
            {/*
              One platform link per card (2026-11-06 phone pass). The embedded check already draws
              "Fix in <platform>" whenever it names a certain problem, and the same href here made two
              identical buttons a few lines apart. Kept only when the check does not draw its own.
            */}
            {/*
              The platform link is the team card's (2026-11-14): it was on the page twice. Here only when
              the team card cannot draw it (no team row read), so the page is never left without one.
            */}
            {data.league.sourceLink && !data.team.available && !checkDrawsFix(lineupCheck, data.league.sourceLink.href) ? <SourceActionLink link={data.league.sourceLink} className="af-btn" /> : null}
            {/* Chimmy's per-player moves card was folded into this list; its question lives here. */}
            <button
              type="button"
              className="af-btn af-btn--ghost af-mtg-ask"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent(COMMS_OPEN_EVENT, {
                    detail: { tab: 'chimmy', leagueId: data.league.id, prefill: g.chimmyPrompt(data.league.name) },
                  }),
                )
              }
            >
              {g.askChimmy}
            </button>
          </div>
        </section>
      ) : null}

     {/* ── Team header ─────────────────────────────────────────────── */}


      {/*
        ⚠ TWO COLUMNS FROM ONE DOM, NOT TWO LAYOUTS. Wide: the roster is the main column and
        the matchup, byes and scoring basis sit beside it, so a 1000px screen stops putting 480px
        between a name and its numbers. Narrow: both wrappers are display:contents, the page is
        one column again, and byes + basis move BELOW the roster (CSS order) — on a 375px phone they
        were 479px standing between the lock banner and the first starter. af-my-team.css, "Layout pass".
      */}
      <div className="af-mt-body">
      <div className="af-mt-aside">
      {/* ── Who you play, projected ─────────────────────────────────── */}
      {/*
        ⚠ THIS IS WHERE "POINTS FOR / AGAINST" USED TO BE. Those were the
        season's running totals — 0-0 for every team in the league until a game
        is scored — so the two most prominent numbers on the screen were em
        dashes for the entire preseason. What a manager wants in that window is
        not the points they have scored; it is the points they are about to.
      */}
      {/*
        The matchup card that sat here is gone (2026-11-14). The projection and the win chance are the
        top number, which opens Matchup; the card said them again, with a second margin ("behind by
        44.9" beside "margin −46.0"). What stays is the one thing the top number cannot say: why there
        is no projection to show.
      */}
      {!data.nextMatchup.available ? (
        <p className="af-mt-footnote" data-testid="my-team-matchup-note">{myTeamCardReasonText(data.nextMatchup.reason, language)}</p>
      ) : data.nextMatchup.data.bye ? (
        <p className="af-mt-footnote" data-testid="my-team-matchup-note">{copy('no opponent recorded — bye')}</p>
      ) : data.nextMatchup.data.you.projected == null && data.nextMatchup.data.unpricedReason ? (
        <p className="af-mt-footnote" data-testid="my-team-matchup-note">
          {copy('No projected totals')} — {myTeamCardReasonText(data.nextMatchup.data.unpricedReason, language)}.
        </p>
      ) : null}

      {/*
        ⚠ ONE "More detail" FOLD FOR THE PAGE (2026-11-20, owner: "the core site is confusing"). Byes,
        why the two projections differ, positional strength, recent moves, lineup age and the coverage
        footnote moved in here unchanged; the lineup and what to fix stay open. It stays in the side
        column on a wide page (where byes and basis already sat) and, like them, drops below the roster
        on a narrow one (`.af-mt-more { order: 1 }`, af-my-team.css). The column-heading key stays under
        Starters: it is the table's own key, not the page's.
      */}
      {hasMoreDetail ? (
      <MoreDetail className="af-mt-more" testId="my-team-more" note={md.note}>
      {/* ── Byes forming ────────────────────────────────────────────── */}
      {/*
        Shown ahead of time on purpose. Discovering in week 6 that four
        starters share a week 7 bye is discovering it after the waiver wire has
        been picked over.
      */}
      {data.upcomingByes.length > 0 ? (
        <section className="af-frame af-mt-byes">
          <h2 className="af-label">{copy('Byes coming up')}</h2>
          <ul className="af-mt-byes-list">
            {data.upcomingByes.map((b) => (
              <li key={b.week} data-stack={b.names.length >= 3}>
                <span className="af-mt-byes-wk af-num">{copy('Week')} {b.week}</span>
                {/* The count is the fact; the names are one tap away (sixteen of them ran four lines). */}
                <details className="af-mt-byes-who">
                  <summary>{g.byesNames(b.names.length)}</summary>
                  <span>{b.names.join(', ')}</span>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* ── Why the two numbers differ ──────────────────────────────── */}
      {proj ? (
        <section className="af-frame af-mt-basis">
          <div className="af-mt-basis-text">
            <ProjectionTiles proj={proj} bestBall={bestBall} />
            {data.projectionBasis.scoringKnown && !footballScoring ? (
              <p className="af-mt-basis-lead">
                {copy('This league’s scoring rules are saved. Projection totals appear when a compatible player stat feed is available.')}
              </p>
            ) : data.projectionBasis.scoringKnown ? (
              data.projectionBasis.notes.length > 0 ? (
                <>
                  <p className="af-mt-basis-lead">
                    {copy('Your league scores differently from the standard projection:')}
                  </p>
                  <ul className="af-mt-basis-list">
                    {data.projectionBasis.notes.map((n) => (
                      <li key={n}>{scoringNoteText(n, language)}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="af-mt-basis-lead">
                  {copy('Your league uses standard PPR scoring, so both numbers should agree. Where they do not, it is because we could not score a player under your rules.')}
                </p>
              )
            ) : (
              <p className="af-mt-basis-lead">
                {copy('We do not hold this league’s scoring settings, so there is no league-specific projection to show — only the standard one.')}
              </p>
            )}
            {proj.afTotal != null && proj.afProjected < proj.projected ? (
              <p className="af-mt-basis-cov">
                {m.basisCoverage(proj.afProjected, proj.projected)}
              </p>
            ) : null}
          </div>
          <button type="button" className="af-btn af-mt-ask" onClick={askChimmy}>
            {copy('Ask Chimmy why they differ')}
          </button>
        </section>
      ) : null}

      {/* ── Positional strength: every position, not only the two ends ─ */}
      {data.rosterGrade.available && (data.rosterGrade.data.positions?.length ?? 0) > 1 ? (
        <PositionStrengthCard grade={data.rosterGrade.data} />
      ) : null}

      {/* ── Your recent moves in this league ─────────────────────────── */}
      {data.teamActivity ? <TeamActivityCard activity={data.teamActivity} myTeamName={data.team.available ? data.team.data.teamName : null} /> : null}

      {/* ── Dynasty outlook: the next three seasons, not this week ────── */}
      {data.dynasty ? <DynastyCard outlook={data.dynasty} /> : null}

      {/* ── Coverage footnote ───────────────────────────────────────── */}
      {/*
        ⚠ NO STANDARD-COVERAGE LINE WHERE THERE IS NO STANDARD TOTAL. In an IDP
        league the standard tile reads "—" and explains why, but this footnote
        still said "Standard total built from 7 of 16 starters … so it reads low"
        — a total the page had just declined to show, and a count inflated by
        every defender standard scoring cannot price. The tile carries the
        explanation; the footnote stays out of it.
      */}
      {coverageFootnote}
      </MoreDetail>
      ) : null}

      </div>
      <div className="af-mt-main">
      {/* ── Lineup check: rendered inside the decision card above. ─────── */}
      {/* ── Best lineup: every open seat solved at once ──────────────── */}
      {!bestBall && (review.result || (data.lineupReadAt != null && slots.length > 0)) ? (
        <LineupOptimizerCard review={review} data={data} platform={platform} fixHref={data.league.sourceLink?.href ?? null} />
      ) : null}
      {college ? (
        <>
          <section className="af-mt-paired-roster" data-testid="my-team-pro-roster">
            <button type="button" className="af-label af-mt-paired-toggle" aria-controls={proRosterId}
              aria-expanded={proRosterOpen} onClick={() => setProRosterOpen((open) => !open)}>
              <ChevronDown aria-hidden="true" size={14} />
              {data.league.sport} · {data.league.name}
            </button>
            <div id={proRosterId} className="af-mt-paired-rows" hidden={!proRosterOpen}>{roster}</div>
          </section>
          {college}
        </>
      ) : roster}

      {data.dynasty ? <FutureDraftPicks outlook={data.dynasty} leagueId={data.league.id} /> : null}

      {/*
        ⚠ ROSTER DECISIONS COME AFTER THE ROSTER (owner, 2026-11-05). Above the tables, its seven
        panels put the starters about three screens down on a 1440px desktop; the lineup is what
        this page is opened for, and the panels compare players the tables have just shown.
      */}
      <WaiverDecisionCard leagueId={data.league.id} rosterId={data.nativeLineup?.rosterId} es={language === 'es'} />
      <TeamRosterWorkspace data={data} compact={pirate} review={review} reviewedAt={decisionNow} />

      {/*
        Clips and highlights, one closed row (2026-11-23, "crowded"): they were two full panels that
        loaded on arrival — the X clips one shares browser data with X just by loading. Now neither mounts,
        and nothing is fetched or shared, until the row is opened.
      */}
      <LazyFold className="af-frame af-mt-media-fold" title={copy('Clips and highlights')} testId="my-team-media">
        <MyTeamRecentClips data={data} />
        <MyTeamHighlights data={data} />
      </LazyFold>

      </div>
      </div>
    </div>
    </DynastyMarkersScope>
    </PlayerCardLeagueScope>
    </ProjectionSourceContext.Provider>
  )
}

/** A closed row whose contents do not mount until it is first opened — and then stay mounted. */
function LazyFold({ title, className, testId, children }: { title: string; className?: string; testId?: string; children: React.ReactNode }) {
  const [opened, setOpened] = useState(false)
  return (
    <details className={className} data-testid={testId} onToggle={(e) => { if (e.currentTarget.open) setOpened(true) }}>
      <summary>{title}</summary>
      {opened ? children : null}
    </details>
  )
}

export default MyTeam
