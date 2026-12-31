import Link from 'next/link'
import type { ReactNode } from 'react'
import type {
  CareerSeasonLine,
  CareerTradeMoment,
  CareerTradeStory,
  LeagueCareerResult,
  LeagueGrade,
} from '@/lib/core-app/leagueCareer'
import type { SectionState } from '@/lib/core-app/leagueHome'
import { CareerAskChimmy } from '@/components/core-app/career/CareerAskChimmy'
import { LegacyStakes } from '@/components/core-app/career/LegacyStakes'
import { leagueCareerChimmyPrompts, leagueWeeklyCareerChimmyPrompts } from '@/lib/core-app/careerChimmy'
import { computeLeagueMilestones } from '@/lib/core-app/careerMilestones'
import { TopicTip } from '@/components/core-app/TopicTip'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import { StatStrip } from '@/components/core-app/primitives/StatStrip'
import '@/components/core-app/af-league-career.css'
import '@/components/core-app/af-career-live.css'
import { getIntlLocale } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'
import { leagueCareerPageMessages } from '@/lib/core-app/messages/leagueCareerPage'

/**
 * Screen 38a·6 — your career inside ONE league.
 *
 * ⚠ THE CROSS-LEAGUE TROPHY ROOM AT `/core/career` IS NOT REPLACED. That screen
 * is every league you have ever played; this is one league across every season
 * of it. Same nav key, different question.
 *
 * ⚠ NEITHER GRADE EVER RENDERS AS A BARE LETTER. `GRADE_THRESHOLDS` spans C
 * from −40 to +40, so a manager with no history at all lands mid-C — "C" and
 * "we have nothing" are visually identical unless the absence is handled
 * separately. Every grade card here either shows a letter WITH the sample it
 * came from, or shows the reason there isn't one.
 */

type LeagueCareerProps = {
  data: LeagueCareerResult
  /** The cross-league trophy room, which this does not replace. */
  allLeaguesHref: string
  /** The reader's language. A prop, not a hook: this is a server component. */
  language?: string
}

