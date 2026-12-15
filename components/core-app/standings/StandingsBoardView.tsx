'use client'

import { LeagueFinder } from '@/components/core-app/LeagueFinder'
import { TopicTip } from '@/components/core-app/TopicTip'
import Link from 'next/link'
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  explainOrder,
  formatRecord,
  type BoardTeam,
  type StandingsBoard,
  type Zone,
  leagueTiebreakReason,
} from '@/lib/core-app/standingsModel'
import {
  DEFAULT_STANDINGS_SORT,
  serializeStandingsView,
  SORT_DEFAULT_DIR,
  STANDINGS_VIEW_PARAMS,
  type StandingsLayout,
  type StandingsSort,
  type StandingsSortKey,
  type StandingsViewKey,
  type StandingsViewState,
} from '@/lib/core-app/standingsView'
import { sortTeams } from '@/lib/core-app/standingsSort'
import type { LineupEfficiency } from '@/lib/core-app/lineupEfficiency'
import { formatOdds, type StandingsOdds } from '@/lib/core-app/standingsOdds'
import { StandingsHistoryChart } from './StandingsHistoryChart'
import { StandingsPointsChart } from './StandingsPointsChart'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { standingsBoardCopy } from '@/lib/core-app/standingsUiCopy'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { messagesFor } from '@/lib/i18n/messages'
import { useMessages } from '@/components/i18n/useMessages'
import { standingsGuideMessages } from '@/lib/core-app/messages/standingsGuide'
import { standingsBoardMessages } from '@/lib/core-app/messages/standingsScreen'
import { hasScheduleSwap, ScheduleSwap } from './ScheduleSwap'
import { SideGames } from './SideGames'
import { redraftRaceTag } from '@/lib/core-app/redraftCoreRace'

/**
 * The league table, two ways — items 1–8 and 10 of the 2026-09-17 standings brief.
 *
 * ⚠ OFFICIAL AND POWER ARE DIFFERENT QUESTIONS AND LOOK DIFFERENT. The official table carries the
 * playoff line and the tiebreaks; the power table carries all-play and expected wins and says, in its own
 * header, that it is our analysis. Projected records appear only in the official table, hatched and
 * labelled as a model, so a projection is never read as a result.
 *
 * ⚠ THE CARD LAYOUT IS THE SAME DATA, NOT A SUMMARY. Someone who cannot use a dense table loses nothing
 * by switching: every column is a labelled line on the card.
 */

const ZONE: Record<Zone, { label: string; icon: string }> = {
  bye: { label: 'Bye', icon: '★' },
  playoff: { label: 'Playoffs', icon: '●' },
  bubble: { label: 'Bubble', icon: '◐' },
  out: { label: 'Out', icon: '○' },
  eliminated: { label: 'Eliminated', icon: '✕' },
}

/**
 * 🛑 AN ELIMINATION LEAGUE HAS NO PLAYOFFS. In a guillotine league this table drew "★ Bye — top 2",
 * "● Playoffs — top 6" and a playoff line (owner's report, 2026-10-03). When the screen passes
 * `elimination`, every team reads Safe / On the bubble / Eliminated instead — the same three as Scout's
 * cards, from the same reads: who has been chopped (`getLeagueEliminations`) and this week's bubble
 * (`RailStanding.bubble`, the cut banner's own ordering). A live team with no ranked week reads nothing.
 */
export type EliminationZones = {
  /** Roster ids already chopped. */
  eliminated: readonly string[]
  /** Roster ids in this week's bottom three; null when the week cannot be ranked yet. */
  bubble: readonly string[] | null
}
type EliminationStatus = 'safe' | 'bubble' | 'eliminated'

export function eliminationStatusOf(rosterId: string, zones: EliminationZones): EliminationStatus | null {
  if (zones.eliminated.includes(rosterId)) return 'eliminated'
  if (!zones.bubble) return null
  return zones.bubble.includes(rosterId) ? 'bubble' : 'safe'
}

const ELIM: Record<EliminationStatus, { label: string; icon: string; zone: Zone }> = {
  safe: { label: 'Safe', icon: '●', zone: 'playoff' },
  bubble: { label: 'On the bubble', icon: '◐', zone: 'bubble' },
  eliminated: { label: 'Eliminated', icon: '✕', zone: 'eliminated' },
}

const EliminationContext = createContext<EliminationZones | null>(null)

/** The colour a row or card takes: its elimination status in an elimination league, else its zone. */
function useZoneOf(): (t: BoardTeam) => Zone | undefined {
  const zones = useContext(EliminationContext)
  return (t) => {
    if (!zones) return t.zone
    const st = eliminationStatusOf(t.rosterId, zones)
    return st ? ELIM[st].zone : undefined
  }
}

/** Below this the table cannot show a record without a sideways scroll, so the list is the default. */
const PHONE_QUERY = '(max-width: 640px)'

