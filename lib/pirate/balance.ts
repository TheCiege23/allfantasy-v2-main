import type { Prisma } from '@prisma/client'
import { PIRATE_PROTECTION_MAX, PIRATE_PROTECTION_MIN, type PirateRules } from './rules'

/**
 * The optional rules that keep one team from running away with the league: a season cap on steals, a
 * wait before robbing the same team again, and locks that follow the standings. All off by default.
 */

type StealLimits = Pick<PirateRules, 'maxStealsPerSeason' | 'stealCooldownWeeks'>
export type StealRecord = { id?: string; week: number; winnerRosterId: string; loserRosterId: string }

/** A steal counts from the moment a player is picked. A reversed, voided or passed claim gives it back. */
const STEAL_USED_STATES = ['pending', 'countered', 'processing', 'queued', 'transferred']

export function hasStealLimits(rules: StealLimits): boolean {
  return rules.maxStealsPerSeason > 0 || rules.stealCooldownWeeks > 0
}

/** Why this winner may not steal this week, or null when they may. `history` holds used steals only. */
export function stealLimitReason(rules: StealLimits, claim: StealRecord, history: readonly StealRecord[]): string | null {
  const mine = history.filter((steal) => steal.winnerRosterId === claim.winnerRosterId && (!claim.id || steal.id !== claim.id))
  const cap = rules.maxStealsPerSeason
  if (cap > 0 && mine.length >= cap) {
    return `This team already used ${cap === 1 ? 'its one steal' : `all ${cap} of its steals`} this season.`
  }
  const wait = rules.stealCooldownWeeks
  if (wait > 0 && mine.some((steal) => steal.loserRosterId === claim.loserRosterId && Math.abs(claim.week - steal.week) <= wait)) {
    return `This team has to wait ${wait} ${wait === 1 ? 'week' : 'weeks'} before stealing from the same team again.`
  }
  return null
}

export async function readUsedSteals(db: Prisma.TransactionClient, seasonId: string): Promise<StealRecord[]> {
  return db.pirateClaim.findMany({
    where: { seasonId, status: { in: STEAL_USED_STATES } },
    select: { id: true, week: true, winnerRosterId: true, loserRosterId: true },
  })
}

type Standing = { id: string; wins: number; losses: number; ties: number; pointsFor: number }

/** Three finished weeks before the table says anything. */
export const STANDINGS_LOCKS_FROM_WEEK = 4

/** +1 lock for the bottom third, -1 for the top third, inside the 2–5 range leagues choose from. */
export function lockLimitForStanding(limit: number, week: number, rosters: readonly Standing[], rosterId: string): number {
  const third = Math.floor(rosters.length / 3)
  if (week < STANDINGS_LOCKS_FROM_WEEK || third === 0) return limit
  const points = (team: Standing) => team.wins + team.ties / 2
  const table = [...rosters].sort((a, b) =>
    points(b) - points(a) || b.pointsFor - a.pointsFor || a.id.localeCompare(b.id))
  const place = table.findIndex((team) => team.id === rosterId)
  if (place < 0) return limit
  if (place < third) return limit > PIRATE_PROTECTION_MIN ? limit - 1 : limit
  if (place >= table.length - third) return limit < PIRATE_PROTECTION_MAX ? limit + 1 : limit
  return limit
}
