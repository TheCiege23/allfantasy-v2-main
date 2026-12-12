/**
 * The Pirate pop-up opens by itself once a week when the manager has something due (2026-12 audit: "the
 * protections pop-up is not automatic"). `readPirateWeekAction` (./service.ts) names the one job; this maps it
 * to the pop-up that does it and remembers, per league, week and job, that it was shown — so closing it means
 * "not now", and the next job (a claim to choose or answer) still gets its own prompt.
 *
 * Pure and client-safe. Storage is passed in so tests and private-mode browsers are handled the same way.
 */

export type PiratePromptFocus = 'protections' | 'steal'

/** The labels `readPirateWeekAction` returns, and the pop-up view that handles each. */
const FOCUS_BY_LABEL: Record<string, PiratePromptFocus> = {
  'Protect your players': 'protections',
  'Rank your claim picks': 'steal',
  'Choose your player': 'steal',
  'Respond to a claim': 'steal',
}

export type PirateWeekActionLike = { label: string; week: number; deadline?: string | null } | null | undefined

type PromptStorage = Pick<Storage, 'getItem' | 'setItem'>

export function piratePromptKey(leagueId: string, week: number, label: string): string {
  return `pirate-prompt:${leagueId}:${week}:${label}`
}

/** The pop-up view for this week's job, or null when nothing is due (or the job is not one a pop-up handles). */
export function piratePromptFocus(action: PirateWeekActionLike, now: Date = new Date()): PiratePromptFocus | null {
  if (!action || !Number.isFinite(action.week)) return null
  if (action.deadline && Date.parse(action.deadline) <= now.getTime()) return null
  return FOCUS_BY_LABEL[action.label] ?? null
}

/**
 * Whether to open the pop-up now, marking it shown when so. False when it was already shown for this league,
 * week and job, and false when storage cannot be read or written (private mode): a prompt that cannot remember
 * it was shown would open on every visit, which is worse than not opening.
 */
export function takePiratePrompt(storage: PromptStorage | null | undefined, leagueId: string, action: PirateWeekActionLike, now: Date = new Date()): PiratePromptFocus | null {
  const focus = piratePromptFocus(action, now)
  if (!focus || !storage || !action) return null
  const key = piratePromptKey(leagueId, action.week, action.label)
  try {
    if (storage.getItem(key)) return null
    storage.setItem(key, new Date(now).toISOString())
    return storage.getItem(key) ? focus : null
  } catch {
    return null
  }
}
