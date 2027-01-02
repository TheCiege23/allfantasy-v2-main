'use client'

import {
  LEAGUE_WEEK_UNIT,
  type ReadyChimmyScenario,
  type ReadyStartSitScenario,
  type ReadyTradeScenario,
  type ReadyWaiverScenario,
  type ScenarioPlayer,
} from '@/lib/chimmy/tradeScenarioTypes'
import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { fantasyCalcPricesPosition } from '@/lib/fantasycalc-credit'
import { tradePickBasis } from '@/lib/chimmy/sharedTradeReviewText'
import { tradeDecisionRecommendation } from '@/lib/chimmy/tradeDecisionRecommendation'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chimmyScenarioMessages } from '@/lib/core-app/messages/chimmyScenario'
import { tradeReasonText } from '@/lib/chimmy/tradeReasonText'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * A scenario's before/after, rendered under the answer that discussed it — a trade, a waiver
 * add/drop, or a start/sit.
 *
 * Chimmy item 8. The route computes these from the league's real rosters (`meta.scenario`); the
 * prose answer is the model's reading of it. Showing the numbers themselves means a reader can
 * check the answer against what it was built from, instead of trusting a paraphrase.
 *
 * ⚠ EVERY LINEUP ROW IS ONE WEEK UNDER THE LEAGUE'S OWN RULES, AND SAYS SO. The trade row was
 * AllFantasy points per game (full PPR in every league) until 2026-09-17; the old unit is still
 * labelled if an older scenario arrives, so a number is never shown under the wrong name.
 *
 * ⚠ THE LAST ROW SAYS "NOT COMPUTED" ON PURPOSE. Playoff odds are the number people most want and
 * the one nothing here can produce honestly for a hypothetical move. Leaving the row out would read
 * as "not relevant"; a dash would read as "zero change".
 *
 * ⚠ SAME `af-cm-*` IDIOM AND TOKENS AS `ChimmyEvidence`, for the reason that file records: this
 * drawer has no Tailwind, and a delta's colour carries meaning, so every state is a token that the
 * light-mode clamp rewrites consistently — and each also differs in sign text, so the direction
 * survives a monochrome render.
 */

const label = (p: ScenarioPlayer) => (p.position ? `${p.name} (${p.position})` : p.name)

