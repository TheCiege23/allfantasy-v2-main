import 'server-only'

import { prisma } from '@/lib/prisma'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { readScoringType } from '@/lib/category-scoring/leagueScoringType'
import { isHostCategoryLeague } from '@/lib/redraft/importedProScoring'
import { bridgeRosterIdsToGameLogIds } from '@/lib/redraft/rosterGameLogIdBridge'
import { bridgeImportedGameLogIds } from '@/lib/redraft/importedGameLogIdBridge'
import { isDailyFormSport } from '@/lib/projections/dailySportForm'
import { readDailySportForm } from '@/lib/projections/dailySportFormStore'
import { formDirection, type PlayerForm } from './playerFormDirection'

export { formDirection, type PlayerForm } from './playerFormDirection'

/**
 * Player "stock" outside NFL, owner's decision 2026-11-30: RECENT FORM. NFL's arrow is 30-day MARKET value
 * (`playerStock.ts`, FantasyCalc); no other sport has a market value history, so for NBA, NHL and MLB the arrow is
 * the player's recent games against his earlier games this season — under THIS league's scoring — and the label
 * says "form", never "value".
 *
 * Read from the stored form blob the lineup screen already uses (`readDailySportForm`, refreshed nightly from
 * `player_game_stats`): nothing new is stored. Roster ids reach the game lines through the same bridges the lineup
 * uses. A categories league has no points, so no arrow; a player the bridge cannot place gets no arrow — absence,
 * never a guessed "flat".
 */
export async function resolvePlayerForm(args: {
  sport: string
  platform: string | null
  leagueType?: string | null
  leagueVariant?: string | null
  settings: unknown
  rosterIds: readonly string[]
  now?: Date
}): Promise<Map<string, PlayerForm>> {
  const out = new Map<string, PlayerForm>()
  const sport = String(args.sport ?? '').trim().toUpperCase()
  const ids = [...new Set(args.rosterIds.map((i) => String(i ?? '').trim()).filter(Boolean))]
  if (!isDailyFormSport(sport) || ids.length === 0) return out
  const league = { sport, settings: args.settings, platform: args.platform, leagueType: args.leagueType, leagueVariant: args.leagueVariant }
  if (readScoringType(args.settings).mode !== 'points' || isHostCategoryLeague(league)) return out
  const scorer = buildLeagueStatScorer(league)
  if (!scorer) return out
  const blob = await readDailySportForm(prisma, sport, args.now ?? new Date()).catch(() => null)
  if (!blob) return out

  const platform = String(args.platform ?? '').trim().toLowerCase()
  const bridge =
    platform === 'sleeper'
      ? await bridgeImportedGameLogIds({ provider: 'sleeper', sport, rosterIds: ids }).catch(() => null)
      : await bridgeRosterIdsToGameLogIds(prisma as never, [sport], ids).catch(() => null)
  if (!bridge) return out

  for (const gameLogId of bridge.gameLogIds) {
    const rosterId = bridge.rosterIdFor(gameLogId)
    const p = blob.players[gameLogId]
    if (!rosterId || !p || out.has(rosterId)) continue
    const form = formDirection({
      recentPoints: scorer(p.rs, p.pos),
      recentGames: p.rg,
      seasonPoints: scorer(p.ss, p.pos),
      seasonGames: p.sg,
    })
    if (form) out.set(rosterId, form)
  }
  return out
}
