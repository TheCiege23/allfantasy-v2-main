import 'server-only'

import { prisma } from '@/lib/prisma'
import type { Contract } from './leagueCosts'

const ACTIVE_CONTRACTS = ['active', 'tagged', 'option_exercised']

/** Every contract still running this season, by player. Two for one player means neither is trusted. */
export async function loadContracts(leagueId: string, season: number): Promise<Map<string, Contract>> {
  const rows = await prisma.playerContract.findMany({
    where: { leagueId, status: { in: ACTIVE_CONTRACTS }, yearSigned: { lte: season } },
    select: { playerId: true, salary: true, yearSigned: true, yearsTotal: true, source: true },
  })
  const out = new Map<string, Contract>()
  const duplicates = new Set<string>()
  for (const row of rows) {
    if (row.yearSigned + row.yearsTotal <= season || row.salary < 0) continue
    const id = row.playerId.replace(/^sleeper:/, '')
    if (out.has(id)) duplicates.add(id)
    out.set(id, { ...row, playerId: id })
  }
  for (const id of duplicates) out.delete(id)
  return out
}
