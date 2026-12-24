import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { RUNNING_SEASON_STATUSES } from '@/lib/redraft/seasonStatus'
import { resolveSpecialtyConceptKey } from './types'
import { requireEvidence } from './seasonActions'

export type SwapTeam = {
  id: string
  name: string
  players: { playerId: string; playerName: string; position: string; team?: string | null }[]
}
export type SeasonChoices =
  | { kind: 'vampire_swap'; teams: SwapTeam[]; games: { week: number; a: string; b: string }[] }
  | { kind: 'royal_standings'; leagues: { id: string; name: string; sport: string }[] }
  | null

// A commissioner flag alone cannot grant access to the owner's other leagues.
export async function seasonChoices(leagueId: string, userId: string, season: number): Promise<SeasonChoices> {
  const league = await prisma.league.findFirst({
    where: { id: leagueId, userId, season, platform: { in: [...NATIVE_PLATFORM_VALUES] } },
    select: { leagueType: true, leagueVariant: true, settings: true, guillotineMode: true, survivorMode: true, sport: true },
  })
  requireEvidence(league, 'Check league ownership and season')
  if (league.guillotineMode || league.survivorMode) return null
  const concept = resolveSpecialtyConceptKey(league)
  if (concept === 'royal') {
    const rows = await prisma.redraftSeason.findMany({
      where: { season, status: 'complete', league: { userId, platform: { in: [...NATIVE_PLATFORM_VALUES] } } },
      select: { leagueId: true, sport: true, league: { select: { name: true } } },
      orderBy: [{ sport: 'asc' }, { leagueId: 'asc' }],
    })
    return { kind: 'royal_standings', leagues: rows.map(r => ({ id: r.leagueId, sport: r.sport, name: r.league.name || r.leagueId })) }
  }
  const vampire = concept === 'pirate_vampire' &&
    [league.leagueType, league.leagueVariant].some(v => v?.toLowerCase() === 'vampire')
  // King of the Hill has nothing to schedule: the crown, its bonus and a dethroned King's releases all
  // run on their own when a week is final (lib/king-of-the-hill/service.ts).
  if (league.sport !== 'NFL' || !vampire) return null
  const row = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season } },
    select: { id: true, sport: true, status: true, currentWeek: true, playoffStartWeek: true },
  })
  const weeks = row && row.sport === 'NFL' && RUNNING_SEASON_STATUSES.includes(row.status)
    ? [row.currentWeek - 1, row.currentWeek].filter(w => w >= 1 && w <= 18 && w < row.playoffStartWeek) : []
  if (!row || !weeks.length) return { kind: 'vampire_swap', games: [], teams: [] }
  const [rosters, matchups] = await Promise.all([
    prisma.redraftRoster.findMany({
      where: { seasonId: row.id, leagueId, isEliminated: false },
      select: { id: true, teamName: true, ownerName: true, players: {
        where: { droppedAt: null, isLocked: false },
        select: { playerId: true, playerName: true, position: true, team: true, slotType: true },
        orderBy: { playerName: 'asc' },
      } },
    }),
    prisma.redraftMatchup.findMany({
      where: { seasonId: row.id, leagueId, week: { in: weeks }, type: 'regular', isMedianMatchup: false },
      select: { week: true, homeRosterId: true, awayRosterId: true },
      orderBy: { week: 'asc' },
    }),
  ])
  const teams = rosters.map(r => ({
    id: r.id, name: r.teamName || r.ownerName,
    players: r.players.filter(p => p.position && !/^(IR|TAXI|DEVY|RESERVE)/i.test(p.slotType))
      .map(({ playerId, playerName, position, team }) => ({ playerId, playerName, position, team })),
  }))
  const ids = new Set(teams.map(t => t.id))
  const games = matchups.flatMap(({ week, homeRosterId: a, awayRosterId: b }) =>
    b && a !== b && ids.has(a) && ids.has(b) ? [{ week, a, b }] : [])
  return { kind: 'vampire_swap', games, teams }
}
