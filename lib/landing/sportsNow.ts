import { isInSeason, resolveSeasonState } from '@/lib/import-os/season'

/**
 * The front page's sports, the ones being played now first. A visitor in January sees basketball and hockey before
 * baseball, and in July the other way round, without anybody editing the page.
 */
export function sportsNowFirst<T extends { code: string }>(sports: readonly T[], now: Date): T[] {
  const playing = (s: T) => isInSeason(resolveSeasonState({ sport: s.code, now }).state)
  return [...sports.filter(playing), ...sports.filter((s) => !playing(s))]
}
