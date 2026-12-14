import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { nbaTeamKey } from '@/lib/roster-lineup-engine/lineupLockService'
import { normalizeNbaGameStats } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { acceptedDailyBoxSource, readStatCoverage, statCoverageCorrectionsReady } from '@/lib/sports-data/statCoverage'

type Player = { playerId: string; playerName: string }
const nameKey = (s: string) => s.trim().toLowerCase()
const dayKey = (date: Date) => date.toISOString().slice(0, 10)

/** Native numeric NBA roster and weekly keys belong to Rolling Insights.
 * Per-game boxes use the registry UUID. Resolve once per roster, with no
 * numeric fallback into another ID space or name-only joins. */
export async function loadNbaSurvivorBoxes(
  players: Player[], platform: string | null, season: number, week: number, start: Date, end: Date,
) {
  const ids = [...new Set(players.map(p => p.playerId).filter(id => /^\d+$/.test(id)))]
  if (!ids.length || !isNativePlatform(platform)) return null
  const identities = await prisma.playerIdentityMap.findMany({
    where: { sport: 'NBA', rollingInsightsId: { in: ids } },
    select: { id: true, rollingInsightsId: true, canonicalName: true },
  })
  const canonical = new Map<string, string>()
  for (const id of ids) {
    const rows = identities.filter(r => r.rollingInsightsId === id)
    if (rows.length === 1 && players.filter(p => p.playerId === id)
      .every(p => nameKey(p.playerName) && nameKey(p.playerName) === nameKey(rows[0].canonicalName))) {
      canonical.set(id, rows[0].id)
    }
  }
  const [boxes, coverage] = await Promise.all([
    prisma.playerGameStat.findMany({
      where: { sportType: 'NBA', season, playerId: { in: [...canonical.values()] }, gameDate: { gte: start, lt: end } },
      select: { playerId: true, gameDate: true, team: true, opponent: true, gameId: true, source: true, normalizedStatMap: true },
    }),
    readStatCoverage(prisma, 'NBA', season, week, start, end),
  ])
  return (id: string, date: Date, team: string, opponent: string) => {
    const playerId = canonical.get(id)
    if (!playerId || !team || !opponent || team === opponent) return null
    const rows = boxes.filter(b => b.playerId === playerId && b.gameDate && dayKey(b.gameDate) === dayKey(date) &&
      nbaTeamKey(b.team) === team && nbaTeamKey(b.opponent) === opponent && acceptedDailyBoxSource('NBA', b.source ?? ''))
    const proofs = coverage.filter(c => c.kind === 'game' && c.identitySpace === 'canonical' &&
      acceptedDailyBoxSource('NBA', c.source) && statCoverageCorrectionsReady(c) &&
      c.teams.map(nbaTeamKey).includes(team) && c.teams.map(nbaTeamKey).includes(opponent) &&
      easternCalendarDay(c.startTime)?.getTime() === date.getTime())
    if (rows.length > 1 || proofs.length > 1) return null
    const proof = proofs[0]
    const row = rows[0]
    // Zero is only known when a completed, rechecked box omits the player.
    if (!row) return proof && !proof.participantIds.includes(playerId) ? { verified: true, stats: null } : null
    const { stats } = normalizeNbaGameStats(row.normalizedStatMap)
    if (!Object.keys(stats).length) return null
    const verified = !!proof && proof.periodId === row.gameId && proof.source === row.source
    if (verified && !proof.participantIds.includes(playerId)) {
      return Object.values(stats).every(v => v === 0) ? { verified, stats: null } : null
    }
    return { verified, stats }
  }
}
