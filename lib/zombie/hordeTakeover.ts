export function hasHordeTakenOver(statuses: readonly string[]): boolean {
  return statuses.includes('Zombie') && statuses.every(status => status === 'Zombie' || status === 'Whisperer')
}

export function isAfterHordeTakeover(takeoverWeek: number | null | undefined, week: number): boolean {
  return takeoverWeek != null && week > takeoverWeek
}