function pts(v: number | null): string {
  return v == null ? '—' : v.toLocaleString(getAppIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

function pct(v: number | null): string {
  return v == null ? '—' : v.toFixed(3).replace(/^0/, '')
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

function gamesBackText(gb: number | null): string {
  if (gb == null) return '—'
  if (gb === 0) return '–'
  const abs = Math.abs(gb)
  const text = Number.isInteger(abs) ? String(abs) : abs.toFixed(1)
  return gb < 0 ? `+${text}` : text
}

function ZoneChip({ team }: { team: BoardTeam }) {
  const language = useOptionalLanguage().language
  const zones = useContext(EliminationContext)
  if (zones) {
    const st = eliminationStatusOf(team.rosterId, zones)
    if (!st) return null
    return (
      <span className="af-stb-zone" data-zone={ELIM[st].zone} data-elim={st}>
        <span aria-hidden>{ELIM[st].icon}</span>
        {coreUiCopy(ELIM[st].label, language)}
      </span>
    )
  }
  const zone = ZONE[team.zone]
  const clinched = team.clinched === 'bye' ? 'Clinched bye' : team.clinched === 'playoff' ? 'Clinched' : null
  /* The proven race tag (lib/core-app/redraftCoreRace.ts) — styled only in a redraft league's shell. */
  const race = redraftRaceTag(team)
  return (
    <span className="af-stb-zone" data-zone={team.zone} data-clinched={clinched ? 'true' : undefined} data-race={race ?? undefined}>
      <span aria-hidden>{clinched ? '✓' : zone.icon}</span>
      {coreUiCopy(clinched ?? zone.label, language)}
    </span>
  )
}

function Move({ value }: { value: number | null }) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  if (value == null) {
    return (
      <span className="af-stb-move" data-dir="none">
        <span aria-hidden>—</span>
        <span className="af-sr">{copy('no earlier week')}</span>
      </span>
    )
  }
  if (value === 0) {
    return (
      <span className="af-stb-move" data-dir="flat">
        <span aria-hidden>–</span>
        <span className="af-sr">{copy('no change')}</span>
      </span>
    )
  }
  const up = value > 0
  return (
    <span className="af-stb-move" data-dir={up ? 'up' : 'down'}>
      <span aria-hidden>
        {up ? '▲' : '▼'}
        {Math.abs(value)}
      </span>
      <span className="af-sr">
        {copy(up ? 'up' : 'down')} {Math.abs(value)} {copy(Math.abs(value) === 1 ? 'place' : 'places')}
      </span>
    </span>
  )
}

function Form({ form }: { form: BoardTeam['form'] }) {
  const m = useMessages(standingsBoardMessages)
  if (form.length === 0) return <span className="af-stb-muted">—</span>
  return (
    <span className="af-stb-form" aria-label={m.formLabel(form)}>
      {form.map((r, i) => (
        <i key={i} data-r={r} aria-hidden>
          {m.resultLetter(r)}
        </i>
      ))}
    </span>
  )
}

function TeamCell({ team, showTiebreak, tiebreakText }: { team: BoardTeam; showTiebreak: boolean; tiebreakText?: string | null }) {
  const language = useOptionalLanguage().language
  return (
    <span className="af-stb-team">
      {team.avatarUrl ? (
        // Provider avatars come from arbitrary CDNs; a plain image keeps them.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.avatarUrl} alt="" loading="lazy" />
      ) : (
        <span className="af-stb-avatar" aria-hidden>
          {team.name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="af-stb-teamtext">
        <span className="af-stb-teamname">{team.name}</span>
        {team.isYou ? <span className="af-stb-you">{coreUiCopy('You', language)}</span> : null}
        {showTiebreak && team.tiebreak ? (
          <details className="af-stb-tb">
            <summary>{coreUiCopy('Tiebreak', language)}</summary>
            <p>{tiebreakText ?? team.tiebreak}</p>
          </details>
        ) : null}
      </span>
    </span>
  )
}

/** This table's own certainty — never the simulation's, which does not model median games. */
function boardStatus(t: BoardTeam): 'clinched' | 'eliminated' | null {
  if (t.clinched) return 'clinched'
  return t.zone === 'eliminated' ? 'eliminated' : null
}

/** "+124.6" / "−38.2" — points for minus points against; a dash without head-to-head games. */
function diffText(t: BoardTeam): string {
  if (t.pointsAgainst == null) return '—'
  const d = t.pointsFor - t.pointsAgainst
  const abs = Math.abs(d).toLocaleString(getAppIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return d > 0 ? `+${abs}` : d < 0 ? `−${abs}` : abs
}

function diffTone(t: BoardTeam): 'good' | 'bad' | undefined {
  if (t.pointsAgainst == null) return undefined
  const d = t.pointsFor - t.pointsAgainst
  return d > 0 ? 'good' : d < 0 ? 'bad' : undefined
}

/** The same thresholds the cross-league standings board colours its odds by. */
function oddsTone(pct: number): 'good' | 'warn' | 'bad' {
  if (pct >= 60) return 'good'
  if (pct >= 25) return 'warn'
  return 'bad'
}

function OddsCell({ team, odds }: { team: BoardTeam; odds: StandingsOdds }) {
  const language = useOptionalLanguage().language
  const o = odds.byRoster[team.rosterId]
  if (!o) return <span className="af-stb-muted">—</span>
  const status = boardStatus(team)
  const fill = status === 'clinched' ? 100 : status === 'eliminated' ? 0 : Math.max(0, Math.min(100, o.playoffPct))
  const tone = status === 'clinched' ? 'good' : status === 'eliminated' ? 'bad' : oddsTone(o.playoffPct)
  return (
    <span className="af-stb-odds" data-tone={tone}>
      <span className="af-stb-oddsbar" aria-hidden>
        <i style={{ width: `${fill.toFixed(1)}%` }} />
      </span>
      <span className="af-num">
        {formatOdds(o.playoffPct, status)}
        {!o.modelled && !status ? (
          <abbr title={coreUiCopy('Too few completed weeks to model this team — read the record, not the number', language)}>*</abbr>
        ) : null}
      </span>
    </span>
  )
}

function sosTone(rank: number, of: number): 'hard' | 'easy' | undefined {
  if (of < 3) return undefined
  if (rank <= Math.ceil(of / 3)) return 'hard'
  if (rank > of - Math.ceil(of / 3)) return 'easy'
  return undefined
}

function sosTitle(o: StandingsOdds['byRoster'][string], odds: StandingsOdds, language = 'en'): string {
  const m = messagesFor(standingsBoardMessages, language)
  if (o.sosRank == null) return m.sosNoneLeft
  const avg =
    o.sosOpponentMu != null && odds.leagueMu != null
      ? m.sosAverages(o.sosOpponentMu.toFixed(1), odds.leagueMu.toFixed(1))
      : ''
  return m.sosTitle(o.sosRank, ordinal(o.sosRank), odds.sosRanked, avg)
}

function SosCell({ team, odds }: { team: BoardTeam; odds: StandingsOdds }) {
  const language = useOptionalLanguage().language
  const m = useMessages(standingsBoardMessages)
  const o = odds.byRoster[team.rosterId]
  if (!o || o.sosRank == null) return <span className="af-stb-muted">—</span>
  return (
    <span className="af-stb-sos af-num" data-tone={sosTone(o.sosRank, odds.sosRanked)} title={sosTitle(o, odds, language)}>
      {m.rankPlace(o.sosRank, ordinal(o.sosRank))}
      <span className="af-sr">{` ${m.hardestOf(odds.sosRanked)}`}</span>
    </span>
  )
}

function NextCell({ team, seedOf }: { team: BoardTeam; seedOf: Map<string, number> }) {
  const language = useOptionalLanguage().language
  const m = useMessages(standingsBoardMessages)
  const n = team.next
  if (!n) return <span className="af-stb-muted">—</span>
  const seed = seedOf.get(n.opponentId)
  return (
    <span className="af-stb-next">
      {n.inProgress ? (
        <span className="af-stb-live">{coreUiCopy('Live', language)}</span>
      ) : (
        <span className="af-stb-muted af-num">
          {m.weekAbbrev} {n.week}
        </span>
      )}
      <span className="af-stb-nextname" title={n.opponentName}>
        {seed != null ? <span className="af-stb-muted af-num">#{seed} </span> : null}
        {n.opponentName}
      </span>
    </span>
  )
}

/**
 * "C 6 · E 2" — more wins that clinch, more losses that eliminate.
 *
 * ⚠ A HALF THAT DOES NOT EXIST IS LEFT OUT, NOT DASHED. Early in a season no number of losses guarantees
 * elimination on its own, and a column of "E —" reads as missing data rather than as "not yet".
 */
function PathCell({ team }: { team: BoardTeam }) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const { winsToClinch: w, lossesToElimination: l, gamesLeft } = team.path
  if (w === 0) return <span className="af-stb-muted">{copy('Clinched')}</span>
  if (l === 0) return <span className="af-stb-muted">{copy('Eliminated')}</span>
  if (w == null && l == null) {
    return (
      <span className="af-stb-muted" title={copy("Not settled by this team's own results yet — it depends on games elsewhere")}>
        —
      </span>
    )
  }
  return (
    <span className="af-stb-path">
      {w != null ? (
        <span
          data-k="clinch"
          title={copy(
            w === gamesLeft
              ? 'Winning out guarantees a playoff spot, whatever else happens'
              : `${w} more ${w === 1 ? 'win' : 'wins'} of ${gamesLeft} guarantee a playoff spot, whatever else happens`,
          )}
        >
          <span aria-hidden>C </span>
          <span className="af-sr">{copy('Wins to clinch:')} </span>
          <span className="af-num">{w}</span>
        </span>
      ) : null}
      {l != null ? (
        <span
          data-k="elim"
          title={copy(`${l} more ${l === 1 ? 'loss' : 'losses'} of ${gamesLeft} eliminate this team, whatever else happens`)}
        >
          <span aria-hidden>E </span>
          <span className="af-sr">{copy('Losses to elimination:')} </span>
          <span className="af-num">{l}</span>
        </span>
      ) : null}
    </span>
  )
}

type Group = { key: string; title: string | null; teams: BoardTeam[] }

function groupTeams(teams: BoardTeam[], board: StandingsBoard, division: string): Group[] {
  if (division === 'group' && board.divisions.length > 0) {
    return board.divisions.map((d) => ({
      key: d.key,
      title: d.name,
      teams: teams.filter((t) => t.division?.key === d.key),
    }))
  }
  if (division !== 'all' && board.divisions.some((d) => d.key === division)) {
    const d = board.divisions.find((x) => x.key === division)!
    return [{ key: d.key, title: d.name, teams: teams.filter((t) => t.division?.key === division) }]
  }
  return [{ key: 'all', title: null, teams }]
}

/** "W3" — a streak in the form the Last 5 column already speaks. */
function StreakCell({ team }: { team: BoardTeam }) {
  const language = useOptionalLanguage().language
  const m = useMessages(standingsBoardMessages)
  const s = team.streak
  if (!s) return <span className="af-stb-muted">—</span>
  const word = s.result === 'W' ? 'won' : s.result === 'L' ? 'lost' : 'tied'
  /* One sentence, translated once: the tooltip and the screen-reader copy say the same thing. */
  const said = coreUiCopy(`${word.charAt(0).toUpperCase()}${word.slice(1)} the last ${s.length}`, language)
  /* The letter follows the Last 5 column's own Spanish (G/P/E). */
  const letter = m.resultLetter(s.result)
  return (
    <span className="af-stb-streak af-num" data-r={s.result} title={said}>
      {letter}
      {s.length}
      <span className="af-sr"> — {said.charAt(0).toLowerCase()}{said.slice(1)}</span>
    </span>
  )
}

/**
 * A sortable column header.
 *
 * ⚠ THE BUTTON CARRIES THE NAME, `aria-sort` CARRIES THE STATE. A screen reader announces "PF, sorted
 * descending" from the header itself, and the button says what pressing it will do next.
 */
function SortTh({
  sortKey,
  sort,
  onSort,
  label,
  title,
  className,
  children,
}: {
  sortKey: StandingsSortKey
  sort: StandingsSort
  onSort: (key: StandingsSortKey) => void
  label: string
  title?: string
  className?: string
  children: React.ReactNode
}) {
  const language = useOptionalLanguage().language
  const m = useMessages(standingsBoardMessages)
  const active = sort.key === sortKey
  const nextDir = active ? (sort.dir === 'asc' ? 'desc' : 'asc') : SORT_DEFAULT_DIR[sortKey]
  return (
    <th
      scope="col"
      className={className}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        className="af-stb-sortbtn"
        data-active={active || undefined}
        title={title ? coreUiCopy(title, language) : undefined}
        onClick={() => onSort(sortKey)}
        aria-label={m.sortLabel(label, coreUiCopy(label, language), nextDir)}
      >
        {children}
        <span className="af-stb-sortmark" aria-hidden>
          {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
    </th>
  )
}

function OfficialTable({
  board,
  groups,
  plain,
  odds,
  sort,
  onSort,
  more = false,
}: {
  board: StandingsBoard
  groups: Group[]
  plain: boolean
  odds: StandingsOdds | null
  sort: StandingsSort
  onSort: (key: StandingsSortKey) => void
  /**
   * 2026-11-14: the table drew about 20 columns by default. Without `more` it keeps the ones that answer
   * "where does everyone stand": #, Team, Status, W-L, GB, Playoff %, PF and Streak. `more` adds the rest.
   */
  more?: boolean
}) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const m = useMessages(standingsBoardMessages)
  const zoneOf = useZoneOf()
  /* An elimination league has no bye or playoff line to draw. */
  const noLines = useContext(EliminationContext) != null
  const explanation = standingsBoardCopy(board, language)
  const hasDiv = board.divisions.length > 0
  const hasProj = board.teams.some((t) => t.projected)
  const h2h = board.hasHeadToHead
  const hasNext = board.teams.some((t) => t.next)
  const hasPath = board.showPaths
  /* `split` is read defensively: a board cached before it existed has no key at all. */
  const hasSplit = h2h && board.medianGames && board.teams.some((t) => t.split)
  const field = Math.min(board.rules.playoffTeams, board.teams.length)
  const byes = Math.min(board.rules.byes, field)
  const seedOf = new Map(board.teams.map((t) => [t.rosterId, t.seed]))
  /*
   * ⚠ COUNT EXACTLY WHAT IS DRAWN — the division and line rows span `cols`, and a count that disagrees
   * with the header draws them short or long. Always: #, Team, Status, PF; with head-to-head W-L, GB and
   * Streak; with odds Playoff %. With `more`: Pct, PA, Diff and Last 5 (head-to-head), the median split,
   * Magic #, Schedule left (odds), Next, Div, the two projections, Move and AF.
   */
  const showSplit = more && hasSplit
  const showPath = more && hasPath
  const showNext = more && hasNext
  const showDiv = more && hasDiv
  const showProj = more && hasProj
  const cols =
    4 +
    (h2h ? 3 : 0) +
    (odds ? 1 : 0) +
    (more
      ? (h2h ? 4 : 0) + (showSplit ? 2 : 0) + (showPath ? 1 : 0) + (odds ? 1 : 0) + (showNext ? 1 : 0) + (showDiv ? 1 : 0) + (showProj ? 2 : 0) + 2
      : 0)
  const th = { sort, onSort }

  return (
    <div className="af-stb-scroll" role="region" aria-label={copy('League table')} tabIndex={0}>
      <table className="af-stb-table">
        <caption className="af-sr">
          {copy('Official standings:')} {explanation.order} {explanation.record}
        </caption>
        <thead>
          <tr>
            <SortTh {...th} sortKey="seed" label="Position" className="af-stb-sticky af-stb-sticky-rank">
              <abbr title={copy('Position')}>#</abbr>
            </SortTh>
            <th scope="col" className="af-stb-sticky af-stb-sticky-team">
              {copy('Team')}
            </th>
            <th scope="col">{copy('Status')}</th>
            {h2h ? (
              <>
                <th scope="col" className="af-stb-n">
                  <abbr title={copy('Wins-losses-ties')}>{m.winLossAbbrev}</abbr>
                </th>
                {showSplit ? (
                  <>
                    <th scope="col" className="af-stb-n">
                      <abbr title={copy('Head-to-head games only')}>H2H</abbr>
                    </th>
                    <th scope="col" className="af-stb-n">
                      <abbr title={copy('Median games only: a win for finishing in the top half of the week')}>{copy('Median')}</abbr>
                    </th>
                  </>
                ) : null}
                {more ? (
                  <SortTh {...th} sortKey="pct" label="Winning percentage" className="af-stb-n">
                    Pct
                  </SortTh>
                ) : null}
                <th scope="col" className="af-stb-n">
                  <abbr title={m.gamesBackTitle(field, ordinal(field))}>GB</abbr>
                </th>
              </>
            ) : null}
            {showPath ? (
              <th scope="col" className="af-stb-n">
                <abbr title={copy('C: more wins that guarantee a playoff spot. E: more losses that end the chase. Both hold whatever every other game does.')}>
                  {copy('Magic #')}
                </abbr>
              </th>
            ) : null}
            {odds ? (
              <SortTh
                {...th}
                sortKey="odds"
                label="Playoff odds"
                title="Chance of making the playoffs, from Season Outlook's simulation of the rest of the season"
                className="af-stb-n af-stb-sim"
              >
                Playoff %
              </SortTh>
            ) : null}
            <SortTh {...th} sortKey="pf" label="Points for" title="Points for" className="af-stb-n">
              PF
            </SortTh>
            {more && h2h ? (
              <SortTh {...th} sortKey="pa" label="Points against" title="Points against" className="af-stb-n">
                PA
              </SortTh>
            ) : null}
            {more && h2h ? (
              <th scope="col" className="af-stb-n">
                <abbr title={m.diffTitle}>{m.diffAbbrev}</abbr>
              </th>
            ) : null}
            {more ? (
              <th scope="col" className="af-stb-n">
                {copy('Move')}
              </th>
            ) : null}
            {/* AF Power beside the table's own order, so "where am I" and "how good am I" share a row. */}
            {more ? (
              <th scope="col" className="af-stb-n">
                <abbr title={m.powerColTitle}>{m.powerColAbbrev}</abbr>
              </th>
            ) : null}
            {h2h ? (
              <>
                {more ? <th scope="col">{copy('Last 5')}</th> : null}
                <SortTh {...th} sortKey="streak" label="Streak" title="The current run of identical results" className="af-stb-n">
                  {copy('Strk')}
                </SortTh>
              </>
            ) : null}
            {showNext ? <th scope="col">{copy('Next')}</th> : null}
            {more && odds ? (
              <SortTh
                {...th}
                sortKey="sos"
                label="Schedule left"
                title="Strength of the schedule still to play: 1st is the hardest in the league, judged by each opponent's average weekly score"
                className="af-stb-n"
              >
                {copy('SOS left')}
              </SortTh>
            ) : null}
            {showDiv ? (
              <th scope="col" className="af-stb-n">
                Div
              </th>
            ) : null}
            {showProj ? (
              <>
                <th scope="col" className="af-stb-n af-stb-proj">
                  <span className="af-stb-projtag">{copy('Model')}</span> {copy('Proj. W-L')}
                </th>
                <SortTh {...th} sortKey="proj" label="Projected position" className="af-stb-n af-stb-proj">
                  <span className="af-stb-projtag">{copy('Model')}</span> {copy('Proj. #')}
                </SortTh>
              </>
            ) : null}
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.key}>
            {g.title ? (
              <tr className="af-stb-grouprow">
                <th scope="colgroup" colSpan={cols}>
                  {g.title}
                </th>
              </tr>
            ) : null}
            {g.teams.map((t, i) => {
              const next = g.teams[i + 1]
              const line =
                !noLines && plain && next
                  ? t.seed === byes && byes > 0
                    ? 'bye'
                    : t.seed === field
                      ? 'playoff'
                      : null
                  : null
              return (
                <FragmentRows key={t.rosterId} line={line} cols={cols} board={board} byes={byes} field={field}>
                  <tr data-find-team={t.name} data-find-cut={line === 'playoff' || undefined} data-you={t.isYou ? 'true' : undefined} data-zone={zoneOf(t)}>
                    <td className="af-stb-sticky af-stb-sticky-rank af-num">{t.seed}</td>
                    <th scope="row" className="af-stb-sticky af-stb-sticky-team">
                      <TeamCell team={t} showTiebreak tiebreakText={t.tiebreak ? m.tiebreak(t.tiebreak, () => spanishTiebreak(board, t)) : null} />
                    </th>
                    <td>
                      <ZoneChip team={t} />
                    </td>
                    {h2h ? (
                      <>
                        <td className="af-stb-n af-num">{formatRecord(t.record)}</td>
                        {showSplit ? (
                          <>
                            <td className="af-stb-n af-num">{t.split ? formatRecord(t.split.headToHead) : '—'}</td>
                            <td className="af-stb-n af-num">{t.split ? formatRecord(t.split.median) : '—'}</td>
                          </>
                        ) : null}
                        {more ? <td className="af-stb-n af-num">{pct(t.winPct)}</td> : null}
                        <td className="af-stb-n af-num">{gamesBackText(t.gamesBack)}</td>
                      </>
                    ) : null}
                    {showPath ? (
                      <td className="af-stb-n">
                        <PathCell team={t} />
                      </td>
                    ) : null}
                    {odds ? (
                      <td className="af-stb-n af-stb-sim">
                        <OddsCell team={t} odds={odds} />
                      </td>
                    ) : null}
                    <td className="af-stb-n af-num">{pts(t.pointsFor)}</td>
                    {more && h2h ? <td className="af-stb-n af-num">{pts(t.pointsAgainst)}</td> : null}
                    {more && h2h ? (
                      <td className="af-stb-n af-num af-stb-diff" data-tone={diffTone(t)}>
                        {diffText(t)}
                      </td>
                    ) : null}
                    {more ? (
                      <td className="af-stb-n">
                        <Move value={t.seedMove} />
                      </td>
                    ) : null}
                    {more ? (
                      <td className="af-stb-n">
                        <span className="af-stb-afrank">
                          <span className="af-num">{t.powerRank}</span>
                          <Move value={t.powerMove} />
                        </span>
                      </td>
                    ) : null}
                    {h2h ? (
                      <>
                        {more ? (
                          <td>
                            <Form form={t.form} />
                          </td>
                        ) : null}
                        <td className="af-stb-n">
                          <StreakCell team={t} />
                        </td>
                      </>
                    ) : null}
                    {showNext ? (
                      <td>
                        <NextCell team={t} seedOf={seedOf} />
                      </td>
                    ) : null}
                    {more && odds ? (
                      <td className="af-stb-n">
                        <SosCell team={t} odds={odds} />
                      </td>
                    ) : null}
                    {showDiv ? <td className="af-stb-n af-num">{t.divisionRank ?? '—'}</td> : null}
                    {showProj ? (
                      <>
                        <td className="af-stb-n af-num af-stb-proj">{t.projected ? formatRecord(t.projected) : '—'}</td>
                        <td className="af-stb-n af-num af-stb-proj">{t.projected ? t.projected.seed : '—'}</td>
                      </>
                    ) : null}
                  </tr>
                </FragmentRows>
              )
            })}
          </tbody>
        ))}
      </table>
    </div>
  )
}

/** A row followed, when it is the last team above a line, by the line itself. */
function FragmentRows({
  children,
  line,
  cols,
  board,
  byes,
  field,
}: {
  children: React.ReactNode
  line: 'bye' | 'playoff' | null
  cols: number
  board: StandingsBoard
  byes: number
  field: number
}) {
  const language = useOptionalLanguage().language
  return (
    <>
      {children}
      {line ? (
        <tr className="af-stb-line" data-line={line}>
          <td colSpan={cols}>
            <span className="af-stb-linetext">{lineLabel(line, board, byes, field, language)}</span>
          </td>
        </tr>
      ) : null}
    </>
  )
}

/** The bye or playoff line's words — one source, so the table and the list cannot disagree. */
function lineLabel(line: 'bye' | 'playoff', board: StandingsBoard, byes: number, field: number, language: string): string {
  const m = messagesFor(standingsBoardMessages, language)
  return line === 'bye' ? m.byeLine(byes) : m.playoffLine(field, board.rules.playoffTeamsSource === 'assumed')
}

/** "92%" — a lineup's points as a share of the best it could have set. */
function EfficiencyCell({ team, efficiency }: { team: BoardTeam; efficiency: LineupEfficiency }) {
  const e = efficiency.byRoster[team.rosterId]
  if (!e) return <span className="af-stb-muted">—</span>
  const pct = Math.round(e.efficiency * 1000) / 10
  return (
    <span
      className="af-stb-eff af-num"
      data-tone={pct >= 92 ? 'good' : pct < 85 ? 'bad' : undefined}
      title={`${e.actual.toFixed(1)} of a possible ${e.best.toFixed(1)} over ${e.weeks} ${e.weeks === 1 ? 'week' : 'weeks'}`}
    >
      {pct.toFixed(1)}%
    </span>
  )
}

function PowerTable({
  board,
  groups,
  efficiency,
}: {
  board: StandingsBoard
  groups: Group[]
  efficiency: LineupEfficiency | null
}) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const explanation = standingsBoardCopy(board, language)
  const h2h = board.hasHeadToHead
  const cols = 9 + (h2h ? 3 : 0) + (efficiency ? 2 : 0)
  return (
    <div className="af-stb-scroll" role="region" aria-label={copy('AF Power rankings')} tabIndex={0}>
      <table className="af-stb-table" data-view="power">
        <caption className="af-sr">{copy('AF Power rankings.')} {explanation.power}</caption>
        <thead>
          <tr>
            <th scope="col" className="af-stb-sticky af-stb-sticky-rank">
              <abbr title={copy('AF Power rank')}>#</abbr>
            </th>
            <th scope="col" className="af-stb-sticky af-stb-sticky-team">
              {copy('Team')}
            </th>
            <th scope="col" className="af-stb-n">
              {copy('Score')}
            </th>
            <th scope="col" className="af-stb-n">
              {copy('Move')}
            </th>
            <th scope="col" className="af-stb-n">
              <abbr title={copy('Record against every team, every week')}>{copy('All-play')}</abbr>
            </th>
            {h2h ? (
              <>
                <th scope="col" className="af-stb-n">
                  <abbr title={copy('Head-to-head wins')}>{copy('Wins')}</abbr>
                </th>
                <th scope="col" className="af-stb-n">
                  <abbr title={copy('Wins the scoring earned, from all-play')}>xW</abbr>
                </th>
                <th scope="col" className="af-stb-n">
                  <abbr title={copy('Wins minus expected wins')}>{copy('Luck')}</abbr>
                </th>
              </>
            ) : null}
            <th scope="col" className="af-stb-n">
              <abbr title={copy('Points for')}>PF</abbr>
            </th>
            <th scope="col" className="af-stb-n">
              {copy('Per wk')}
            </th>
            {efficiency ? (
              <>
                <th scope="col" className="af-stb-n">
                  <abbr title={copy('Points scored as a share of the best lineup the team could have set from its own roster')}>{copy('Lineup %')}</abbr>
                </th>
                <th scope="col" className="af-stb-n">
                  <abbr title={copy('Points left on the bench per week — the best lineup minus the one that was set')}>{copy('Bench/wk')}</abbr>
                </th>
              </>
            ) : null}
            <th scope="col" className="af-stb-n">
              <abbr title={copy('Rank by points for')}>PF #</abbr>
            </th>
            <th scope="col" className="af-stb-n">
              <abbr title={copy('Position in the official table')}>{copy('Table #')}</abbr>
            </th>
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.key}>
            {g.title ? (
              <tr className="af-stb-grouprow">
                <th scope="colgroup" colSpan={cols}>
                  {g.title}
                </th>
              </tr>
            ) : null}
            {g.teams.map((t) => {
              const actual = t.headToHeadWins
              return (
                <tr key={t.rosterId} data-find-team={t.name} data-you={t.isYou ? 'true' : undefined}>
                  <td className="af-stb-sticky af-stb-sticky-rank af-num">{t.powerRank}</td>
                  <th scope="row" className="af-stb-sticky af-stb-sticky-team">
                    <TeamCell team={t} showTiebreak={false} />
                  </th>
                  <td className="af-stb-n af-num">{t.powerScore.toFixed(1)}</td>
                  <td className="af-stb-n">
                    <Move value={t.powerMove} />
                  </td>
                  <td className="af-stb-n af-num">{formatRecord(t.allPlay)}</td>
                  {h2h ? (
                    <>
                      <td className="af-stb-n af-num">{Number.isInteger(actual) ? actual : actual.toFixed(1)}</td>
                      <td className="af-stb-n af-num">{t.expectedWins.toFixed(1)}</td>
                      <td className="af-stb-n af-num" data-sign={t.luck > 0.05 ? 'pos' : t.luck < -0.05 ? 'neg' : undefined}>
                        {t.luck > 0 ? '+' : t.luck < 0 ? '−' : ''}
                        {Math.abs(t.luck).toFixed(1)}
                      </td>
                    </>
                  ) : null}
                  <td className="af-stb-n af-num">{pts(t.pointsFor)}</td>
                  <td className="af-stb-n af-num">{pts(t.average)}</td>
                  {efficiency ? (
                    <>
                      <td className="af-stb-n">
                        <EfficiencyCell team={t} efficiency={efficiency} />
                      </td>
                      <td className="af-stb-n af-num">
                        {efficiency.byRoster[t.rosterId] ? efficiency.byRoster[t.rosterId].benchPerWeek.toFixed(1) : '—'}
                      </td>
                    </>
                  ) : null}
                  <td className="af-stb-n af-num">{t.pfRank}</td>
                  <td className="af-stb-n af-num">{t.seed}</td>
                </tr>
              )
            })}
          </tbody>
        ))}
      </table>
    </div>
  )
}

