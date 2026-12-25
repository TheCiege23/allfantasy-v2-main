/** The most recent NBA draft: this year's from June 20 on, last year's before. It is also the year the NBA season is named for. */
export function latestNbaDraftYear(now: Date): number {
  const m = now.getUTCMonth()
  return m > 5 || (m === 5 && now.getUTCDate() >= 20) ? now.getUTCFullYear() : now.getUTCFullYear() - 1
}
