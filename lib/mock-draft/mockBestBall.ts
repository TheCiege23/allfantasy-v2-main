import type { BestBallSportTemplate } from '@prisma/client'
import { builtInBestBallTemplate } from '@/lib/bestball/sportTemplates'
import { resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { resolveMlbRosterTemplate } from '@/lib/mlb-roster/MlbRosterTemplates'
import { resolveNhlRosterTemplate } from '@/lib/nhl-roster/NhlRosterTemplates'
import { resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { resolveSoccerRosterTemplate } from '@/lib/soccer-roster/SoccerRosterTemplates'

/**
 * A best ball room for the standalone mock draft (best ball audit item G, 2026-12-04).
 *
 * The open mock only drafted redraft rosters: K and DEF in every NFL mock, nine starters and no deep bench. A best
 * ball league is built differently, and these read the same roster template a new best ball league of the sport is
 * given (`createDefaultLeagueRosterConfig(…, 'best_ball')`), so a mock practises the draft the league will run:
 *   - the starting seats (NFL: QB, 2 RB, 3 WR, TE, 2 FLEX; no K, no DEF),
 *   - every pick the roster takes, bench included (NFL: 18),
 *   - the depth targets the room's best ball notes count against (`lib/bestball/sportTemplates.ts`).
 */

const TEMPLATES: Record<string, (leagueType: string) => { slots: Record<string, number> }> = {
  NFL: resolveNflRosterTemplate,
  NBA: resolveNbaRosterTemplate,
  MLB: resolveMlbRosterTemplate,
  NHL: resolveNhlRosterTemplate,
  NCAAF: resolveNcaafRosterTemplate,
  NCAAB: resolveNcaabRosterTemplate,
  SOCCER: resolveSoccerRosterTemplate,
}

/** Seats nobody is drafted into: the bench is counted apart, and injured / minors / taxi seats are not drafted. */
const NOT_STARTERS = new Set(['BN', 'BENCH', 'IR', 'IL', 'NA', 'TAXI', 'DEVY'])
const NOT_DRAFTED = new Set(['IR', 'IL', 'NA', 'TAXI', 'DEVY'])

/**
 * The mock's slot names are its own: FLEX means RB/WR/TE, and it has no corner or middle infield. A seat it cannot
 * read is a utility seat, which accepts anyone, rather than a seat nobody can ever fill.
 */
function mockSlotName(sport: string, slot: string): string {
  if (sport === 'SOCCER' && slot === 'FLEX') return 'UTIL'
  if (sport === 'MLB' && (slot === 'CI' || slot === 'MI')) return 'UTIL'
  return slot
}

function templateSlots(sport: string | null | undefined): Record<string, number> | null {
  // The best ball sports (`BEST_BALL_SUPPORTED_SPORTS`), each with its roster template. Not read from
  // `lib/bestball/rules`, which pulls the server's lineup code into this client bundle.
  const resolve = TEMPLATES[String(sport ?? '').trim().toUpperCase()]
  return resolve ? resolve('best_ball').slots : null
}

/** The starting seats, one entry per seat, in the template's order. Null for a sport with no best ball. */
export function mockBestBallStarterSlots(sport: string | null | undefined): string[] | null {
  const slots = templateSlots(sport)
  if (!slots) return null
  const s = String(sport).trim().toUpperCase()
  const out: string[] = []
  for (const [slot, count] of Object.entries(slots)) {
    const key = slot.toUpperCase()
    if (NOT_STARTERS.has(key) || !(Number(count) > 0)) continue
    for (let i = 0; i < Number(count); i += 1) out.push(mockSlotName(s, key))
  }
  return out.length ? out : null
}

/** Every pick a best ball roster takes: its starters and its bench. Null for a sport with no best ball. */
export function mockBestBallRounds(sport: string | null | undefined): number | null {
  const slots = templateSlots(sport)
  if (!slots) return null
  let total = 0
  for (const [slot, count] of Object.entries(slots)) {
    if (!NOT_DRAFTED.has(slot.toUpperCase()) && Number(count) > 0) total += Number(count)
  }
  return total > 0 ? total : null
}

/** The sport's best ball template: the depth targets a mock counts against. */
export function mockBestBallTemplate(sport: string | null | undefined): BestBallSportTemplate | null {
  const s = String(sport ?? '').trim().toUpperCase()
  return builtInBestBallTemplate(s, s === 'NFL' ? 'private_league' : 'standard')
}

/**
 * How far a team is from its depth target at a position: 1 with nobody there, 0 once the target is met or when the
 * template sets none. A CPU team in a best ball mock weighs this, so its bench is built rather than left to ADP.
 */
export function bestBallDepthShortfall(
  draftedPositions: readonly string[],
  position: string,
  template: BestBallSportTemplate | null,
): number {
  const raw = template?.depthRequirements
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0
  const pos = String(position ?? '').toUpperCase()
  const required = Number((raw as Record<string, unknown>)[pos])
  if (!(required > 0)) return 0
  const have = draftedPositions.filter((p) => String(p ?? '').toUpperCase() === pos).length
  return Math.max(0, required - have) / required
}
