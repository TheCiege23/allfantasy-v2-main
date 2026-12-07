import type { Prisma } from '@prisma/client'
import { z } from 'zod'

export const SEASON_OFFSEASON_ENTERED = 'season_offseason_entered'
export const SEASON_SUCCESSOR_CREATED = 'season_successor_created'
export const SEASON_RENEWED_FROM = 'season_renewed_from'

const championSchema = z.object({
  season: z.number().int().min(1900).max(9998),
  name: z.string().trim().min(1).max(200),
})
export type TournamentChampion = z.infer<typeof championSchema>

export function parseTournamentChampion(value: unknown): TournamentChampion | null {
  const parsed = championSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export async function readPriorTournamentChampion(db: Pick<Prisma.TransactionClient, 'tournamentAuditLog'>, tournamentId: string) {
  const record = await db.tournamentAuditLog.findFirst({
    where: { tournamentId, action: SEASON_RENEWED_FROM },
    select: { data: true },
  })
  return parseTournamentChampion((record?.data as { champion?: unknown } | null)?.champion)
}

export type SeasonOffseasonView = {
  champion: TournamentChampion
  decisionId: string
  reportId: string
  archiveId: string | null
  successorId: string | null
}
