import 'server-only'

/** What the Position limits card in League Settings shows (components/league-settings/PositionLimitsPanel.tsx). */
import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'
import { countByPositionGroup, hasPositionLimits, leaguePositionLimits, type PositionLimits } from '@/lib/league/positionLimits'
import { positionLimitChoices, positionLimitDrafts, type PositionLimitChoice, type PositionLimitDrafts } from '@/lib/league/positionLimitsFit'
import { countedPlayerIds, loadLimitPositions } from '@/lib/league/positionLimitsServer'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { checkCommissionerPermission } from '@/lib/roster-engine/RosterPermissionsService'
import { buildRosterLabelMap } from '@/lib/scoring-engine/resolveTeamLabels'

export type PositionLimitTeamOver = { team: string | null; position: string; count: number; limit: number }

export type PositionLimitsView =
  | { applies: false }
  | {
      applies: true
      sport: string
      canEdit: boolean
      limits: PositionLimits
      choices: PositionLimitChoice[]
      /** Starters and bench: the most any one limit can mean. */
      spots: number
      /** Which of this league's drafts the limits reach. */
      drafts: PositionLimitDrafts
      /** Teams already holding more than a limit allows. They keep their players and cannot add more there. */
      over: PositionLimitTeamOver[]
    }

export async function readPositionLimitsView(leagueId: string, userId: string): Promise<{ ok: true; view: PositionLimitsView } | { ok: false; status: number }> {
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return { ok: false, status: membership.status }
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, platform: true, leagueType: true, settings: true } })
  if (!league) return { ok: false, status: 404 }
  if (!isNativePlatform(league.platform)) return { ok: true, view: { applies: false } }
  const sport = String(league.sport)
  const { choices, spots } = positionLimitChoices(sport, league.settings)
  if (choices.length === 0) return { ok: true, view: { applies: false } }
  const limits = leaguePositionLimits(league)
  const [permission, over] = await Promise.all([checkCommissionerPermission(userId, leagueId), teamsOver(leagueId, sport, limits).catch(() => [])])
  const drafts = positionLimitDrafts(league.leagueType, (league.settings as { conceptSetup?: unknown } | null)?.conceptSetup)
  return { ok: true, view: { applies: true, sport, canEdit: permission.isCommissioner, limits, choices, spots, drafts, over } }
}

async function teamsOver(leagueId: string, sport: string, limits: PositionLimits): Promise<PositionLimitTeamOver[]> {
  if (!hasPositionLimits(limits)) return []
  const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true } })
  const held = rosters.map((roster) => ({ id: roster.id, players: countedPlayerIds(roster.playerData) }))
  const positions = await loadLimitPositions(sport, held.flatMap((team) => team.players), rosters.map((roster) => roster.playerData))
  const over = held.flatMap((team) => {
    const counts = countByPositionGroup(sport, team.players.map((id) => positions.get(id)))
    return Object.entries(limits).flatMap(([position, limit]) => {
      const count = counts.get(position) ?? 0
      return count > limit ? [{ rosterId: team.id, position, count, limit }] : []
    })
  })
  if (over.length === 0) return []
  const names = await buildRosterLabelMap(leagueId).catch(() => new Map<string, string>())
  return over.map(({ rosterId, ...row }) => ({ team: names.get(rosterId) ?? null, ...row }))
}
