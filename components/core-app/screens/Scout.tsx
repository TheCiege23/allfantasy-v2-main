'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'

import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import '@/components/core-app/af-scout.css'
// Redraft /core shell only (batch B4): every rule is scoped under .af-shell[data-format=redraft].
import '@/components/core-app/af-core-redraft-trades.css'
import '@/components/core-app/af-scout-room.css'
import { CoreDepthLock, FreeUntilNote } from '@/components/core-app/CoreDepthLock'
import { ManagerRecordButton } from '@/components/core-app/manager-record/ManagerRecordSheet'
import { TopicTip } from '@/components/core-app/TopicTip'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import type { ScoutEdge, ScoutEdgeManager } from '@/lib/competitive-edge/scoutEdgeLoader'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import type { SectionState } from '@/lib/core-app/leagueHome'
import type { ScoutData, ScoutedManager, ScoutStanding } from '@/lib/core-app/scout'
import type { Record3, Zone } from '@/lib/core-app/standingsModel'
import type { RailStanding } from '@/lib/core-app/railMatchups'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { messagesFor } from '@/lib/i18n/messages'
import { scoutScreenMessages } from '@/lib/core-app/messages/scoutScreen'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { WarPlanCard } from '@/components/core-app/screens/WarPlanCard'
import { playoffPathText } from '@/components/matchup-shared/PlayoffBracket'
import { playoffBracketMessages } from '@/lib/core-app/messages/playoffBracket'
import { warPlanMessages } from '@/lib/core-app/messages/warPlan'
import type { PlayoffBoard } from '@/lib/core-app/playoffBoardModel'
import type { WarPlanView } from '@/lib/core-app/warPlanModel'
import { buildRoomGrid, type RoomGrid as RoomGridModel, type RoomGridCell } from '@/lib/core-app/scoutRoomGrid'

/**
 * Scout — the first room of the War Room.
 *
 * Every manager in the league, where they stand and how they have played lately, with the one you
 * play this week pinned above the rest and your head-to-head record against them.
 *
 * ── 🛑 WHAT THIS SCREEN REFUSES TO DO ───────────────────────────────────────
 *
 * ❌ IT DOES NOT CHARACTERISE A MANAGER. Every line is a fact from the Standings screen's own table —
 *    seed, record, points, last five results, playoff zone. No label, no score, no "type". See the
 *    loader's header (lib/core-app/scout.ts) for why.
 *
 * ❌ IT DOES NOT COMPUTE A PROJECTION. The matchup's projected score and win odds live on Matchup,
 *    priced through My Team's own lineup rules; a second, simpler number here would disagree with
 *    them. The banner links there instead.
 *
 * ❌ IT DOES NOT HIDE THE BASIS. "Through week 3" is printed before the cards, because it changes how
 *    every record under it reads — the same rule the old coverage line followed.
 */

