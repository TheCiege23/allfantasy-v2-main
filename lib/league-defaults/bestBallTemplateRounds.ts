/**
 * Best ball draft length for the sports without a best ball contract (NBA, NHL, MLB, NCAAB, SOCCER).
 *
 * Best ball has no waivers, so the draft IS the season's roster: the draft must fill every seat a
 * team can play from — starters plus bench — and nothing a team cannot play from (IL / IR, NA,
 * taxi, prospect and other reserve seats). NFL and NCAAF already size their drafts from the best
 * ball contract (lib/league-concepts/bestBallDefaults.ts); the other sports have no contract, so
 * creation fell to the sport's generic registry default (NBA 13, NHL 17, MLB 24, NCAAB 13, SOCCER 15
 * rounds: NCAAB drafted 13 into 17 seats and SOCCER 15 into 20, with no waivers to fill the rest) while the
 * roster the league is actually given is the sport's `best_ball` template, installed at bootstrap by
 * `createDefaultLeagueRosterConfig(leagueId, sport, 'best_ball')` (lib/roster-engine).
 *
 * The count is read off that same template, so the two cannot drift apart. NFL and NCAAF are read
 * here too, so a test can hold their contract's rounds to their template's seats.
 */
import { resolveNbaRosterTemplate, NBA_SLOT_MAP } from '@/lib/nba-roster/NbaRosterTemplates'
import { resolveNhlRosterTemplate, NHL_SLOT_MAP } from '@/lib/nhl-roster/NhlRosterTemplates'
import { resolveMlbRosterTemplate, MLB_SLOT_MAP } from '@/lib/mlb-roster/MlbRosterTemplates'
import { resolveNcaabRosterTemplate, NCAAB_SLOT_MAP } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { resolveSoccerRosterTemplate, SOCCER_SLOT_MAP } from '@/lib/soccer-roster/SoccerRosterTemplates'
import { resolveNflRosterTemplate, NFL_SLOT_MAP } from '@/lib/nfl-roster/NflRosterTemplates'
import { resolveNcaafRosterTemplate, NCAAF_SLOT_MAP } from '@/lib/ncaaf-roster/NcaafRosterTemplates'

type BestBallTemplateSeats = { starters: number; bench: number; reserve: number; rounds: number }

type SlotCategoryMap = ReadonlyMap<string, { category: string }>

function seatsFor(slots: Record<string, number>, slotMap: SlotCategoryMap): BestBallTemplateSeats {
  let starters = 0
  let bench = 0
  let reserve = 0
  for (const [key, raw] of Object.entries(slots)) {
    const count = Math.max(0, Math.floor(Number(raw) || 0))
    if (count === 0) continue
    const category = slotMap.get(key)?.category
    if (category === 'bench') bench += count
    else if (category === 'reserve' || category === 'college') reserve += count
    else starters += count
  }
  return { starters, bench, reserve, rounds: starters + bench }
}

/** Seats of a sport's best ball roster template; null for a sport with none. */
export function bestBallTemplateSeats(sport: unknown): BestBallTemplateSeats | null {
  const normalized = String(sport ?? '').trim().toUpperCase()
  if (normalized === 'NBA') return seatsFor(resolveNbaRosterTemplate('best_ball').slots, NBA_SLOT_MAP)
  if (normalized === 'NHL') return seatsFor(resolveNhlRosterTemplate('best_ball').slots, NHL_SLOT_MAP)
  if (normalized === 'MLB') return seatsFor(resolveMlbRosterTemplate('best_ball').slots, MLB_SLOT_MAP)
  if (normalized === 'NCAAB') return seatsFor(resolveNcaabRosterTemplate('best_ball').slots, NCAAB_SLOT_MAP)
  if (normalized === 'SOCCER') return seatsFor(resolveSoccerRosterTemplate('best_ball').slots, SOCCER_SLOT_MAP)
  if (normalized === 'NFL') return seatsFor(resolveNflRosterTemplate('best_ball').slots, NFL_SLOT_MAP)
  if (normalized === 'NCAAF') return seatsFor(resolveNcaafRosterTemplate('best_ball').slots, NCAAF_SLOT_MAP)
  return null
}
