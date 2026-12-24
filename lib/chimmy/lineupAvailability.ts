import 'server-only'

import { readInjuryStatusById } from '@/lib/core-app/injuryStatusById'
import { isHealthyDesignation, isRuledOut } from '@/lib/core-app/injuryStatus'
import { rosterDesignation } from '@/lib/injuries/rosterDesignation'
import { loadNflRosterForAnswer, nflRosterGap, type NflRosterDirectory } from '@/lib/sports-data/notificationPlayerRoster'

export type LineupMetadata = {
  name: string | null
  position: string | null
  team?: string | null
  injury?: string | null
  /** The current NFL roster list has him on no club: released, unsigned or retired. */
  noTeam?: boolean
}

/** Weekly lineup availability, including the provider's short inactive spellings. */
export function unavailableForLineup(status: string | null | undefined): boolean {
  return isRuledOut(status) || /^(o|inact|inactive|sus|dnr|cov|covid)$/i.test(status?.trim() ?? '')
}

export function lineupDesignation(status: string | null | undefined): string | null {
  return !status || isHealthyDesignation(status) || /^act$/i.test(status.trim()) ? null : status
}

/**
 * Reuse roster identities; one batched injury read supplies current, club-matched aliases.
 *
 * 🛑 AND THE NFL ROSTER LIST SAYS WHO CANNOT PLAY AT ALL. A released or retired player drops off the injury
 * reports exactly as a healed one does, so with no report he read as healthy — and he can still carry a
 * projection. A user was told to start four players, three of them inactive (2026-10-20). The lineup alerts
 * and the optimizer learned to check the list; start/sit, pickups and league strength all read this function,
 * so it checks here. A gap on the list outranks a report that would let him play.
 *
 * `loadRoster: null` is for a caller that has already checked the list itself.
 */
export async function enrichLineupAvailability(
  sport: string,
  metadata: ReadonlyMap<string, LineupMetadata>,
  loadRoster: (() => Promise<NflRosterDirectory | null>) | null = loadNflRosterForAnswer,
): Promise<Map<string, LineupMetadata>> {
  const names = new Map([...metadata].flatMap(([id, player]) => player.name ? [[id, [player.name]] as const] : []))
  const teams = new Map([...metadata].map(([id, player]) => [id, player.team ?? null]))
  const positions = new Map([...metadata].map(([id, player]) => [id, player.position ?? null]))
  const checksRoster = loadRoster != null && metadata.size > 0 && sport.trim().toUpperCase() === 'NFL'
  const [injury, directory] = await Promise.all([
    readInjuryStatusById(sport, names, teams, positions),
    checksRoster ? loadRoster().catch(() => null) : null,
  ])
  /*
   * 🛑 NO LIVE REPORT IS NOT A REASON TO REVIVE A STORED "OUT" (2026-10-11). The stored value is the
   * record's injury column or Sleeper's roster status, and a player with no live row is usually one
   * who healed and dropped off the reports — exactly when his last "Out" or "Inactive" is false.
   * Only a roster designation the feeds do not carry (IR, PUP, NFI, Suspended) survives the fallback.
   */
  return new Map([...metadata].map(([id, player]) => {
    const designation = lineupDesignation(injury.has(id) ? injury.get(id) : rosterDesignation(player.injury))
    const gap = directory ? nflRosterGap(directory, id) : null
    return [id, {
      ...player,
      injury: gap && !unavailableForLineup(designation) ? 'Inactive' : designation,
      ...(gap === 'no_team' ? { noTeam: true } : {}),
    }]
  }))
}
