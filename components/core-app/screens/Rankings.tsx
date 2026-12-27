import { LeagueProgress } from '@/components/core-app/LeagueProgress'
import { TopicTip } from '@/components/core-app/TopicTip'
import Link from 'next/link'
import { getLevelIcon } from '@/lib/rank/levels'
import {
  SCORE_WEIGHTS,
  filterParams,
  type ManagerScore,
  type SortKey,
} from '@/lib/core-app/rankingsEngine'
import type {
  BoardTableRow,
  GlobalView,
  LadderTier,
  LeagueView,
  Movement,
  PortfolioView,
  RankingsData,
  XpRow,
} from '@/lib/core-app/rankings'
import type { ClassView } from '@/lib/class-rating/classView'
import { LOG_WEEKS_SHOWN, groupClassWeeks, weekRecord } from '@/lib/class-rating/weekLog'
import { GLICKO } from '@/lib/class-rating/engine'
import '@/components/core-app/af-rankings-screen.css'
import { WorkbookBarChart } from '@/components/core-app/charts/WorkbookChart'
import { PhoneSort, RankTable, type RankColumn, type RankRow } from '@/components/core-app/rankings/RankTable'
import { PhoneFold } from '@/components/core-app/rankings/PhoneFold'
import { TrendLine } from '@/components/core-app/rankings/TrendLine'
import { RankingsFilterBar } from '@/components/core-app/rankings/RankingsFilterBar'
import { RankingsBoardHead, RankingsHero } from '@/components/core-app/rankings/RankingsHero'
import { RankingsBoardFoot, RankingsYouRow } from '@/components/core-app/rankings/RankingsGuide'
import { rankingsHeadline } from '@/lib/core-app/rankingsGuide'
import { ShareMomentButton } from '@/components/core-app/screens/ShareMomentButton'
import PowerRankingsPanel from '@/components/core-app/rankings/power/PowerRankingsPanel'
import AfRankingsPage from '@/components/rankings/AfRankingsClient'
import { defineMessages, messagesFor, translateKnown } from '@/lib/i18n/messages'
import { getIntlLocale } from '@/lib/i18n/constants'
import { rankingsScreenMessages } from '@/lib/core-app/messages/rankingsScreen'
import { rankShareCardMessages } from '@/lib/core-app/messages/rankShareCard'
import { rankTableMessages } from '@/lib/core-app/messages/rankTable'
import { scoreParts } from '@/lib/core-app/rankingsScoreText'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { RankingsMoreNote } from '@/components/core-app/rankings/RankingsMoreNote'

/**
 * Rankings — handoff 14a, rebuilt around three separate scopes.
 *
 * ⚠ COMMUNITY, PORTFOLIO AND LEAGUE ARE TABS, NOT SECTIONS OF ONE PAGE. The
 * previous screen stacked a portfolio count card over a community leaderboard
 * beside your personal XP, so "#1" could be read as any of the three. Each scope
 * now has its own heading, its own explanation and its own freshness line.
 *
 * ⚠ EVERY RANK CAN BE EXPLAINED. A community row links to `?explain=` — the
 * same page with that manager's components, the measurement behind each, and
 * the weight it carried. Nothing on the board is a number without a reason.
 *
 * ⚠ THE POPULATION IS STATED, NOT IMPLIED. Seven managers were ranked on
 * production when this was written. A board that says "#1" without "of 7" lets
 * a seven-person list pass as a global standing.
 *
 * Server-rendered throughout. The table is the only client component, and only
 * because windowing a long list needs to know the scroll position.
 */

const ET: Intl.DateTimeFormatOptions = { timeZone: 'America/New_York' }

type ScreenCopy = typeof rankingsScreenMessages.en

/**
 * Everything a view needs to speak to one reader: the screen's sentences, and dates and counts written
 * the way their language writes them. Built once per render and handed down as `w`.
 */
type Words = ScreenCopy & {
  language: string
  num: (n: number) => string
  date: (iso: string | null) => string
  /**
   * A `YYYY-MM-DD` calendar key (a snapshot date), formatted as that same day.
   * ⚠ NOT `date`: `new Date('2026-09-09')` is UTC midnight, which is still
   * Sep 8 in New York — formatting it in Eastern time printed the day before.
   */
  day: (key: string | null) => string
  stamp: (iso: string | null) => string
}

