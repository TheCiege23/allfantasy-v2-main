/**
 * Up to three plain reasons for the reader's letter, taken word for word from the grade. Nothing is composed here:
 * a deal the grade says nothing about gets no reasons. Pure and client-safe.
 */
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'

/** `name` is the player or pick the reason is about; the screens print it before the parts. */
export type GradeReason = { name?: string; parts: string[] }

export const MAX_REASONS = 3

/** One reason as a sentence. `copy` puts each part in the reader's language, so it runs before they are joined. */
export function reasonText(reason: GradeReason, copy: (text: string) => string = (t) => t): string {
  const t = reason.parts.map((part) => copy(part).trim()).filter(Boolean).join('; ')
  if (!t) return ''
  const s = t.charAt(0).toLocaleUpperCase() + t.slice(1)
  return /[.!?]$/.test(s) ? s : `${s}.`
}

type StandingNotes = { graded: boolean; standingNotes?: { you?: string; partner?: string } | null }

/** Why each letter leans on the standings: the reader's own first. */
export function standingReasons(grade: StandingNotes | null | undefined): GradeReason[] {
  if (!grade?.graded) return []
  return [grade.standingNotes?.you, grade.standingNotes?.partner].filter((t): t is string => Boolean(t)).map((text) => ({ parts: [text] }))
}

/**
 * `detail`: the reader has trade depth, so what each asset does for their roster may be said
 * (`lib/trade-value-console/tradeAnalysisDepth.ts` keeps it out of the free answer). Each team's standing is part of
 * the letter and is always said.
 */
export function gradeReasons(view: TradeGradeView | null | undefined, opts: { detail: boolean }): GradeReason[] {
  if (!view?.graded) return []
  const notes = standingReasons(view)
  const moves = opts.detail
    ? [...(view.rosterFit?.moves ?? [])]
        .filter((m) => m.reasons.length > 0)
        // The biggest change to this team's total first.
        .sort((a, b) => Math.abs(b.leagueValue - b.base) - Math.abs(a.leagueValue - a.base))
        .slice(0, MAX_REASONS - Math.min(1, notes.length))
        .map((m) => ({ name: m.name, parts: m.reasons }))
    : []
  return [...moves, ...notes].slice(0, MAX_REASONS)
}
