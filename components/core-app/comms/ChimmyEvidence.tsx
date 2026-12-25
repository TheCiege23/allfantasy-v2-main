'use client'

import { useState } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chimmyEvidenceMessages, chimmySignalMessages, chimmySourceMessages } from '@/lib/core-app/messages/chimmyEvidence'
import { rubricPhrase, rubricRationale } from '@/lib/chimmy/rubricText'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * WHAT AN ANSWER WAS BUILT FROM, RENDERED WHERE THE ANSWER IS.
 *
 * 🛑 THE ROUTE HAS ALWAYS SENT THIS AND THIS DRAWER HAS ALWAYS THROWN IT AWAY.
 * `/api/chat/chimmy` returns `meta.confidencePct`, `meta.dataSources`,
 * `meta.staleness`, `meta.syncFreshness`, `meta.sourceLinks` and a full
 * `contract.confidence` block carrying level, rationale, and — the valuable
 * half — the list of inputs it did NOT have. The drawer read four fields of it
 * and rendered one line ("Read from <league>"). Everything else arrived over
 * the wire and was discarded at the `JSON.parse`.
 *
 * ⚠ NOT `components/chimmy/ChimmyTrustPanel`. That component renders the same
 * contract, and reusing it here was the first instinct — but it is written in
 * Tailwind utility classes against a dark glass surface, and this drawer is 101
 * `af-cm-*` classNames with zero Tailwind. Dropping it in would have produced a
 * panel styled by whichever rules happened to win, which is the failure mode
 * this repo has already paid for more than once. Same contract, this drawer's
 * idiom.
 *
 * ⚠ AND NOT A `<details>` ELEMENT, though it is the obvious fit for "collapsed
 * until asked". A closed `<details>` hides its content from visibility
 * assertions, so a test asserting the evidence renders would pass with the
 * whole block broken. Explicit state and an `aria-expanded` button cost two
 * lines and stay visible to anything that looks.
 */

export type ChimmyEvidence = {
  /** 0-100. The route sends 100 for deterministic answers, 0 for non-answers. */
  confidencePct: number | null
  level: 'high' | 'medium' | 'low' | null
  rationale: string | null
  freshness: 'fresh' | 'partial' | 'stale' | 'unknown' | null
  leagueContext: 'available' | 'partial' | 'missing' | null
  /** Rubric signals that RAISED the score. Slugs; labelled below. */
  basedOn: string[]
  /** Inputs the answer did not have. Already human-readable from the rubric. */
  missing: string[]
  /** Everything consulted, in the order the route pushed it. */
  dataSources: string[]
  /** Internal routes only. Re-checked here anyway — see below. */
  sourceLinks: { label: string; href: string }[]
  /** Overall sports-digest sync time, ISO. */
  syncedAt: string | null
  /** Minutes since the relevant sync, when the route reported staleness. */
  staleMinutes: number | null
}

/**
 * Slug → what a person would call it.
 *
 * ⚠ THE EXISTING TRUST PANEL PRINTS THESE RAW, so a user is told their answer
 * was based on "league_sports_grounding_packet". A source list nobody can read
 * is not evidence, it is reassurance — the thing this block exists to replace.
 * Unknown slugs fall through to a de-underscored form rather than being
 * dropped: an unlabelled source is still a source, and silently hiding one
 * would understate what the answer touched. The names, in both languages, are `chimmySourceMessages`
 * and `chimmySignalMessages`.
 */
/**
 * Slug FAMILIES the route builds by string concatenation.
 *
 * 🛑 THESE CANNOT BE LISTED AS LITERALS, WHICH IS WHY THEY GET THEIR OWN BRANCH.
 * `dataSources.push(`agent_prompt_${specialistAgent}`)` and
 * `dataSources.push(`decision_os_grounding_${grounding.outcome}`)` mint a new slug per
 * specialist and per outcome, so any literal map of them is stale the moment somebody adds a
 * specialist — and stale in the quiet way, where the entry simply stops matching and the
 * fallback takes over without telling anyone.
 *
 * ⚠ CHECKED AFTER THE LITERAL MAP, NEVER BEFORE IT. `decision_os_grounding_packet` is a real
 * literal meaning the packet arrived, not an outcome named "packet"; if this ran first it
 * would render "Decision engine (packet)" and quietly outrank a correct label. There is a test
 * pinning that order.
 */
