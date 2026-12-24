'use client'

import { useState } from 'react'

import { COMMS_OPEN_EVENT, type CommsOpenDetail } from '@/components/core-app/comms/commsEvents'
import { focusOnMount, SwapNow } from '@/components/core-app/player-finder/SwapNow'
import { canSwapNow, chimmyAsk, type LeagueCall } from '@/lib/core-app/leagueCall'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { leagueCallsMessages } from '@/lib/core-app/messages/leagueCalls'

/**
 * "Your call, league by league" — one computed start/sit call per league you have him in
 * (lib/core-app/leagueCall.ts), each with the reason it rests on.
 *
 * - Where AllFantasy sets the lineup, "Swap now" makes the change here, after a confirm (SwapNow.tsx).
 * - Everywhere else it is made on the league's platform — the league table's "Open lineup" goes there.
 * - "Ask Chimmy" opens the Chimmy drawer scoped to THAT league with the question typed in. It
 *   does not send: a send is the paid step, and it is yours to take.
 *
 * Spanish (2026-10-04): each call's headline and reason are leagueCall.ts's English templates, translated
 * whole by `coreUiCopy` (a template it does not know stays English, never half); the kickoff clock spliced
 * into a locked call goes through `kickoffText` inside those patterns.
 */

function askChimmy(detail: CommsOpenDetail) {
  window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail }))
}

export function LeagueCalls({
  calls,
  playerName,
  onLineupChanged,
}: {
  calls: LeagueCall[]
  playerName: string
  /** Re-read the page after a swap is saved, or when the lineup turned out to have changed elsewhere. */
  onLineupChanged?: () => void
}) {
  const { language } = useOptionalLanguage()
  const m = useMessages(leagueCallsMessages)
  // What was just saved, by league, with the swap it answers: the call itself is still the old one until
  // the page re-reads, so its button must not be offered a second time.
  const [saved, setSaved] = useState<Record<string, { text: string; swap: string }>>({})
  if (calls.length === 0) return null
  // What needs you first: sit/start before hold, locked last.
  // A questionable hold (tone warn) still needs a plan, so it sits above a settled one.
  const rank = (c: LeagueCall) => (c.kind === 'sit' ? 0 : c.kind === 'start' ? 1 : c.kind === 'hold' && c.tone === 'warn' ? 2 : c.kind === 'hold' ? 3 : 4)
  const sorted = [...calls].sort((a, b) => rank(a) - rank(b) || a.leagueName.localeCompare(b.leagueName))
  return (
    <section className="af-card af-pf-calls" aria-labelledby="af-pf-calls-h">
      <h3 className="af-label" id="af-pf-calls-h">
        {m.title}
      </h3>
      <ul className="af-pf-calls-list">
        {sorted.map((c) => {
          const swapKey = c.swap ? `${c.swap.startId}>${c.swap.benchId}` : ''
          const done = saved[c.leagueId]
          const swapHere = canSwapNow(c) && done?.swap !== swapKey
          return (
            <li key={c.leagueId} className="af-pf-call" data-kind={c.kind} data-tone={c.tone}>
              <div className="af-pf-call-head">
                <span className="af-pf-call-league">{c.leagueName}</span>
                <span className="af-chip af-num af-pf-call-chip" data-tone={c.tone}>
                  {coreUiCopy(c.headline, language)}
                </span>
              </div>
              <p className="af-pf-call-why">{coreUiCopy(c.why, language)}</p>
              {done ? (
                <p ref={focusOnMount} className="af-swapnow-done" role="status" tabIndex={-1}>
                  {done.text}
                </p>
              ) : null}
              <div className="af-pf-call-actions">
                {swapHere ? (
                  <SwapNow
                    key={swapKey}
                    leagueId={c.leagueId}
                    rosterId={c.swapRosterId!}
                    startId={c.swap!.startId}
                    benchId={c.swap!.benchId}
                    onSaved={(text) => {
                      setSaved((s) => ({ ...s, [c.leagueId]: { text, swap: swapKey } }))
                      onLineupChanged?.()
                    }}
                    onStale={onLineupChanged}
                  />
                ) : null}
                {/*
                  Fix it where the league lives — only on a call that asks for a change (sit, start, or a
                  questionable hold with a plan), and only to a VERIFIED lineup screen or the in-app editor
                  (lineupFixLink). A locked or settled call has nothing to fix.
                */}
                {c.fix && (c.kind === 'sit' || c.kind === 'start' || (c.kind === 'hold' && c.tone === 'warn')) ? (
                  <a
                    className="af-pf-call-fix"
                    href={c.fix.href}
                    {...(c.fix.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  >
                    {m.fixLineupIn(c.fix.platformLabel)}
                  </a>
                ) : null}
                <button
                  type="button"
                  className="af-pf-call-ask"
                  onClick={() => askChimmy({ tab: 'chimmy', prefill: chimmyAsk(c, playerName, language), leagueId: c.leagueId })}
                >
                  {m.askChimmy}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="af-pf-calls-foot">{calls.some((c) => c.swapRosterId) ? m.footSwap : m.foot}</p>
    </section>
  )
}

