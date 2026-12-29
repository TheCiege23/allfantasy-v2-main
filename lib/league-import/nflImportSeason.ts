/** A year rollover alone cannot close an NFL league. Keep the prior season through February
 * when the host supplies no more specific evidence about the final week. */
export function nflImportSeason(now = new Date()): number {
  return now.getUTCFullYear() - (now.getUTCMonth() < 2 ? 1 : 0)
}
