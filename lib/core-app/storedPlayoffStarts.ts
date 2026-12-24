import 'server-only'

import { prisma } from '@/lib/prisma'

/** Each stored season's first playoff week, without pulling whole brackets. Empty on any failure: no tag is shown. */
export async function storedPlayoffStarts(leagueId: string): Promise<Map<number, number>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ season: number; start: string | null }>>`
      select season, metadata->'playoffStructure'->>'playoffWeekStart' as start
      from league_dynasty_seasons where "leagueId" = ${leagueId}`
    return new Map(rows.flatMap((r) => (Number(r.start) > 0 ? [[Number(r.season), Number(r.start)] as const] : [])))
  } catch {
    return new Map()
  }
}
