import { toDeclaredSleeperId } from '@/lib/core-app/declaredSleeperId'
import { toDeclaredRollingInsightsId } from '@/lib/player-identity/declaredRollingInsightsId'
import { yahooProSport } from './yahooProSports'

/**
 * How a connected Yahoo league's rosters write a player from our registry: `sleeper:<id>` in football,
 * `rolling_insights:<id>` in basketball, baseball and hockey. Null when he has no such id, or for a sport the
 * import does not match.
 *
 * There is no Yahoo id column to look a player up by, so anything going from our player to Yahoo's rosters
 * (alerts, news, the Player Finder) asks this instead.
 */
export function yahooRosterPlayerId(
  sport: string | null | undefined,
  player: { sleeperId?: string | null; rollingInsightsId?: string | null },
): string | null {
  if (yahooProSport(sport)) {
    const id = player.rollingInsightsId?.trim()
    return id ? toDeclaredRollingInsightsId(id) : null
  }
  if (String(sport ?? '').trim().toUpperCase() !== 'NFL') return null
  const id = player.sleeperId?.trim()
  return id ? toDeclaredSleeperId(id) : null
}
