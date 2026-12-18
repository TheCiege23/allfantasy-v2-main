'use client'

import { LeagueProgress } from '@/components/core-app/LeagueProgress'

import Link from 'next/link'
import { FormatWeekCards } from '@/components/core-app/FormatWeekCards'
import { WeekDateRange } from '@/components/core-app/WeekDateRange'
import type { WeekBoard, WeekMatchup } from '@/lib/core-app/weekBoard'
import type { WeekLineups } from '@/lib/core-app/weekLineups'
import { WeekLineupLine } from '@/components/core-app/screens/WeekLineupLine'
import { kickoffDayLabel } from '@/lib/core-app/kickoffLabel'
import { kickoffText } from '@/lib/core-app/kickoffText'
// Client-safe: eliminationSettle.ts has no runtime imports (its one import is a type).
import { settleBadge } from '@/lib/core-app/eliminationSettle'
/*
 * ⚠ THE VALUE COMES FROM `weekBoardRules`, THE TYPES FROM `weekBoard`. The types
 * are erased at build time so importing them from the `server-only` loader is
 * free; the constant is not, and importing it from there pulled prisma into this
 * client bundle and 500'd every screen on the /core route. See the header of
 * lib/core-app/weekBoardRules.ts.
 */
import { rosterLabel } from '@/lib/core-app/managerName'
import '@/components/core-app/af-week.css'
// The Your Week board restyle (2026-11-05), layered over af-week.css.
import '@/components/core-app/af-week-redesign.css'
import { YourWeekGlance, YourWeekProgressBar } from '@/components/core-app/YourWeekGlance'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import { yourWeekProgress } from '@/lib/core-app/yourWeekProgress'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { yourWeekMessages } from '@/lib/core-app/messages/yourWeek'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { TopicTip } from '@/components/core-app/TopicTip'

/**
 * 24a — "Your Week, every matchup".
 *
 * ⚠ THE ORDER IS DECISION-RELEVANCE, NOT A FLAT LIST, AND IT IS NOT SORTED HERE.
 * The loader hands the two tiers over already ordered — coin flips closest-first,
 * the rest most-lopsided-first — and there is no `.sort()` in this file on
 * purpose. Same rule as MyLeaguesV4: a screen that re-sorts is a screen that can
 * silently disagree with the loader about what matters.
 *
 * ⚠ WIN PROBABILITY NEVER APPEARS WITHOUT ITS BASIS. The footer states the model
 * and prints n, and `WeekBoard.model` is a required field precisely so this
 * cannot be dropped. Both halves of a coin-flip card — the percentage AND the
 * point gap — are shown together, because a probability on its own hides how
 * close the game actually is.
 *
 * Mobile stacks the same two tiers; it is a media query on this markup, not a
 * second component, and never a horizontal scroller.
 */

export type YourWeekProps = {
  data: WeekBoard
  /** Rivalry Radar lives on the same screen key behind ?view=rivalries. */
  rivalriesHref: string
  /** This week's AF and API lineup projections — the rail's read. Optional; absent draws none. */
  lineups?: WeekLineups | null
}

function pct(p: number): string {
  return `${Math.round(p * 100)}%`
}

function OpponentName({ matchup }: { matchup: WeekMatchup }) {
  // Never invent a name. An unnamed roster says which roster it is.
  return <>{rosterLabel([matchup.opponent.name], matchup.opponent.rosterId)}</>
}

/** Large card — the coin-flip tier. */
function CoinFlipCard({ matchup, lineups }: { matchup: WeekMatchup; lineups?: WeekLineups | null }) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const msg = useMessages(yourWeekMessages)
  const p = matchup.projection!
  const score = matchup.live ?? p
  const gap = Math.abs(score.margin)
  const favoured = score.margin >= 0
  return (
    <Link href={matchup.href} className="af-wk-flip">
      <div className="af-wk-flip-head">
        <span className="af-wk-league" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} data-platform={matchup.platform}>
          {matchup.leagueName}<LeagueProgress id={matchup.leagueId} /> · {matchup.season} · {msg.period} {matchup.week}
        </span>
        <span className="af-wk-gap af-num">{msg.gap(gap)}</span>
      </div>

      <div className="af-wk-flip-prob">
        <span className="af-wk-prob af-num" data-favoured={favoured}>
          {matchup.live ? matchup.live.final ? matchup.live.margin > 0 ? msg.won : matchup.live.margin < 0 ? msg.lost : msg.tied : msg.live : pct(p.winProbability)}
        </span>
        <span className="af-wk-prob-label">{matchup.live ? copy('current score') : msg.fromHistory}</span>
      </div>

      <div className="af-wk-flip-line">
        <span className="af-wk-vs">{copy('vs')}</span>
        {/* Resolved by the loader via `managerArtUrl`; no avatar means no image, the name carries it. */}
        {matchup.opponent.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="af-wk-opp-img"
            src={matchup.opponent.avatarUrl}
            alt=""
            width={18}
            height={18}
            loading="lazy"
          />
        ) : null}
        <span className="af-wk-opp">
          <OpponentName matchup={matchup} />
        </span>
      </div>

      <div className="af-wk-flip-score af-num">
        <b>{score.you.toFixed(1)}</b>
        <i>–</i>
        <b>{score.them.toFixed(1)}</b>
        <span className="af-wk-projtag">{matchup.live ? msg.scoreboard : msg.historicalEstimate}</span>
      </div>
      <WeekLineupLine lineups={lineups} leagueId={matchup.leagueId} season={matchup.season} week={matchup.week} />
    </Link>
  )
}

