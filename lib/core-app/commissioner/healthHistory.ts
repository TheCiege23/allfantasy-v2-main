import 'server-only'

import { prisma } from '@/lib/prisma'

export type CommissionerHealthPoint = { day: string; score: number }

/** Same league-health score as the Hub. A day with no measured score has no point. */
export async function readCommissionerHealthHistory(
  leagueId: string,
  current: number | null,
  now = new Date(),
): Promise<CommissionerHealthPoint[]> {
  const day = now.toISOString().slice(0, 10)
  if (current !== null && Number.isFinite(current) && current >= 0 && current <= 100) {
    await prisma.$executeRaw`
      INSERT INTO commissioner_health_history ("leagueId", day, score)
      VALUES (${leagueId}, ${day}::date, ${Math.round(current)})
      ON CONFLICT ("leagueId", day) DO NOTHING
    `
  }
  const history = await prisma.$queryRaw<CommissionerHealthPoint[]>`
    SELECT day::text, score FROM commissioner_health_history
    WHERE "leagueId" = ${leagueId} AND day <= ${day}::date AND day >= ${day}::date - 90
    ORDER BY day DESC LIMIT 14
  `
  return history.reverse()
}