export type ScoutProps = {
  data: ScoutData
  /**
   * The War Room's other room, and the two screens the opponent banner hands off to.
   *
   * Passed in rather than built here: the league query param belongs to the
   * router, and a screen that assembles its own sibling's href is a screen that
   * can silently disagree with it.
   */
  gamePlanHref: string
  matchupHref: string
  /**
   * The league's standings — where an elimination week's whole field is listed against the cut,
   * with every lineup's projection. The elimination banner links here, not to `matchupHref`: a
   * guillotine league's Matchup screen only says there is no head-to-head, so "Every team against
   * the cut" landed on a page with no teams on it (2026-10-03).
   */
  standingsHref: string
  tradesHref: string
  /**
   * Competitive Edge — every other manager's trade and waiver record. Null to a viewer whose plan
   * does not include it: the server never loaded it, and `edgeAccess` draws the lock in its place.
   */
  edge?: SectionState<ScoutEdge> | null
  edgeAccess?: CoreDepthAccess | null
  /**
   * THIS league's game plan (War Room step 4c), rendered after the opponent banner: who you play,
   * then what you must fix before it locks, then everyone else. A node rather than data so Scout
   * stays a reader of standings and the page decides what Game Plan shows.
   */
  leaguePlan?: ReactNode
  /**
   * War Room phase 2: trades that move your odds in THIS league (warRoomTrades.ts), after the plan —
   * what to fix this week, then what to trade for, then the rivals. A node for the same reason as
   * `leaguePlan`: Scout stays a reader of standings; the page decides what the strategist shows.
   */
  tradeIdeas?: ReactNode
  /**
   * War Room phase 5: the road ahead (WarCampaign) — every game you have left priced both ways, and the
   * tiebreak picture. After the plan and before the trade ideas: what this week decides, then what to
   * trade for. A node for the same reason as `leaguePlan`.
   */
  road?: ReactNode
  /**
   * War Room phase 6: the war chest (WarChest) — FAAB left, yours against every team's. After the trade
   * ideas. A node for the same reason as `leaguePlan`.
   */
  chest?: ReactNode
  /**
   * War Room phase 7: playoff readiness (WarPlayoffReady) — byes, injuries and depth for your playoff
   * weeks. After the road ahead: the season's games, then whether the lineup will be there for the title.
   */
  ready?: ReactNode
  /**
   * War Room phase 8: the race (WarRace) — the teams around the playoff cut, their odds and the schedule
   * each has left. Right after the road ahead: your games, then the teams you are racing.
   */
  race?: ReactNode
  /**
   * War Room phase 3: how this league is won and the plan for next season (WarStrategyBrief), after
   * the trade ideas. A node for the same reason as `leaguePlan`.
   */
  brief?: ReactNode
  /**
   * Elimination formats: your place against the cut this week — the rail's own read (getRailMatchups
   * `standing`), handed down so this banner and the rail cannot disagree. Null outside an elimination
   * week or when the rail could not rank the league.
   */
  eliminationStanding?: RailStanding | null
  /**
   * Your one plan for this league (warPlanModel.ts), first on the page. With it, the opponent card and
   * the manager list move under the folds: the plan already names the opponent. Null keeps the older
   * order (an elimination week, or a league Season Outlook cannot place).
   */
  plan?: WarPlanView | null
  /** Both brackets, for the headline once the playoffs are on. */
  playoffs?: PlayoffBoard | null
}

/**
 * "Sep 21, 2025" / "21 sept 2025" — pinned to Eastern so the server paint and the client agree. One
 * formatter per locale (the catalog's `dayLocale`), built once.
 */
const DAY_FORMATS = new Map<string, Intl.DateTimeFormat>()
function dayFormat(locale: string): Intl.DateTimeFormat {
  let f = DAY_FORMATS.get(locale)
  if (!f) DAY_FORMATS.set(locale, (f = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })))
  return f
}

/**
 * The reader's language, for every part of this screen.
 *
 * ⚠ A CLIENT COMPONENT NOW, FOR THIS. Scout rendered on the server, where the language switch (client
 * state) cannot be read, so the whole room stayed English in Spanish mode (2026-10-03 audit). Its
 * imports were checked first: nothing in its graph is server-only.
 *
 * ⚠ AND MUCH OF IT IS WRITTEN BY A LOADER — the standings basis, every "unavailable" reason, the
 * Competitive Edge reasons — which arrive in English whatever the reader chose. Each goes through
 * `copy`, whose patterns rebuild the templated ones around their values.
 */
function useScoutCopy() {
  const { language } = useOptionalLanguage()
  const m = messagesFor(scoutScreenMessages, language)
  return {
    language,
    m,
    copy: (english: string) => coreUiCopy(english, language),
    day: (iso: string | null): string | null => {
      if (!iso) return null
      const d = new Date(iso)
      return Number.isNaN(d.getTime()) ? null : dayFormat(m.dayLocale).format(d)
    },
  }
}

/**
 * One manager's record as counts — "7 trades · last Sep 21, 2025 · 12 waiver claims won · $64 FAAB
 * left". Facts only, the Competitive Edge contract: nothing here says what kind of trader they are.
 */
function EdgeLine({ m }: { m: ScoutEdgeManager }) {
  const { m: msg, day } = useScoutCopy()
  const parts: string[] = []
  if (m.trades != null) {
    const last = day(m.lastTradeAt)
    parts.push(m.trades === 0 ? msg.edgeNoTrades : msg.edgeTrades(m.trades, last))
  }
  if (m.waiverClaims != null) {
    parts.push(msg.edgeWaiverClaims(m.waiverClaims))
  }
  if (m.faabRemaining != null) {
    const left = Math.round(m.faabRemaining).toLocaleString(getAppIntlLocale())
    parts.push(msg.edgeFaabLeft(left))
  }
  if (parts.length === 0) return null
  return <p className="af-sc-edge af-num">{parts.join(' · ')}</p>
}

