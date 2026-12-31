/**
 * One scoring rule as MFL states it.
 *
 * `code` is MFL's own event abbreviation (its `TYPE=rules` payload names events by short
 * code). `name` is any human-readable text travelling with the rule — MFL is inconsistent
 * about supplying one. Native NFL scoring also recognizes verified position-rule
 * abbreviations from MFL’s public allRules catalog.
 */
export interface MflScoringRuleRaw {
  lower?: number
  upper?: number
  perUnit?: boolean
  once?: boolean
  positionRule?: boolean
  conditional?: boolean
  code: string
  name: string | null
  /** Positions the rule applies to, as MFL spells them. Empty = all. */
  positions: string[]
  points: number
}

/** MFL collapses single-element arrays to objects and wraps text in `$t`. */
export function mflList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') return [value]
  return []
}

export function mflText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (typeof value === 'object') {
    const t = (value as Record<string, unknown>)['$t']
    if (typeof t === 'string' || typeof t === 'number') return String(t)
  }
  return ''
}

/**
 * Parse `TYPE=rules` into real scoring rules.
 *
 * ⚠ SHAPE-AGNOSTIC ON PURPOSE. MFL is not one of the providers with a committed contract
 * under `contracts/`, and this repo forbids probing a vendor to discover a response shape.
 * So this reads defensively rather than asserting a layout: it accepts the rule list under
 * any of the wrappers MFL is known to use, tolerates single-element collapse, and tolerates
 * `$t` text nodes. Anything it cannot read yields NO rule rather than a malformed one.
 *
 * ⚠ IT DOES NOT TRANSLATE CODES TO CANONICAL KEYS, AND THAT IS DELIBERATE. A guessed
 * scoring key silently mis-scores every player in the league — the failure
 * `ScoringKeyAliasResolver` documents, where unmatched keys fell through to `pts_ppr` and
 * understated defenders ~14x. Codes are carried through namespaced and resolved (or not)
 * by that one resolver, which only accepts mappings it can justify.
 */
export function parseMflScoringRules(raw: unknown): MflScoringRuleRaw[] {
  if (!raw || typeof raw !== 'object') return []
  const root = raw as Record<string, unknown>
  const container = (root.rules ?? root) as Record<string, unknown>
  const entries = mflList(
    (container as Record<string, unknown>)?.rule ?? (container as Record<string, unknown>)?.rules,
  )

  const out: MflScoringRuleRaw[] = []
  const groups = mflList(container?.positionRules)
  const list = groups.length ? groups.flatMap(group => {
    const g = group as Record<string, unknown>
    return mflList(g.rule).map(row => ({ positions: g.positions, ...row as Record<string, unknown> }))
  }) : entries
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const rule = entry as Record<string, unknown>

    const expression = mflText(rule.points).trim()
    if (!expression) continue
    const ratio = /^(-?[\d.]+)\/([\d.]+)$/.exec(expression)
    const perUnit = !!ratio || expression.includes('*')
    const points = ratio ? Number(ratio[1]) / Number(ratio[2]) : Number(expression.replace(/^\*|\*$/g, ''))
    if (!Number.isFinite(points)) continue
    const range = mflText(rule.range).replace(/[,\s]/g, '')
    const bounds = /^(-?[\d.]+)-(-?[\d.]+)$/.exec(range)
    const valid = bounds && Number(bounds[1]) <= Number(bounds[2])

    const positions = mflText(rule.positions)
      .split(/[,|\s]+/)
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean)

    /* The event carries the code. It may be a bare string, an object with `$t`, or a list
       of either — a rule can name several events that share one value. */
    const events = mflList(rule.event ?? rule.events)
    const codes = (events.length > 0 ? events.map(mflText) : [mflText(rule.event ?? rule.code)])
      .map((c) => c.trim())
      .filter(Boolean)

    const name =
      [rule.name, rule.description, rule.shortDescription, rule.detailedDescription]
        .map(mflText)
        .find((n) => n.trim().length > 0) ?? null

    for (const code of codes) {
      out.push({ code: code.toUpperCase(), name: name || null, positions, points,
        ...(groups.length ? { positionRule: true } : {}),
        ...(perUnit ? { perUnit: true } : range || groups.length ? { once: true } : {}),
        ...(range ? { conditional: true } : {}),
        ...(bounds && valid ? { lower: Number(bounds[1]), upper: Number(bounds[2]) } : {}),
      })
    }
  }
  return out
}
