import { chimmyEvidenceMessages, chimmySignalMessages, chimmySourceMessages } from '@/lib/core-app/messages/chimmyEvidence'
import { messagesFor } from '@/lib/i18n/messages'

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

/** A source the answer read, or a signal its confidence came from, by the name a person would use. */
export function evidenceLabel(slug: string, kind: 'source' | 'signal', language: string | null | undefined): string {
  const map: Record<string, string> = kind === 'source' ? messagesFor(chimmySourceMessages, language) : messagesFor(chimmySignalMessages, language)
  return label(slug, map, messagesFor(chimmyEvidenceMessages, language))
}