type EvidenceMessages = (typeof chimmyEvidenceMessages)['en']

const SLUG_FAMILIES: Array<{ prefix: string; render: (suffix: string, m: EvidenceMessages) => string }> = [
  { prefix: 'agent_prompt_', render: (s, m) => m.specialist(s.replace(/_/g, ' ')) },
  { prefix: 'decision_os_grounding_', render: (s, m) => m.engineOutcome(s.replace(/_/g, ' ')) },
]

function label(slug: string, map: Record<string, string>, m: EvidenceMessages): string {
  const known = Object.prototype.hasOwnProperty.call(map, slug) ? map[slug] : undefined
  if (known) return known

  for (const family of SLUG_FAMILIES) {
    if (slug.startsWith(family.prefix) && slug.length > family.prefix.length) {
      return family.render(slug.slice(family.prefix.length), m)
    }
  }

  /*
   * ⚠ STILL RENDERS. An unlabelled slug is de-underscored rather than dropped: hiding a source
   * would understate what the answer touched, which is the opposite of what this block is for.
   * The label map is a readability improvement, never a filter.
   */
  return slug.replace(/_/g, ' ')
}

/**
 * ⚠ INTERNAL ROUTES ONLY, RE-CHECKED AT THE RENDER.
 *
 * `buildChimmySourceReferences` emits only `/league/...` paths today, so this
 * is belt and braces — but these links reach the DOM from a JSON payload on a
 * path that also carries model output, and an external URL rendered as a
 * clickable source is an open-redirect with a trust badge next to it. `//host`
 * and `/\host` are protocol-relative and must not pass a bare `startsWith('/')`.
 */
function isInternalHref(href: string): boolean {
  return (
    typeof href === 'string' &&
    href.startsWith('/') &&
    !href.startsWith('//') &&
    !href.startsWith('/\\')
  )
}

function freshnessWord(
  freshness: ChimmyEvidence['freshness'],
  staleMinutes: number | null,
  m: EvidenceMessages,
): string | null {
  if (!freshness || freshness === 'unknown') return null
  if (freshness === 'fresh') return m.fresh
  if (staleMinutes != null && staleMinutes > 0) {
    const hours = Math.floor(staleMinutes / 60)
    if (hours >= 1) return m.hoursBehind(hours)
    return m.minutesBehind(staleMinutes)
  }
  return freshness === 'partial' ? m.partlyStale : m.stale
}

