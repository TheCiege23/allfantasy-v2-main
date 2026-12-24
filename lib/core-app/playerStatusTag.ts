/**
 * An injury feed's designation, reduced to the code a fantasy manager reads, so one word can be said in
 * either language. PURE and client-safe.
 *
 * ⚠ IR AND OUT ARE DIFFERENT ANSWERS. "Out" is this week; injured reserve is weeks. A screen that prints
 * OUT for both makes a player on IR look like one who might be back next Sunday.
 */
export type StatusCode = 'IR' | 'OUT' | 'D' | 'Q' | 'GTD' | 'DTD' | 'PUP' | 'NFI' | 'SUS'

/** Null for a healthy word, and for a word this does not know: the caller then shows the feed's own. */
export function playerStatusCode(status: string | null | undefined): StatusCode | null {
  const s = String(status ?? '').toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  if (!s) return null
  if (/\bir\b|\bil\b|injured (reserve|list)/.test(s)) return 'IR'
  if (/\bpup\b|physically unable/.test(s)) return 'PUP'
  if (/\bnfi\b|non football/.test(s)) return 'NFI'
  if (/\bsuspen|\bsusp?\b/.test(s)) return 'SUS'
  if (/game time|\bgtd\b/.test(s)) return 'GTD'
  if (/\bout\b|did not play/.test(s) || s === 'o') return 'OUT'
  if (/\bdoubtful\b/.test(s) || s === 'd') return 'D'
  if (/\bquestionable\b/.test(s) || s === 'q') return 'Q'
  if (/day to day/.test(s) || s === 'dtd') return 'DTD'
  return null
}

/** Red cannot (or very likely will not) play; amber might not. */
export function statusTone(code: StatusCode): 'out' | 'risk' {
  return code === 'Q' || code === 'GTD' || code === 'DTD' ? 'risk' : 'out'
}

/** A season-scale absence recorded on the roster row outranks a feed that still says "Out". */
export function longerAbsence(feed: string | null | undefined, roster: string | null | undefined): string | null {
  const long = playerStatusCode(roster)
  const now = playerStatusCode(feed)
  if (long && ['IR', 'PUP', 'NFI', 'SUS'].includes(long) && (now == null || now === 'OUT')) return roster!.trim()
  return feed?.trim() || null
}

/** A reason short enough to sit beside a name: a body part, not a paragraph and not the status again. */
export function shortReason(detail: string | null | undefined, status: string | null | undefined): string | null {
  const t = detail?.trim()
  if (!t || t.length > 28 || !/[a-z]/i.test(t) || t.toLowerCase() === status?.trim().toLowerCase()) return null
  if (/^(injury|unknown|undisclosed|other|none|n\/a|active)$/i.test(t) || playerStatusCode(t)) return null
  return t.charAt(0).toUpperCase() + t.slice(1)
}
