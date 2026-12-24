/**
 * A steal the winner forgot to make, and one the commissioner has opened again.
 *
 * A claim that runs out of time closes as `passed`, the same status as a manager's own pass and as a win the
 * league's steal limits do not pay. Only the note tells them apart, so the notes live here, next to the readers.
 */
export const MISSED_PICK_NOTE = 'The selection deadline ended without a pick.'
export const NO_LIST_PICK_NOTE = 'There was no eligible player on the winner’s advance list.'
export const REOPENED_STEAL_NOTE = 'Commissioner reopened this missed steal.'

type ClaimNote = { status: string; resolutionNote: string | null }

/** Forgotten, not refused: the winner never chose, and no rule stood in the way. */
export function isMissedSteal(claim: ClaimNote): boolean {
  return claim.status === 'passed' && (claim.resolutionNote === MISSED_PICK_NOTE || claim.resolutionNote === NO_LIST_PICK_NOTE)
}

/** The winner picks a reopened steal by hand, even in a league that ranks its picks before the matchup. */
export function isReopenedSteal(claim: Pick<ClaimNote, 'resolutionNote'>): boolean {
  return Boolean(claim.resolutionNote?.startsWith(REOPENED_STEAL_NOTE))
}