/** What the edge counts are measured over — said once, above the cards, like the standings basis. */
function EdgeBasis({ edge, access }: { edge: SectionState<ScoutEdge>; access: CoreDepthAccess | null }) {
  const { language, m, copy, day } = useScoutCopy()
  if (!edge.available) {
    return <p className="af-sc-edge-basis">Competitive Edge: {copy(edge.reason).replace(/\.$/, '')}.</p>
  }
  const t = edge.data.trades
  const w = edge.data.waivers
  const seasons = t.available ? t.data.seasons : []
  const span = seasons.length > 1 ? `${[...seasons].sort()[0]}–${[...seasons].sort().slice(-1)[0]}` : seasons[0] ?? null
  return (
    <p className="af-sc-edge-basis">
      <strong>Competitive Edge</strong> <TopicTip topic="competitiveEdge" />
      {' · '}
      {t.available
        ? m.edgeBasisTrades(span, day(t.data.asOf), t.data.stale)
        : `${m.edgeBasisTradesLabel}: ${copy(t.reason)}`}
      {' · '}
      {w.available
        ? m.edgeBasisWaivers(w.data.season, w.data.stale)
        : `${m.edgeBasisWaiversLabel}: ${copy(w.reason)}`}
      .{access ? <> <FreeUntilNote access={access} lang={language} /></> : null}
    </p>
  )
}

const ZONE_TONE: Record<Zone, 'good' | 'warn' | 'bad' | 'info'> = {
  bye: 'good',
  playoff: 'good',
  bubble: 'warn',
  out: 'info',
  eliminated: 'bad',
}

/**
 * Where a team stands in an ELIMINATION week — the only zones such a league has.
 *
 * 🛑 AN ELIMINATION LEAGUE HAS NO PLAYOFFS. The cards labelled every team from the season table's
 * playoff zones — "Bye spot", "Playoff spot", "Outside the playoffs" — in a guillotine league (owner's
 * report, 2026-10-03). What a card should speak to is this week's cut: chopped already, in the bottom
 * of the live field this week (`RailStanding.bubble`, the banner's own ordering), or safe.
 */
type ElimStatus = 'safe' | 'bubble' | 'eliminated'
const ELIM_TONE: Record<ElimStatus, 'good' | 'warn' | 'bad'> = { safe: 'good', bubble: 'warn', eliminated: 'bad' }

/**
 * A chopped team is Eliminated. A live team is On the bubble or Safe by THIS week's ordering — and
 * when the week cannot be ranked yet (no standing from the rail), nothing is said rather than a guess.
 */
function elimStatusOf(m: ScoutedManager, standing: RailStanding | null): ElimStatus | null {
  if (m.eliminated) return 'eliminated'
  if (!standing?.bubble) return null
  return standing.bubble.includes(m.managerId) ? 'bubble' : 'safe'
}

function recordText(r: Record3): string {
  return `${r.wins}-${r.losses}${r.ties > 0 ? `-${r.ties}` : ''}`
}

