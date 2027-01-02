'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { getIntlLocale } from '@/lib/i18n/constants'
import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import { ComparisonArrival } from '../ComparisonArrival'
import type { ComparisonIntent } from '@/lib/core-app/comparisonMove'
import Link from 'next/link'
import { ProjectionFactorLine } from '@/components/projections/ProjectionFactorLine'
import MyTeamHighlights from '@/components/core-app/MyTeamHighlights'
import MyTeamRecentClips from '@/components/core-app/highlights/MyTeamRecentClips'
import { irReturnPlayers } from '@/lib/core-app/teamWorkspace'
import { WaiverDecisionCard } from '@/components/waivers/WaiverDecisionCard'
import TeamRosterWorkspace from '@/components/core-app/TeamRosterWorkspace'
import { ToolName } from '@/components/core-app/ToolName'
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
import '@/components/core-app/af-my-team-rows.css'
import { statusShorthand } from '@/lib/core-app/myTeamStatusShorthand'
import { lineupPeriodLabel, noGameBadge, redraftCorePosTone } from '@/lib/core-app/redraftCoreMyTeam'
import { summariseLineupCheck } from '@/lib/core-app/lineupCheck'
import { lineupPlan, planTags, type PlanTag } from '@/lib/core-app/lineupPlan'
import { DISTANT_LOCK_DAYS } from '@/lib/core-app/lockLabel'
import type { LineupPlayer, LineupSlot, MyTeamData } from '@/lib/core-app/myTeam'
import { lineupReviewAt, reviewedSlots } from '@/lib/decision-os/lineup/lineupReview'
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
import { InfoTip } from '@/components/core-app/InfoTip'
import { kickoffText } from '@/lib/core-app/kickoffText'
import { myTeamCardReasonText, myTeamReasonText, scoringNoteText } from '@/lib/core-app/myTeamReasonText'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { defineMessages, messagesFor, type Catalog } from '@/lib/i18n/messages'
import { useMessages } from '@/components/i18n/useMessages'
import { myTeamScreenMessages } from '@/lib/core-app/messages/myTeamScreen'
import { myTeamGuideMessages } from '@/lib/core-app/messages/myTeamGuide'
import {
  futurePicksSummary, kickoffCountdown, myTeamHeadline, winPercent, type MyTeamHeadline,
} from '@/lib/core-app/myTeamGuide'
import '@/components/core-app/home/af-home-guide.css'
import '@/components/core-app/myteam/af-my-team-guide.css'
import { LineupPlanCard, PlanTagChip } from '@/components/core-app/myteam/LineupPlanCard'

type MyTeamScreenMessages = typeof myTeamScreenMessages extends Catalog<infer M> ? M : never

/* The one "More detail" fold's note line (2026-11-20): what the side column used to show open. */
export type MyTeamProps = {
  onLineupSaved?: () => void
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
                  {move.bid != null ? <span className="af-mt-moves-bid af-num">{formatFaab(move.bid)}</span> : null}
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
      {grade.basis.source === 'nba_projection' ? null : <FantasyCalcCredit />}
    </section>
  )
}


/** One side of the projected matchup. */
/** Whose projection the provider column shows — decided from the rows (projectionSourceLabel.ts). */
const ProjectionSourceContext = createContext<ProjectionSourceKind>('sleeper')

/** The plan's word on each player (lib/core-app/lineupPlan.ts), read by his row. */
const NO_TAGS: ReadonlyMap<string, PlanTag> = new Map()
const PlanTagContext = createContext<ReadonlyMap<string, PlanTag>>(NO_TAGS)
/** Whether rows explain what moved AF's number: off until asked for, so a row is a player and his points. */
const FactorNotesContext = createContext(false)

