import type { BestBallSportTemplate } from '@prisma/client'
import { isBestBallLeagueRow, type BestBallLeagueFields } from '@/lib/core-app/leagueBestBall'
import { resolveBestBallTemplate } from '@/lib/bestball/sportTemplates'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { buildBestBallDraftRecap, type BestBallDraftRecap, type BestBallRecapTeamInput } from './bestBallRecap'

/**
 * The draft recap's best ball notes for one league (best ball audit item H). Null when the league is not best ball,
 * its sport has no template, or anything fails: the recap then reads exactly as it did.
 */

type LeagueRow = BestBallLeagueFields & { sport?: string | null; season?: number | null }

export type BestBallRecapDeps = {
  league: (leagueId: string) => Promise<LeagueRow | null>
  templateRow: (sport: string, variant: string) => Promise<BestBallSportTemplate | null>
  /** Positions a starting slot of the league can hold. */
  seatedPositions: (leagueId: string) => Promise<string[]>
  /** NFL club → bye week for the season; an empty map when unknown. */
  byeWeeks: (sport: string, season: number | null) => Promise<Record<string, number>>
}

async function defaultDeps(): Promise<BestBallRecapDeps> {
  const { prisma } = await import('@/lib/prisma')
  return {
    league: (leagueId) =>
      prisma.league.findUnique({
        where: { id: leagueId },
        select: { sport: true, season: true, bestBallMode: true, leagueVariant: true, leagueType: true, settings: true },
      }) as Promise<LeagueRow | null>,
    templateRow: (sport, variant) => prisma.bestBallSportTemplate.findUnique({ where: { sport_variant: { sport, variant } } }),
    seatedPositions: async (leagueId) => {
      const { getEffectiveLeagueRosterTemplate } = await import('@/lib/league/getEffectiveLeagueRosterTemplate')
      return [...(await getEffectiveLeagueRosterTemplate(leagueId)).starterEligiblePositions]
    },
    byeWeeks: async (sport, season) => {
      const { loadDraftPoolByeWeekMap } = await import('@/lib/draft-room/draftPoolByeWeeks')
      return loadDraftPoolByeWeekMap(sport, season)
    },
  }
}

export async function bestBallRecapForLeague(
  leagueId: string,
  teams: BestBallRecapTeamInput[],
  deps: Partial<BestBallRecapDeps> = {},
): Promise<BestBallDraftRecap | null> {
  try {
    const d: BestBallRecapDeps =
      deps.league && deps.templateRow && deps.seatedPositions && deps.byeWeeks
        ? (deps as BestBallRecapDeps)
        : { ...(await defaultDeps()), ...deps }
    const league = await d.league(leagueId)
    if (!league || !isBestBallLeagueRow(league)) return null
    const sport = String(league.sport ?? '').trim().toUpperCase()
    const template = await resolveBestBallTemplate(sport, sport === 'NFL' ? 'private_league' : 'standard', d.templateRow)
    if (!template) return null
    // Neither of these may sink the recap: without seats every target is kept, without byes there is no bye note.
    const [seated, byes] = await Promise.all([
      d.seatedPositions(leagueId).catch(() => [] as string[]),
      d.byeWeeks(sport, typeof league.season === 'number' ? league.season : null).catch(() => ({}) as Record<string, number>),
    ])
    const hasByes = Object.keys(byes).length > 0
    return buildBestBallDraftRecap({
      sport,
      teams,
      template,
      seatedPositions: seated,
      byeWeekFor: hasByes
        ? (team) => {
            // Club codes and names both resolve ("KC", "Kansas City"), as the draft pool's BYE column does.
            const abbrev = normalizeTeamAbbrev(team)
            const week = abbrev ? byes[abbrev] : undefined
            return typeof week === 'number' && Number.isFinite(week) ? week : null
          }
        : null,
    })
  } catch {
    return null
  }
}
