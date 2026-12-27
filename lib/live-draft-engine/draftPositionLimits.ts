import 'server-only'

/**
 * Position limits (lib/league/positionLimits.ts) in a draft: how many players of one position a team may draft.
 *
 * Counts the team's picks in THIS draft, keepers included. Not applied to:
 *   - a rookie draft: teams hold full rosters going in and cut down afterwards, so nobody's pick is refused;
 *   - a college draft, or a startup with college rounds: those seats are not the pro lineup's;
 *   - a dispersal draft, which hands out players other teams held;
 *   - a published tournament, whose draft follows its own frozen rules.
 *
 * 🛑 A LIMIT NEVER STOPS THE CLOCK. A manager's own pick over the limit is refused, and they choose again. A pick
 * the clock makes for an absent manager is steered to a player who fits (autopickStarterGuard.ts), and if nobody
 * left fits it goes through anyway: a refused automatic pick would be tried again forever.
 */
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { hasPositionLimits, leaguePositionLimits, positionLimitBreach, positionLimitMessage } from '@/lib/league/positionLimits'
import { isDevyCollegeDraft } from '@/lib/draft-defaults/startupCollegeDraft'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'
import { isRookieRestrictedPlayerPool } from '@/lib/live-draft-engine/serverRookieStatus'
import { loadSeasonDraftContext } from '@/lib/tournament/seasonDraftRuntime'

type Held = readonly (string | null | undefined)[]

export type DraftPositionRule = {
  /** Whether a team that drafted `held` may add a player at `position`. */
  allows: (held: Held, position: string | null | undefined) => boolean
  /** Why not, for the manager, or about `team` when somebody else enters the player; null when it may. */
  refusal: (held: Held, position: string | null | undefined, team?: string) => string | null
}

const switchedOn = (config: unknown): boolean => Boolean(config && typeof config === 'object' && (config as { enabled?: unknown }).enabled === true)

/** The league's rule for its current draft, or null when no limit applies (almost every league). */
export async function loadDraftPositionRule(leagueId: string): Promise<DraftPositionRule | null> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, platform: true, settings: true } })
  const limits = leaguePositionLimits(league)
  if (!hasPositionLimits(limits)) return null
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { draftModeLabel: true, playerPool: true, devyConfig: true, c2cConfig: true, dispersalPoolConfig: true },
  })
  if (session) {
    const label = String(session.draftModeLabel ?? '').toLowerCase()
    if (label === 'rookie' || isRookieRestrictedPlayerPool(session.playerPool)) return null
    if (label === ANNUAL_C2C_DRAFT || isDevyCollegeDraft(session)) return null
    if (switchedOn(session.devyConfig) || switchedOn(session.c2cConfig)) return null
    if (label === 'dispersal' || session.dispersalPoolConfig != null) return null
  }
  if (await loadSeasonDraftContext(leagueId)) return null
  const sport = String(league?.sport ?? 'NFL')
  const breach = (held: Held, position: string | null | undefined) =>
    positionLimitBreach({ sport, limits, before: held, after: [...held, position] })
  return {
    allows: (held, position) => breach(held, position) === null,
    refusal: (held, position, team) => {
      const found = breach(held, position)
      return found ? positionLimitMessage(found, team) : null
    },
  }
}
