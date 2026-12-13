import { prisma } from '@/lib/prisma'
import { CROWN_BONUS } from '@/lib/trade-intel/kingOfTheHill'

type Game = {
  week: number
  homeRosterId: string
  awayRosterId: string | null
  homeScore: number
  awayScore: number
  status: string
}

// Derive the crown from the complete regular-season prefix so a missed pass needs no repair.
// Base matchup scores stay untouched. A tied succession or unsupported schedule requires review.
export function replayCrown(rosterIds: string[], games: Game[], through: number) {
  let holder: string | null = null
  const changes: Array<{ week: number; from: string | null; to: string }> = []
  for (let week = 1; week <= through; week++) {
    const scores = new Map<string, number>()
    let lost = false
    for (const game of games.filter(g => g.week === week)) {
      const { homeRosterId: home, awayRosterId: away, homeScore, awayScore } = game
      if (game.status !== 'final' || !away || home === away || scores.has(home) || scores.has(away) ||
          !Number.isFinite(homeScore) || !Number.isFinite(awayScore)) return null
      scores.set(home, homeScore)
      scores.set(away, awayScore)
      if (holder === home) lost = homeScore + CROWN_BONUS < awayScore
      if (holder === away) lost = awayScore + CROWN_BONUS < homeScore
    }
    if (!scores.size || scores.size !== rosterIds.length || rosterIds.some(id => !scores.has(id))) return null
    if (!holder || lost) {
      const best = Math.max(...scores.values())
      const leaders = [...scores].filter(([, points]) => points === best)
      if (leaders.length !== 1) return null
      const to = leaders[0]![0]
      changes.push({ week, from: holder, to })
      holder = to
    }
  }
  return { holder, through, changes }
}

export async function crownCheckpoint(leagueId: string, season: number, week: number) {
  if (!Number.isInteger(week) || week < 1 || week > 18) return null
  const row = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season } },
    select: {
      sport: true, playoffStartWeek: true, rosters: { select: { id: true } },
      schedule: {
        where: { week: { lte: week }, type: 'regular', isMedianMatchup: false },
        select: { week: true, status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true },
      },
    },
  })
  if (row?.sport !== 'NFL' || week >= row.playoffStartWeek) return null
  return replayCrown(row.rosters.map(r => r.id), row.schedule, week)
}