export function LeagueCareer({ data, allLeaguesHref, language = 'en' }: LeagueCareerProps) {
  const m = messagesFor(leagueCareerPageMessages, language)
  if (!data.available) {
    return (
      <div className="af-lcareer">
        <PageHeader className="af-lc-head" eyebrowClassName="af-lc-eyebrow" titleClassName="af-lc-title" eyebrow={data.leagueName} title={m.title} />
        <div className="af-lc-blocked">
          <span className="af-lc-blocked-mark af-num" aria-hidden>
            —
          </span>
          <div>
            <p className="af-lc-blocked-body">{data.reason}</p>
            <p className="af-lc-blocked-alt">
              <Link href={allLeaguesHref}>{m.acrossAll}</Link>
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (data.mode === 'weekly') return <WeeklyLeagueCareer data={data} allLeaguesHref={allLeaguesHref} language={language} />

  const { league, seasons, totals, firstSeason, lastSeason, toughestRival, tradeGrade, waiverGrade, tradeStory } =
    data

  const best = seasons.reduce<CareerSeasonLine | null>(
    (acc, s) => (acc == null || winRate(s) > winRate(acc) ? s : acc),
    null,
  )

  return (
    <div className="af-lcareer">
      <PageHeader
        className="af-lc-head"
        eyebrowClassName="af-lc-eyebrow"
        titleClassName="af-lc-title"
        subClassName="af-lc-sub"
        eyebrow={league.name}
        title={m.title}
        sub={
          <>
            {m.since(firstSeason)}{' '}
            <Link href={allLeaguesHref}>{m.acrossShort}</Link>
          </>
        }
      />

      {/* ── Identity banner ─────────────────────────────────────────── */}
      <StatStrip
        className="af-lc-banner"
        order="value-first"
        items={[
          {
            key: 'seasons',
            value: seasons.length,
            label: m.seasons(seasons.length),
            sub: (
              <span className="af-num">
                {firstSeason}–{lastSeason}
              </span>
            ),
          },
          {
            key: 'record',
            value: (
              <>
                {totals.wins}—{totals.losses}
              </>
            ),
            label: m.allTimeRecord,
            sub: m.completedGames(totals.games),
          },
          {
            key: 'win-rate',
            value: totals.winPct != null ? `${(totals.winPct * 100).toFixed(1)}%` : '—',
            label: m.winRate,
            sub: describeWinRate(totals.winPct, m),
          },
          {
            key: 'points',
            value: Math.round(totals.pointsFor).toLocaleString(getIntlLocale(language)),
            label: m.points,
            sub: <span className="af-num">{totals.games > 0 ? m.perGame((totals.pointsFor / totals.games).toFixed(1)) : '—'}</span>,
          },
        ]}
      />

      {/*
        ⚠ NO TITLE COUNT ON THIS SCREEN, DELIBERATELY. Championships are not in
        the table this is built from — `dw_matchup_facts` stores fixtures and
        scores, and ADR F2.10 is explicit that playoff classification is never
        derived because `isPlayoff` is not stored and inferring it from week
        numbers would fabricate a fact. A trophy count is exactly the number
        someone would repeat out loud, so it is absent rather than guessed.
      */}
      <p className="af-lc-note">
        {m.noTitles}
      </p>

      {/*
        The live half, one league. Milestones only: a "win it and it is your Nth title here"
        stake would need the title count the note above refuses to guess.
      */}
      <div className="af-crl-pair">
        <LegacyStakes
          data={{ stakes: [], milestones: computeLeagueMilestones(data, language), season: null }}
          leagueId={league.id}
          milestonesOnly
        />
        <CareerAskChimmy
          prompts={leagueCareerChimmyPrompts(data, language)}
          leagueId={league.id}
          title={m.askLeague(league.name)}
        />
      </div>

      {/*
        Two columns once the screen's OWN width allows (container query, af-league-career.css):
        the market on the left, the results on the right. Source order is the single-column order,
        so a phone and a narrow frame read exactly what they did before.
      */}
      <div className="af-lc-split">
        <div className="af-lc-col">
          {/* ── Grades ──────────────────────────────────────────────── */}
          <div className="af-lc-grades">
            <GradeCard
              title={m.tradeGrade}
              tip={<TopicTip topic="careerTradeGrade" />}
              state={tradeGrade}
              blurb={m.tradeGradeNote}
            />
            <GradeCard
              title={m.waiverGrade}
              state={waiverGrade}
              blurb={m.waiverGradeNote}
            />
          </div>

          {tradeStory.available ? <TradeStory story={tradeStory.data} language={language} /> : (
            <section className="af-lc-panel">
              <h2 className="af-label">{m.journey}</h2>
              <p className="af-lc-panel-why">{tradeStory.reason}</p>
            </section>
          )}
        </div>

        <div className="af-lc-col">
          {/* ── Season by season ────────────────────────────────────── */}
          <section className="af-lc-panel">
            <header className="af-lc-panel-head">
              <h2 className="af-label">{m.seasonBySeason}</h2>
              <span className="af-lc-panel-note">{m.barsNote}</span>
            </header>

            <div className="af-lc-bars">
              {seasons.map((s) => {
                const rate = winRate(s)
                return (
                  <div className="af-lc-bar" key={s.season}>
                    <div className="af-lc-bar-track">
                      <div
                        className="af-lc-bar-fill"
                        data-best={best != null && s.season === best.season && seasons.length > 1}
                        style={{ height: `${Math.max(4, rate * 100)}%` }}
                      />
                    </div>
                    <span className="af-lc-bar-year af-num">{String(s.season).slice(-2)}</span>
                    <span className="af-lc-bar-rec af-num">
                      {s.wins}–{s.losses}
                    </span>
                  </div>
                )
              })}
            </div>
          </section>

          {/* ── Rival ───────────────────────────────────────────────── */}
          <section className="af-lc-panel">
            <h2 className="af-label">{m.rival}</h2>
            {toughestRival ? (
              <div className="af-lc-rival">
                <span className="af-lc-rival-name">{toughestRival.name}</span>
                <span className="af-lc-rival-rec af-num">
                  {toughestRival.wins}—{toughestRival.losses}
                </span>
                <p className="af-lc-rival-note">
                  {m.rivalNote(
                    toughestRival.meetings,
                    toughestRival.losses,
                    `${toughestRival.averageMargin >= 0 ? '+' : '−'}${Math.abs(toughestRival.averageMargin).toFixed(1)}`,
                  )}
                </p>
              </div>
            ) : (
              <p className="af-lc-panel-why">
                {m.noRival}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

/**
 * A league with no head-to-head history — guillotine and other no-opponent formats — read from
 * weekly team scores (`leagueWeeklyCareer.ts`).
 *
 * ⚠ NO WIN-LOSS RECORD, NO RIVAL. There was never an opponent, so a record or a "toughest rival"
 * would be invented. What the league does have is a score against the whole field every week, so
 * that is the unit: where you finished, how often you topped it, and — in a guillotine — how long
 * you lasted.
 */
function WeeklyLeagueCareer({
  data,
  allLeaguesHref,
  language,
}: {
  data: Extract<LeagueCareerResult, { mode: 'weekly' }>
  allLeaguesHref: string
  language: string
}) {
  const m = messagesFor(leagueCareerPageMessages, language)
  const { league, weekly, tradeGrade, waiverGrade, tradeStory } = data
  const { seasons, totals, firstSeason, lastSeason, format } = weekly
  const current = seasons[seasons.length - 1]
  const elimination = format === 'elimination'
  const alive = elimination && current.choppedAfterWeek == null

  return (
    <div className="af-lcareer">
      <PageHeader
        className="af-lc-head"
        eyebrowClassName="af-lc-eyebrow"
        titleClassName="af-lc-title"
        subClassName="af-lc-sub"
        eyebrow={league.name}
        title={m.title}
        sub={
          <>
            {m.weeklySince(elimination, firstSeason)}{' '}
            <Link href={allLeaguesHref}>{m.acrossShort}</Link>
          </>
        }
      />

      <StatStrip
        className="af-lc-banner"
        order="value-first"
        items={[
          elimination
            ? {
                key: 'weeks',
                value: alive ? current.weeks : m.weekShort(current.choppedAfterWeek),
                label: alive ? m.weeksSurvived(current.weeks) : m.choppedAfter,
                sub: (
                  <span className="af-num">
                    {alive ? m.stillAliveIn(current.season) : m.weeksPlayedIn(current.season, current.weeks)}
                  </span>
                ),
              }
            : {
                key: 'weeks',
                value: totals.weeks,
                label: m.weeksPlayed(totals.weeks),
                sub: <span className="af-num">{firstSeason === lastSeason ? firstSeason : `${firstSeason}–${lastSeason}`}</span>,
              },
          {
            key: 'finish',
            value: totals.averageFinish != null ? totals.averageFinish.toFixed(1) : '—',
            label: m.averageFinish,
            sub: <span className="af-num">{m.ofTeams(Math.max(...seasons.map((s) => s.fieldSize)))}</span>,
          },
          {
            key: 'top',
            value: totals.topScores,
            label: m.topScores(totals.topScores),
            sub: m.topScoresNote,
          },
          {
            key: 'points',
            value: Math.round(totals.pointsFor).toLocaleString(getIntlLocale(language)),
            label: m.points,
            sub: <span className="af-num">{totals.weeks > 0 ? m.perWeek((totals.pointsFor / totals.weeks).toFixed(1)) : '—'}</span>,
          },
        ]}
      />

      <p className="af-lc-note">
        {m.noRecord}
      </p>

      <div className="af-crl-pair">
        <CareerAskChimmy
          prompts={leagueWeeklyCareerChimmyPrompts(data, language)}
          leagueId={league.id}
          title={m.askLeague(league.name)}
        />
      </div>

      {/* Same two-column split as the head-to-head view: the market left, the results right. */}
      <div className="af-lc-split">
        <div className="af-lc-col">
          <div className="af-lc-grades">
            <GradeCard
              title={m.tradeGrade}
              tip={<TopicTip topic="careerTradeGrade" />}
              state={tradeGrade}
              blurb={m.tradeGradeNote}
            />
            <GradeCard
              title={m.waiverGrade}
              state={waiverGrade}
              blurb={m.waiverGradeNote}
            />
          </div>

          {tradeStory.available ? (
            <TradeStory story={tradeStory.data} language={language} />
          ) : (
            <section className="af-lc-panel">
              <h2 className="af-label">{m.journey}</h2>
              <p className="af-lc-panel-why">{tradeStory.reason}</p>
            </section>
          )}
        </div>

        <div className="af-lc-col">
          <section className="af-lc-panel">
            <header className="af-lc-panel-head">
              <h2 className="af-label">{m.seasonBySeason}</h2>
              <span className="af-lc-panel-note">{m.finishNote}</span>
            </header>
            <ul className="af-lc-weekly">
              {[...seasons].reverse().map((s) => (
                <li key={s.season} className="af-lc-weekly-row">
                  <span className="af-lc-weekly-year af-num">{s.season}</span>
                  <span className="af-lc-weekly-body">
                    <strong>
                      {m.weeklyLine(s.weeks, s.averageFinish.toFixed(1), s.fieldSize)}
                    </strong>
                    <span>
                      {m.best(s.bestFinish)}
                      {s.topScores > 0 ? ` · ${m.topCount(s.topScores)}` : ''}
                      {s.bottomScores > 0 && !(elimination && s.choppedAfterWeek != null && s.bottomScores === 1)
                        ? ` · ${m.lowCount(s.bottomScores)}`
                        : ''}
                      {elimination ? ` · ${s.choppedAfterWeek != null ? m.chopped(s.choppedAfterWeek) : m.stillAlive}` : ''}
                      {' · '}
                      {Math.round(s.pointsFor).toLocaleString(getIntlLocale(language))} pts
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}

function TradeStory({ story, language }: { story: CareerTradeStory; language: string }) {
  const m = messagesFor(leagueCareerPageMessages, language)
  return (
    <section className="af-lc-trade-story" aria-labelledby="trade-story-title">
      <header className="af-lc-story-head">
        <div>
          {/* The "?" rides the eyebrow, not the h2: the h2 names the section (aria-labelledby). */}
          <p className="af-label">
            {m.marketHistory} <TopicTip topic="tradeJourney" />
          </p>
          <h2 id="trade-story-title">{m.journey}</h2>
        </div>
        <div className="af-lc-story-total" data-tone={story.finalValue >= 0 ? 'good' : 'bad'}>
          <strong className="af-num">{signed(story.finalValue, language)}</strong>
          <span>{m.realised}</span>
        </div>
      </header>

      <JourneyChart story={story} language={language} />

      <div className="af-lc-moments">
        <TradeMoment title={m.bestTrade} moment={story.best} tone="good" language={language} />
        <TradeMoment title={m.toughestTrade} moment={story.worst} tone="bad" language={language} />
      </div>

      {story.awards.length ? (
        <div className="af-lc-awards">
          {story.awards.map((award) => (
            <article key={award.key} className="af-lc-award" data-kind={award.key}>
              <span className="af-lc-award-icon" aria-hidden>{awardIcon(award.key)}</span>
              <span className="af-label">{award.subtitle}</span>
              <h3>{award.title}</h3>
              <strong>{award.winner}</strong>
              <span className="af-num">{award.countLabel}</span>
            </article>
          ))}
        </div>
      ) : null}

      <details className="af-lc-trade-list">
        <summary>{m.allTrades} <span className="af-num">{story.trades.length}</span></summary>
        <div>
          {story.trades.map((trade) => (
            <div className="af-lc-trade-row" key={trade.id}>
              <span className="af-lc-trade-grade" data-band={trade.currentGrade ? bandOf(trade.currentGrade) : 'mid'} title={trade.currentGrade ? undefined : m.gradeWaits}>{trade.currentGrade ?? '—'}</span>
              <span><strong>{m.withPartner(trade.partner)}</strong><small>{formatDate(trade.date, language)} · {m.week(trade.week)}</small></span>
              <strong className="af-num" data-tone={trade.net >= 0 ? 'good' : 'bad'}>{signed(trade.net, language)}</strong>
            </div>
          ))}
        </div>
      </details>
    </section>
  )
}

function JourneyChart({ story, language }: { story: CareerTradeStory; language: string }) {
  const m = messagesFor(leagueCareerPageMessages, language)
  const values = [0, ...story.journey.map((point) => point.value)]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(1, max - min)
  const points = story.journey.map((point, index) => {
    const x = story.journey.length === 1 ? 100 : (index / (story.journey.length - 1)) * 100
    const y = 88 - ((point.value - min) / range) * 72
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  const zeroY = 88 - ((0 - min) / range) * 72
  return (
    <figure className="af-lc-journey">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={m.chartLabel(signed(story.finalValue, language))}>
        <line x1="0" x2="100" y1={zeroY} y2={zeroY} className="af-lc-zero" />
        {story.journey.length > 1 ? <polyline points={points} /> : <circle cx="50" cy={points.split(',')[1]} r="2" />}
      </svg>
      <figcaption><span>{formatDate(story.journey[0].date, language)}</span><span>{m.chartNote}</span><span>{formatDate(story.journey[story.journey.length - 1].date, language)}</span></figcaption>
    </figure>
  )
}

function TradeMoment({
  title,
  moment,
  tone,
  language,
}: {
  title: string
  moment: CareerTradeMoment
  tone: 'good' | 'bad'
  language: string
}) {
  const m = messagesFor(leagueCareerPageMessages, language)
  return (
    <article className="af-lc-moment" data-tone={tone}>
      <span className="af-label">{title} · {m.hindsight}</span>
      <strong className="af-lc-moment-value af-num">{signed(moment.net, language)}</strong>
      <span className="af-lc-moment-meta">{m.versus(moment.partner)} · {formatDate(moment.date, language)}</span>
      <div className="af-lc-assets">
        <p><span>{m.received}</span>{moment.received.length ? moment.received.slice(0, 4).join(' · ') : m.noAssets}</p>
        <p><span>{m.sent}</span>{moment.sent.length ? moment.sent.slice(0, 4).join(' · ') : m.noAssets}</p>
      </div>
      <span className="af-lc-grade-change">{moment.currentGrade ? m.gradeChange(moment.initialGrade, moment.currentGrade) : m.gradeWaits}</span>
    </article>
  )
}

function signed(value: number, language: string): string {
  const locale = getIntlLocale(language)
  const rounded = Math.round(value).toLocaleString(locale)
  return value > 0 ? `+${rounded}` : value < 0 ? `−${Math.abs(Math.round(value)).toLocaleString(locale)}` : '0'
}

function formatDate(value: string, language: string): string {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(getIntlLocale(language), { month: 'short', day: 'numeric', year: 'numeric' }) : value
}

function awardIcon(key: CareerTradeStory['awards'][number]['key']): string {
  if (key === 'partners') return '↔'
  if (key === 'active') return '⚡'
  if (key === 'quiet') return '◒'
  return '∅'
}

/**
 * A grade card.
 *
 * The letter and its sample are one unit — there is no branch that renders the
 * letter without what produced it, because that is the exact shape that makes a
 * no-data "C" indistinguishable from a real one.
 */
function GradeCard({
  title,
  state,
  blurb,
  tip,
}: {
  title: string
  state: SectionState<LeagueGrade>
  blurb: string
  /** A "?" beside the title — passed per card, so it explains only the grade it sits on. */
  tip?: ReactNode
}) {
  const label = (
    <span className="af-label">
      {title}
      {tip ? <> {tip}</> : null}
    </span>
  )
  if (!state.available) {
    return (
      <div className="af-lc-grade" data-missing="true">
        {label}
        <span className="af-lc-grade-letter af-num">—</span>
        <p className="af-lc-grade-why">{state.reason}</p>
      </div>
    )
  }
  return (
    <div className="af-lc-grade" data-band={bandOf(state.data.letter)}>
      {label}
      <span className="af-lc-grade-letter af-num">{state.data.letter}</span>
      <span className="af-lc-grade-sample">{state.data.sample}</span>
      <p className="af-lc-grade-why">{blurb}</p>
    </div>
  )
}

function bandOf(letter: string): 'good' | 'mid' | 'bad' {
  if (letter === 'A' || letter === 'B') return 'good'
  if (letter === 'C') return 'mid'
  return 'bad'
}

function winRate(s: CareerSeasonLine): number {
  return s.games > 0 ? s.wins / s.games : 0
}

function describeWinRate(pct: number | null, m: typeof leagueCareerPageMessages.en): string {
  if (pct == null) return m.rateNone
  if (pct >= 0.65) return m.rateHigh
  if (pct >= 0.55) return m.rateWinning
  if (pct >= 0.45) return m.rateEven
  return m.rateLow
}

export default LeagueCareer
