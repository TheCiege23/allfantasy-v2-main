/**
 * A league's scoring format in words. `League.scoring` holds a code ("half_ppr", "HALF_PPR", "half-ppr") or a name
 * somebody chose; the settings screens printed the code. English here, Spanish through `hubText`.
 */
const WORDS: Record<string, string> = {
  ppr: 'PPR',
  half_ppr: 'Half PPR',
  standard: 'Standard',
  ppr_college: 'PPR College',
  half_ppr_college: 'Half PPR College',
  standard_college: 'Standard College',
  te_premium: 'TE premium',
  '6pt_pass_td': '6-point passing TD',
  points: 'Points',
  category: 'Categories',
  categories: 'Categories',
  custom: 'Custom',
}

export function scoringFormatText(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return null
  const known = WORDS[text.toLowerCase().replace(/[\s-]+/g, '_')]
  if (known) return known
  // Written as words already: somebody's own name for it, so it is left exactly as typed.
  if (!/^[A-Za-z0-9]+([_-][A-Za-z0-9]+)*$/.test(text) || (!/[_-]/.test(text) && text !== text.toLowerCase())) return text
  return text
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\b(ppr|te|td|idp|h2h)\b/g, (w) => w.toUpperCase())
    .replace(/^./, (c) => c.toUpperCase())
}
