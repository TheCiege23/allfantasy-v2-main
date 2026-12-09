/** Basketball Campus uses submitted lineups for both combined and independent scoring. */
export const BASKETBALL_C2C_RULE =
  'Basketball Campus to Canton uses a set college lineup with combined or separate scoring. College best ball and weighted scoring are unavailable.'

/** The settings in a C2C settings change that would stop a basketball league scoring. */
export function basketballC2CConflicts(change: { bestBallCollege?: unknown; standingsModel?: unknown }): Array<'bestBallCollege' | 'standingsModel'> {
  const out: Array<'bestBallCollege' | 'standingsModel'> = []
  if (change.bestBallCollege === true) out.push('bestBallCollege')
  if (change.standingsModel !== undefined && change.standingsModel !== 'unified' && change.standingsModel !== 'separate') out.push('standingsModel')
  return out
}

/** Whether a basketball league's saved settings are already the kind that stop its scoring. */
export function basketballC2CScoringBlocked(config: { bestBallCollege?: boolean | null; standingsModel?: string | null }): boolean {
  return config.bestBallCollege === true || (config.standingsModel != null && config.standingsModel !== 'unified' && config.standingsModel !== 'separate')
}
