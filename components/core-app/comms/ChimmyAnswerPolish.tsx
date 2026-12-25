'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

import { useMessages } from '@/components/i18n/useMessages'
import { chimmyFaabMessages, chimmyVerdictMessages } from '@/lib/core-app/messages/chimmyScenario'
import { chimmyTabMessages } from '@/lib/core-app/messages/chimmyTab'
import { CoreDepthLockCta } from '@/components/core-app/CoreDepthLockCta'
import {
  CHIMMY_PRO_TOOL_UPGRADE_PATH,
  VERDICT_LABEL,
  chimmyLockSource,
  proUpsellCta,
  proUpsellLine,
  type ChimmyFaabCard,
  type ChimmyProOnlyTool,
  type ChimmyVerdict,
} from '@/lib/chimmy/answerPolish'

/**
 * "From your past chats" — this answer quoted the user's own earlier Chimmy conversations
 * (`recall_past_chats`, AF Pro). Shown so a "last week you asked…" reads as remembered, not invented.
 */
export function ChimmyPastChatsChip() {
  const m = useMessages(chimmyTabMessages)
  return (
    <span className="af-cm-pastchats" data-testid="chimmy-past-chats" title={m.pastChatsHelp}>
      {m.pastChats}
    </span>
  )
}

/**
 * Under a free user's answer whose question needed an AF Pro tool the executor refused
 * (`meta.proUpsell`). One line and one button; never shown on an AF Pro answer.
 */
export function ChimmyProUpsell({ tools }: { tools: readonly ChimmyProOnlyTool[] }) {
  const { language } = useOptionalLanguage()
  return (
    <div className="af-cm-proupsell" data-testid="chimmy-pro-upsell">
      <span className="af-cm-proupsell-line">{proUpsellLine(tools, language)}</span>
      {/*
        Tracked like every /core lock (2026-11-22): seen and clicked are recorded, and `from=lock_chimmy_<tool>` names
        which paid tool sold the plan on the growth page — it was one untracked link for every tool. Hidden in an iOS
        build that sells nothing (CoreDepthLockCta's `data-ios-purchase`).
      */}
      <CoreDepthLockCta
        href={CHIMMY_PRO_TOOL_UPGRADE_PATH}
        source={chimmyLockSource(tools)}
        requiredPlan="AF Pro"
        className="af-cm-outofanswers-btn"
        testId="chimmy-pro-upsell-cta"
      >
        {proUpsellCta(language)}
      </CoreDepthLockCta>
    </div>
  )
}

/**
 * The three pieces of "answer polish" on a Chimmy answer (`lib/chimmy/answerPolish.ts`):
 *
 *   - `ChimmyVerdictChip` — HOLD / BID / START / YES / NO / COUNTER at the top of the answer.
 *   - `ChimmyFaabBidCard` — the `get_faab_bid_plan` result as a card instead of bullet prose.
 *   - `ChimmyNewerAnswerTag` — "Newer answer below" on an answer a later one re-ran.
 *
 * 🛑 ALL THREE RENDER ENGINE DATA ONLY. Nothing here looks at the answer's text, and there is no
 * fallback that would: an answer whose engine stated no verdict shows no chip.
 *
 * Same `af-cm-*` idiom and tokens as `ChimmyScenario` / `ChimmyEvidence` — this drawer has no
 * Tailwind. Tone is colour AND words, so a monochrome render still reads HOLD vs BID.
 */

export function ChimmyVerdictChip({ verdict }: { verdict: ChimmyVerdict }) {
  const m = useMessages(chimmyVerdictMessages)
  const { tone } = VERDICT_LABEL[verdict.key]
  return (
    <span
      className="af-cm-verdict"
      data-tone={tone}
      data-testid="chimmy-verdict"
      title={m[verdict.source]}
    >
      <span className="af-cm-verdict-label">{m[verdict.key]}</span>
      {verdict.detail ? <span className="af-cm-verdict-detail">{verdict.detail}</span> : null}
    </span>
  )
}

const money = (n: number) => `$${Math.round(n)}`

export function ChimmyFaabBidCard({ card }: { card: ChimmyFaabCard }) {
  const m = useMessages(chimmyFaabMessages)
  const budget = card.remaining != null ? m.left(money(card.remaining), card.seasonBudget != null ? money(card.seasonBudget) : null) : m.notOnFile
  // The server names a league it could not name "your league", and its link "Open waivers on <platform>".
  const league = card.leagueName === chimmyFaabMessages.en.yourLeague ? m.yourLeague : card.leagueName
  const platform = card.waiverLink ? /^Open waivers on (.+)$/.exec(card.waiverLink.label)?.[1] : null

  return (
    <section className="af-cm-faab" data-testid="chimmy-faab-card" data-outcome={card.outcome} aria-label={m.label}>
      <div className="af-cm-faab-head">
        <span className="af-cm-scn-title">{m.title(league)}</span>
        <span className="af-cm-faab-budget af-num">{budget}</span>
      </div>

      {card.outcome === 'save' ? (
        <p className="af-cm-faab-save">
          {m.hold(card.pricedCount)}
        </p>
      ) : (
        <>
          {card.outcome === 'rank' ? (
            <p className="af-cm-faab-note">{m.ranked}</p>
          ) : null}
          <ol className="af-cm-faab-list">
            {card.bids.map((b, i) => (
              <li key={`${b.name}-${i}`} className="af-cm-faab-row">
                <span className="af-cm-faab-name">
                  {b.name}
                  {b.position ? <span className="af-cm-faab-pos"> {b.position}</span> : null}
                </span>
                {card.outcome === 'bid' ? (
                  <span className="af-cm-faab-bid af-num">
                    {b.ceiling != null ? m.bidUpTo(money(b.ceiling)) : m.share(b.sharePct)}
                  </span>
                ) : null}
                <span className="af-cm-faab-effect">
                  {card.lineupAssumed
                    ? m.upgrade
                    : b.displacedName
                      ? m.benches(b.displacedName)
                      : m.fills}
                  {m.ofUpgrade(b.sharePct)}
                </span>
              </li>
            ))}
          </ol>
          {card.moreCount > 0 ? (
            <p className="af-cm-faab-note">{m.more(card.moreCount)}</p>
          ) : null}
        </>
      )}

      {card.outcome !== 'save' && card.nonUpgrades > 0 ? (
        <p className="af-cm-faab-note">{m.others(card.nonUpgrades)}</p>
      ) : null}
      {card.lineupAssumed ? (
        <p className="af-cm-scn-note">{m.assumed}</p>
      ) : null}
      <p className="af-cm-faab-note">
        {m.claimable}
        {card.valuesAsOf ? m.asOf(card.valuesAsOf) : ''}
      </p>
      {card.waiverLink ? (
        <a className="af-cm-handoff" href={card.waiverLink.href} target="_blank" rel="noopener noreferrer">
          {platform ? m.openWaivers(platform) : card.waiverLink.label} ↗
        </a>
      ) : null}
    </section>
  )
}

export function ChimmyNewerAnswerTag({ onJump }: { onJump: () => void }) {
  const m = useMessages(chimmyTabMessages)
  return (
    <button type="button" className="af-cm-newer" data-testid="chimmy-newer-answer" onClick={onJump}>
      {m.newer}
    </button>
  )
}
