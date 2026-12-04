import type { PrismaClient } from '@prisma/client'
import { BEST_BALL_TEMPLATE_ROWS } from '../../lib/bestball/sportTemplates'

export async function seedBestBallTemplates(prisma: PrismaClient): Promise<void> {
  const rows = BEST_BALL_TEMPLATE_ROWS

  for (const r of rows) {
    await prisma.bestBallSportTemplate.upsert({
      where: { sport_variant: { sport: r.sport, variant: r.variant } },
      create: {
        sport: r.sport,
        variant: r.variant,
        rosterSize: r.rosterSize,
        startCount: r.startCount,
        lineupSlots: r.lineupSlots as object,
        scoringPeriod: r.scoringPeriod,
        scoringWeeks: r.scoringWeeks,
        tiebreaker: r.tiebreaker,
        lockRule: r.lockRule,
        depthRequirements: r.depthRequirements as object,
      },
      update: {
        rosterSize: r.rosterSize,
        startCount: r.startCount,
        lineupSlots: r.lineupSlots as object,
        scoringPeriod: r.scoringPeriod,
        scoringWeeks: r.scoringWeeks,
        tiebreaker: r.tiebreaker,
        lockRule: r.lockRule,
        depthRequirements: r.depthRequirements as object,
      },
    })
  }
  console.log(`Seeded ${rows.length} BestBallSportTemplate rows`)
}
