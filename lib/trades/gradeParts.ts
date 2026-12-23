/**
 * "Two grades, then one answer": a deal that holds both pro and college assets, split into its pro side, its college
 * side and any FAAB, from the values the one grader already gave each asset. The trade keeps one letter; this only
 * shows how each half did. Pure and client-safe.
 */
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { projectedLetterFor, signedGapPct, type GradeLetter } from '@/lib/trade-intel/gradeScale'

export type GradePart = {
  key: 'pro' | 'college' | 'faab'
  giveValue: number
  getValue: number
  /** Null when only one side sends anything of this kind: a gap needs two sides. */
  letter: GradeLetter | null
}

type Line = Extract<TradeGradeView, { graded: true }>['lines'][number]

/** A college player or a college draft pick, as the graders mark them. */
function isCollegeLine(line: Line): boolean {
  return line.valueSource === 'devy_option' || /^nba-c2c-campus/.test(line.source ?? '') || /^Campus /.test(line.name)
}

function part(key: GradePart['key'], giveValue: number, getValue: number): GradePart {
  const letter = giveValue > 0 && getValue > 0
    ? projectedLetterFor({ percentDiff: signedGapPct(giveValue, getValue), hasSignal: true })
    : null
  return { key, giveValue, getValue, letter }
}

/** Empty unless the deal holds both pro and college value. */
export function gradeParts(view: TradeGradeView | null | undefined): GradePart[] {
  if (!view?.graded) return []
  const lines = view.lines ?? []
  const sum = (side: 'give' | 'get', keep: (line: Line) => boolean) =>
    lines.filter((line) => line.side === side && keep(line)).reduce((n, line) => n + (line.leagueValue ?? 0), 0)
  const faab = (line: Line) => line.assetKind === 'faab' || line.valueSource === 'faab_formula'
  const campus = view.divisionImpacts?.find((d) => d.division === 'Campus')
  const canton = view.divisionImpacts?.find((d) => d.division === 'Canton')
  // Separate standings: each division is graded on its own scale, and the grade says so itself.
  const college = campus
    ? part('college', campus.giveValue, campus.getValue)
    : part('college', sum('give', isCollegeLine), sum('get', isCollegeLine))
  const pro = canton
    ? part('pro', canton.giveValue, canton.getValue)
    : part('pro', sum('give', (l) => !isCollegeLine(l) && !faab(l)), sum('get', (l) => !isCollegeLine(l) && !faab(l)))
  const has = (p: GradePart) => p.giveValue > 0 || p.getValue > 0
  if (!has(college) || !has(pro)) return []
  const money = canton ? null : part('faab', sum('give', faab), sum('get', faab))
  return [pro, college, ...(money && has(money) ? [{ ...money, letter: null }] : [])]
}