/** Compact card — the leaning tier. */
function LeaningCard({ matchup, lineups }: { matchup: WeekMatchup; lineups?: WeekLineups | null }) {
  const msg = useMessages(yourWeekMessages)
  const p = matchup.projection!
  const score = matchup.live ?? p
  const favoured = score.margin >= 0
  return (
    <Link href={matchup.href} className="af-wk-lean">
      <span className="af-wk-lean-league" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} data-platform={matchup.platform}>
        {matchup.leagueName}<LeagueProgress id={matchup.leagueId} /> · {matchup.season} · {msg.period} {matchup.week}
      </span>
      <span className="af-wk-lean-prob af-num" data-favoured={favoured}>
        {matchup.live ? matchup.live.final ? matchup.live.margin > 0 ? msg.won : matchup.live.margin < 0 ? msg.lost : msg.tied : msg.live : pct(p.winProbability)}
      </span>
      <span className="af-wk-lean-score af-num">
        {score.you.toFixed(1)}–{score.them.toFixed(1)}
      </span>
      <WeekLineupLine lineups={lineups} leagueId={matchup.leagueId} season={matchup.season} week={matchup.week} />
    </Link>
  )
}

export function YourWeek({ data, rivalriesHref, lineups }: YourWeekProps) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const msg = useMessages(yourWeekMessages)
  /*
   * ⚠ ELIMINATION WEEKS COUNT TOWARD THE TOTAL. They are matchups in every sense the
   * header means — leaving them out would render the section and then announce "No
   * matchups are on file for this week" directly above it.
   */
  const total =
    data.coinFlips.length +
    data.leaning.length +
    data.unprojected.length +
    data.eliminationWeeks.length + (data.formatWeeks?.length ?? 0)
  /*
   * Phase-aware empty state — before the first stated regular-season kickoff,
   * "import or re-sync" is the wrong advice. Null when no source states a
   * kickoff; the sync copy then stands. See lib/core-app/seasonPhase.ts.
   */
  const preseasonKickoffLabel =
    data.firstKickoffAt && new Date(data.firstKickoffAt).getTime() > Date.now()
      ? /* Pinned en-US so it hydrates; translated at render — "Oct 4" → «4 oct». */
        kickoffText(kickoffDayLabel(data.firstKickoffAt), language)
      : null
  const progress = yourWeekProgress(data)

  return (
    <div className="af-wk">
      <PageHeader
        className="af-wk-head"
        titleClassName="af-wk-title"
        actionsClassName="af-wk-headactions"
        eyebrow={<WeekDateRange />}
        title={copy('Your week, every matchup')}
        sub={total > 0 ? msg.matchupsSummary(total) : copy('No matchups are on file for this week.')}
        actions={
          <>
          <YourWeekProgressBar progress={progress} />
          <Link href={rivalriesHref} className="af-btn af-wk-btn">
            {copy('Rivalry Radar')}
          </Link>
          {/*
            "Open all 9" from the handoff. It opens the matchup screen for every
            league in the list, so the label counts the real list rather than
            hardcoding a number from the designer's own account.
          */}
          {total > 0 ? (
            <OpenAll
              matchups={[
                ...data.coinFlips,
                ...data.leaning,
                ...data.unprojected,
                ...data.eliminationWeeks,
              ]}
            />
          ) : null}
          </>
        }
      />

      <YourWeekGlance progress={progress} />

      {data.coinFlips.length > 0 ? (
        <section className="af-wk-section">
          <div className="af-wk-sectionhead">
            <h2 className="af-wk-sectiontitle">
              {copy('Coin flips')} <TopicTip topic="weekWinProbability" />
            </h2>
            <p className="af-wk-sectionnote">
              {msg.coinFlipsNote}
            </p>
          </div>
          <div className="af-wk-flips">
            {data.coinFlips.map((m) => (
              <CoinFlipCard key={`${m.leagueId}-${m.opponent.rosterId}`} matchup={m} lineups={lineups} />
            ))}
          </div>
        </section>
      ) : null}

      {data.leaning.length > 0 ? (
        <section className="af-wk-section">
          <div className="af-wk-sectionhead">
            <h2 className="af-wk-sectiontitle">{copy('The rest')}</h2>
            <p className="af-wk-sectionnote">
              {msg.restNote}
            </p>
          </div>
          <div className="af-wk-leans">
            {data.leaning.map((m) => (
              <LeaningCard key={`${m.leagueId}-${m.opponent.rosterId}`} matchup={m} lineups={lineups} />
            ))}
          </div>
        </section>
      ) : null}

      {/*
        ⚠ NOT DEFAULTED TO 50%, AND NOT HIDDEN. A matchup we cannot project is a
        third state, and collapsing it into either tier would put a made-up
        probability on a game we know nothing about.
      */}
      {data.unprojected.length > 0 ? (
        <section className="af-wk-section">
          <div className="af-wk-sectionhead">
            <h2 className="af-wk-sectiontitle">
              {copy('Not enough history to call')} <TopicTip topic="formGap" />
            </h2>
            <p className="af-wk-sectionnote">
              {copy('These are on the schedule, but one or both teams have fewer than three completed weeks on file, so a win probability here would be invented rather than computed. Where both sides have scored at least once, the weekly scoring gap so far is shown instead — that is form, not a call.')}
            </p>
          </div>
          <div className="af-wk-leans">
            {data.unprojected.map((m) => (
              <Link
                key={`${m.leagueId}-${m.opponent.rosterId}`}
                href={m.href}
                className="af-wk-lean"
                data-unprojected="true"
              >
                <span className="af-wk-lean-league" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} data-platform={m.platform}>
                  {m.leagueName}<LeagueProgress id={m.leagueId} /> · {m.season} · {msg.period} {m.week}
                </span>
                {/*
                  ⚠ THE DASH IS THE FALLBACK NOW, NOT THE DEFAULT. This section
                  is the common case in the first three weeks of a season — see
                  `WeekMatchup.form` for why (`WeeklyMatchup` is populated one
                  season at a time, so a league imported this year cannot reach
                  the threshold until week 4). On the account this was measured
                  against, 47 of 65 matchups rendered here, every one of them as
                  a bare dash.

                  A form gap is a weaker signal than a projection and is styled
                  and labelled as one. It is NOT a probability and must never be
                  rendered in the probability's own class.
                */}
                {m.form ? (
                  <span
                    className="af-wk-lean-prob af-wk-lean-prob--form"
                    data-tone={m.form.margin >= 0 ? 'up' : 'down'}
                  >
                    {Math.abs(m.form.margin).toFixed(1) === '0.0' ? '' : m.form.margin >= 0 ? '+' : '−'}
                    {Math.abs(m.form.margin).toFixed(1)}
                    <span className="af-wk-lean-prob-sub">{copy('so far')}</span>
                  </span>
                ) : (
                  <span className="af-wk-lean-prob af-wk-lean-prob--none">—</span>
                )}
                <span className="af-wk-lean-score">
                  {copy('vs')} <OpponentName matchup={m} />
                  {m.form
                    ? msg.formPerWeek(m.form.you, m.form.them)
                    : ''}
                </span>
                {/* Too little history for the week model — but this week's lineups can still be projected. */}
                <WeekLineupLine lineups={lineups} leagueId={m.leagueId} season={m.season} week={m.week} />
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/*
        ── Leagues with no opponent ─────────────────────────────────────

        🛑 THESE RENDERED NOTHING AT ALL BEFORE, WHICH IS WHY THIS IS A SECTION
        AND NOT A VARIANT OF THE ONE ABOVE. A guillotine week has no opponent,
        so `pairRows` produced no pair, so no card existed to put in any tier —
        the league was absent from the board while carrying a full set of rows.
        Seven of the sixty-five leagues on the account this was measured against.

        The stake is categorically different too: there is no win probability to
        show, because you are not playing anyone. You are above the cut or you
        are out.
      */}
      {data.eliminationWeeks.length > 0 ? (
        <section className="af-wk-section">
          <div className="af-wk-sectionhead">
            <h2 className="af-wk-sectiontitle">
              {copy('No opponent — lowest score is out')} <TopicTip topic="eliminationCut" />
            </h2>
            <p className="af-wk-sectionnote">
              {copy('Guilly and survivor leagues eliminate the week’s lowest score instead of pairing teams off, so these show your points clear of the cut line rather than a win probability. The field is the rosters that have scored this week.')}
            </p>
          </div>
          <div className="af-wk-leans">
            {data.eliminationWeeks.map((e) => (
              <Link
                key={e.leagueId}
                href={e.href}
                className="af-wk-lean"
                data-elimination="true"
                data-on-the-block={e.onTheBlock ? 'true' : undefined}
              >
                <span className="af-wk-lean-league" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} data-platform={e.platform}>
                  {e.leagueName}<LeagueProgress id={e.leagueId} /> · {e.season} · {msg.period} {e.week}
                </span>

                {/*
                  ⚠ THREE STATES, NOT TWO. "On the block" and "clear by N" are
                  both claims about a scored field; a week with nothing scored
                  yet is neither, and must not render as "clear by 0.0" — that
                  would read as safe-by-a-hair when in fact nobody has played.
                */}
                {e.margin == null ? (
                  <span className="af-wk-lean-prob af-wk-lean-prob--none">—</span>
                ) : (() => {
                  /*
                    A settled week says so ("SAFE · decided"), and an open one says what is
                    still to play, rather than a bare margin for a race that has stopped.
                  */
                  const badge = settleBadge(e.settle)
                  const settle = e.settle
                  const settleSub = settle ? msg.settleSub(settle) : ''
                  const margin = e.margin ?? 0 // non-null on this branch; closures lose the narrowing
                  /* The cut line and the settle rule are explained once, by the section's "?" — a per-card `title` never shows on a phone. */
                  return (
                    <span
                      className="af-wk-lean-prob af-wk-lean-prob--form"
                      data-tone={badge?.tone ?? (e.onTheBlock ? 'down' : 'up')}
                      data-settled={badge?.sub === 'decided' ? 'true' : undefined}
                    >
                      {badge?.label ? copy(badge.label) : e.onTheBlock ? copy('OUT') : `+${margin.toFixed(1)}`}
                      <span className="af-wk-lean-prob-sub">{settleSub || copy(badge?.sub ?? (e.onTheBlock ? 'on the block' : 'clear'))}</span>
                    </span>
                  )
                })()}

                <span className="af-wk-lean-score">
                  {e.fieldSize > 0 ? (
                    <>
                      {e.rank != null ? msg.rankOf(e.rank, e.fieldSize) : msg.fieldScored(e.fieldSize)}
                      {e.cutLine != null ? msg.cutLine(e.cutLine) : ''}
                    </>
                  ) : (
                    copy('No scores in yet this week')
                  )}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {total === 0 ? (
        preseasonKickoffLabel ? (
          <div className="af-wk-empty">
            <p className="af-wk-empty-t">{copy('The season has not started yet.')}</p>
            <p className="af-wk-empty-b">
              {msg.preseasonBody(preseasonKickoffLabel)}
            </p>
          </div>
        ) : (
          <div className="af-wk-empty">
            <p className="af-wk-empty-t">{copy('No schedule is on file for this week.')}</p>
            <p className="af-wk-empty-b">
              {copy('This screen is built from synced matchups. Nothing has been read for your leagues yet, so there is nothing to rank — that is a gap in what we have, not a week with no games.')}
            </p>
            <Link href="/import" className="af-btn af-wk-btn">
              {copy('Import or re-sync a league')}
            </Link>
          </div>
        )
      ) : null}

      {/* The model basis. Always rendered when any probability was shown. */}
      <FormatWeekCards weeks={data.formatWeeks ?? []} />
      {data.coinFlips.length + data.leaning.length > 0 ? (
        <footer className="af-wk-foot">
          <p>
            <b>{copy('How these are worked out.')}</b> <TopicTip topic="lineupProjection" /> {copy(data.model.basis)} {copy('Fitted on')}{' '}
            <span className="af-num">n={data.model.sampleSize}</span> {copy('completed roster-weeks across your leagues.')}
          </p>
          <p>
            {copy('Win probability is a pre-game model output, not an outcome. Once games start it sits alongside live points rather than replacing them.')}
          </p>
          {data.withoutSchedule > 0 ? (
            <p>
              <span className="af-num">{data.withoutSchedule}</span>{msg.withoutScheduleRest}
            </p>
          ) : null}
        </footer>
      ) : null}
    </div>
  )
}

/**
 * "Open all" — one click, one tab per league.
 *
 * A plain button rather than N anchors because the point is the bulk action. It
 * opens real, existing matchup routes; nothing here is a placeholder.
 */
function OpenAll({ matchups }: { matchups: Array<{ href: string }> }) {
  const msg = useMessages(yourWeekMessages)
  return (
    <button
      type="button"
      className="af-btn af-wk-btn af-wk-btn--ghost"
      onClick={() => {
        for (const m of matchups) window.open(m.href, '_blank', 'noopener,noreferrer')
      }}
    >
      {msg.openAll(matchups.length)}
    </button>
  )
}

export default YourWeek
