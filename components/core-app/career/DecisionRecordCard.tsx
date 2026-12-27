'use client'

import { describeTrackRecord } from '@/lib/chimmy-outcomes/trackRecord'
import { signedPoints, type DecisionRecord } from '@/lib/core-app/decisionRecordModel'
import { trackRecordText } from '@/lib/core-app/dashboard3aCopy'
import { decisionRecordMessages } from '@/lib/core-app/messages/decisionRecord'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { askChimmyAboutCareer } from './CareerAskChimmy'
import '@/components/core-app/af-career-record.css'

/**
 * The Career decision record — this season's Chimmy and AutoCoach calls, and what taking them (or
 * not) did to your score. Data from `lib/core-app/decisionRecord.ts`.
 *
 * ⚠ IT SAYS WHAT IT COVERS. My Team's start/sit suggestions are not stored, so the footer names the
 * two advisers this counts rather than letting "your decision record" read as every call AF made.
 *
 * ⚠ "PASSED" IS NEITHER PRAISE NOR BLAME. A call you went against is reported as what the advice
 * would have changed — and when your own pick beat it, the card says that, in the same tone.
 *
 * With no resolved advice yet it shows how to start one rather than an empty record, which would read
 * as "AF never helped you".
 */

export function DecisionRecordCard({ record }: { record: (DecisionRecord & { season: number }) | null }) {
  const m = useMessages(decisionRecordMessages)
  const { language } = useOptionalLanguage()
  if (!record) {
    return (
      <section className="af-cdr af-cdr--empty" aria-label={m.title}>
        <p className="af-crl-head">{m.title}</p>
        <p className="af-cdr-lede">
          {m.emptyLede}
        </p>
        <button
          type="button"
          className="af-crl-chip"
          onClick={() => askChimmyAboutCareer(m.emptyAsk)}
        >
          ✦ {m.emptyButton}
        </button>
      </section>
    )
  }

  const { calls, followed, passed, adds, best, trades, waivers } = record
  const hasTrades = trades != null && trades.called + trades.tooEarly > 0
  const hasWaivers = waivers != null && waivers.scored + waivers.tooEarly + waivers.unscored > 0
  const hasAdvice = calls.total > 0 || adds.advised > 0
  const movesLine = [
    hasTrades && trades && trades.called > 0
      ? m.askTrades(signedPoints(trades.netPoints), trades.ahead, trades.behind)
      : null,
    hasWaivers && waivers && waivers.scored > 0 ? m.askAdds(waivers.points.toFixed(1)) : null,
  ]
    .filter(Boolean)
    .join(m.askJoin)
  const ask = hasAdvice
    ? m.askFollowed(followed.count, signedPoints(followed.netPoints), passed.count, movesLine || null)
    : m.askMoves(movesLine || m.askTooRecent)

  return (
    <section className="af-cdr" aria-label={m.title}>
      <p className="af-crl-head">
        {m.title}
        <span className="af-crl-sp" />
        <span className="af-cdr-season">{record.season}</span>
      </p>

      {followed.count > 0 ? (
        <div className="af-cdr-hero">
          <span className="af-cdr-big af-num" data-tone={followed.netPoints > 0 ? 'good' : followed.netPoints < 0 ? 'bad' : 'even'}>
            {m.points(signedPoints(followed.netPoints))}
          </span>
          <span className="af-cdr-hero-s">
            {m.fromCalls(followed.count)}
          </span>
        </div>
      ) : null}

      <ul className="af-cdr-rows">
        {calls.total > 0 ? (
          <li>
            <span className="af-cdr-k">{m.startSit}</span>
            <span className="af-cdr-v">{trackRecordText(calls, describeTrackRecord(calls), language)}</span>
          </li>
        ) : null}
        {passed.count > 0 ? (
          <li>
            <span className="af-cdr-k">{m.passedOn}</span>
            <span className="af-cdr-v">
              {m.calls(passed.count)} ·{' '}
              {passed.netPoints > 0
                ? m.wouldHaveBeen(signedPoints(passed.netPoints))
                : passed.netPoints < 0
                  ? m.ownPickWon(Math.abs(passed.netPoints).toFixed(1))
                  : m.cameOutEven}
            </span>
          </li>
        ) : null}
        {adds.advised > 0 ? (
          <li>
            <span className="af-cdr-k">{m.chimmyAdds}</span>
            <span className="af-cdr-v">
              {m.tookAdds(adds.added, adds.advised)}
              {adds.added > 0 ? ` · ${m.onRoster(adds.points.toFixed(1))}` : ''}
            </span>
          </li>
        ) : null}
        {best ? (
          <li>
            <span className="af-cdr-k">{m.bestCall}</span>
            <span className="af-cdr-v">
              {m.over(best.recommended.name, best.instead.name)} · {m.leagueWeek(best.leagueName, best.week)} ·{' '}
              <strong className="af-num">{signedPoints(best.delta)}</strong>
            </span>
          </li>
        ) : null}
      </ul>

      {hasTrades || hasWaivers ? (
        <>
          <p className="af-cdr-sub">{m.yourMoves}</p>
          <ul className="af-cdr-rows">
            {hasTrades && trades ? (
              <li>
                <span className="af-cdr-k">{m.trades}</span>
                <span className="af-cdr-v">
                  {trades.called > 0 ? (
                    <>
                      {m.tradeSplit(trades.called, trades.ahead, trades.behind, trades.even)} ·{' '}
                      <strong className="af-num">{m.points(signedPoints(trades.netPoints))}</strong> {m.net}
                    </>
                  ) : null}
                  {trades.tooEarly > 0 ? (
                    <span className="af-cdr-note">
                      {trades.called > 0 ? ' · ' : ''}
                      {m.tradesTooEarly(trades.tooEarly)}
                    </span>
                  ) : null}
                </span>
              </li>
            ) : null}
            {trades?.best ? (
              <li>
                <span className="af-cdr-k">{m.bestTrade}</span>
                <span className="af-cdr-v">
                  {m.got(
                    `${trades.best.got.slice(0, 2).join(', ')}${trades.best.got.length > 2 ? ` +${trades.best.got.length - 2}` : ''}`,
                  )}{' '}
                  · {trades.best.leagueName} ·{' '}
                  <strong className="af-num">{signedPoints(trades.best.netPoints)}</strong>
                </span>
              </li>
            ) : null}
            {hasWaivers && waivers ? (
              <li>
                <span className="af-cdr-k">{m.adds}</span>
                <span className="af-cdr-v">
                  {waivers.scored > 0 ? (
                    <>{m.addSplit(waivers.scored, waivers.points.toFixed(1), waivers.starts)}</>
                  ) : null}
                  {waivers.tooEarly + waivers.unscored > 0 ? (
                    <span className="af-cdr-note">
                      {waivers.scored > 0 ? ' · ' : ''}
                      {waivers.tooEarly > 0 ? m.addsTooRecent(waivers.tooEarly) : ''}
                      {waivers.tooEarly > 0 && waivers.unscored > 0 ? ', ' : ''}
                      {waivers.unscored > 0 ? m.addsUnscored(waivers.unscored) : ''}
                    </span>
                  ) : null}
                </span>
              </li>
            ) : null}
            {waivers?.best ? (
              <li>
                <span className="af-cdr-k">{m.bestAdd}</span>
                <span className="af-cdr-v">
                  {waivers.best.playerName} · {m.leagueWeek(waivers.best.leagueName, waivers.best.week)} ·{' '}
                  <strong className="af-num">{m.points(waivers.best.points.toFixed(1))}</strong>
                </span>
              </li>
            ) : null}
          </ul>
        </>
      ) : null}

      <div className="af-cdr-foot">
        <p className="af-crl-foot">
          {m.foot}
          {hasTrades || hasWaivers
            ? m.footMoves
            : ''}
        </p>
        <button type="button" className="af-crl-chip" onClick={() => askChimmyAboutCareer(ask)}>
          ✦ {m.button}
        </button>
      </div>
    </section>
  )
}
