import { isInSeason, resolveSeasonState } from '@/lib/import-os/season'
import { isLiveSport, normalizeToLiveSport, type LiveSport } from '@/lib/sport-scope'

/**
 * Which sport Live opens on when the address does not name one.
 *
 * 🛑 IT WAS ALWAYS THE NFL. A manager whose leagues are all basketball opened Live on a Tuesday in December
 * to an empty football tab, with ten NBA games one tap away.
 *
 * Your own leagues answer first:
 *   1. the sport you hold the most leagues in that has games today;
 *   2. with none of yours playing today, the one you hold the most in that is in season;
 *   3. then the one you hold the most in at all.
 * With no leagues: the sport you chose in Settings if it plays today, then the first tab with games today.
 * The NFL is only what is left when nothing answers.
 *
 * ⚠ ONLY THIS SEASON'S LEAGUES COUNT, while there are any: an importer brings years of old seasons along,
 * and five finished football seasons must not outvote the basketball league being played.
 */
export function pickOpeningSport(input: {
  leagues: ReadonlyArray<{ sport?: unknown; season?: unknown }>
  preferred?: readonly string[] | null
  gamesToday: ReadonlySet<string>
  /** The Live tabs, in their order. It settles a tie. */
  tabs: readonly LiveSport[]
  now: Date
}): LiveSport {
  const { leagues, gamesToday, tabs, now } = input
  // From August a new season has begun somewhere; before it, last year's label is still the one being played.
  const currentSeason = now.getUTCMonth() >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1
  const current = leagues.filter((league) => Number(league.season) >= currentSeason)

  const held = new Map<LiveSport, number>()
  for (const league of current.length > 0 ? current : leagues) {
    const sport = normalizeToLiveSport(String(league.sport ?? ''))
    held.set(sport, (held.get(sport) ?? 0) + 1)
  }
  const yours = [...held.keys()].sort((a, b) => held.get(b)! - held.get(a)! || tabs.indexOf(a) - tabs.indexOf(b))

  if (yours.length > 0) {
    return (
      yours.find((sport) => gamesToday.has(sport)) ??
      yours.find((sport) => isInSeason(resolveSeasonState({ sport, now }).state)) ??
      yours[0]!
    )
  }

  const chosen = input.preferred?.[0]?.toUpperCase()
  if (isLiveSport(chosen) && gamesToday.has(chosen)) return chosen
  return tabs.find((sport) => gamesToday.has(sport)) ?? 'NFL'
}