function PlayerCell({ player, inIr = false, irReturn = false }: { player: LineupPlayer; inIr?: boolean; irReturn?: boolean }) {
  const planTag = useContext(PlanTagContext).get(player.sleeperId)
  const factorNotes = useContext(FactorNotesContext)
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
          {/* Beside the name it is about (2026-12-16); it had a column of its own between him and his points. */}
          <StatusChip status={player.injuryStatus} />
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
          {showGame ? null : <PlanTagChip tag={planTag} />}
        </div>
        {showGame ? <div className="af-mt-player-meta">
          <PlanTagChip tag={planTag} />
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
        {factorNotes && showGame && player.afFactors?.reasons.length ? <div className="af-mt-factor-wrap">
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
    ['Q', m.keyQuestionable], ['D', m.keyDoubtful], ['O', m.keyOut], ['IR', m.keyInjuredReserve],
    ['DNP', m.keyDidNotPractice], [m.keyNoTag, m.keyNoDesignation], ['—', m.keyNoProjection],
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

function SlotRow({
  slot,
  filledBy,
  platform,
  anchor,
  automatic,
  sourceHref,
  sport,
}: {
  slot: LineupSlot
  /** Who the plan starts in this seat, when nobody is in it now. */
  filledBy?: string | null
  /** The league's sport, for the redraft position chip (an empty slot has no player to read it from). */
  sport?: string | null
  automatic?: boolean
  sourceHref?: string
  anchor?: string
  platform: string
}) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const g = useMessages(myTeamGuideMessages)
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
              <div className="af-mt-player-meta">{filledBy ? g.seatFilledBy(filledBy) : copy('Nobody is starting in this slot')}</div>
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
      setText(new Intl.DateTimeFormat(getIntlLocale(language), { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)))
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
  leagueId,
  kickoffAt,
  projected,
  winPct,
}: {
  head: MyTeamHeadline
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
          : head.kind === 'set'
            ? g.headSet
            : head.kind === 'bye'
              ? g.headBye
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

export function MyTeam({ onLineupSaved, data, comparison, collegeRoster, rosterOnly = false, pirate = false }: MyTeamProps) {
  const g = useMessages(myTeamGuideMessages)
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const m = useMessages(myTeamScreenMessages)
  /** Why AF moved a projection, under each player. Off by default: a row is a player and his points. */
  const [factorNotes, setFactorNotes] = useState(false)
  const checkedAt = useLocalWhen(data.lineupReadAt != null ? new Date(data.lineupReadAt).toISOString() : null, language)
  /** A native league's swap tool, opened on the step the reader picked in the plan. */
  const [swapAt, setSwapAt] = useState<{ slotIndex: number; candidateId: string; n: number } | null>(null)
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
    // With AF's own number already leading, the second column draws nothing: not a gap between AF and OWN.
    return { 'data-proj-engine': off.engine || sourceKind === 'af' ? 'off' : undefined, 'data-proj-market': off.market ? 'off' : undefined }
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
  /*
   * ONE PLAN (2026-12-15). The headline counts it, the card under the headline lists it and the roster
   * rows carry it as tags — they used to be four separate readings of the same lineup, and the suggested
   * lineup sat above the current one looking like a second roster.
   */
  const lineupCheck = !bestBall && !rosterOnly && data.starters.available ? summariseLineupCheck(visibleSlots, decisionNow) : null
  /*
   * A PLAYOFF BYE HAS NO PLAN (owner, 2026-12-19). The lineup does not score this week, so "Make 2 lineup
   * changes before kickoff" was advice about a game that does not exist — the screen the owner reported. No
   * plan means no headline count, no plan card and no start/sit tags; the roster itself still shows.
   */
  const plan = lineupCheck && !data.playoffBye ? lineupPlan(visibleSlots, lineupCheck, review.result, data.bench?.available ? data.bench.data : [], data.league.sport, decisionNow) : null
  const tags = plan ? planTags(plan) : NO_TAGS
  const seatFills = new Map((plan && !plan.close ? plan.steps : []).flatMap((step) => (step.fills ? [[step.fills.slotIndex, step.fills.name] as const] : [])))
  const hasFactorNotes = rosterPlayers.some((p) => (p?.afFactors?.reasons.length ?? 0) > 0)
  const irReturns = irReturnPlayers(data)
  const irReturnIds = new Set(irReturns.map(player => player.sleeperId))
  const roster = (
    <>
        {/* ── Starters ────────────────────────────────────────────────── */}
        <section id={rosterOnly ? undefined : 'af-mt-starters'} className="af-frame af-mt-section af-mt-starters" {...offColumns(data.starters?.available ? data.starters.data.map((slot) => slot.player) : [])}>
          <header className="af-mt-section-head">
            <h2 className="af-label">{copy('Starters')}</h2>
            <LineupPeriodChip period={data.lineupPeriod} />
            <span className="af-mt-section-note">
              {bestBall ? m.startersNoteBestBall(platform)
                : data.nativeLineup ? g.startersNoteNative(tags.size > 0) : g.startersNote(platform, tags.size > 0)}
            </span>
            <ProjHeader />
          </header>
          {/* The dynasty age key folds in with the other abbreviations (2026-11-24): open, it was ~100px above every lineup. */}
          <div className="af-mt-key-row">
            <RosterKey>
              <DynastyAgeKey />
            </RosterKey>
            {hasFactorNotes && !rosterOnly ? (
              <button type="button" className="af-mt-notes-toggle" aria-pressed={factorNotes} onClick={() => setFactorNotes((on) => !on)}>
                {factorNotes ? g.notesHide : g.notesShow}
              </button>
            ) : null}
          </div>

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
                  filledBy={slot.empty ? seatFills.get(i) ?? null : null}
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
            <PlanTagContext.Provider value={NO_TAGS}>
              <div className="af-mt-paired-rows">{roster}</div>
            </PlanTagContext.Provider>
          </DynastyMarkersScope>
        </PlayerCardLeagueScope>
      </ProjectionSourceContext.Provider>
    )
  }

  const guideHead = myTeamHeadline({ bestBall, plan, playoffBye: data.playoffBye === true })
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
    <PlanTagContext.Provider value={tags}>
    <FactorNotesContext.Provider value={factorNotes}>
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
      <header className="af-mt-who">
        {data.team.available ? (
          <>
            {data.team.data.managerAvatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="af-mt-crest af-mt-crest--photo" src={data.team.data.managerAvatarUrl} alt="" width={44} height={44} />
            ) : (
              <div className="af-mt-crest" aria-hidden>
                {data.team.data.teamName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="af-mt-head-text">
              <h1 className="af-display af-mt-team-name">{data.team.data.teamName}</h1>
              {/*
                ⚠ A RANK BEFORE A SCORED GAME IS IMPORT ORDER. Every team is 0-0, so "3 of 12" in preseason
                printed the importer's row order as a standing. Shown only once the record is.
              */}
              <p className="af-mt-head-meta">
                {[
                  data.team.data.ownerName,
                  data.team.data.record,
                  data.team.data.rank != null && data.team.data.recordKnown
                    ? g.rankOf(m.ordinal(data.team.data.rank), data.team.data.teamCount)
                    : `${data.team.data.teamCount} ${m.teams}`,
                  data.rosterGrade.available ? g.rosterValue(m.ordinal(data.rosterGrade.data.rank), data.rosterGrade.data.outOf) : null,
                ].filter(Boolean).map((part) => <span key={part}>{part}</span>)}
              </p>
              {platform.toLowerCase() === 'sleeper' ? (
                <LineupVerification compact platform={platform} verification={data.lineupVerification} />
              ) : null}
            </div>
          </>
        ) : (
          <div className="af-mt-head-text">
            <Unavailable reason={data.team.reason} />
            {/* The Sleeper check still shows when the team row could not be read. */}
            {platform.toLowerCase() === 'sleeper' ? (
              <LineupVerification compact platform={platform} verification={data.lineupVerification} />
            ) : null}
          </div>
        )}
      </header>
      {/*
        ⚠ ABOVE THE PLAN AND THE ROSTER, because it explains both: the nameless rows AND any missing advice. A
        player whose id does not resolve cannot be compared, and that silence would read as "you're set".
      */}
      {data.identityNote ? (
        <p className="af-mt-identity-gap">{myTeamReasonText(data.identityNote, language)}</p>
      ) : null}
      <MyTeamGuide
        head={guideHead.kind === 'set' && (review.reason || review.unpriced || lineupCheck?.unresolved) ? { kind: 'unknown' } : guideHead}
        leagueId={data.league.id}
        kickoffAt={guideKickoff}
        projected={guideProjected}
        winPct={data.nextMatchup.available ? winPercent(data.nextMatchup.data.forecast ?? null) : null}
      />
      {data.playoffBye ? <p className="af-mt-footnote" data-testid="my-team-playoff-bye">{g.byeNote}</p> : null}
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

      {/*
        Who you play is the top number, which opens Matchup. What stays here is the one thing that number
        cannot say: why there is no projection to show.
      */}
      {data.playoffBye ? null : !data.nextMatchup.available ? (
        <p className="af-mt-footnote" data-testid="my-team-matchup-note">{myTeamCardReasonText(data.nextMatchup.reason, language)}</p>
      ) : data.nextMatchup.data.bye ? (
        <p className="af-mt-footnote" data-testid="my-team-matchup-note">{copy('no opponent recorded — bye')}</p>
      ) : data.nextMatchup.data.you.projected == null && data.nextMatchup.data.unpricedReason ? (
        <p className="af-mt-footnote" data-testid="my-team-matchup-note">
          {copy('No projected totals')} — {myTeamCardReasonText(data.nextMatchup.data.unpricedReason, language)}.
        </p>
      ) : null}

      {plan || (!bestBall && !data.starters.available) ? (
        <LineupPlanCard
          plan={plan ?? { steps: [], holes: [], watch: [], close: false, compared: false }}
          check={lineupCheck}
          review={review}
          data={data}
          platform={platform}
          checkedAt={checkedAt}
          onSwap={data.nativeLineup ? (slotIndex, candidateId) => setSwapAt((last) => ({ slotIndex, candidateId, n: (last?.n ?? 0) + 1 })) : undefined}
        />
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
        ⚠ AFTER THE ROSTER (owner, 2026-11-05): the lineup is what this page is opened for. 2026-12-15: one
        list of tools, each row saying what it does; "More detail" and the clips row were two more lists of
        the same kind below it, so they are rows in it now.
      */}
      <WaiverDecisionCard leagueId={data.league.id} rosterId={data.nativeLineup?.rosterId} language={language} />
      <TeamRosterWorkspace
        data={data}
        compact={pirate}
        review={review}
        reviewedAt={decisionNow}
        onLineupSaved={onLineupSaved}
        swapAt={swapAt}
        report={<>
      {/* ── Why the two numbers differ ──────────────────────────────── */}
      {proj ? (
        <section className="af-frame af-mt-basis">
          <div className="af-mt-basis-text">
            <ProjectionTiles proj={proj} bestBall={bestBall} />
            {data.projectionBasis.scoringKnown && !footballScoring ? (
              <>
                <p className="af-mt-basis-lead">
                  {copy('This league’s scoring rules are saved. Projection totals appear when a compatible player stat feed is available.')}
                </p>
                {/* The rules an NBA league's numbers leave out. Other sports' notes are written for football. */}
                {(data.league.sport ?? '').toUpperCase() === 'NBA' ? data.projectionBasis.notes.map((n) => (
                  <p key={n} className="af-mt-basis-lead">{scoringNoteText(n, language)}</p>
                )) : null}
              </>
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
      ) : data.rosterGrade.available ? (
        <p className="af-mt-footnote" data-testid="mt-grade-basis">{gradeSubtitle(data.rosterGrade.data, language)}</p>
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
        </>}
      >
        {/* Neither panel mounts, and nothing is fetched or shared, until the row is opened. */}
        <LazyFold className="af-tw-panel" title={<ToolName title={copy('Clips and highlights')} note={g.clipsNote} />} testId="my-team-media">
          <MyTeamRecentClips data={data} />
          <MyTeamHighlights data={data} />
        </LazyFold>
      </TeamRosterWorkspace>
    </div>
    </FactorNotesContext.Provider>
    </PlanTagContext.Provider>
    </DynastyMarkersScope>
    </PlayerCardLeagueScope>
    </ProjectionSourceContext.Provider>
  )
}

/** A closed row whose contents do not mount until it is first opened — and then stay mounted. */
function LazyFold({ title, className, testId, children }: { title: React.ReactNode; className?: string; testId?: string; children: React.ReactNode }) {
  const [opened, setOpened] = useState(false)
  return (
    <details className={className} data-testid={testId} onToggle={(e) => { if (e.currentTarget.open) setOpened(true) }}>
      <summary>{title}</summary>
      {opened ? children : null}
    </details>
  )
}

export default MyTeam
