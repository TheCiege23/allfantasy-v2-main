/**
 * Fine-tune's unsaved edits, readable from outside it.
 *
 * Switching league tab unmounts Fine-tune, which used to drop a half-made change without a word. The tab
 * bar (LeagueShell) asks here first and gets the same "Leave without saving?" the screens' Back asks. Only
 * one Fine-tune screen is open at a time, so one check is enough. Kept out of FineTuneLeague so the league
 * shell does not pull that whole module in to ask one question.
 */
export const LEAVE_WITHOUT_SAVING = 'You have unsaved changes. Leave without saving?'

let current: (() => boolean) | null = null

/** The open screen registers how to tell whether it has unsaved edits. */
export function setFineTuneUnsavedCheck(check: () => boolean): void {
  current = check
}

/** Only the screen that registered a check can clear it, so a late unmount never clears its successor's. */
export function clearFineTuneUnsavedCheck(check: () => boolean): void {
  if (current === check) current = null
}

export function fineTuneHasUnsavedEdits(): boolean {
  try {
    return Boolean(current?.())
  } catch {
    return false
  }
}

/** True when it is fine to leave Fine-tune: nothing unsaved, or the person chose to leave. */
export function confirmLeaveFineTune(): boolean {
  if (!fineTuneHasUnsavedEdits()) return true
  return typeof window === 'undefined' ? true : window.confirm(LEAVE_WITHOUT_SAVING)
}