function fmt(n: number | null | undefined, digits: number): string {
  return n == null ? '—' : n.toLocaleString(getAppIntlLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

type ScenarioMessages = (typeof chimmyScenarioMessages)['en']

function useScenarioMessages(): { m: ScenarioMessages; language: string } {
  const { language } = useOptionalLanguage()
  return { m: messagesFor(chimmyScenarioMessages, language), language }
}

const unitLabel = (m: ScenarioMessages, unit: string | undefined, week?: number) =>
  !unit
    ? null
    : unit === 'projected_points_per_game'
      ? m.ptsPerGame
      : unit === LEAGUE_WEEK_UNIT
        ? week != null
          ? m.leaguePtsWk(week)
          : m.leaguePtsThisWeek
        : unit.replace(/_/g, ' ')

function Delta({ value, digits }: { value: number | null; digits: number }) {
  if (value == null) return <span className="af-cm-scn-delta">—</span>
  const direction = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
  const text = `${value > 0 ? '+' : ''}${fmt(value, digits)}`
  return (
    <span className="af-cm-scn-delta af-num" data-direction={direction}>
      {text}
    </span>
  )
}

function UnfilledNote({ slots }: { slots: string[] }) {
  const { m } = useScenarioMessages()
  if (slots.length === 0) return null
  return (
    <p className="af-cm-scn-note" data-testid="chimmy-scenario-unfilled">
      {m.unfilled(slots.join(', '), slots.length)}
    </p>
  )
}

function PlayoffRow({ reason, what }: { reason: string; what: 'notComputedTrade' | 'notComputedMove' | 'notComputedLineup' }) {
  const { m } = useScenarioMessages()
  return (
    <tr data-row="playoff">
      <th scope="row">{m.playoffOdds}</th>
      <td colSpan={3} className="af-cm-scn-na" title={reason}>
        {m[what]}
      </td>
    </tr>
  )
}

export function ChimmyScenarioCard({ scenario }: { scenario: ReadyChimmyScenario }) {
  if (scenario.kind === 'waiver') return <WaiverScenarioCard scenario={scenario} />
  if (scenario.kind === 'start_sit') return <StartSitScenarioCard scenario={scenario} />
  return <TradeScenarioCard scenario={scenario} />
}

function TradeScenarioCard({ scenario }: { scenario: ReadyTradeScenario }) {
  const { m, language } = useScenarioMessages()
  const unit = unitLabel(m, scenario.lineup?.unit, scenario.lineupWeek ?? undefined)
  const season = scenario.leagueAdvice?.you?.season
  const playoff = season?.currentPlayoffPct != null
    ? { before: season.currentPlayoffPct, after: season.offerPlayoffPct ?? null }
    : scenario.playoffOdds.available ? scenario.playoffOdds : null
  const playoffBasis = season?.forecastBasis ?? (scenario.leagueAdvice ? scenario.leagueAdvice.forecastGaps?.[0] : scenario.playoffOdds.reason)
  const recommendation = tradeDecisionRecommendation(scenario)
  const verdict = recommendation.startsWith('NO:') ? 'NO' : recommendation.startsWith('COUNTER:') ? 'COUNTER' : recommendation.startsWith('YES,') ? 'YES' : 'HOLD'
  const reason = recommendation.replace(/^(?:HOLD:|NO:|COUNTER:|COUNTER \/ HOLD:|YES, on verified value and this week's roster fit:|YES,)\s*/, '')
  return (
    <div className="af-cm-scn" data-testid="chimmy-scenario" data-kind="trade">
      <div className="af-cm-verdict" data-verdict={verdict}>
        <span className="af-cm-verdict-label">{m.recommendation}</span>
        <strong>{m[verdict]}</strong>
        <p>{tradeReasonText(reason, language)}</p>
      </div>
      <div className="af-cm-scn-title">{m.withPartner(scenario.partnerTeamName)}</div>
      <div className="af-cm-scn-sides">
        {[{ title: m.give, players: scenario.give }, { title: m.receive, players: scenario.get }].map(side => (
          <section className="af-cm-scn-side" key={side.title} aria-label={side.title}>
            <h3 className="af-cm-scn-label">{side.title}</h3>
            <ul className="af-cm-trade-assets">{side.players.map(p => <li key={p.playerId}>
              <span className="af-cm-asset-icon" aria-hidden>{p.playerId.startsWith('pick:') ? m.pick : p.position ?? '•'}</span>
              <span><strong>{p.name}</strong>{p.position ? <small>{p.position}</small> : null}</span>
            </li>)}</ul>
          </section>
        ))}
      </div>

      <table className="af-cm-scn-table">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">{m.before}</th>
            <th scope="col">{m.after}</th>
            <th scope="col">{m.change}</th>
          </tr>
        </thead>
        <tbody>
          <tr data-row="value">
            <th scope="row">
              {m.value}{scenario.value.grade ? <span className="af-cm-scn-grade"> · {scenario.value.grade}</span> : null}
            </th>
            {/* "Before" is what you hold (and send); "after" is what you would hold instead. */}
            <td className="af-num">{fmt(scenario.value.given, 0)}</td>
            <td className="af-num">{fmt(scenario.value.received, 0)}</td>
            <td>
              <Delta value={scenario.value.delta} digits={0} />
            </td>
          </tr>
          <LineupRow lineup={scenario.lineup} unavailable={scenario.lineupUnavailable} unit={unit} />
          {playoff ? <tr data-row="playoff">
            <th scope="row">{m.playoffEstimate}</th><td>{fmt(playoff.before, 1)}%</td>
            {playoff.after == null ? <td colSpan={2} className="af-cm-scn-na">{m.offerUnavailable}</td>
              : <><td>{fmt(playoff.after, 1)}%</td><td><Delta value={playoff.after - playoff.before} digits={1} /> pp</td></>}
          </tr> : <PlayoffRow reason={playoffBasis ?? m.noPlayoffScenario} what="notComputedTrade" />}
          {scenario.depthChanges?.map(d => <tr key={d.position}><th scope="row">{m.depth(d.position)}</th><td>{d.before}</td><td>{d.after}</td><td><Delta value={d.after - d.before} digits={0} /></td></tr>)}
        </tbody>
      </table>
      <details className="af-cm-scn-assumptions">
        <summary>{m.basis}</summary>
        <p>{scenario.value.basis ?? m.yourChart}</p>
        {playoffBasis && <p>{playoffBasis}</p>}
        {scenario.value.pickEvidence?.map((note, i) => <p key={i}>{note}</p>)}
        {tradePickBasis(scenario) === 'round' && <p>{m.roundAverages}</p>}
      </details>

      {scenario.value.coverageStatus !== 'complete' ? (
        <p className="af-cm-scn-note" data-testid="chimmy-scenario-coverage">
          {(scenario.value.coverageStatus === 'partial' ? m.coveragePartial : m.coverageBlocked)(Math.round(scenario.value.coveragePct))}
        </p>
      ) : null}
    </div>
  )
}

function LineupRow({
  lineup,
  unavailable,
  unit,
}: {
  lineup: ReadyTradeScenario['lineup']
  unavailable: string | null
  unit: string | null
}) {
  const { m } = useScenarioMessages()
  return (
    <tr data-row="lineup">
      <th scope="row">{m.lineup}{unit ? <span className="af-cm-scn-unit"> ({unit})</span> : null}</th>
      {lineup ? (
        <>
          <td className="af-num">{fmt(lineup.before, 1)}</td>
          <td className="af-num">{fmt(lineup.after, 1)}</td>
          <td>
            <Delta value={lineup.delta} digits={1} />
          </td>
        </>
      ) : (
        <td colSpan={3} className="af-cm-scn-na" title={unavailable ?? undefined}>
          {m.notComputed(unavailable)}
        </td>
      )}
    </tr>
  )
}

function WaiverScenarioCard({ scenario }: { scenario: ReadyWaiverScenario }) {
  const { m } = useScenarioMessages()
  const wk = scenario.week.week
  const unit = unitLabel(m, LEAGUE_WEEK_UNIT, wk)
  const pts = (p: { points: number | null }) => (p.points == null ? m.noProjection(wk) : m.ptsWk(fmt(p.points, 1), wk))
  return (
    <div className="af-cm-scn" data-testid="chimmy-scenario" data-kind="waiver">
      <div className="af-cm-scn-title">
        {m.waiverTitle}{scenario.source === 'engine_top_claim' ? m.waiverTopClaim : ''}
      </div>
      <div className="af-cm-scn-sides">
        <span className="af-cm-scn-side">
          <span className="af-cm-scn-label">{m.add}</span> {label(scenario.add)}
          <span className="af-cm-scn-unit af-num"> · {pts(scenario.add)}</span>
        </span>
        <span className="af-cm-scn-side">
          <span className="af-cm-scn-label">{m.drop}</span>{' '}
          {scenario.drop ? (
            <>
              {label(scenario.drop)}
              <span className="af-cm-scn-unit af-num"> · {pts(scenario.drop)}</span>
            </>
          ) : (
            m.nobody
          )}
        </span>
      </div>

      <table className="af-cm-scn-table">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">{m.before}</th>
            <th scope="col">{m.after}</th>
            <th scope="col">{m.change}</th>
          </tr>
        </thead>
        <tbody>
          <LineupRow lineup={scenario.lineup} unavailable={scenario.lineupUnavailable} unit={unit} />
          <PlayoffRow reason={scenario.playoffOdds.reason} what="notComputedMove" />
        </tbody>
      </table>

      <p className="af-cm-scn-note" data-testid="chimmy-scenario-one-week">
        {m.oneWeek(wk)}
      </p>
      <UnfilledNote slots={scenario.unfilledSlots} />
      {scenario.engine && (scenario.engine.compositeScore != null || scenario.engine.faabBid != null) ? (
        <p className="af-cm-scn-note" data-testid="chimmy-scenario-engine">
          {m.engine(scenario.engine.compositeScore != null ? Math.round(scenario.engine.compositeScore) : null, scenario.engine.faabBid ?? null)}
        </p>
      ) : null}
      {scenario.engine?.faabBid != null && fantasyCalcPricesPosition(scenario.add.position) ? <FantasyCalcCredit style={{ marginTop: 4 }} /> : null}
      {scenario.rosterRoomUnchecked ? (
        <p className="af-cm-scn-note" data-testid="chimmy-scenario-room">
          {m.noDrop}
        </p>
      ) : null}
    </div>
  )
}

function StartSitScenarioCard({ scenario }: { scenario: ReadyStartSitScenario }) {
  const { m } = useScenarioMessages()
  const wk = scenario.week.week
  const unit = unitLabel(m, scenario.unit, wk)
  const [a, b] = scenario.options
  const pick = scenario.options.find((o) => o.playerId === scenario.startPlayerId) ?? null
  const verdict = scenario.contested
    ? m.start(pick?.name ?? '')
    : a.inBestLineup && b.inBestLineup
      ? m.startBoth
      : m.startNeither
  return (
    <div className="af-cm-scn" data-testid="chimmy-scenario" data-kind="start_sit">
      <div className="af-cm-scn-title">{m.startSit(verdict)}</div>
      <table className="af-cm-scn-table">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">{m.wkPts(wk)}</th>
            <th scope="col">{m.bestLineup}</th>
            <th scope="col">{m.ifStarted(unit)}</th>
          </tr>
        </thead>
        <tbody>
          {scenario.options.map((o) => (
            <tr key={o.playerId} data-row="option" data-pick={o.playerId === scenario.startPlayerId ? 'true' : undefined}>
              <th scope="row">{label(o)}</th>
              <td className="af-num">{fmt(o.points, 1)}</td>
              <td>{o.inBestLineup ? m.in : m.out}</td>
              <td className="af-num">{fmt(o.lineupIfStarted, 1)}</td>
            </tr>
          ))}
          {scenario.contested ? (
            <tr data-row="difference">
              <th scope="row">{m.difference}</th>
              <td colSpan={2} />
              <td>
                <Delta value={scenario.delta} digits={1} />
              </td>
            </tr>
          ) : null}
          <PlayoffRow reason={scenario.playoffOdds.reason} what="notComputedLineup" />
        </tbody>
      </table>
      <p className="af-cm-scn-note" data-testid="chimmy-scenario-not-modelled">
        {m.notModelled(wk)}
      </p>
      <UnfilledNote slots={scenario.unfilledSlots} />
      {scenario.unpricedExcluded > 0 ? (
        <p className="af-cm-scn-note">
          {m.leftOut(scenario.unpricedExcluded, wk)}
        </p>
      ) : null}
    </div>
  )
}
