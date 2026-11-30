/**
 * The pool of a SUPPLEMENTAL draft (owner's decisions 2026-11-30): an extra draft a commissioner can open
 * at any time, from players nobody holds, run in the dispersal draft's engine and room — worst record
 * first, a pick clock, each pick landing on the roster at once, a drop named with a full roster's claim.
 *
 * By default the board is ROOKIES AND PROSPECTS ONLY, under the same rule as the rookie draft
 * (lib/draft-room/dynastyRookieRule.ts): it asks the league's own draft board for
 * `{ draftModeLabel: 'supplemental', playerPool: 'rookies_only' }`, which leaves out every rostered
 * player and every non-rookie. The commissioner can narrow it by position.
 */
import { getResolvedDraftPoolForLeague } from '@/lib/draft-room/getResolvedDraftPoolForLeague'
import { randomUUID } from 'node:crypto'
import type { DispersalAsset } from './types'

export const SUPPLEMENTAL_POOL_LIMIT = 300

export async function buildSupplementalPool(
  leagueId: string,
  opts: { positions?: readonly string[] | null; limit?: number } = {},
): Promise<DispersalAsset[]> {
  const pool = await getResolvedDraftPoolForLeague(leagueId, {
    limit: opts.limit ?? SUPPLEMENTAL_POOL_LIMIT,
    modeOverride: { draftModeLabel: 'supplemental', playerPool: 'rookies_only' },
  })
  const positions = opts.positions?.length ? new Set(opts.positions.map((p) => p.toUpperCase())) : null
  const seen = new Set<string>()
  const assets: DispersalAsset[] = []
  for (const entry of pool.entries) {
    const playerId = entry.playerId?.trim()
    if (!playerId || seen.has(playerId)) continue
    if (positions && !positions.has(String(entry.position ?? '').toUpperCase())) continue
    seen.add(playerId)
    assets.push({
      id: randomUUID(),
      assetType: 'player',
      sourceRosterId: '',
      freeAgent: true,
      playerId,
      playerName: entry.name,
      playerPosition: entry.position,
      playerTeam: entry.team ?? undefined,
      isAvailable: true,
    })
  }
  return assets
}
