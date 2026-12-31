import 'server-only'

import { prisma } from '@/lib/prisma'
import { playerNamesAgree } from './externalIdNamespace'

/**
 * Who a Sleeper id belongs to in every sport EXCEPT this one.
 *
 * 🛑 SLEEPER NUMBERS EACH SPORT FROM ONE. The same number is a football player and a basketball player:
 * 2,147 ids were both on 2026-12-30, and not one pair of them shares a name. NBA imports before
 * 2026-12-14 were named from Sleeper's football list, so 4,420 of 4,496 live rows of the season roster
 * copy held the football player with that number ("Chris Boswell, K" for Trae Young).
 *
 * That is what makes the damage provable instead of guessed. A stored name that is not this sport's
 * player AND is exactly another sport's player with the same number was written by the wrong list.
 * Any other disagreement (a nickname, a name somebody corrected by hand) matches nobody here.
 *
 * ⚠ ONLY SLEEPER'S OWN ROWS. `SportsPlayer.sleeperId` is also filled in on rows from other sources by
 * matching, and a bad match there would be evidence against a name that is right.
 *
 * A failed read answers nobody, so nothing is called wrong on the strength of an outage.
 */
export async function otherSportSleeperNames(
  sleeperIds: readonly string[],
  sport: string,
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const ids = [...new Set(sleeperIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
  const own = String(sport ?? '').trim().toUpperCase()
  if (ids.length === 0 || !own) return out
  const rows = await prisma.sportsPlayer
    .findMany({
      where: { sleeperId: { in: ids }, source: 'sleeper', sport: { not: own } },
      select: { sleeperId: true, name: true },
    })
    .catch(() => [] as Array<{ sleeperId: string | null; name: string }>)
  for (const row of rows) {
    if (!row.sleeperId || !row.name) continue
    out.set(row.sleeperId, [...(out.get(row.sleeperId) ?? []), row.name])
  }
  return out
}

/**
 * Whether `held` names another sport's player instead of `right`, the player this sport has for the id.
 * Both halves are needed: two sports may one day share an id AND a name, and that row is not wrong.
 */
export function isOtherSportsPlayer(
  held: string | null | undefined,
  right: string | null | undefined,
  otherSportNames: readonly string[] | undefined,
): boolean {
  if (!held || !right || playerNamesAgree(held, right)) return false
  return (otherSportNames ?? []).some((name) => playerNamesAgree(held, name))
}
