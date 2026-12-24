/**
 * King of the Hill with best ball lineups: nobody sets a lineup, and each week every team is scored on the
 * best lineup its players' points could have filled. Everything else is King of the Hill as it is: the crown,
 * the King's bonus, the players a dethroned King loses, waivers, trades and the playoffs.
 *
 * ⚠ NOT `League.bestBallMode`, and never `leagueType: 'best_ball'`. Those make a league a Best Ball league
 * everywhere: its tabs, draft and playoffs change, and its trades and waivers close. A King of the Hill league
 * needs its waivers, because that is where a dethroned King's players go.
 *
 * Two values that agree, written together here and nowhere else:
 *   - the rule itself, `bestBall` in the league's King of the Hill rules (./rules.ts), beside the bonus and the
 *     crown rule. Scoring reads this one, through `lineupSetsItself` (lib/guillotine/guillotineBestBall.ts).
 *   - `settings.best_ball`, the flag every lineup reader already knows (auto-bench, lineup alerts, My Team).
 * Scoring asks for both, so a stray flag alone, such as the one an imported Sleeper league carries, changes nothing.
 *
 * Chosen at creation, or by the commissioner before the draft (the King of the Hill rules in League Settings).
 * It cannot change once the draft starts: teams drafted for one way of scoring would be playing another.
 *
 * Pure and client-safe.
 */
import { isBestBallSettings } from '@/lib/core-app/lineupMode'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { resolveLeagueStage } from '@/lib/league-stage/leagueStage'
import { isKingOfTheHillLeague, readKingOfTheHillRules } from './rules'

/** A King of the Hill league whose lineups set themselves each week. */
export function isBestBallKingOfTheHill(league: {
  leagueType?: string | null
  leagueVariant?: string | null
  settings?: unknown
}): boolean {
  return isBestBallSettings(league.settings) && readKingOfTheHillRules(league.settings).bestBall && isKingOfTheHillLeague(league)
}

/** The lineup flag that goes with the rule. Merge it into the settings the rule is saved in. */
export function kothBestBallSettings(on: boolean): { best_ball: boolean } {
  return { best_ball: on }
}

/** Stages before the first pick. `drafting` is not one: the teams are being built for a way of scoring. */
const BEFORE_DRAFT_STAGES = new Set(['setup', 'pre_draft', 'predraft'])

/**
 * Whether the commissioner may switch it: `open` before the draft, `locked` once it starts, `not_offered` in an
 * imported league, whose own platform decides how its lineups work.
 */
export type KothBestBallSwitch = 'open' | 'locked' | 'not_offered'

export function kothBestBallSwitch(league: {
  platform?: string | null
  status?: string | null
  lifecycleState?: string | null
}): KothBestBallSwitch {
  if (!isNativePlatform(league.platform)) return 'not_offered'
  const stage = resolveLeagueStage(league)
  return stage !== null && BEFORE_DRAFT_STAGES.has(stage) ? 'open' : 'locked'
}

export const KOTH_BEST_BALL_LOCKED_MESSAGE = 'Best ball lineups can be changed only before the draft starts.'
export const KOTH_BEST_BALL_ELSEWHERE_MESSAGE = 'Best ball lineups are switched in the King of the Hill rules, before the draft starts.'
export const KOTH_BEST_BALL_IMPORTED_MESSAGE = 'This league’s lineups are run by the platform it was imported from.'