/** Points with one decimal, pinned to en-US so the server and any client agree on the separator. */
function points(n: number): string {
  return n.toLocaleString(getAppIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

/*
 * ⚠ "ON THE PLAYOFF LINE" READ AS A CONTRADICTION beside "Outside the playoffs" on the live page: the
 * zone is where the tiebreak puts the team, games-back is the record alone, and a team level on record
 * with the last playoff spot can sit either side of it. Say what the number is — tied, behind, ahead —
 * in games, so the two lines read as two facts. The wording is `gamesBack` in the screen's catalog.
 */

/** Last five head-to-head results as chips — the letters carry the meaning, the colour only repeats it. */
function Form({ form }: { form: ScoutStanding['form'] }) {
  const { m } = useScoutCopy()
  if (form.length === 0) return null
  return (
    <span className="af-sc-form" aria-label={m.formAria(form.length, form.join(' '))}>
      {form.map((r, i) => (
        <span key={i} className="af-sc-form-r" data-r={r} aria-hidden>
          {r}
        </span>
      ))}
    </span>
  )
}

function Facts({ s }: { s: ScoutStanding }) {
  const { m } = useScoutCopy()
  return (
    <dl className="af-sc-facts">
      <div>
        <dt>{m.factSeed}</dt>
        <dd className="af-num">#{s.seed}</dd>
      </div>
      <div>
        <dt>{m.factRecord}</dt>
        <dd className="af-num">{recordText(s.record)}</dd>
      </div>
      <div>
        <dt>{m.factPointsFor}</dt>
        <dd className="af-num">{points(s.pointsFor)}</dd>
      </div>
      <div>
        <dt>{m.factPower}</dt>
        <dd className="af-num">#{s.powerRank}</dd>
      </div>
    </dl>
  )
}

function ManagerCard({
  m,
  leagueId,
  tradesHref,
  edge,
  elimination = null,
}: {
  m: ScoutedManager
  /** For the manager card ("Full record"). */
  leagueId: string
  tradesHref: string
  edge: ScoutEdgeManager | null
  /** Set in an elimination league: the card shows Safe / On the bubble / Eliminated, never a playoff zone. */
  elimination?: { status: ElimStatus | null } | null
}) {
  const { m: msg } = useScoutCopy()
  const s = m.standing
  return (
    <li>
      <article
        className="af-card af-sc-card"
        data-opponent={m.isNextOpponent || undefined}
        data-you={m.isYou || undefined}
        data-eliminated={m.eliminated ? 'true' : undefined}
      >
        <header className="af-sc-card-head">
          {m.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="af-sc-face" src={m.avatarUrl} alt="" width={36} height={36} loading="lazy" />
          ) : (
            <span className="af-sc-face af-sc-face--none" aria-hidden>
              {m.teamName.charAt(0).toUpperCase()}
            </span>
          )}

          <span className="af-sc-who">
            <span className="af-sc-team">{m.teamName}</span>
            <span className="af-sc-owner">{m.ownerName ?? msg.ownerUnnamed}</span>
          </span>

          {m.eliminated ? (
            <span className="af-sc-tag" data-sev="out">
              {msg.tagOut(m.eliminated.week)}
            </span>
          ) : m.isNextOpponent ? (
            <span className="af-sc-tag" data-sev="bad">
              {msg.tagThisWeek}
            </span>
          ) : m.isYou ? (
            <span className="af-sc-tag" data-sev="info">
              {msg.tagYou}
            </span>
          ) : null}
        </header>

        {s ? (
          <>
            <Facts s={s} />
            <p className="af-sc-line">
              {elimination ? (
                elimination.status ? (
                  <span className="af-sc-zone" data-tone={ELIM_TONE[elimination.status]} data-elim={elimination.status}>
                    {msg.elimLabel(elimination.status)}
                  </span>
                ) : null
              ) : (
                <span className="af-sc-zone" data-tone={ZONE_TONE[s.zone]}>
                  {msg.zoneLabel(s.zone)}
                </span>
              )}
              {/* Games back is a playoff-line measure; an elimination league has no line to be back of. */}
              {!elimination && s.gamesBack != null ? <span className="af-num">{msg.gamesBack(s.gamesBack)}</span> : null}
              <Form form={s.form} />
            </p>
          </>
        ) : (
          <p className="af-sc-unavailable">{msg.notOnStandings}</p>
        )}

        {/* Dynasty: the dynasty War Room's own pick read, as a count — facts, never a valuation label. */}
        {m.picks ? (
          <p className="af-sc-picks af-num">
            {m.picks.count === 0 ? msg.picksNone : msg.picksHeld(m.picks.count, m.picks.early)}
          </p>
        ) : null}

        {edge ? <EdgeLine m={edge} /> : null}

        {/* No trade with yourself, and none with a chopped team — its roster has gone to waivers. */}
        {m.isYou ? null : (
          <footer className="af-sc-card-foot">
            {/*
              Their whole record as facts — trades by position, waivers, past drafts (2026-11-16). The
              card checks the plan on the server and draws the lock without it.
            */}
            <ManagerRecordButton leagueId={leagueId} teamExternalId={m.managerId} managerName={m.ownerName ?? m.teamName} />
            {/*
              The Trade Center grades a deal with them, and its Competitive Edge section binds their
              trade record to the positions in that deal — more than the counts above can say.
            */}
            {m.eliminated ? null : (
              <Link className="af-sc-cta" href={tradesHref}>
                {msg.buildTrade} &rarr;
              </Link>
            )}
          </footer>
        )}
      </article>
    </li>
  )
}

function OpponentBanner({ data, matchupHref, tradesHref }: { data: ScoutData; matchupHref: string; tradesHref: string }) {
  const { m } = useScoutCopy()
  const opp = data.opponent
  if (!opp) return null
  const them = data.managers.available ? data.managers.data.find((m) => m.managerId === opp.managerId) ?? null : null
  const youStanding = data.you?.standing ?? null
  const h2h = opp.headToHead

  return (
    <section className="af-frame af-sc-vs" aria-labelledby="af-sc-vs-h">
      <h2 className="af-label af-sc-vs-label" id="af-sc-vs-h">
        {m.thisWeek}
        {data.week ? m.weekSuffix(data.week.week) : ''}
      </h2>
      <div className="af-sc-vs-sides">
        <div className="af-sc-vs-side" data-side="you">
          <span className="af-sc-vs-name">{data.you?.teamName ?? m.youFallback}</span>
          <span className="af-sc-vs-meta af-num">
            {youStanding ? `#${youStanding.seed} · ${recordText(youStanding.record)}` : m.notOnTableYet}
          </span>
        </div>
        <span className="af-sc-vs-v" aria-hidden>
          vs
        </span>
        <div className="af-sc-vs-side" data-side="them">
          <span className="af-sc-vs-name">{opp.teamName}</span>
          <span className="af-sc-vs-meta af-num">
            {them?.standing ? `#${them.standing.seed} · ${recordText(them.standing.record)}` : m.notOnTableYet}
          </span>
          {them?.standing ? <Form form={them.standing.form} /> : null}
        </div>
      </div>
      <p className="af-sc-vs-h2h">
        {h2h ? (
          <>
            {m.h2hBefore}
            <span className="af-num">{recordText(h2h)}</span>
            {m.h2hAfter}
          </>
        ) : (
          m.h2hNone
        )}
      </p>
      <div className="af-sc-vs-links">
        <Link className="af-sc-cta af-sc-cta--primary" href={matchupHref}>
          {m.projectedLink} &rarr;
        </Link>
        <Link className="af-sc-cta" href={tradesHref}>
          {m.buildTrade} &rarr;
        </Link>
      </div>
    </section>
  )
}

/**
 * An elimination week has no opponent — it has a cut. Your rank and your margin over the lowest team,
 * from the rail's read; "projected" said out loud before a snap is played, because then the rank comes
 * from projections, not points.
 */
function EliminationBanner({ data, standing, standingsHref }: { data: ScoutData; standing: RailStanding | null; standingsHref: string }) {
  const { m } = useScoutCopy()
  const me = data.managers.available ? data.managers.data.find((m) => m.isYou) ?? null : null
  if (me?.eliminated) {
    return (
      <section className="af-frame af-sc-vs" data-elimination="out" aria-labelledby="af-sc-vs-h">
        <h2 className="af-label af-sc-vs-label" id="af-sc-vs-h">
          {m.eliminationLeague}
        </h2>
        <p className="af-sc-vs-h2h">
          {m.chopped(me.eliminated.week)}
        </p>
      </section>
    )
  }
  return (
    <section className="af-frame af-sc-vs" data-elimination="alive" aria-labelledby="af-sc-vs-h">
      <h2 className="af-label af-sc-vs-label" id="af-sc-vs-h">
        {m.eliminationWeek}
        {data.week ? m.weekSuffix(data.week.week) : ''}
      </h2>
      {standing ? (
        <p className="af-sc-vs-h2h af-num">
          {m.youAre} <strong>#{standing.rank}</strong> {m.of} {standing.outOf}
          {standing.overCut == null ? m.atCutLine : m.overCut(standing.overCut)}
          {standing.basis === 'projected' ? m.projectedNote : ''}{' '}
          {/* Beside the h2, not in it: the h2 names the section (aria-labelledby). */}
          <TopicTip topic="scoutEliminationStanding" />
        </p>
      ) : (
        <p className="af-sc-vs-h2h">
          {m.cutUnreadable}{' '}
          <TopicTip topic="scoutEliminationStanding" />
        </p>
      )}
      <div className="af-sc-vs-links">
        <Link className="af-sc-cta af-sc-cta--primary" href={standingsHref}>
          {m.everyTeamVsCut} &rarr;
        </Link>
      </div>
    </section>
  )
}

/**
 * The room at a glance: every live team's rank in this league, column by column, shaded stronger to
 * weaker (lib/core-app/scoutRoomGrid.ts). The number in each cell carries the reading; the shade only
 * repeats it, so the grid reads the same without colour.
 */
function RoomGrid({ grid }: { grid: RoomGridModel }) {
  const { m } = useScoutCopy()
  const tiers = [1, 2, 3, 4, 5] as const
  return (
    <section className="af-frame af-sc-room" aria-labelledby="af-sc-room-h">
      <header className="af-sc-room-head">
        <div>
          <h2 className="af-sc-room-title" id="af-sc-room-h">
            {m.roomGridTitle}
          </h2>
          <p className="af-sc-room-sub">{m.roomGridSub(grid.outOf)}</p>
        </div>
        <div className="af-sc-room-legend" aria-label={m.roomGridLegendAria}>
          <span>{m.roomGridStronger}</span>
          {tiers.map((t) => (
            <span key={t} className="af-sc-room-swatch" data-tier={t} aria-hidden />
          ))}
          <span>{m.roomGridWeaker}</span>
        </div>
      </header>
      <div className="af-sc-room-body">
        <div className="af-sc-room-scroll">
          <table className="af-sc-room-table">
            <thead>
              <tr>
                <th scope="col" className="af-sc-room-team-h">
                  {m.roomGridTeam}
                </th>
                {grid.columns.map((c) => (
                  <th key={c} scope="col">
                    {m.roomGridColumn(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row) => (
                <tr key={row.managerId} data-you={row.isYou || undefined} data-opponent={row.isNextOpponent || undefined}>
                  <th scope="row" className="af-sc-room-team">
                    <span className="af-sc-room-name">{row.teamName}</span>
                    {row.isYou ? <span className="af-sc-room-you">{m.tagYou}</span> : null}
                  </th>
                  {row.cells.map((cell) => (
                    <td
                      key={cell.column}
                      className="af-sc-room-cell af-num"
                      data-tier={cell.tier}
                      title={m.roomGridCellAria(row.teamName, m.ordinal(cell.rank), grid.outOf, m.roomGridColumnLong(cell.column))}
                    >
                      {cell.rank}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {grid.you ? (
          <div className="af-sc-room-tiles">
            <RoomTile label={m.yourStrongest} cell={grid.you.strongest} outOf={grid.outOf} tone="good" />
            <RoomTile label={m.yourWeakest} cell={grid.you.weakest} outOf={grid.outOf} tone="bad" />
          </div>
        ) : null}
      </div>
    </section>
  )
}

function RoomTile({ label, cell, outOf, tone }: { label: string; cell: RoomGridCell; outOf: number; tone: 'good' | 'bad' }) {
  const { m } = useScoutCopy()
  return (
    <div className="af-sc-room-tile" data-tone={tone}>
      <span className="af-sc-room-tile-label">{label}</span>
      <span className="af-sc-room-tile-value">
        <span className="af-sc-room-tile-rank af-num">{m.ordinal(cell.rank)}</span>
        <span className="af-sc-room-tile-of af-num">{m.roomGridOf(outOf)}</span>
      </span>
      <span className="af-sc-room-tile-note">{m.roomGridColumn(cell.column)}</span>
    </div>
  )
}

/** One line on what this format changes about the screen, when it changes anything. */
function FormatNote({ format }: { format: ScoutData['format'] }) {
  const { m, copy } = useScoutCopy()
  if (format.bestBall) {
    return (
      <p className="af-sc-format">
        {m.bestBallNote}
      </p>
    )
  }
  if (format.dynasty && format.picks) {
    if (format.picks.state === 'missing') {
      return (
        <p className="af-sc-format">
          {m.dynastyPicksMissing}
        </p>
      )
    }
    if (format.picks.state === 'partial' && format.picks.note) {
      return (
        <p className="af-sc-format">
          {m.dynastyPicksLabel}: {copy(format.picks.note)}
        </p>
      )
    }
  }
  return null
}

/**
 * ⚠ HOW MANY MANAGER CARDS SHOW BEFORE "SHOW ALL" (2026-11-10 phone pass). Live at 375px the twelve cards
 * were 4,633px of a 7,094px War Room. The list arrives with this week's opponent first, then the table,
 * so the first four are the opponent and the top of the league.
 */
export const SCOUT_CARDS_PREVIEW = 4

export function Scout({
  data,
  gamePlanHref,
  matchupHref,
  standingsHref,
  tradesHref,
  edge = null,
  edgeAccess = null,
  leaguePlan = null,
  tradeIdeas = null,
  road = null,
  chest = null,
  ready = null,
  race = null,
  brief = null,
  eliminationStanding = null,
  plan = null,
  playoffs = null,
}: ScoutProps) {
  const edgeBy = edge?.available ? edge.data.byManager : null
  const { language, m, copy } = useScoutCopy()
  const [showAllManagers, setShowAllManagers] = useState(false)
  const roomGrid = data.managers.available ? buildRoomGrid(data.managers.data) : null
  /*
   * 2026-11-14: the h1 says who you play and where you both stand. "Scout · ‹league›" said only where
   * you were. A league with no game this week says where you stand; one with no table keeps the old title.
   */
  const placed = data.managers.available ? data.managers.data.filter((x) => x.standing).length : 0
  const youSeed = data.you?.standing?.seed ?? null
  const oppStanding =
    data.opponent && data.managers.available
      ? (data.managers.data.find((x) => x.managerId === data.opponent!.managerId)?.standing ?? null)
      : null
  const wp = messagesFor(warPlanMessages, language)
  const bracketLine = playoffs && playoffs.state !== 'projected' ? playoffPathText(playoffs, messagesFor(playoffBracketMessages, language)) : null
  const title = bracketLine
    ? bracketLine
    : data.opponent
    ? m.headVs(data.opponent.teamName, oppStanding?.seed ?? null, oppStanding ? recordText(oppStanding.record) : null, youSeed, placed)
    : youSeed != null && placed > 0
      ? m.headStanding(data.league.name, youSeed, placed)
      : `Scout · ${data.league.name}`
  /* The information that is not a move this week, folded under one summary. */
  const hasMore = Boolean(roomGrid || road || race || ready || chest || brief)
  const opponentCard = <OpponentBanner data={data} matchupHref={matchupHref} tradesHref={tradesHref} />
  const managers = (
    <>
      {/*
        ⚠ BEFORE THE CARDS, ALWAYS. What the records are measured over changes how every one of them
        reads; a basis printed after the evidence is a caveat that arrives too late.
      */}
      {/* Only beside a list: with no managers the list's own reason is the whole story, said once. */}
      {data.managers.available ? (
        <p className="af-sc-basis" data-available={data.basis.available || undefined}>
          {data.basis.available ? (
            <>
              {m.standingsThroughWeek} <span className="af-num">{data.basis.data.throughWeek}</span>{' '}
              {m.of} <span className="af-num">{data.basis.data.season}</span>
              {data.basis.data.seasonComplete ? m.seasonFinal : ''}. {copy(data.basis.data.orderBasis)}{' '}
              <TopicTip topic="scoutCardLegend" />
            </>
          ) : (
            <>
              {m.noStandingsYet}: {copy(data.basis.reason).replace(/\.$/, '')}.
            </>
          )}
        </p>
      ) : null}

      {/*
        Competitive Edge, once, above the cards. A viewer without the plan sees the lock in its place —
        and was never sent the counts (loadScoutEdgeForScreen returns null for them).
      */}
      {data.managers.available ? (
        edgeAccess && !edgeAccess.unlocked ? (
          <CoreDepthLock
            access={edgeAccess}
            what={m.edgeLockWhat}
            lang={language}
          />
        ) : edge ? (
          <EdgeBasis edge={edge} access={edgeAccess} />
        ) : null
      ) : null}

      {data.managers.available ? (
        <>
        <ul className="af-sc-list" id="af-sc-list">
          {(showAllManagers ? data.managers.data : data.managers.data.slice(0, SCOUT_CARDS_PREVIEW)).map((manager) => (
            <ManagerCard
              key={manager.managerId}
              m={manager}
              leagueId={data.league.id}
              tradesHref={tradesHref}
              edge={manager.isYou ? null : (edgeBy?.[manager.managerId] ?? null)}
              elimination={data.format.elimination ? { status: elimStatusOf(manager, eliminationStanding) } : null}
            />
          ))}
        </ul>
        {data.managers.data.length > SCOUT_CARDS_PREVIEW ? (
          <button
            type="button"
            className="af-sc-cards-toggle"
            aria-expanded={showAllManagers}
            aria-controls="af-sc-list"
            onClick={() => setShowAllManagers((open) => !open)}
          >
            {showAllManagers ? m.showFewerManagers : m.showAllManagers(data.managers.data.length)}
          </button>
        ) : null}
        </>
      ) : (
        <section className="af-frame af-sc-section">
          <p className="af-sc-unavailable">{copy(data.managers.reason)}</p>
        </section>
      )}
    </>
  )
  return (
    <div className="af-sc">
      <PageHeader
        className="af-frame af-sc-head"
        headlineClassName="af-sc-head-text"
        eyebrowClassName="af-sc-eyebrow"
        titleClassName="af-sc-title"
        subClassName="af-sc-blurb"
        eyebrow={m.eyebrowLeague(data.league.name)}
        title={title}
        sub={
          <>
            {plan ? wp.purpose : m.blurb}
            {data.week ? m.blurbWeek(data.week.week, data.week.seasonYear) : ''}
          </>
        }
        actions={
          /*
            The War Room's other room. Scout is about WHO you are playing; Game
            Plan is about what you must do before kickoff — different questions,
            so they are two rooms rather than one crowded screen.
            This league's plan is on this page now (step 4c); the link is to every league's.
          */
          <Link className="af-sc-switch" href={gamePlanHref}>
            {m.everyLeaguePlan} &rarr;
          </Link>
        }
      />

      {data.format.elimination ? (
        <EliminationBanner data={data} standing={eliminationStanding} standingsHref={standingsHref} />
      ) : plan ? (
        <WarPlanCard plan={plan} />
      ) : (
        opponentCard
      )}

      <FormatNote format={data.format} />

      {/*
        2026-11-14: your three moves first — who you play (above), what to fix before it locks, who to trade
        with — and everything else under one fold. Eleven sections ran in a row before, and the two you act
        on sat fourth and seventh.
      */}
      {/* No game left means no lineup to fix, and closed trades mean no trade ideas (or lock) to show. */}
      {plan && !plan.hasGame ? null : leaguePlan}

      {plan?.tradesClosed ? null : tradeIdeas}

      {/*
        2026-11-20: the shared "More detail" fold (MoreDetail.tsx) — the same word and look on every /core
        page. "More about this league" was this page's own name for it; its contents line ("the table, the
        road ahead, the race…") is now the `note`. Closed by default, as before. Contents unchanged.
      */}
      {hasMore ? (
        <MoreDetail className="af-sc-more" testId="war-room-more" note={plan ? wp.more : m.moreHint}>
          <div className="af-sc-more-body">
            {plan ? opponentCard : null}
            {roomGrid ? <RoomGrid grid={roomGrid} /> : null}
            {road}
            {race}
            {ready}
            {chest}
            {brief}
          </div>
        </MoreDetail>
      ) : null}

      {plan && data.managers.available ? (
        <details className="af-sc-managers-fold" data-testid="war-room-managers">
          <summary>
            <span data-testid="war-room-managers-title">{m.managersTitle}</span> <small>{wp.managersHint}</small>
          </summary>
          {managers}
        </details>
      ) : (
        <>
      {data.managers.available ? (
        <h2 className="af-sc-managers-title" data-testid="war-room-managers-title">
          {m.managersTitle}
        </h2>
      ) : null}

          {managers}
        </>
      )}
    </div>
  )
}

export default Scout