function Cards({
  board,
  groups,
  view,
  odds,
  efficiency,
  plain,
}: {
  board: StandingsBoard
  groups: Group[]
  view: StandingsViewKey
  odds: StandingsOdds | null
  efficiency: LineupEfficiency | null
  /** Table order, unsorted and undivided — the only order in which the bye and playoff lines mean anything. */
  plain: boolean
}) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const m = useMessages(standingsBoardMessages)
  const zoneOf = useZoneOf()
  const noLines = useContext(EliminationContext) != null
  const field = Math.min(board.rules.playoffTeams, board.teams.length)
  const byes = Math.min(board.rules.byes, field)
  const h2h = board.hasHeadToHead
  const hasPath = board.showPaths
  const seedOf = new Map(board.teams.map((t) => [t.rosterId, t.seed]))
  return (
    <div className="af-stb-cardwrap">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title ?? copy(view === 'power' ? 'AF Power rankings' : 'League table')}>
          {g.title ? <h3 className="af-stb-grouptitle">{g.title}</h3> : null}
          <ol className="af-stb-cards">
            {g.teams.map((t, i) => {
              const rank = view === 'power' ? t.powerRank : t.seed
              const line = !noLines && plain && g.teams[i + 1] ? (t.seed === byes && byes > 0 ? 'bye' : t.seed === field ? 'playoff' : null) : null
              const headingId = `af-stb-card-${view}-${t.rosterId}`
              return (
                <Fragment key={t.rosterId}>
                <li>
                  <article className="af-stb-card" data-find-team={t.name} data-find-cut={line === 'playoff' || undefined} data-you={t.isYou ? 'true' : undefined} data-zone={zoneOf(t)} aria-labelledby={headingId}>
                    {/*
                      ⚠ ONE ROW PER TEAM UNTIL TAPPED. Every card used to open as a full stat sheet, ~800px
                      tall on a phone, so twelve teams were a 10,000px page and nobody could see the table.
                      The summary carries what a standings glance needs; everything else is one tap away and
                      stays in the DOM, so nothing below it was removed.
                      Your own card starts CLOSED too since 2026-11-24 (the simplify pass): the tiles above the
                      table already say your record, power and points, and the open sheet was ~400px on a phone.
                      It is still marked "You" and highlighted, so it is the obvious one to tap.
                    */}
                    <details className="af-stb-cardfold">
                    <summary className="af-stb-cardsum">
                    <header className="af-stb-cardhead">
                      <span className="af-stb-cardrank af-num" aria-hidden>
                        {rank}
                      </span>
                      {t.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="af-stb-cardav" src={t.avatarUrl} alt="" loading="lazy" />
                      ) : (
                        <span className="af-stb-cardav" aria-hidden>
                          {t.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="af-stb-cardid">
                        <span className="af-stb-cardline">
                          <h4 id={headingId}>
                            <span className="af-sr">
                              {copy(view === 'power' ? 'AF Power' : 'Position')} {rank}:{' '}
                            </span>
                            {t.name}
                          </h4>
                          {t.isYou ? <span className="af-stb-you">{copy('You')}</span> : null}
                        </span>
                        {/* Under the name, not beside it: on a phone the name is what gets squeezed. */}
                        {h2h && t.form.length > 0 ? <Form form={t.form} /> : null}
                      </span>
                    </header>
                    <span className="af-stb-cardglance">
                      <span className="af-stb-cardkey af-num">
                        {view === 'power' ? t.powerScore.toFixed(1) : h2h ? formatRecord(t.record) : pts(t.pointsFor)}
                      </span>
                      {view !== 'power' && odds?.byRoster[t.rosterId] ? (
                        <span className="af-stb-cardodds">
                          <OddsCell team={t} odds={odds} />
                        </span>
                      ) : null}
                    </span>
                    </summary>
                    <ZoneChip team={t} />
                    <dl className="af-stb-carddl">
                      {h2h ? (
                        <div>
                          <dt>{copy('Record')}</dt>
                          <dd className="af-num">
                            {formatRecord(t.record)} <span className="af-stb-muted">({pct(t.winPct)})</span>
                          </dd>
                        </div>
                      ) : null}
                      {h2h && t.split ? (
                        <div>
                          <dt>{copy('Head-to-head · median')}</dt>
                          <dd className="af-num">
                            {formatRecord(t.split.headToHead)} · {formatRecord(t.split.median)}
                          </dd>
                        </div>
                      ) : null}
                      {h2h && t.streak ? (
                        <div>
                          <dt>{copy('Streak')}</dt>
                          <dd>
                            <StreakCell team={t} />
                          </dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>{copy('Points for')}</dt>
                        <dd className="af-num">{pts(t.pointsFor)}</dd>
                      </div>
                      {h2h ? (
                        <div>
                          <dt>{copy('Points against')}</dt>
                          <dd className="af-num">{pts(t.pointsAgainst)}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>{copy('Since last week')}</dt>
                        <dd>
                          <Move value={view === 'power' ? t.powerMove : t.seedMove} />
                        </dd>
                      </div>
                      {view === 'power' ? (
                        <>
                          <div>
                            <dt>{copy('Power score')}</dt>
                            <dd className="af-num">{t.powerScore.toFixed(1)}</dd>
                          </div>
                          <div>
                            <dt>{copy('All-play')}</dt>
                            <dd className="af-num">{formatRecord(t.allPlay)}</dd>
                          </div>
                          {h2h ? (
                            <div>
                              <dt>{copy('Expected wins')}</dt>
                              <dd className="af-num">
                                {t.expectedWins.toFixed(1)}{' '}
                                <span className="af-stb-muted">
                                  ({copy('luck')} {t.luck > 0 ? '+' : t.luck < 0 ? '−' : ''}
                                  {Math.abs(t.luck).toFixed(1)})
                                </span>
                              </dd>
                            </div>
                          ) : null}
                          {efficiency?.byRoster[t.rosterId] ? (
                            <div>
                              <dt>{copy('Lineup efficiency')}</dt>
                              <dd>
                                <EfficiencyCell team={t} efficiency={efficiency} />{' '}
                                <span className="af-stb-muted">
                                  ({efficiency.byRoster[t.rosterId].benchPerWeek.toFixed(1)} left on the bench a week)
                                </span>
                              </dd>
                            </div>
                          ) : null}
                          <div>
                            <dt>{copy('Table position')}</dt>
                            <dd className="af-num">{t.seed}</dd>
                          </div>
                        </>
                      ) : (
                        <>
                          {h2h ? (
                            <div>
                              <dt>{copy('Games behind the line')}</dt>
                              <dd className="af-num">{gamesBackText(t.gamesBack)}</dd>
                            </div>
                          ) : null}
                          {hasPath ? (
                            <div>
                              <dt>{copy('Magic number')}</dt>
                              <dd>
                                <PathCell team={t} />
                              </dd>
                            </div>
                          ) : null}
                          {odds ? (
                            <div>
                              <dt>{copy('Playoff odds')}</dt>
                              <dd>
                                <OddsCell team={t} odds={odds} />
                              </dd>
                            </div>
                          ) : null}
                          {t.next ? (
                            <div>
                              <dt>{copy('Next')}</dt>
                              <dd>
                                <NextCell team={t} seedOf={seedOf} />
                              </dd>
                            </div>
                          ) : null}
                          {odds && odds.byRoster[t.rosterId]?.sosRank != null ? (
                            <div>
                              <dt>{copy('Schedule left')}</dt>
                              <dd>
                                <SosCell team={t} odds={odds} />{' '}
                                <span className="af-stb-muted">
                                  {m.hardestOf(odds.sosRanked)}
                                </span>
                              </dd>
                            </div>
                          ) : null}
                          <div>
                            <dt>{copy('AF Power')}</dt>
                            <dd className="af-num">{t.powerRank}</dd>
                          </div>
                        </>
                      )}
                      {t.division ? (
                        <div>
                          <dt>{t.division.name}</dt>
                          <dd className="af-num">{t.divisionRank != null ? ordinal(t.divisionRank) : '—'}</dd>
                        </div>
                      ) : null}
                    </dl>
                    {view === 'official' && t.tiebreak ? <p className="af-stb-cardnote">{m.tiebreak(t.tiebreak, () => spanishTiebreak(board, t))}</p> : null}
                    {view === 'official' && t.projected ? (
                      <p className="af-stb-cardproj">
                        <span className="af-stb-projtag">{copy('Model')}</span>{' '}
                        {m.projectedFinish(formatRecord(t.projected), t.projected.seed, ordinal(t.projected.seed))}
                      </p>
                    ) : null}
                    </details>
                  </article>
                </li>
                {line ? (
                  <li className="af-stb-cardsep" data-line={line} aria-hidden>
                    {lineLabel(line, board, byes, field, language)}
                  </li>
                ) : null}
                </Fragment>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}

/**
 * Every team's record against every other, in table order. Read across: a row's record against the
 * column team.
 *
 * ⚠ FROM `board.h2h`, THE SAME RESULTS THE TIEBREAK READS. A cell is head-to-head games only — median
 * games have no opponent — so a row here need not add up to the W-L column in a median league.
 */
function HeadToHeadGrid({ board }: { board: StandingsBoard }) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const m = useMessages(standingsBoardMessages)
  const teams = board.teams
  const met = teams.some((a) => teams.some((b) => (board.h2h[a.rosterId]?.[b.rosterId] ?? null) != null))
  if (!met) return null
  return (
    <section className="af-stb-section" aria-labelledby="af-stb-h2h-title">
      <h3 id="af-stb-h2h-title" className="af-label">
        {copy('Head to head')}
      </h3>
      <p className="af-stb-small">
        {m.h2hIntro(Boolean(board.medianGames))}
      </p>
      <div className="af-stb-scroll" role="region" aria-label={copy('Head-to-head records')} tabIndex={0}>
        <table className="af-stb-table af-stb-h2h">
          <thead>
            <tr>
              <th scope="col" className="af-stb-sticky af-stb-sticky-rank">
                <abbr title={copy('Position')}>#</abbr>
              </th>
              <th scope="col" className="af-stb-sticky af-stb-sticky-team">
                {copy('Team')}
              </th>
              {teams.map((c) => (
                <th key={c.rosterId} scope="col" className="af-stb-h2h-col" data-you={c.isYou ? 'true' : undefined}>
                  <abbr title={c.name}>#{c.seed}</abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {teams.map((r) => (
              <tr key={r.rosterId} data-you={r.isYou ? 'true' : undefined}>
                <td className="af-stb-sticky af-stb-sticky-rank af-num">{r.seed}</td>
                <th scope="row" className="af-stb-sticky af-stb-sticky-team">
                  <span className="af-stb-teamname">{r.name}</span>
                </th>
                {teams.map((c) => {
                  if (c.rosterId === r.rosterId) {
                    return (
                      <td key={c.rosterId} className="af-stb-h2h-cell" data-self="true">
                        <span aria-hidden>·</span>
                      </td>
                    )
                  }
                  const rec = board.h2h[r.rosterId]?.[c.rosterId] ?? null
                  const res = !rec ? undefined : rec.wins > rec.losses ? 'w' : rec.wins < rec.losses ? 'l' : 'even'
                  return (
                    <td key={c.rosterId} className="af-stb-h2h-cell af-num" data-res={res}>
                      {rec ? formatRecord(rec) : <span className="af-stb-muted">–</span>}
                      <span className="af-sr">
                        {rec ? m.h2hAgainst(c.name) : m.h2hNotPlayed(c.name)}
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/**
 * Your row, kept in reach: a bar that sits at the bottom of the screen while the table is on screen and
 * your own row is not, with a button that scrolls back to it.
 *
 * ⚠ A STICKY BAR, NOT A STICKY ROW. The table scrolls sideways inside its own container, which makes that
 * container the sticky ancestor of every cell — so a sticky `<tr>` would pin to the container, never to
 * the page. The bar is a sibling of the table instead, sticky against the page.
 *
 * Hidden until IntersectionObserver says otherwise, so a browser without it (and the server render)
 * simply shows the table as before.
 */
function PinnedYou({
  team,
  view,
  odds,
  containerRef,
}: {
  team: BoardTeam
  view: StandingsViewKey
  odds: StandingsOdds | null
  containerRef: React.RefObject<HTMLDivElement | null>
}) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const root = containerRef.current
    const row = root?.querySelector<HTMLElement>('table tr[data-you="true"]')
    if (!root || !row || typeof IntersectionObserver === 'undefined') return
    let rowVisible = true
    let tableVisible = false
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === row) rowVisible = e.isIntersecting
        else tableVisible = e.isIntersecting
      }
      setShow(!rowVisible && tableVisible)
    })
    io.observe(row)
    io.observe(root)
    return () => io.disconnect()
  }, [containerRef, team.rosterId, view])

  if (!show) return null
  const o = odds?.byRoster[team.rosterId]
  return (
    <div className="af-stb-pinned" role="status">
      <span className="af-stb-pinned-rank af-num">{view === 'power' ? team.powerRank : team.seed}</span>
      <span className="af-stb-pinned-name">{team.name}</span>
      <span className="af-stb-pinned-stats af-num">
        {formatRecord(team.record)} · {pts(team.pointsFor)} PF
        {view === 'official' && o ? ` · ${formatOdds(o.playoffPct, boardStatus(team))} playoffs` : ''}
      </span>
      <button
        type="button"
        onClick={() => containerRef.current?.querySelector('table tr[data-you="true"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
      >
        Show my row
      </button>
    </div>
  )
}

function spanishOrderReason(upper: BoardTeam, lower: BoardTeam, board: StandingsBoard): string {
  const platform = board.rules.platformLabel
  if (!board.hasHeadToHead) {
    return upper.pointsFor !== lower.pointsFor
      ? `${upper.name} anotó más puntos (${pts(upper.pointsFor)} frente a ${pts(lower.pointsFor)}); esta liga se ordena por puntos.`
      : `${upper.name} y ${lower.name} anotaron los mismos puntos; el orden entre ellos no está decidido.`
  }
  const pct = (team: BoardTeam) => {
    const games = team.record.wins + team.record.losses + team.record.ties
    return games ? (team.record.wins + team.record.ties / 2) / games : 0
  }
  if (pct(upper) !== pct(lower)) {
    return pct(upper) > pct(lower)
      ? `${upper.name} tiene mejor récord (${formatRecord(upper.record)} frente a ${formatRecord(lower.record)}); no hace falta desempate.`
      : `${platform} coloca a ${upper.name} delante pese a tener peor récord (${formatRecord(upper.record)} frente a ${formatRecord(lower.record)}).`
  }
  const level = `Empatados a ${formatRecord(upper.record)}`
  if (board.rules.tiebreakerSource === 'league' && !board.platformOrder) {
    return `${level}; ${leagueTiebreakReason(upper, lower, { h2h: board.h2h, hasHeadToHead: board.hasHeadToHead, tiebreakers: board.rules.tiebreakers, coinSeed: board.rules.coinSeed }, 'es')}`
  }
  if (upper.pointsFor > lower.pointsFor) {
    return `${level}; ${upper.name} va delante por puntos a favor (${pts(upper.pointsFor)} frente a ${pts(lower.pointsFor)}), ${board.rules.tiebreakerSource === 'platform' ? `según el desempate de ${platform}` : 'según el desempate supuesto para esta plataforma'}.`
  }
  if (upper.pointsFor === lower.pointsFor) {
    const headToHead = board.h2h[upper.rosterId]?.[lower.rosterId]
    if (headToHead && headToHead.wins > headToHead.losses) {
      return `${level} y empatados en puntos; ${upper.name} gana el enfrentamiento directo ${formatRecord(headToHead)}.`
    }
  }
  return board.platformOrder
    ? `${level}. ${platform} coloca a ${upper.name} delante mediante un desempate que no publica; ${lower.name} tiene más puntos a favor.`
    : `${level} y empatados en todos los desempates disponibles; el orden entre ellos no está decidido.`
}

function spanishTiebreak(board: StandingsBoard, team: BoardTeam): string | null {
  if (!team.tiebreak) return null
  const above = board.teams.find((other) => other.seed === team.seed - 1)
  return above ? spanishOrderReason(above, team, board) : null
}

function WhyAbove({ board, view }: { board: StandingsBoard; view: StandingsViewKey }) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const m = useMessages(standingsBoardMessages)
  const teams = board.teams
  const you = teams.find((t) => t.isYou) ?? null
  const defaults = (() => {
    const order = view === 'power' ? [...teams].sort((a, b) => a.powerRank - b.powerRank) : teams
    if (you) {
      const i = order.findIndex((t) => t.rosterId === you.rosterId)
      const other = order[i - 1] ?? order[i + 1]
      return [you.rosterId, other?.rosterId ?? you.rosterId]
    }
    return [order[0]?.rosterId ?? '', order[1]?.rosterId ?? '']
  })()
  const [a, setA] = useState(defaults[0])
  const [b, setB] = useState(defaults[1])
  if (teams.length < 2) return null
  const ta = teams.find((t) => t.rosterId === a)
  const tb = teams.find((t) => t.rosterId === b)
  let answer = copy('Pick two different teams.')
  if (ta && tb && ta.rosterId !== tb.rosterId) {
    if (view === 'power') {
      const [up, low] = ta.powerRank < tb.powerRank ? [ta, tb] : [tb, ta]
      answer = m.powerWhy({
        up: up.name,
        low: low.name,
        upScore: up.powerScore.toFixed(1),
        lowScore: low.powerScore.toFixed(1),
        upAllPlay: formatRecord(up.allPlay),
        lowAllPlay: formatRecord(low.allPlay),
        upPoints: pts(up.pointsFor),
        lowPoints: pts(low.pointsFor),
        scoresDiffer: up.powerScore !== low.powerScore,
        weighted: board.weeks.length >= 4,
      })
    } else {
      const [up, low] = ta.seed < tb.seed ? [ta, tb] : [tb, ta]
      const explanation = explainOrder(up, low, {
        h2h: board.h2h,
        hasHeadToHead: board.hasHeadToHead,
        tiebreakers: board.rules.tiebreakers,
        coinSeed: board.rules.coinSeed,
        tiebreakerSource: board.rules.tiebreakerSource,
        platformLabel: board.rules.platformLabel,
        platformOrder: board.platformOrder,
      })
      answer = m.officialWhy({
        up: up.name,
        low: low.name,
        upSeed: up.seed,
        lowSeed: low.seed,
        upOrd: ordinal(up.seed),
        lowOrd: ordinal(low.seed),
        reason: m.orderReason(explanation, () => spanishOrderReason(up, low, board)),
      })
    }
  }
  return (
    <section className="af-stb-why" aria-labelledby="af-stb-why-title">
      <h3 id="af-stb-why-title" className="af-label">
        {copy('Why is one team above another?')}
      </h3>
      <div className="af-stb-why-row">
        <label>
          <span className="af-sr">{copy('First team')}</span>
          <select value={a} onChange={(e) => setA(e.target.value)}>
            {teams.map((t) => (
              <option key={t.rosterId} value={t.rosterId}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <span aria-hidden>{copy('vs')}</span>
        <label>
          <span className="af-sr">{copy('Second team')}</span>
          <select value={b} onChange={(e) => setB(e.target.value)}>
            {teams.map((t) => (
              <option key={t.rosterId} value={t.rosterId}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="af-stb-why-answer" aria-live="polite">
        {answer}
      </p>
    </section>
  )
}

/**
 * The playoff picture (2026-11 redesign): the field if the season ended today, and the race for the
 * last spot. Everything is read off the table — seeds, records, games back, and Season Outlook's odds
 * when the page has them.
 *
 * ⚠ NO PAIRINGS. Whether the bracket reseeds, and who meets whom, is the league's setting, and /core does
 * not have it for an imported league. Drawing "3 v 6" would be a bracket we made up, so the field is shown
 * as byes and first-round teams, and the note says pairings are not drawn.
 */
function PlayoffPicture({
  board,
  odds,
  field,
  byes,
}: {
  board: StandingsBoard
  odds: StandingsOdds | null
  field: number
  byes: number
}) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const m = useMessages(standingsBoardMessages)
  const bySeed = [...board.teams].sort((a, b) => a.seed - b.seed)
  const inField = bySeed.slice(0, field)
  const byeTeams = inField.slice(0, byes)
  const roundOne = inField.slice(byes)
  const holding = bySeed[field - 1] ?? null
  /* The chasers: up to three teams below the line who have not been eliminated. */
  const chasing = bySeed.slice(field).filter((t) => t.zone !== 'eliminated').slice(0, 3)

  const seedCard = (t: BoardTeam) => (
    <li key={t.rosterId} className="af-stb-seedcard" data-you={t.isYou ? 'true' : undefined} data-bye={t.seed <= byes ? 'true' : undefined}>
      <span className="af-stb-seedno af-num" aria-label={m.seedLabel(t.seed)}>
        {t.seed}
      </span>
      <span className="af-stb-seedname">
        {t.name}
        {t.isYou ? <span className="af-stb-you">{copy('You')}</span> : null}
      </span>
      <span className="af-stb-seedrec af-num">{formatRecord(t.record)}</span>
      {t.clinched ? <ZoneChip team={t} /> : null}
    </li>
  )

  const raceRow = (t: BoardTeam, role: 'holding' | 'chasing') => {
    const o = odds?.byRoster[t.rosterId] ?? null
    const gb = t.gamesBack
    return (
      <li key={t.rosterId} className="af-stb-racerow" data-role={role} data-you={t.isYou ? 'true' : undefined}>
        <span className="af-stb-seedno af-num">{t.seed}</span>
        <span className="af-stb-racename">
          {t.name}
          {t.isYou ? <span className="af-stb-you">{copy('You')}</span> : null}
          <span className="af-stb-racemeta af-num">
            {formatRecord(t.record)}
            {role === 'chasing' && gb != null
              ? ` · ${gb === 0 ? m.raceLevel : m.raceGamesBack(gamesBackText(gb))}`
              : ''}
          </span>
        </span>
        {o ? (
          <span className="af-stb-raceodds" aria-label={m.raceOdds}>
            <OddsCell team={t} odds={odds!} />
          </span>
        ) : null}
      </li>
    )
  }

  return (
    <section className="af-stb-picture" aria-label={m.playoffPicture} data-testid="standings-playoff-picture">
      <div className="af-stb-field">
        {byeTeams.length > 0 ? (
          <div className="af-stb-fieldcol">
            <h3 className="af-label">{m.byeSeeds(byeTeams.length)}</h3>
            <ol className="af-stb-seedlist">
              {byeTeams.map(seedCard)}
            </ol>
          </div>
        ) : null}
        <div className="af-stb-fieldcol">
          <h3 className="af-label">{m.playingRoundOne}</h3>
          <ol className="af-stb-seedlist">
            {roundOne.map(seedCard)}
          </ol>
        </div>
      </div>
      <p className="af-stb-small">{m.pictureNote(board.rules.playoffTeamsSource === 'assumed')}</p>

      <div className="af-stb-race" data-testid="standings-race">
        <h3 className="af-label">{m.raceTitle}</h3>
        {holding && chasing.length > 0 ? (
          <>
            <p className="af-stb-racehead">{m.raceHolding}</p>
            <ul className="af-stb-racelist">
              {raceRow(holding, 'holding')}
            </ul>
            <p className="af-stb-racehead">{m.raceChasing}</p>
            <ul className="af-stb-racelist">
              {chasing.map((t) => raceRow(t, 'chasing'))}
            </ul>
          </>
        ) : (
          <p className="af-stb-small">{m.raceNone}</p>
        )}
      </div>
    </section>
  )
}

export function StandingsBoardView({
  board: finalBoard,
  initial,
  odds: finalOdds = null,
  live = null,
  efficiency = null,
  elimination = null,
}: {
  board: StandingsBoard
  initial: StandingsViewState
  /** Season Outlook's simulation for this league. Absent draws no odds or schedule columns. */
  odds?: StandingsOdds | null
  /**
   * The same league with the week in progress counted at its current scores. Present only while a week
   * is being played; it adds an "If scores held" switch and nothing else.
   */
  live?: StandingsBoard | null
  /** Lineup efficiency per team (Sleeper only). Absent draws no efficiency columns. */
  efficiency?: LineupEfficiency | null
  /** Set for an elimination league: Safe / On the bubble / Eliminated, no playoff zones or lines. */
  elimination?: EliminationZones | null
}) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => coreUiCopy(value, language)
  const m = useMessages(standingsBoardMessages)
  const guideCopy = useMessages(standingsGuideMessages)
  const [view, setView] = useState<StandingsViewKey>(initial.view)
  const [division, setDivision] = useState<string>(
    initial.division === 'all' || initial.division === 'group' || finalBoard.divisions.some((d) => d.key === initial.division)
      ? initial.division
      : 'all',
  )
  const [layout, setLayout] = useState<StandingsLayout>(initial.layout)
  const [sort, setSort] = useState<StandingsSort>(initial.sort ?? DEFAULT_STANDINGS_SORT)
  const [asIf, setAsIf] = useState(false)
  /* 2026-11-14: the table opens short; this shows every column. */
  const [moreCols, setMoreCols] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  /*
   * Schedule swap sits two taps deep ("How the table got here", then down the fold), so "More views"
   * carries a plain-worded way straight to it (2026-12-15). It opens the fold, closes the menu it was
   * in, brings the section to the top and puts focus on its team picker. Offered only when the section
   * will actually draw (`hasScheduleSwap`), so it never opens onto nothing.
   */
  const howRef = useRef<HTMLDetailsElement | null>(null)
  const viewsRef = useRef<HTMLDetailsElement | null>(null)
  const openScheduleSwap = () => {
    const how = howRef.current
    if (!how) return
    how.open = true
    if (viewsRef.current) viewsRef.current.open = false
    const section = how.querySelector<HTMLElement>('[data-testid="standings-schedule-swap"]')
    if (!section) return
    const calm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    section.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    section.querySelector<HTMLElement>('select')?.focus({ preventScroll: true })
  }

  /*
   * ⚠ THE LIVE BOARD DROPS THE ODDS. Season Outlook simulates from FINAL results, so its percentages
   * describe the table you get by switching back, not this one — printed side by side they would read
   * as a forecast of the hypothetical. The switch says so.
   */
  const board = asIf && live ? live : finalBoard
  // Same condition the fold uses to draw <ScheduleSwap>, plus the component's own "will it draw" check.
  const canSwap = board.hasHeadToHead && hasScheduleSwap(board)
  const odds = asIf && live ? null : finalOdds
  const explanation = standingsBoardCopy(board, language)

  /*
   * True while the layout is the phone default rather than a choice — so the URL does not record it,
   * and a link copied on a phone does not open a desktop in the list.
   */
  const autoLayout = useRef(false)

  /*
   * 2026-11-14: the layout follows the screen — the list on a phone, the table anywhere wider — and there is
   * no Table/Cards switch any more. A URL that names a layout still gets it.
   *
   * ⚠ ON A PHONE THE TABLE IS A 1,480px STRIP IN A 340px WINDOW — rank, team and status, and everything else
   * a sideways scroll away. The list fits.
   */
  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.has(STANDINGS_VIEW_PARAMS.layout)) return
      const mq = window.matchMedia?.(PHONE_QUERY)
      if (!mq) return
      const apply = () => {
        autoLayout.current = true
        setLayout(mq.matches ? 'cards' : 'table')
      }
      apply()
      mq.addEventListener?.('change', apply)
      return () => mq.removeEventListener?.('change', apply)
    } catch {
      /* no matchMedia: the table is the default */
    }
  }, [])

  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      for (const p of Object.values(STANDINGS_VIEW_PARAMS)) url.searchParams.delete(p)
      const urlLayout = autoLayout.current ? 'table' : layout
      for (const [k, v] of serializeStandingsView({ view, division, layout: urlLayout, sort })) url.searchParams.set(k, v)
      const next = `${url.pathname}${url.search}${url.hash}`
      if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(window.history.state, '', next)
      }
    } catch {
      /* a URL we cannot write is not worth breaking the board over */
    }
  }, [view, division, layout, sort])

  /* The same header flips direction; a new header starts at its natural first order. */
  function chooseSort(key: StandingsSortKey) {
    setSort((cur) =>
      cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: SORT_DEFAULT_DIR[key] },
    )
  }

  /*
   * A sort on a column that is not on screen falls back to the table's order: a URL saying `st_sort=odds`
   * on a league the simulation withheld must not order rows by a column nobody can see.
   */
  const sortable =
    (sort.key !== 'odds' && sort.key !== 'sos') || odds != null
      ? sort.key !== 'proj' || board.teams.some((t) => t.projected)
        ? sort
        : DEFAULT_STANDINGS_SORT
      : DEFAULT_STANDINGS_SORT
  const resorted = view !== 'power' && (sortable.key !== 'seed' || sortable.dir !== 'asc')

  const sorted = useMemo(
    () =>
      view === 'power'
        ? [...board.teams].sort((a, b) => a.powerRank - b.powerRank)
        : sortTeams(board.teams, sortable, odds),
    [board.teams, view, sortable, odds],
  )
  const groups = groupTeams(sorted, board, division)
  /* The bye and playoff lines only mean something between rows in table order. */
  const plain = view !== 'power' && !resorted && groups.length === 1 && groups[0].key === 'all'
  const focusIds =
    division !== 'all' && division !== 'group' ? new Set(board.teams.filter((t) => t.division?.key === division).map((t) => t.rosterId)) : null
  const field = Math.min(board.rules.playoffTeams, board.teams.length)
  const byes = Math.min(board.rules.byes, field)
  const you = board.teams.find((t) => t.isYou) ?? null
  /*
   * The playoff picture needs a playoff line to draw: head-to-head results, no elimination format, and
   * at least one team on each side of the line. Anywhere else the option is not offered, and a URL asking
   * for it falls back to the table.
   */
  const canPicture = board.hasHeadToHead && !elimination && field >= 2 && board.teams.length > field
  const picture = view === 'playoffs' && canPicture
  const SORT_LABEL: Record<StandingsSortKey, string> = {
    seed: 'position',
    pct: 'winning percentage',
    pf: 'points for',
    pa: 'points against',
    streak: 'streak',
    odds: 'playoff odds',
    sos: 'schedule left',
    proj: 'projected position',
  }

  return (
    <EliminationContext.Provider value={elimination}>
    <div className="af-stb" data-find-scope="" ref={containerRef}>
      {/*
        2026-11-14: six controls sat above the table (League table, AF Power, Playoff picture, Final results,
        If scores held, Table/Cards). The league table is the default and needs no button; the other two
        views fold under "More views"; the live switch is one toggle; the layout follows the screen.
      */}
      <div className="af-stb-controls" role="group" aria-label={copy('Standings view')}>
        {view !== 'official' && !(view === 'playoffs' && !canPicture) ? (
          <button type="button" className="af-stg-btn" data-testid="standings-back-to-table" onClick={() => setView('official')}>
            {guideCopy.backToTable}
          </button>
        ) : null}
        {live ? (
          <button
            type="button"
            className="af-stg-btn"
            aria-pressed={asIf}
            data-testid="standings-if-scores-held"
            onClick={() => setAsIf((v) => !v)}
          >
            {guideCopy.ifScoresHeld}
          </button>
        ) : null}
        {view === 'official' && layout === 'table' && !picture ? (
          <button
            type="button"
            className="af-stg-btn"
            aria-pressed={moreCols}
            data-testid="standings-more-columns"
            onClick={() => setMoreCols((v) => !v)}
          >
            {moreCols ? guideCopy.fewerColumns : guideCopy.moreColumns}
          </button>
        ) : null}
        <details className="af-stg-views" data-testid="standings-more-views" ref={viewsRef}>
          <summary>{guideCopy.moreViews}</summary>
          <div className="af-stb-seg" role="radiogroup" aria-label={copy('Which table')}>
            <button type="button" role="radio" aria-checked={view === 'official' || (view === 'playoffs' && !canPicture)} onClick={() => setView('official')}>
              {copy('League table')}
            </button>
            <button type="button" role="radio" aria-checked={view === 'power'} onClick={() => setView('power')}>
              {copy('AF Power')}
            </button>
            {canPicture ? (
              <button type="button" role="radio" aria-checked={view === 'playoffs'} onClick={() => setView('playoffs')}>
                {m.playoffPicture}
              </button>
            ) : null}
          </div>
          {canSwap ? (
            <button type="button" className="af-stg-btn af-stg-jump" data-testid="standings-open-schedule-swap" onClick={openScheduleSwap}>
              {guideCopy.openSwap}
            </button>
          ) : null}
        </details>
        {board.divisions.length > 0 ? (
          <label className="af-stb-select">
            <span>{copy('Divisions')}</span>
            <select value={division} onChange={(e) => setDivision(e.target.value)}>
              <option value="all">{copy('Whole league')}</option>
              <option value="group">{copy('Grouped by division')}</option>
              {board.divisions.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.name} {copy('only')}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="af-stb-kind" data-view={view}>
        {view !== 'power' ? (
          <p>
            <strong>{board.rules.platformLabel === 'the platform' ? copy('The league table.') : m.platformTable(board.rules.platformLabel)}</strong>{' '}
            {board.hasHeadToHead ? copy('Record decides the order; this is what seeds the playoffs.') : explanation.record}{' '}
            <TopicTip topic="standingsColumns" />
          </p>
        ) : (
          <p>
            <strong>{copy('AllFantasy analysis — not the league table.')}</strong> {explanation.power}{' '}
            <TopicTip topic="allPlayLuck" />
          </p>
        )}
      </div>

      {asIf && live ? (
        <p className="af-stb-asif" role="note">
          <strong>If the scores on the board held.</strong> Week {finalBoard.pendingWeeks.join(', ')} is counted as it stands right now —
          not results, and {finalBoard.rules.platformLabel} has not made it final. Movement is against last week’s final table. Playoff odds
          are left out here because they are simulated from final results.
        </p>
      ) : finalBoard.pendingWeeks.length > 0 ? (
        <p className="af-stb-pending" role="note" data-testid="standings-pending">
          {guideCopy.pendingShort(finalBoard.pendingWeeks.join(', '), finalBoard.throughWeek)}
          {live ? ` ${guideCopy.pendingLiveHint}` : ''}
        </p>
      ) : null}

      {view !== 'power' && elimination ? (
        <ul className="af-stb-legend" aria-label={copy('Status key')}>
          <li data-zone="playoff">
            <span aria-hidden>●</span> {copy('Safe — not in the bottom three this week')}
          </li>
          <li data-zone="bubble">
            <span aria-hidden>◐</span> {copy('On the bubble — the bottom three this week')}
          </li>
          <li data-zone="eliminated">
            <span aria-hidden>✕</span> {copy('Eliminated — already chopped')}
          </li>
        </ul>
      ) : view !== 'power' ? (
        /*
         * 2026-11-14: one line of marks. The full wording of each status ("within a win of the line", "no
         * result can knock them out") is in each row's status chip and in "How this table works".
         */
        <ul className="af-stb-legend af-stg-legend" aria-label={copy('Status key')} data-testid="standings-key">
          {byes > 0 ? (
            <li data-zone="bye">
              <span aria-hidden>★</span> {guideCopy.keyBye(byes)}
            </li>
          ) : null}
          <li data-zone="playoff">
            <span aria-hidden>●</span> {guideCopy.keyPlayoffs(field)}
          </li>
          <li data-zone="bubble">
            <span aria-hidden>◐</span> {guideCopy.keyBubble}
          </li>
          <li data-zone="eliminated">
            <span aria-hidden>✕</span> {guideCopy.keyOut}
          </li>
          <li data-zone="clinched">
            <span aria-hidden>✓</span> {guideCopy.keyClinched}
          </li>
        </ul>
      ) : null}

      {resorted && !picture ? (
        <p className="af-stb-sorted" role="status">
          Sorted by {SORT_LABEL[sortable.key]}
          {sortable.key === 'seed' ? ', last first' : ''}. The playoff line shows only in table order.{' '}
          <button type="button" onClick={() => setSort(DEFAULT_STANDINGS_SORT)}>
            Back to table order
          </button>
        </p>
      ) : null}

      {!picture && groups.some(g => g.teams.length) && (
        <LeagueFinder mode="teams" key={[view, division, layout, sortable.key, sortable.dir].join('/')}
          mine={groups.some(g => g.teams.some(t => t.isYou))}
          line={plain && !elimination && field > 0 && field < board.teams.length && field !== byes} />
      )}
      {picture ? (
        <PlayoffPicture board={board} odds={odds} field={field} byes={byes} />
      ) : layout === 'cards' ? (
        <Cards board={board} groups={groups} view={view === 'power' ? 'power' : 'official'} odds={odds} efficiency={efficiency} plain={plain} />
      ) : view !== 'power' ? (
        <>
          {moreCols ? (
            <p className="af-stb-cue">{copy('Scroll sideways for every column — rank and team stay in place. Tap a column heading to sort.')}</p>
          ) : null}
          <OfficialTable board={board} groups={groups} plain={plain} odds={odds} sort={sortable} onSort={chooseSort} more={moreCols} />
        </>
      ) : (
        <>
          <p className="af-stb-cue">{copy('Scroll sideways for every column — rank and team stay in place.')}</p>
          <PowerTable board={board} groups={groups} efficiency={efficiency} />
        </>
      )}

      {layout === 'table' && you && !picture ? (
        <PinnedYou team={you} view={view === 'power' ? 'power' : 'official'} odds={odds} containerRef={containerRef} />
      ) : null}

      {/*
        The method, one tap away rather than five paragraphs under the table. Nothing is cut: every
        sentence that was here still is, and stays in the DOM for search and screen readers.
      */}
      <details className="af-stb-notes af-stb-how">
        <summary>{m.howTitle}</summary>
        {view !== 'power' ? (
          <>
            <p>{explanation.record}</p>
            <p>{explanation.order}</p>
            <p>
              {m.howPlayoffs({ fromLeague: board.rules.playoffTeamsSource === 'league', field, byes })}
            </p>
            {board.showPaths ? (
              <p>
                {m.magicLead}<strong>C</strong>{m.magicMid}<strong>E</strong>{m.magicTail}
              </p>
            ) : null}
            {odds ? (
              <p>
                {m.oddsLead}{' '}
                <Link href={odds.href}>{m.oddsLink}</Link>
                {m.oddsTail(odds.iterations.toLocaleString(m.numberLocale))}
              </p>
            ) : null}
            <p className="af-stb-projnote">
              <span className="af-stb-projtag">{copy('Model')}</span> {explanation.projection}
            </p>
          </>
        ) : (
          <>
            <p>
              {m.luckNote(Boolean(board.medianGames))}
            </p>
            {efficiency ? <p>{efficiency.basis}</p> : null}
          </>
        )}
      </details>

      {/*
        Folded (2026-11-13 standings guide): the tiebreak picker, the head-to-head grid, the schedule swap and both charts
        explain how the table got here. The table itself is the answer; these are one tap away.
      */}
      <details className="af-stg-deeper" data-testid="standings-how-table" ref={howRef}>
        <summary>{guideCopy.deeperBoard}</summary>
      {board.hasHeadToHead && board.teams.length > 1 ? <WhyAbove board={board} view={view} /> : null}

      {board.hasHeadToHead && board.teams.length > 2 ? <HeadToHeadGrid board={board} /> : null}

      {board.hasHeadToHead && board.teams.length > 2 ? <ScheduleSwap board={board} /> : null}

      <section className="af-stb-section" aria-labelledby="af-stb-history-title">
        <h3 id="af-stb-history-title" className="af-label">
          {copy(view === 'power' ? 'AF Power by week' : 'Standings by week')}
        </h3>
        <StandingsHistoryChart board={board} metric={view === 'power' ? 'powerRank' : 'seed'} focusIds={focusIds} />
        <p className="af-stb-small">{explanation.history}</p>
      </section>

      <section className="af-stb-section" aria-labelledby="af-stb-points-title">
        <h3 id="af-stb-points-title" className="af-label">
          {copy('The points picture')}
        </h3>
        <StandingsPointsChart board={board} teams={board.teams} />
      </section>
      </details>

      {/*
        Side games (2026-12-15): scored from the weekly points, folded so the table stays the answer.
        Not in an elimination league (guillotine, survivor): "last team standing" beside the league's
        own elimination table would be a second, different answer to who is out.
      */}
      {board.sideGames && !elimination ? (
        <details className="af-stg-deeper" data-testid="standings-side-games-fold">
          <summary>{m.sideSummary}</summary>
          <SideGames board={board} />
        </details>
      ) : null}
    </div>
    </EliminationContext.Provider>
  )
}