export function ChimmyEvidenceBlock({ evidence }: { evidence: ChimmyEvidence }) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(chimmyEvidenceMessages, language)
  const [expanded, setExpanded] = useState(false)
  const detailId = useHydrationSafeId()

  const {
    level,
    rationale,
    leagueContext,
    basedOn,
    missing,
    dataSources,
    sourceLinks,
    syncedAt,
    staleMinutes,
  } = evidence

  const fresh = freshnessWord(evidence.freshness, staleMinutes, m)
  const links = sourceLinks.filter((l) => isInternalHref(l.href))

  /*
   * ⚠ A BADGE WITH NOTHING BEHIND IT IS WORSE THAN NO BADGE. Several paths in
   * the route answer without a contract at all — the off-topic deflection sends
   * `confidencePct: 0` precisely because nothing was evaluated. Rendering "0%"
   * under it would read as a confidence judgement about the answer rather than
   * as "no answer was attempted". So a block with no sources, no level and no
   * missing inputs does not render.
   */
  const hasAnything =
    level != null || dataSources.length > 0 || missing.length > 0 || links.length > 0
  if (!hasAnything) return null

  const canExpand =
    Boolean(rationale) ||
    basedOn.length > 0 ||
    missing.length > 0 ||
    dataSources.length > 0 ||
    links.length > 0 ||
    Boolean(syncedAt)

  const RowTag = canExpand ? 'button' : 'div'

  return (
    <div className="af-cm-evidence" data-testid="chimmy-evidence">
      {/*
        THE WHOLE LINE IS THE TOGGLE (2026-11-24, the simplify pass). "What is this based on?" sat after the
        badges and, on a phone, wrapped onto a line of its own under every answer. Tapping the line itself
        opens the detail; a screen reader still hears "What is this based on?". Nothing in the line moves
        behind the tap — the missing count stays visible, closed. No chevron: at 390px the line is already
        full, and even a 12px mark wrapped onto a line of its own (measured).
      */}
      <RowTag
        className="af-cm-ev-row"
        {...(canExpand
          ? {
              type: 'button' as const,
              onClick: () => setExpanded((v) => !v),
              'aria-expanded': expanded,
              'aria-controls': detailId,
              'aria-label': m.whatIsThis([level ? m[level] : null, fresh, dataSources.length > 0 ? m.sources(dataSources.length) : null, missing.length > 0 ? m.missing(missing.length) : null].filter(Boolean).join(', ')),
              'data-toggle': 'true',
            }
          : {})}
      >
        {level ? (
          <span className="af-cm-ev-level af-num" data-level={level}>
            {m[level]}
          </span>
        ) : null}

        {fresh ? (
          <span className="af-cm-ev-fresh" data-freshness={evidence.freshness ?? 'unknown'}>
            {fresh}
          </span>
        ) : null}

        {dataSources.length > 0 ? (
          <span className="af-cm-ev-count af-num">
            {m.sources(dataSources.length)}
          </span>
        ) : null}

        {/*
          The missing count is in the COLLAPSED row on purpose. "What it could
          not see" is the half of this contract that changes what a person does
          with the answer, and putting it behind a click makes the reassuring
          half the default reading.
        */}
        {missing.length > 0 ? (
          <span className="af-cm-ev-missing af-num" data-testid="chimmy-evidence-missing-count">
            {m.missing(missing.length)}
          </span>
        ) : null}

      </RowTag>

      {expanded ? (
        <div className="af-cm-ev-detail" id={detailId} data-testid="chimmy-evidence-detail">
          {rationale ? <p className="af-cm-ev-why">{rubricRationale(rationale, language)}</p> : null}

          {dataSources.length > 0 ? (
            <div className="af-cm-ev-group">
              <span className="af-cm-ev-head">{m.read}</span>
              <ul className="af-cm-ev-list">
                {dataSources.map((s) => (
                  <li key={s}>{label(s, messagesFor(chimmySourceMessages, language), m)}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {missing.length > 0 ? (
            <div className="af-cm-ev-group" data-missing="true">
              <span className="af-cm-ev-head">{m.couldNotRead}</span>
              <ul className="af-cm-ev-list">
                {missing.map((input) => (
                  <li key={input}>{rubricPhrase(input, language)}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {basedOn.length > 0 ? (
            <p className="af-cm-ev-signals">
              {m.cameFrom} {basedOn.map((s) => label(s, messagesFor(chimmySignalMessages, language), m)).join(', ')}.
            </p>
          ) : null}

          {leagueContext ? (
            <p className="af-cm-ev-signals">
              {m.leagueContext} <span data-league-context={leagueContext}>{leagueContext === 'missing' ? m.missingContext : m[leagueContext]}</span>.
            </p>
          ) : null}

          {syncedAt ? (
            <p className="af-cm-ev-signals">
              {m.synced(new Date(syncedAt).toLocaleString(getAppIntlLocale()))}
            </p>
          ) : null}

          {links.length > 0 ? (
            <div className="af-cm-ev-links">
              {links.map((l) => (
                <a key={l.href} className="af-cm-ev-link" href={l.href}>
                  {l.label}
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

