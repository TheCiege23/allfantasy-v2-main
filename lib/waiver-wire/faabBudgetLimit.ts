/**
 * The one limit on a FAAB budget, and the one reading of what a commissioner typed (owner, 2026-12-24:
 * "commishes need to be able to input any number up to 1 million as FAAB ... for any league that allows FAAB").
 *
 * 🛑 THERE WERE SEVEN DIFFERENT CEILINGS. League Settings offered a list that stopped at $1,000, the older tabs
 * took 10,000, a tournament stage 1,000, Survivor Guilly 100,000, and the save itself checked nothing. Every
 * editor and every save path reads this file now, so a budget one screen accepts is never refused by another.
 *
 * Pure and dependency-free: the browser, the API and the season simulators all import it.
 */
export const MAX_FAAB_BUDGET = 1_000_000

/** What a new league starts with when the commissioner types nothing. */
export const DEFAULT_FAAB_BUDGET = 100

export type FaabBudgetProblem = 'empty' | 'not_whole' | 'too_low' | 'too_high'
export type FaabBudgetReading = { ok: true; value: number } | { ok: false; problem: FaabBudgetProblem }

/** "1,000,000", "1.000.000" (how Spanish writes it) and "1 000 000", always in groups of three. */
const GROUPED = /^\d{1,3}(?:(?:,\d{3})+|(?:\.\d{3})+|(?: \d{3})+)$/

/**
 * A typed budget as a whole number of dollars. "$1,000,000" reads as 1000000. "1.5", "1e6", "1,00" and "ten" are
 * refused rather than guessed at: a budget moves every team's balance, so a misread one is worse than a refusal.
 */
export function readFaabBudget(raw: unknown, min = 0): FaabBudgetReading {
  let value: number
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) return { ok: false, problem: 'not_whole' }
    value = raw
  } else if (raw == null || typeof raw === 'string') {
    // `\s` covers the non-breaking spaces a pasted number can carry.
    const text = (raw ?? '').replace(/\s+/g, ' ').trim().replace(/^\$ ?/, '')
    if (!text) return { ok: false, problem: 'empty' }
    if (/^-\d+$/.test(text)) return { ok: false, problem: 'too_low' }
    if (!/^\d+$/.test(text) && !GROUPED.test(text)) return { ok: false, problem: 'not_whole' }
    value = Number(text.replace(/[,. ]/g, ''))
  } else {
    return { ok: false, problem: 'not_whole' }
  }
  if (value < min) return { ok: false, problem: 'too_low' }
  if (value > MAX_FAAB_BUDGET) return { ok: false, problem: 'too_high' }
  return { ok: true, value }
}

/** "$1,000,000". */
export function formatFaab(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`
}

/** The refusal a save answers with. */
export function faabBudgetRefusal(min = 0, what = 'The FAAB budget'): string {
  return `${what} must be a whole number from ${formatFaab(min)} to ${formatFaab(MAX_FAAB_BUDGET)}.`
}