function wordsFor(language: string): Words {
  const m = messagesFor(rankingsScreenMessages, language)
  const locale = getIntlLocale(language)
  return {
    ...m,
    language,
    num: (n) => n.toLocaleString(locale),
    date: (iso) =>
      iso ? new Date(iso).toLocaleDateString(locale, { ...ET, month: 'short', day: 'numeric', year: 'numeric' }) : m.never,
    day: (key) =>
      key
        ? new Date(`${key}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
        : m.never,
    stamp: (iso) =>
      iso
        ? `${new Date(iso).toLocaleString(locale, { ...ET, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`
        : m.unknown,
  }
}

function qs(pairs: Array<[string, string | null | undefined]>): string {
  const p = new URLSearchParams()
  for (const [k, v] of pairs) if (v != null && v !== '') p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

function moveText(n: number | null, w: ScreenCopy): { text: string; tone?: 'good' | 'bad' | 'muted'; label: string } {
  if (n == null) return { text: '—', tone: 'muted', label: w.notTracked }
  if (n === 0) return { text: '=', tone: 'muted', label: w.noChange }
  return n > 0 ? { text: `▲${n}`, tone: 'good', label: w.up(n) } : { text: `▼${-n}`, tone: 'bad', label: w.down(-n) }
}

/** `/chimmy/chat` types `prompt` into the composer and never sends it. */
function chimmyHref(prompt: string, sport?: string | null): string {
  const p = new URLSearchParams({ prompt })
  if (sport) p.set('sport', sport)
  return `/chimmy/chat?${p.toString()}`
}

/**
 * Phone only (CSS): your place, pinned to the bottom of the screen while you scroll
 * someone else's part of the board. Wider screens have the "you" strip in view already.
 */
function YouBar({ href, label, value, action }: { href: string; label: string; value: string; action: string }) {
  return (
    <div className="af-rk-youbar">
      <span className="af-rk-youbar-label">{label}</span>
      <b className="af-rk-youbar-value">{value}</b>
      <Link className="af-rk-btn" href={href} scroll={false}>
        {action}
      </Link>
    </div>
  )
}

/* ────────────────────────────── scope tabs ──────────────────────────────── */

const rankingMessages = defineMessages({
  en: {
    scope: 'Ranking scope',
    standings: 'Standings & power',
    power: 'Luck, odds & win window',
    score: 'Score, XP & trends',
    legacy: 'Career & legacy import',
    how: 'How ranking works',
    shareCard: 'Share rank card',
    shareTitle: 'My AllFantasy rank',
    leagueView: 'League view',
    portfolioView: 'Portfolio view',
    globalLabel: 'Community',
    globalHint: 'Every ranked AllFantasy manager',
    portfolioLabel: 'My portfolio',
    portfolioHint: 'You, across all your imports',
    leagueLabel: 'One league',
    leagueHint: 'A single league’s standings',
    classLabel: 'Class',
    classHint: 'Your weight class, rated every week',
  },
  es: {
    scope: 'Vistas de clasificación',
    standings: 'Clasificación y poder',
    power: 'Suerte, probabilidades y ventana',
    score: 'Puntuación, XP y tendencias',
    legacy: 'Trayectoria e importación',
    how: 'Cómo se calcula',
    shareCard: 'Compartir mi puesto',
    shareTitle: 'Mi puesto en AllFantasy',
    leagueView: 'Vista de liga',
    portfolioView: 'Vista de trayectoria',
    globalLabel: 'Comunidad',
    globalHint: 'Todos los mánagers clasificados de AllFantasy',
    portfolioLabel: 'Mi trayectoria',
    portfolioHint: 'Tú, en todo lo que has importado',
    leagueLabel: 'Una liga',
    leagueHint: 'La clasificación de una sola liga',
    classLabel: 'Clase',
    classHint: 'Tu categoría de peso, calificada cada semana',
  },
})

type RankingCopy = typeof rankingMessages.en

const SCOPES = ['global', 'portfolio', 'league', 'class'] as const

function ScopeTabs({ data, leagueId, copy }: { data: RankingsData; leagueId: string | null; copy: RankingCopy }) {
  const keep = filterParams(data.filters)
  return (
    <nav className="af-rk-scopes" aria-label={copy.scope}>
      {SCOPES.map((scope) => {
        const href = `/core/rankings${qs([
          ['scope', scope === 'global' ? null : scope],
          ['league', scope === 'league' ? leagueId : null],
          ...(scope === 'league' || scope === 'class' ? [] : keep),
        ])}`
        const current = data.scope === scope
        return (
          <Link key={scope} href={href} className="af-rk-scope-tab" aria-current={current ? 'page' : undefined}>
            <b>{copy[`${scope}Label`]}</b>
            <small>{copy[`${scope}Hint`]}</small>
          </Link>
        )
      })}
    </nav>
  )
}

/* ─────────────────────────── shared score pieces ────────────────────────── */

function MovementChips({ m, tracked, w }: { m: Movement; tracked: boolean; w: Words }) {
  const items: Array<[string, number | null]> = [
    [w.window_sevenDay, m.sevenDay],
    [w.window_week, m.week],
    [w.window_season, m.season],
  ]
  return (
    <ul className="af-rk-moves" aria-label={w.movesAria}>
      {items.map(([label, n]) => {
        const t = moveText(n, w)
        return (
          <li key={label} className={t.tone ? `af-rk-tone-${t.tone}` : undefined}>
            <span>{label}</span>
            <b aria-label={`${label}: ${t.label}`}>{t.text}</b>
          </li>
        )
      })}
      {!tracked ? <li className="af-rk-moves-note">{w.movesNote}</li> : null}
    </ul>
  )
}

function ComponentBars({ score, w }: { score: ManagerScore; w: Words }) {
  return (
    <table className="af-rk-components">
      <caption className="af-rk-sr">{w.partsCaption}</caption>
      <thead>
        <tr>
          <th scope="col">{w.colComponent}</th>
          <th scope="col">{w.colMeasured}</th>
          <th scope="col" className="af-rk-right">
            {w.colWeight}
          </th>
          <th scope="col" className="af-rk-right">
            {w.colPoints}
          </th>
        </tr>
      </thead>
      <tbody>
        {scoreParts(score, w.language).map((c) => (
          <tr key={c.key} className={c.available ? undefined : 'af-rk-muted-row'}>
            <th scope="row">
              {c.label}
              <span className="af-rk-cellsub">{c.basis}</span>
            </th>
            <td>
              {c.value}
              <div className="af-rk-xpbar" aria-hidden="true">
                <i style={{ width: `${Math.round((c.credit ?? 0) * 100)}%` }} />
              </div>
              <span className="af-rk-cellsub">{c.explain}</span>
            </td>
            <td className="af-rk-right">
              {c.available ? `${Math.round(c.appliedWeight * 100)}%` : w.notMeasured}
              {c.available && Math.abs(c.appliedWeight - c.weight) > 0.001 ? (
                <span className="af-rk-cellsub">{w.nominal(Math.round(c.weight * 100))}</span>
              ) : null}
            </td>
            <td className="af-rk-right af-rk-mono">{c.available ? c.points.toFixed(1) : '—'}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={3}>
            {w.managerScore}
          </th>
          <td className="af-rk-right af-rk-mono">{score.score == null ? '—' : score.score.toFixed(1)}</td>
        </tr>
      </tfoot>
    </table>
  )
}

function ConfidenceTag({ c, w }: { c: ManagerScore['confidence']; w: Words }) {
  return (
    <>
      <span className={`af-rk-chip ${c === 'high' ? 'af-rk-chip--good' : c === 'low' ? 'af-rk-chip--warn' : ''}`}>{w.confidenceTag(c)}</span>
      <TopicTip topic="scoreConfidence" />
    </>
  )
}

/* ─────────────────────────────── community ──────────────────────────────── */

const SORTABLE: Array<{ key: SortKey; col: string }> = [
  { key: 'rank', col: 'rank' },
  { key: 'manager', col: 'manager' },
  { key: 'winRate', col: 'winRate' },
  { key: 'titles', col: 'titles' },
  { key: 'playoffs', col: 'playoffs' },
  { key: 'scoring', col: 'scoring' },
  { key: 'sample', col: 'sample' },
  { key: 'move', col: 'move' },
]

function boardColumns(g: GlobalView, data: RankingsData, w: Words): RankColumn[] {
  const base: Array<[string, string]> = [
    ...(data.baseQuery ? [...new URLSearchParams(data.baseQuery.slice(1)).entries()] : []),
  ]
  const sortHref = (key: SortKey) => {
    const nextDir = g.sort === key ? (g.dir === 'asc' ? 'desc' : 'asc') : key === 'rank' || key === 'manager' ? 'asc' : 'desc'
    return `/core/rankings${qs([...base, ['sort', key === 'rank' ? null : key], ['dir', key === 'rank' && nextDir === 'asc' ? null : nextDir]])}`
  }
  const state = (key: SortKey): RankColumn['sort'] =>
    g.sort === key ? (g.dir === 'asc' ? 'ascending' : 'descending') : 'none'
  const sortable = (key: SortKey) => (SORTABLE.some((s) => s.key === key) ? { sortHref: sortHref(key), sort: state(key) } : {})
  return [
    { key: 'rank', label: '#', srLabel: w.colRank, align: 'right', ...sortable('rank') },
    { key: 'manager', label: w.colManager, ...sortable('manager') },
    { key: 'metric', label: g.board === 'overall' ? w.colScore : g.label, srLabel: g.metricLabel, align: 'right' },
    { key: 'winRate', label: w.colWinRate, srLabel: w.colWinRateFull, align: 'right', hideOnPhone: true, ...sortable('winRate') },
    { key: 'titles', label: w.colTitles, srLabel: w.colTitlesFull, align: 'right', hideOnPhone: true, ...sortable('titles') },
    { key: 'playoffs', label: w.colPlayoffs, srLabel: w.colPlayoffsFull, align: 'right', hideOnPhone: true, ...sortable('playoffs') },
    { key: 'scoring', label: w.colScoring, srLabel: w.colScoringFull, align: 'right', hideOnPhone: true, ...sortable('scoring') },
    { key: 'sample', label: w.colSample, srLabel: w.colSampleFull, align: 'right', hideOnPhone: true, ...sortable('sample') },
    { key: 'move', label: w.colMove, srLabel: w.colMoveFull, align: 'center', ...sortable('move') },
    { key: 'why', label: w.why, srLabel: w.colWhyFull, align: 'center' },
  ]
}

/** Two characters for the row's avatar chip: the handle's first two letters or digits ("gridironghost" → "GR"). */
export function handleInitials(handle: string): string {
  const letters = handle.replace(/[^\p{L}\p{N}]/gu, '')
  return (letters.slice(0, 2) || '?').toUpperCase()
}

function boardRows(rows: BoardTableRow[], w: Words): RankRow[] {
  return rows.map((r) => {
    const m = moveText(r.movement, w)
    return {
      id: r.userId,
      highlight: r.isYou,
      cells: [
        { text: String(r.rank), tone: r.isYou ? 'accent' : undefined },
        {
          text: `@${r.handle}${r.isYou ? w.you : ''}`,
          initials: handleInitials(r.handle),
          href: r.compareHref ?? undefined,
          title: r.compareHref ? w.compareTitle(r.handle) : undefined,
          sub: w.rowSub(r.level, r.confidence, r.updated ? w.date(r.updated) : null),
        },
        { text: r.metric, tone: r.isYou ? 'accent' : undefined },
        { text: r.winRate },
        { text: r.titles },
        { text: r.playoffs },
        { text: r.scoring },
        { text: r.sample },
        { text: m.text, tone: m.tone, title: m.label },
        { text: w.why, href: r.explainHref, title: w.explainTitle(r.rank, r.handle), button: true },
      ],
    }
  })
}

function ExplainPanel({ g, data, w }: { g: GlobalView; data: RankingsData; w: Words }) {
  const ex = g.explain
  if (!ex) return null
  const s = ex.score
  const close = `/core/rankings${data.baseQuery}`
  const narrowed = data.filtersLabel !== messagesFor(rankShareCardMessages, w.language).allLeagues
  return (
    <section className="af-rk-card af-rk-explain" id="rk-explain" aria-labelledby="rk-explain-h">
      <div className="af-rk-explain-head">
        <h2 id="rk-explain-h" className="af-rk-q">
          {w.explainHead(ex.handle, ex.rank, g.label)}
        </h2>
        <ConfidenceTag c={s.confidence} w={w} />
        <Link className="af-rk-btn" href={close} scroll={false}>
          {w.close}
        </Link>
      </div>
      <p className="af-rk-a">
        {w.explainLine({
          leagueSeasons: s.sample.resultSeasons,
          games: s.sample.games,
          completed: s.sample.completedSeasons,
          years: s.sample.seasons,
          filters: narrowed ? data.filtersLabel : null,
          teams: s.field.avgSize,
          playoffPct: s.field.avgPlayoffShare == null ? null : Math.round(s.field.avgPlayoffShare * 100),
        })}
      </p>
      <ComponentBars score={s} w={w} />
      <p className="af-rk-note">
        {w.explainNote(w.date(s.newestUpdate))}
      </p>
    </section>
  )
}

function CommunityView({ data, g, w }: { data: RankingsData; g: GlobalView; w: Words }) {
  const boardCols = boardColumns(g, data, w)
  return (
    <>
      {/*
        2026-11-14: the "You on Overall #18 of 19" box is gone — the headline says your place, and the row
        under it (RankingsYouRow) says how it moved, with Why and Ask Chimmy. Its "My portfolio" button
        repeated the tab above it. A manager not on the board is told so by the headline.
      */}
      {/*
        Tablet and desktop: when a row is being explained, the board and the explanation sit side by
        side, so "why" never pushes the board off screen. Phone: stacked, explanation first.
      */}
      <div className={g.explain ? 'af-rk-explainsplit' : 'af-rk-explainsplit-off'}>
      <ExplainPanel g={g} data={data} w={w} />

      <section className="af-rk-card af-rk-explainsplit-main">
        <RankingsBoardHead />
        <PhoneFold id="af-rk-board-controls" summary={boardControlsSummary(g, boardCols, w.language)} language={w.language}>
        {g.divisionFilter ? (
          <div className="af-rk-classbar" role="group" aria-label={w.whoAria} data-active={g.divisionFilter.active ? 'true' : 'false'}>
            {g.divisionFilter.active ? (
              <Link href={g.divisionFilter.href} className="af-rk-tab" scroll={false}>
                {w.everyone}
              </Link>
            ) : (
              <span className="af-rk-tab" aria-current="page">
                {w.everyone}
              </span>
            )}
            {g.divisionFilter.active ? (
              <span className="af-rk-tab" aria-current="page">
                {divisionRange(g.divisionFilter.band, w)}
              </span>
            ) : (
              <Link href={g.divisionFilter.href} className="af-rk-tab" scroll={false}>
                {divisionRange(g.divisionFilter.band, w)}
              </Link>
            )}
            <span className="af-rk-classnote">
              {g.divisionFilter.active
                ? w.divisionOn(g.divisionFilter.division)
                : w.divisionOff(g.divisionFilter.division)}
            </span>
          </div>
        ) : null}
        <nav className="af-rk-tabs" aria-label={w.boardsAria}>
          {g.tabs.map((t) => (
            <Link key={t.key} href={t.href} className="af-rk-tab" aria-current={t.key === g.board ? 'page' : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>
        {!g.unavailable && g.rows.length > 0 ? <PhoneSort columns={boardCols} /> : null}
        </PhoneFold>

        <p className="af-rk-eyebrow">
          {g.label} <TopicTip topic="communityBoardColumns" />
          <span className="af-rk-spacer" />
          <span>{g.metricLabel}</span>
        </p>

        {g.unavailable ? (
          <p className="af-rk-empty">{g.unavailable}</p>
        ) : (
          <RankTable
            caption={`${g.label} — ${data.filtersLabel}`}
            columns={boardCols}
            phoneSort={false}
            rows={boardRows(g.rows, w)}
            emptyText={
              g.belowSample > 0
                ? w.emptyBelow(data.filters.minSample, data.filtersLabel, g.belowSample)
                : w.emptyBoard(data.filtersLabel)
            }
          />
        )}

        <RankingsBoardFoot
          shown={g.rows.length}
          population={data.population}
          belowSample={g.belowSample}
          minSample={data.filters.minSample}
          updated={w.stamp(data.computedAt)}
        >
          {g.board === 'overall' ? <MethodList w={w} /> : null}
          <p className="af-rk-note">
            {g.unmeasured > 0 ? w.unmeasured(g.unmeasured) : ''}
            {g.movementTracked ? (g.trackingSince ? w.movementSince(w.day(g.trackingSince)) : w.movementSoon) : w.movementOverall}
          </p>
          <p className="af-rk-fresh">
            <b>{w.freshness}</b>{' '}
            {w.boardFresh(g.freshness.ledgerRows, w.date(g.freshness.newestImport), w.date(g.freshness.stalestManager))}
          </p>
        </RankingsBoardFoot>
        {/* Inside the board's card: sticky only while the board is on screen, never over the "you" strip above it. */}
        {g.you ? (
          <YouBar
            href={g.rows.find((r) => r.isYou)?.explainHref ?? '#rk-explain'}
            label={w.youBar(g.you.rank, g.you.of)}
            value={g.you.display}
            action={w.whyAsk}
          />
        ) : null}
      </section>
      </div>

      {/*
        2026-11-20 — "More detail" (owner: the core site is confusing). The board and your row lead the
        page. "Next to pass" sat above the board and repeated the gap the headline already gives ("4.4
        behind @alpha"), so it moved, unchanged, into the one fold under the board. How the board is
        scored stays in the board's own foot (RankingsBoardFoot), next to the "of N" it explains.
      */}
      {g.rivals.length > 0 ? (
        <MoreDetail note={<RankingsMoreNote which="community" />} testId="rk-more">
          <RivalsCard g={g} w={w} />
        </MoreDetail>
      ) : null}
    </>
  )
}

function RivalsCard({ g, w }: { g: GlobalView; w: Words }) {
  return (
    <section className="af-rk-card" aria-labelledby="rk-rivals-h">
      <p className="af-rk-eyebrow" id="rk-rivals-h">
        {w.rivalsHead}
        <span className="af-rk-spacer" />
        <span>{g.divisionFilter?.active ? w.rivalsDivision : w.rivalsBoard(g.label)}</span>
      </p>
      <ul className="af-rk-rivals">
        {g.rivals.map((r) => {
          const h = r.headToHead
          return (
            <li key={r.userId}>
              <div className="af-rk-rival-who">
                <b>
                  #{r.rank} @{r.handle}
                </b>
                <small>
                  {w.rivalLine(r.level, r.display, r.yourDisplay)}
                </small>
                {/* A link, not a button: a full-width button per rival tripled each row on a phone. */}
                <Link className="af-rk-rival-link" href={r.compareHref}>
                  {w.compareCareers}
                </Link>
              </div>
              <div className="af-rk-rival-h2h">
                {h ? (
                  <>
                    <b className={h.wins > h.losses ? 'af-rk-tone-good' : h.wins < h.losses ? 'af-rk-tone-bad' : undefined}>
                      {h.wins}-{h.losses}
                      {h.ties ? `-${h.ties}` : ''}
                    </b>
                    <small>{w.headToHead(h.lastSeason)}</small>
                  </>
                ) : (
                  <small>{w.neverPlayed}</small>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * How the Overall board is scored — inside "How this board is scored" under the board (2026-11-14). It
 * was its own card at the foot of the page, and the board head carried the same weights as a legend.
 */
function MethodList({ w }: { w: Words }) {
  const pct = (n: number) => `${Math.round(n * 100)}%`
  return (
    <>
      <ul className="af-rk-method">
        {(['winRate', 'scoring', 'titles', 'playoffs'] as const).map((part) => (
          <li key={part}>
            <b>{w[`method_${part}`](pct(SCORE_WEIGHTS[part]))}</b>
            {w[`method_${part}Text`]}
          </li>
        ))}
      </ul>
      <p className="af-rk-note">
        {w.methodNote}
        <Link href="/core/rankings?view=faq#rk-faq-score">{w.methodLink}</Link>
      </p>
    </>
  )
}

/* ─────────────────────────────── portfolio ──────────────────────────────── */

function YourRankCard({ data, w }: { data: RankingsData; w: Words }) {
  const you = data.you
  if (!you) {
    return (
      <section className="af-rk-card">
        <p className="af-rk-eyebrow">{w.yourRank}</p>
        <p className="af-rk-a">
          {data.signedIn
            ? w.noRankYet
            : w.noRankOut}
        </p>
      </section>
    )
  }
  return (
    <section className="af-rk-card">
      <div className="af-rk-rank-top">
        <p className="af-rk-eyebrow" style={{ margin: 0 }}>
          {w.yourLevel}
        </p>
        <span className="af-rk-level">
          {w.levelOf(you.level, you.totalLevels)}
        </span>
      </div>
      <div className="af-rk-rankid">
        <span className="af-rk-crest" aria-hidden="true">
          {getLevelIcon(you.tierGroup)}
        </span>
        <div style={{ minWidth: 0 }}>
          <p className="af-rk-rankname">{you.levelName}</p>
          <p className="af-rk-ranktier">{w.tierName(you.tier)}</p>
        </div>
      </div>
      <p className="af-rk-xp">
        {w.num(you.xp)}
        <small>XP</small>
      </p>
      <div
        className="af-rk-bar"
        role="progressbar"
        aria-valuenow={you.progressPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={w.progressAria}
      >
        <i style={{ width: `${you.progressPct}%` }} />
      </div>
      <p className="af-rk-next">
        {you.xpToNext != null && you.nextLevelName ? (
          <>
            {w.xpToBefore(you.xpToNext)}
            <b>{you.nextLevelName}</b>.
          </>
        ) : (
          <>
            <b>{w.lastRungBefore(you.totalLevels)}</b>
            {w.lastRungAfter}
          </>
        )}
      </p>
    </section>
  )
}

const XP_BAR_TONE: Record<XpRow['key'], string> = {
  wins: '',
  championships: 'af-rk-xpbar--warn',
  playoffs: 'af-rk-xpbar--good',
  seasons: '',
  leagueSize: '',
}

function XpBreakdownCard({ data, w }: { data: RankingsData; w: Words }) {
  if (!data.you || data.xpRows.length === 0) return null
  const rec = data.reconciliation
  /*
    Closed until tapped (2026-11-24, the simplify pass): the level card above already shows the total and
    how far to the next level; the per-rule bars and the note were ~470px on a phone on every visit. A saved
    total that disagrees with today's rules stays OUTSIDE the fold — that one is a warning, not a lesson.
  */
  return (
    <section className="af-rk-card">
      {rec && !rec.matches ? (
        <p className="af-rk-note af-rk-note--warn">
          {w.xpStale(rec.stored, w.date(rec.storedAt), rec.computed)}
        </p>
      ) : null}
      <details className="af-rk-xpfold" data-testid="rk-xp-fold">
      <summary className="af-rk-eyebrow">
        {w.xpHead}
        <span className="af-rk-xpfold-total">{w.num(data.you.xp)} XP</span>
      </summary>
      {data.xpRows.map((r) => (
        <div className="af-rk-xprow" key={r.key}>
          <div className="af-rk-xpline">
            <span className="af-rk-xplabel">{r.detail}</span>
            <span className="af-rk-xpval">{w.num(r.xp)}</span>
          </div>
          {r.hasBar ? (
            <div className={`af-rk-xpbar ${XP_BAR_TONE[r.key]}`} aria-hidden="true">
              <i style={{ width: `${Math.round(r.share * 100)}%` }} />
            </div>
          ) : null}
        </div>
      ))}
      <div className="af-rk-total">
        <b>{w.xpTotal}</b>
        <span>{w.num(data.you.xp)}</span>
      </div>
      <p className="af-rk-note">
        {w.xpNote}
      </p>
      </details>
    </section>
  )
}

function Ladder({ tiers, w }: { tiers: LadderTier[]; w: Words }) {
  return (
    <section className="af-rk-card">
      <p className="af-rk-eyebrow">
        {w.ladder}
        <span className="af-rk-spacer" />
        <span>
          {w.ladderSize(
            tiers.reduce((n, t) => n + (t.lastLevel - t.firstLevel + 1), 0),
            tiers.length,
          )}
        </span>
      </p>
      <ol className="af-rk-ladder">
        {tiers.map((t) => (
          <li
            key={t.group}
            className={`af-rk-rung${t.isCurrent ? ' af-rk-rung--current' : ''}`}
            style={{ ['--rung-color' as string]: t.color }}
            aria-current={t.isCurrent ? 'step' : undefined}
          >
            <span className="af-rk-rung-icon" aria-hidden="true">
              {getLevelIcon(t.group)}
            </span>
            <div className="af-rk-rung-body">
              <p className="af-rk-rung-name">
                {t.tier}
                {t.isCurrent ? <span className="af-rk-here">{w.here}</span> : null}
              </p>
              <p className="af-rk-rung-subs">{t.subRanks.join(' · ')}</p>
            </div>
            <span className="af-rk-rung-xp">
              {t.maxXp == null ? `${w.num(t.minXp)}+` : `${w.num(t.minXp)} – ${w.num(t.maxXp)}`}
            </span>
          </li>
        ))}
      </ol>
      <div className="af-rk-ladder-foot">
        <span>{w.ladderNote}</span>
        <Link href="/core/rankings?view=faq">{w.ladderLink}</Link>
      </div>
    </section>
  )
}

function portfolioColumns(p: PortfolioView, data: RankingsData, w: Words): RankColumn[] {
  const base: Array<[string, string]> = [['scope', 'portfolio'], ...filterParams(data.filters)]
  const col = (key: PortfolioView['psort']) => {
    const nextDir = p.psort === key ? (p.pdir === 'asc' ? 'desc' : 'asc') : 'desc'
    return {
      sortHref: `/core/rankings${qs([...base, ['psort', key === 'season' ? null : key], ['pdir', key === 'season' && nextDir === 'desc' ? null : nextDir]])}`,
      sort: (p.psort === key ? (p.pdir === 'asc' ? 'ascending' : 'descending') : 'none') as RankColumn['sort'],
    }
  }
  return [
    { key: 'season', label: w.colSeason, align: 'right', ...col('season') },
    { key: 'league', label: w.colLeague },
    { key: 'platform', label: w.colPlatform, hideOnPhone: true },
    { key: 'type', label: w.colType, hideOnPhone: true },
    { key: 'format', label: w.colFormat, hideOnPhone: true },
    { key: 'size', label: w.colTeams, srLabel: w.colTeamsFull, align: 'right', hideOnPhone: true, ...col('size') },
    { key: 'record', label: w.colRecord, align: 'right', ...col('record') },
    { key: 'ppg', label: w.colPpg, srLabel: w.colPpgFull, align: 'right', hideOnPhone: true },
    /*
      2026-11-24 (the simplify pass): Index sits behind a phone row's "More" with the other details, and the
      score's chip says "Score" — together that puts Finish, Score and More on ONE line under the league, so
      a season is two lines on a phone instead of three. The desktop table keeps every column; the full name
      stays the column's accessible name.
    */
    { key: 'index', label: w.colIndex, srLabel: w.colIndexFull, align: 'right', hideOnPhone: true, ...col('index') },
    { key: 'finish', label: w.colFinish },
    { key: 'score', label: w.colScore, srLabel: w.colScoreFull, align: 'right' },
  ]
}

function PortfolioBody({ data, p, w }: { data: RankingsData; p: PortfolioView; w: Words }) {
  const s = p.score
  return (
    <>
      <div className="af-rk-pgrid">
        <div className="af-rk-col">
          <section className="af-rk-card">
            <div className="af-rk-rank-top">
              <p className="af-rk-eyebrow" style={{ margin: 0 }}>
                {w.myScore}
                <TopicTip topic="afManagerScore" /> · {data.filtersLabel}
              </p>
              <ConfidenceTag c={s.confidence} w={w} />
            </div>
            <p className="af-rk-xp">
              {s.score == null ? '—' : s.score.toFixed(1)}
              <small>{w.outOf}</small>
            </p>
            <p className="af-rk-next">
              {p.globalRank ? w.onBoard(p.globalRank.rank, p.globalRank.of) : w.offBoard}{' '}
              {w.scoreSample(s.sample.resultSeasons, s.sample.games, s.sample.leagueSeasons - s.sample.resultSeasons)}
            </p>
            <MovementChips m={p.movement} tracked w={w} />
          </section>
          <YourRankCard data={data} w={w} />
        </div>
        <div className="af-rk-col">
          <XpBreakdownCard data={data} w={w} />
        </div>
      </div>

      <section className="af-rk-card">
        <p className="af-rk-eyebrow">
          {w.mySeasons} <TopicTip topic="scoringIndex" />
          <span className="af-rk-spacer" />
          <span>{w.rowsCount(p.rows.length)}</span>
        </p>
        <RankTable
          caption={`${w.mySeasons} — ${data.filtersLabel}`}
          columns={portfolioColumns(p, data, w)}
          rows={p.rows.map((r) => ({
            id: r.key,
            cells: [
              { text: String(r.season) },
              { text: r.league, sub: r.counted ? undefined : w.noResult },
              { text: r.platform },
              { text: r.type },
              { text: r.format },
              { text: r.size },
              { text: r.record },
              { text: r.ppg },
              { text: r.index },
              {
                text: r.finish,
                tone: r.finishKey === 'champion' ? 'warn' : r.finishKey === 'playoffs' ? 'good' : r.counted ? undefined : 'muted',
              },
              { text: r.score?.toFixed(1) ?? '—' },
            ],
          }))}
          emptyText={w.mySeasonsEmpty(data.filtersLabel)}
        />
        <p className="af-rk-fresh">
          <b>{w.freshness}</b>{' '}
          {w.portfolioFresh(
            p.freshness.ledgerRows,
            w.date(p.freshness.newestImport),
            w.date(p.freshness.rankCalculatedAt),
            w.stamp(data.computedAt),
          )}
        </p>
      </section>

      {/*
        2026-11-20 — "More detail". My portfolio leads with my score, my level and my league-seasons. How
        the score is built (the component table), the trend lines and the level ladder moved, unchanged,
        into the one fold at the bottom.
      */}
      <MoreDetail note={<RankingsMoreNote which="portfolio" />} testId="rk-more">
        <section className="af-rk-card">
          <p className="af-rk-eyebrow">{w.scoreFrom}</p>
          {s.score == null ? (
            <p className="af-rk-empty">{w.scoreFromEmpty}</p>
          ) : (
            <ComponentBars score={s} w={w} />
          )}
        </section>

        <section className="af-rk-card">
          <p className="af-rk-eyebrow">{w.trends}</p>
          <div className="af-rk-trends">
            <TrendLine
              language={w.language}
              title={w.trendDaily}
              invert
              points={p.daily.map((d) => ({ label: d.label, value: d.rank }))}
              format={(n) => String(n)}
              empty={p.trackingSince ? w.trendDailyEmpty : w.trendDailySoon}
            />
            <TrendLine
              language={w.language}
              title={w.trendWeekly}
              invert
              points={p.weekly.map((d) => ({ label: w.weekOf(d.label), value: d.rank }))}
              format={(n) => String(n)}
              empty={p.trackingSince ? w.trendWeeklyEmpty(w.day(p.trackingSince)) : w.trendWeeklySoon}
            />
            <TrendLine
              language={w.language}
              title={w.trendSeason}
              points={p.seasons.map((t) => ({ label: `${t.season} (${t.record})`, value: t.seasonScore }))}
              empty={w.trendSeasonEmpty}
            />
            <TrendLine
              language={w.language}
              title={w.trendCareer}
              points={p.seasons.map((t) => ({ label: w.through(t.season), value: t.careerScore }))}
              empty={w.trendSeasonEmpty}
            />
          </div>
          <p className="af-rk-note">
            {w.trendNote(p.trackingSince ? w.day(p.trackingSince) : null)}
          </p>
        </section>

        <Ladder tiers={data.ladder} w={w} />
      </MoreDetail>
    </>
  )
}

/* ──────────────────────────────── league ────────────────────────────────── */

function LeagueBody({ league, w }: { league: LeagueView; w: Words }) {
  if (!league.selected) {
    return (
      <section className="af-rk-card">
        <p className="af-rk-eyebrow">{w.pickLeague}</p>
        {league.leagues.length === 0 ? (
          <p className="af-rk-empty">{w.noLeagues}</p>
        ) : (
          <ul className="af-rk-leaguepick">
            {league.leagues.map((l) => (
              <li key={l.id}>
                <Link href={`/core/rankings?scope=league&league=${encodeURIComponent(l.id)}`}>
                  <b>{l.name}</b><LeagueProgress id={l.id} />
                  <small>
                    {l.platform} · {l.season}
                  </small>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  const sel = league.selected
  const board = league.board
  return (
    <section className="af-rk-card">
      <div className="af-rk-explain-head">
        <div>
          <p className="af-rk-eyebrow">{w.oneLeague(sel.platform, sel.season)}</p>
          <h2 className="af-rk-q" style={{ margin: 0 }}>
            {sel.name}
          </h2>
        </div>
        <div className="af-rk-headact">
          <Link className="af-rk-btn" href={`/core/rankings?view=compare&kind=teams&league=${encodeURIComponent(sel.id)}`}>
            {w.compareTeams}
          </Link>
          <Link className="af-rk-btn" href="/core/rankings?scope=league">
            {w.otherLeagues}
          </Link>
        </div>
      </div>
      <p className="af-rk-note" style={{ marginTop: 0 }}>
        {w.leagueNote}
      </p>

      {!board || !board.available ? (
        <p className="af-rk-empty">{board?.reason ? coreUiCopy(board.reason, w.language) : w.standingsUnread}</p>
      ) : (
        <div className="af-rk-scope-grid">
          <RankTable
            caption={w.standingsOf(sel.name)}
            rowHeaderIndex={1}
            columns={[
              { key: 'rank', label: '#', srLabel: w.colPointsRank, align: 'right' },
              { key: 'team', label: w.colTeam },
              { key: 'record', label: w.colRecord, align: 'right' },
              { key: 'pf', label: w.colPf, srLabel: w.colPfFull, align: 'right' },
              { key: 'avg', label: w.colAvg, srLabel: w.colAvgFull, align: 'right', hideOnPhone: true },
              { key: 'move', label: w.colWk, srLabel: w.colWkFull, align: 'center' },
            ]}
            rows={board.rows.map((r) => {
              const m = moveText(r.movement, w)
              return {
                id: r.rosterId,
                highlight: r.isYou,
                cells: [
                  { text: String(r.rank) },
                  { text: `${r.name}${r.isYou ? w.you : ''}` },
                  { text: r.record },
                  { text: w.num(Math.round(r.pointsFor)) },
                  { text: r.average == null ? '—' : r.average.toFixed(1) },
                  { text: m.text, tone: m.tone, title: m.label },
                ],
              }
            })}
            emptyText={w.standingsEmpty}
          />
          {/*
            Not drawn on a phone since 2026-11-24 (CSS, the simplify pass): it is the table's PF column again
            ("same data as the table") and was ~400px under it. On a wider screen it sits beside the table.
          */}
          <div className="af-rk-pfchart">
            <WorkbookBarChart
              title={w.chartTitle}
              subtitle={w.chartSub}
              valueLabel={w.chartValue}
              data={board.rows.slice(0, 10).map((row) => ({
                key: row.rosterId,
                label: row.name,
                value: row.pointsFor,
                displayValue: w.num(Math.round(row.pointsFor)),
                tone: row.isYou ? 'good' : 'accent',
              }))}
            />
          </div>
        </div>
      )}
      {/*
        2026-11-20 — "More detail". The standings are the page. The stored power score and the sync line
        moved, unchanged, into the one fold at the foot of the card.
      */}
      <MoreDetail note={<RankingsMoreNote which="league" />} testId="rk-more">
        <LeaguePowerCard league={league} w={w} />
        <p className="af-rk-fresh">
          <b>{w.freshness}</b>{' '}
          {w.leagueFresh(w.stamp(sel.lastSyncedAt), board?.available ? board.week : null, board?.seasonComplete === true)}
        </p>
      </MoreDetail>
    </section>
  )
}

/* ───────────────────────────────── class ─────────────────────────────────── */

function signed(n: number): string {
  const r = Math.round(n)
  return r > 0 ? `+${r}` : r < 0 ? `−${-r}` : '0'
}

/**
 * What the folded phone controls say while closed: the board, who is on it, and the sort.
 * Read off the same values the open controls mark as current, so the two cannot disagree.
 */
export function boardControlsSummary(g: GlobalView, columns: RankColumn[], language = 'en'): string {
  const w = messagesFor(rankingsScreenMessages, language)
  const board = g.tabs.find((t) => t.key === g.board)?.label ?? g.label
  const who = g.divisionFilter?.active ? divisionRange(g.divisionFilter.band, w) : w.everyone
  const sorted = columns.find((c) => c.sortHref && c.sort && c.sort !== 'none')
  const column = sorted?.label === '#' ? messagesFor(rankTableMessages, language).rank : sorted?.label
  const sort = sorted ? `${column} ${sorted.sort === 'ascending' ? '▲' : '▼'}` : null
  return [board, g.divisionFilter ? who : null, sort ? w.sortedBy(sort) : null].filter(Boolean).join(' · ')
}

function divisionRange([lo, hi]: [number, number], w: ScreenCopy): string {
  return w.divisions(lo, hi)
}

/** "Top 12%" from a 0–1 share of established ratings below this one. */
function topShare(p: number, w: ScreenCopy): string {
  return w.top(Math.max(1, Math.round((1 - p) * 100)))
}

/**
 * The Class tab (ADR F2.10a) — ported from PR #1753's Skill tab onto the Class core.
 *
 * ⚠ NO WIN PROBABILITIES. #1753 showed "beats an average manager" and a per-game "win chance";
 * F2.10a policy 6 forbids presenting the rating as a game prediction, so neither survives the port.
 * ⚠ A HEAD-TO-HEAD WIN CAN LOWER THE RATING, because the rating is all-play. The log says so in
 * words beside the numbers rather than leaving a manager to think it is broken.
 */
function ClassBody({ view, signedIn, w }: { view: ClassView; signedIn: boolean; w: Words }) {
  if (view.empty) {
    return (
      <section className="af-rk-card">
        <p className="af-rk-eyebrow">{w.classWord}</p>
        <p className="af-rk-empty">{translateKnown(rankingsScreenMessages, view.empty, w.language)}</p>
        <ClassMethodCard w={w} />
      </section>
    )
  }
  const you = view.you
  const last = view.log[0]
  const established = you?.status === 'established' && you.classLevel != null && you.division != null && you.band != null
  return (
    <>
      {you ? (
        <section className="af-rk-card af-rk-youstrip" aria-label={w.yourClass}>
          <div>
            <p className="af-rk-eyebrow">{w.yourClassIn(view.sport)}</p>
            {established ? (
              <>
                <p className="af-rk-bigrank">
                  {w.classLevel(you.classLevel!)}
                  <small>{w.classDivision(you.division!)}</small>
                </p>
                <p className="af-rk-sub">
                  {w.rating} <b>{you.rating}</b> ± {you.rd}
                  {you.percentile != null ? (
                    <>
                      {' '}
                      · <b>{topShare(you.percentile, w)}</b>
                      {w.ofEstablished(view.established)}
                    </>
                  ) : null}
                </p>
                <p className="af-rk-sub">
                  {w.matchBefore}
                  <b>{divisionRange(you.band!, w)}</b>
                  {w.matchAfter}
                </p>
              </>
            ) : (
              <>
                <p className="af-rk-bigrank">
                  {w.provisional}
                  <small>
                    {' '}
                    · {you.rating} ± {you.rd}
                  </small>
                </p>
                <p className="af-rk-sub">
                  {w.provisionalNote(GLICKO.establishedRd, you.rdToEstablish)}
                </p>
              </>
            )}
          </div>
          <ul className="af-rk-moves" aria-label={w.classSummaryAria}>
            <li>
              <span>{w.classH2h}</span>
              <b>{you.record}</b>
            </li>
            <li>
              <span>{w.ratedWeeks}</span>
              <b>{you.games}</b>
            </li>
            <li>
              <span>{w.onAllFantasy}</span>
              <b>{you.boardRank ? `#${you.boardRank}` : '—'}</b>
            </li>
          </ul>
          <div className="af-rk-headact">
            <a
              className="af-rk-btn"
              href={chimmyHref(
                w.askClass({
                  classLevel: established ? you.classLevel : null,
                  division: you.division,
                  rating: you.rating,
                  rd: you.rd,
                  record: you.record,
                  last: last
                    ? {
                        season: last.season,
                        week: last.week,
                        wins: last.allPlayWins,
                        games: last.allPlayGames,
                        result: last.result,
                        change: signed(last.weekChange),
                      }
                    : null,
                }),
                view.sport,
              )}
            >
              {w.askMoved}
            </a>
          </div>
        </section>
      ) : signedIn ? (
        <p className="af-rk-note">
          {w.classNone}
        </p>
      ) : (
        <p className="af-rk-note">{w.classOut}</p>
      )}

      {view.log.length > 0 ? (
        <section className="af-rk-card" id="rk-class-games">
          <p className="af-rk-eyebrow">
            {w.weeksHead}
            <span className="af-rk-spacer" />
            <span>{w.weeksShown(LOG_WEEKS_SHOWN)}</span>
          </p>
          <div className="af-rk-weeklog">
            <RankTable
              caption={w.weeksCaption}
              rowHeaderIndex={0}
              columns={[
                { key: 'when', label: w.colWeek },
                { key: 'chg', label: w.rating, srLabel: w.colRatingFull, align: 'right' },
                { key: 'allplay', label: w.colAllPlay, srLabel: w.colAllPlayFull },
                { key: 'h2h', label: w.colMatchup, srLabel: w.colMatchupFull },
                { key: 'leagues', label: w.colLeagues, srLabel: w.colLeaguesFull },
              ]}
              rows={groupClassWeeks(view.log).map((week) => {
                const one = week.leagues.length === 1 ? week.leagues[0] : null
                const record = weekRecord(week)
                return {
                  id: week.key,
                  cells: [
                    { text: w.weekKey(week.season, week.week) },
                    {
                      text: signed(week.change),
                      // Toned on the ROUNDED move: a −0.3 week printed "0" in red.
                      tone: Math.round(week.change) > 0 ? 'good' : Math.round(week.change) < 0 ? 'bad' : 'muted',
                      sub: w.now(Math.round(week.ratingAfter)),
                    },
                    {
                      text: w.beat(week.allPlayWins % 1 === 0 ? String(week.allPlayWins) : week.allPlayWins.toFixed(1), week.allPlayGames),
                      sub: one ? w.pts(one.pointsFor.toFixed(1)) : w.acrossLeagues(week.leagues.length),
                    },
                    one?.result
                      ? {
                          text: w.result(one.result, `${one.pointsFor.toFixed(1)}–${(one.pointsAgainst ?? 0).toFixed(1)}`),
                          sub:
                            [one.opponentLabel ? w.versus(one.opponentLabel) : null, one.opponentClassNow != null ? w.classNow(one.opponentClassNow) : null]
                              .filter(Boolean)
                              .join(' · ') || undefined,
                          tone: one.result === 'W' ? 'good' : one.result === 'L' ? 'bad' : 'muted',
                        }
                      : !one && record
                        ? { text: record, tone: week.wins > week.losses ? 'good' : week.wins < week.losses ? 'bad' : 'muted' }
                        : { text: '—', tone: 'muted' },
                    one
                      ? { text: one.leagueName?.trim() || w.league }
                      : {
                          text: w.leaguesCount(week.leagues.length),
                          sub: week.leagues.map((l) => `${l.leagueName?.trim() || w.league} ${signed(l.leagueShare)}`).join(' · '),
                        },
                  ],
                }
              })}
              emptyText={w.weeksEmpty}
            />
          </div>
          {/* Closed until tapped (2026-11-24, the simplify pass): the same lesson under every visit's log. */}
          <details className="af-rk-earnfold af-rk-classwhy" data-testid="rk-class-why">
            <summary>{w.ratingMoves}</summary>
            <p className="af-rk-note">
              {w.ratingMovesBefore}
              <b>{w.ratingMovesBold}</b>
              {w.ratingMovesAfter}
            </p>
          </details>
        </section>
      ) : null}

      <section className="af-rk-card">
        {view.divisionFilter ? (
          <div className="af-rk-classbar" role="group" aria-label={w.whoAria} data-active={view.divisionFilter.active ? 'true' : 'false'}>
            {view.divisionFilter.active ? (
              <Link href={view.divisionFilter.offHref} className="af-rk-tab" scroll={false}>
                {w.everyone}
              </Link>
            ) : (
              <span className="af-rk-tab" aria-current="page">
                {w.everyone}
              </span>
            )}
            {view.divisionFilter.active ? (
              <span className="af-rk-tab" aria-current="page">
                {divisionRange(view.divisionFilter.band, w)}
              </span>
            ) : (
              <Link href={view.divisionFilter.href} className="af-rk-tab" scroll={false}>
                {divisionRange(view.divisionFilter.band, w)}
              </Link>
            )}
            <span className="af-rk-classnote">
              {view.divisionFilter.active
                ? w.classFilterOn
                : w.classFilterOff(divisionRange(view.divisionFilter.band, w))}
            </span>
          </div>
        ) : null}
        <p className="af-rk-eyebrow">
          {w.classBoard} <TopicTip topic="classRating" />
          <span className="af-rk-spacer" />
          <span>{w.classBoardWho}</span>
        </p>
        <RankTable
          caption={w.classBoard}
          columns={[
            { key: 'rank', label: '#', srLabel: w.colRank, align: 'right' },
            { key: 'manager', label: w.colManager },
            { key: 'class', label: w.classWord, srLabel: w.colClassFull, align: 'right' },
            { key: 'rating', label: w.rating, srLabel: w.colRatingSure, align: 'right', hideOnPhone: true },
            { key: 'record', label: w.colRecord, srLabel: w.colH2hFull, align: 'right', hideOnPhone: true },
            { key: 'top', label: w.colTop, srLabel: w.colTopFull, align: 'right', hideOnPhone: true },
          ]}
          rows={view.board.map((r) => ({
            id: r.userId,
            highlight: r.isYou,
            cells: [
              { text: String(r.rank), tone: r.isYou ? 'accent' : undefined },
              { text: `${r.handle}${r.isYou ? w.you : ''}`, sub: r.level != null ? w.lvl(r.level) : undefined },
              { text: String(r.classLevel), sub: w.div(r.division), tone: r.isYou ? 'accent' : undefined },
              { text: `${r.rating} ± ${r.rd}` },
              { text: r.record, sub: w.weeksCount(r.games) },
              { text: topShare(r.percentile, w) },
            ],
          }))}
          emptyText={
            view.divisionFilter?.active
              ? w.classBoardEmptyDiv
              : w.classBoardEmpty
          }
        />
        <p className="af-rk-fresh">
          <b>{w.freshness}</b> {w.classFresh(view.rated, view.established, w.stamp(view.computedAt))}
        </p>
        {you ? (
          <YouBar
            href="#rk-class-games"
            label={w.yourClass}
            value={established ? w.classLevel(you.classLevel!) : w.provisional}
            action={`${you.rating} ±${you.rd}`}
          />
        ) : null}
      </section>

      {/*
        2026-11-20 — "More detail". Your Class, your rated weeks (the "you" bar jumps to them) and the
        board stay on screen; how Class is rated moved, unchanged, into the one fold at the bottom. The
        empty state keeps it in its card — there it is the only thing to read.
      */}
      <MoreDetail note={<RankingsMoreNote which="class" />} testId="rk-more">
        <ClassMethodCard w={w} />
      </MoreDetail>
    </>
  )
}

function ClassMethodCard({ w }: { w: Words }) {
  const points: Array<[string, string]> = [
    [w.classM1, w.classM1Text],
    [w.classM2, w.classM2Text],
    [w.classM3, w.classM3Text],
    [w.classM4, w.classM4Text],
    [w.classM5, w.classM5Text],
  ]
  return (
    <section className="af-rk-card">
      <p className="af-rk-eyebrow">{w.classMethod}</p>
      <ul className="af-rk-method">
        {points.map(([lead, rest]) => (
          <li key={lead}>
            <b>{lead}</b>
            {rest}
          </li>
        ))}
      </ul>
      <p className="af-rk-note">{w.classMethodNote}</p>
    </section>
  )
}

/**
 * Power score and trend for one league — what the retired `/rankings` page showed.
 * Read from the league's stored power ranking only; nothing is computed on view.
 */
function LeaguePowerCard({ league, w }: { league: LeagueView; w: Words }) {
  const power = league.power
  return (
    <div className="af-rk-power">
      <p className="af-rk-eyebrow">
        {w.power} <TopicTip topic="storedPowerRanking" />
        <span className="af-rk-spacer" />
        <span>{power ? w.powerRun(power.week, power.season, w.stamp(power.computedAt)) : w.powerNotRun}</span>
      </p>
      {power ? (
        <>
          <RankTable
            caption={w.powerCaption(league.selected?.name ?? w.league)}
            columns={[
              { key: 'rank', label: '#', srLabel: w.colPowerRank, align: 'right' },
              { key: 'team', label: w.colTeam },
              { key: 'score', label: w.power, srLabel: w.colPowerFull, align: 'right' },
              { key: 'move', label: w.colPowerMove, srLabel: w.colPowerMoveFull, align: 'center' },
              { key: 'tier', label: w.colTier, hideOnPhone: true },
              { key: 'record', label: w.colRecord, align: 'right', hideOnPhone: true },
            ]}
            rows={power.rows.map((r) => {
              const m = moveText(r.move, w)
              return {
                id: `${r.rank}-${r.name}`,
                highlight: r.isYou,
                cells: [
                  { text: String(r.rank), tone: r.isYou ? 'accent' : undefined },
                  { text: `${r.name}${r.isYou ? w.you : ''}`, sub: r.momentum ?? undefined },
                  { text: r.powerScore.toFixed(1), tone: r.isYou ? 'accent' : undefined },
                  { text: m.text, tone: m.tone, title: m.label },
                  { text: r.tier ?? '—' },
                  { text: r.record ?? '—' },
                ],
              }
            })}
            emptyText={w.powerEmpty}
          />
          {power.yours ? (
            <div className="af-rk-power-notes">
              {power.yours.strengths ? (
                <p>
                  <b className="af-rk-tone-good">{w.strengths}</b> {power.yours.strengths}
                </p>
              ) : null}
              {power.yours.risks ? (
                <p>
                  <b className="af-rk-tone-bad">{w.risks}</b> {power.yours.risks}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <p className="af-rk-note">
          {w.powerNone}
        </p>
      )}
      <div className="af-rk-headact">
        <Link
          className="af-rk-btn"
          href={`/core/rankings?scope=league&panel=power${league.selected ? `&league=${encodeURIComponent(league.selected.id)}` : ''}`}
        >
          {power ? w.powerOpen : w.powerRunLink}
        </Link>
      </div>
    </div>
  )
}

/**
 * The two former standalone pages, now panels of a scope (2026-10-01): /power-rankings under One
 * league, /af-rankings under My portfolio. A sub-tab row switches between the scope's own view and
 * its panel; both are plain links, so each is a URL that survives a reload and can be shared.
 */
function PanelTabs({
  label,
  tabs,
}: {
  label: string
  tabs: Array<{ key: string; label: string; href: string; current: boolean }>
}) {
  return (
    <nav className="af-rk-tabs af-rk-paneltabs" aria-label={label}>
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} className="af-rk-tab" aria-current={t.current ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

function leagueTabs(data: RankingsData, leagueId: string | null, copy: RankingCopy) {
  const league = leagueId ? `&league=${encodeURIComponent(leagueId)}` : ''
  return [
    { key: 'standings', label: copy.standings, href: `/core/rankings?scope=league${league}`, current: data.panel !== 'power' },
    { key: 'power', label: copy.power, href: `/core/rankings?scope=league&panel=power${league}`, current: data.panel === 'power' },
  ]
}

function portfolioTabs(data: RankingsData, copy: RankingCopy) {
  return [
    { key: 'score', label: copy.score, href: '/core/rankings?scope=portfolio', current: data.panel !== 'legacy' },
    { key: 'legacy', label: copy.legacy, href: '/core/rankings?scope=portfolio&panel=legacy', current: data.panel === 'legacy' },
  ]
}

/* ─────────────────────────────── the screen ─────────────────────────────── */

export function Rankings({ data, leagueId = null, language = 'en' }: { data: RankingsData; leagueId?: string | null; language?: string }) {
  const copy = messagesFor(rankingMessages, language)
  const w = wordsFor(language)
  const hidden: Array<[string, string]> = [
    ...(data.scope !== 'global' ? ([['scope', data.scope]] as Array<[string, string]>) : []),
    ...(data.global && data.global.board !== 'overall' ? ([['board', data.global.board]] as Array<[string, string]>) : []),
  ]
  const resetHref = `/core/rankings${qs(hidden)}`
  const g = data.scope === 'global' ? data.global : null
  /*
    2026-11-14: two buttons. Compare, Your Career and Find a League moved to More tools at the foot of the
    page (lib/core-app/moreTools.ts). With a row under the headline they join it, so every button on the
    top of the page is in one row; without one they sit beside the title as before.
  */
  const headActions = (
    <>
      {data.shareUrl ? (
        <span className="af-rk-share">
          <ShareMomentButton url={data.shareUrl} filename="allfantasy-rank.png" title={copy.shareTitle} label={copy.shareCard} />
        </span>
      ) : null}
      <Link className="af-rk-btn" href="/core/rankings?view=faq">
        {copy.how}
      </Link>
    </>
  )

  return (
    <div className="af-rk">
      <RankingsHero
        headline={rankingsHeadline(data)}
        scope={data.scope}
        /* The community board says when it was worked out on the line under it (RankingsBoardFoot). */
        computedLine={
          g ? null : w.calculated(w.stamp(data.computedAt), data.population)
        }
        belowHead={
          g?.you ? (
            <RankingsYouRow
              movement={g.movementTracked ? g.you.movement : null}
              whyHref={g.rows.find((r) => r.isYou)?.explainHref ?? null}
              chimmyHref={chimmyHref(
                w.askBoard({
                  rank: g.you.rank,
                  of: g.you.of,
                  board: g.label,
                  metric: g.metricLabel,
                  value: g.you.display,
                  sevenDay: g.you.movement.sevenDay,
                  rival: g.rivals[0] ? { handle: g.rivals[0].handle, value: g.rivals[0].display } : null,
                }),
              )}
              extra={headActions}
            />
          ) : null
        }
        actions={g?.you ? null : headActions}
        you={data.you}
        /*
          The level card on the Community board only (2026-11-24, the simplify pass). My portfolio carries the
          full level card in its own body; One league and Class are about one league's table and the Class
          rating, which career XP plays no part in — there it was ~180px of something else above the page.
        */
        showLevel={data.scope === 'global'}
      />

      <ScopeTabs data={data} leagueId={leagueId} copy={copy} />

      {data.scope === 'league' && data.signedIn ? <PanelTabs label={copy.leagueView} tabs={leagueTabs(data, leagueId, copy)} /> : null}
      {data.scope === 'portfolio' && data.signedIn ? <PanelTabs label={copy.portfolioView} tabs={portfolioTabs(data, copy)} /> : null}

      {data.scope !== 'league' && data.scope !== 'class' && data.panel == null ? (
        <RankingsFilterBar
          filters={data.filters}
          options={data.options}
          hidden={hidden}
          resetHref={resetHref}
          label={data.filtersLabel}
          language={language}
        />
      ) : null}

      {data.panel === 'power' ? (
        <div className="af-rk-powerpanel">
          <PowerRankingsPanel initialLeagueId={leagueId} />
        </div>
      ) : data.panel === 'legacy' ? (
        <div className="af-rk-powerpanel">
          <AfRankingsPage />
        </div>
      ) : data.scope === 'class' ? (
        data.classView ? (
          <ClassBody view={data.classView} signedIn={data.signedIn} w={w} />
        ) : (
          <section className="af-rk-card">
            <p className="af-rk-a">{w.classUnread}</p>
          </section>
        )
      ) : data.scope === 'global' && data.global ? (
        <CommunityView data={data} g={data.global} w={w} />
      ) : data.scope === 'portfolio' ? (
        data.portfolio ? (
          <PortfolioBody data={data} p={data.portfolio} w={w} />
        ) : (
          <section className="af-rk-card">
            <p className="af-rk-a">{w.portfolioOut}</p>
          </section>
        )
      ) : data.league ? (
        data.signedIn ? (
          <LeagueBody league={data.league} w={w} />
        ) : (
          <section className="af-rk-card">
            <p className="af-rk-a">{w.leagueOut}</p>
          </section>
        )
      ) : null}
    </div>
  )
}
