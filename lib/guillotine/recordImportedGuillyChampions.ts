import 'server-only'

/**
 * Writes the winner of every finished season of an imported Guilly league that has none (./lastTeamStanding.ts).
 *
 * WHY. A past season is read from the platform once and then left alone, so the seasons imported before a Guilly
 * winner could be worked out would never get one. This runs with the league's history refresh
 * (lib/league-import/sleeper/SleeperHistoricalBackfillService.ts) and fills in what is missing. It only adds a winner:
 * one already on file is never changed.
 *
 * Postgres only. The scores are `WeeklyMatchup`, keyed by the platform's league id for that season.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { seasonIsComplete } from '@/lib/league-import/seasonPlacement'
import { importedGuillyFormat } from './importedGuillyHealth'
import { lastTeamStanding } from './lastTeamStanding'

type Json = Record<string, unknown>
const asRecord = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.trim() !== 'Unknown' ? v.trim() : null)

export async function recordImportedGuillyChampions(leagueId: string): Promise<{ recorded: number }> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { platform: true, leagueType: true, guillotineMode: true, settings: true },
  })
  if (!league || isNativePlatform(league.platform) || !importedGuillyFormat(league)) return { recorded: 0 }

  const [stored, results, archives] = await Promise.all([
    prisma.leagueDynastySeason.findMany({ where: { leagueId }, select: { season: true, platformLeagueId: true, metadata: true } }),
    prisma.seasonResult.findMany({ where: { leagueId }, select: { season: true, rosterId: true, champion: true } }),
    prisma.leagueSeason.findMany({
      where: { leagueId },
      select: { id: true, season: true, platformLeagueId: true, status: true, championName: true, teamRecords: true },
    }),
  ])

  const finished = new Map<number, string>()
  for (const s of stored) if (seasonIsComplete(text(asRecord(s.metadata).seasonStatusAtSync))) finished.set(s.season, s.platformLeagueId)
  for (const a of archives) if (seasonIsComplete(a.status)) finished.set(a.season, a.platformLeagueId)

  let recorded = 0
  for (const [season, platformLeagueId] of finished) {
    const standings = results.filter((r) => r.season === String(season))
    const archive = archives.find((a) => a.season === season) ?? null
    const records = Array.isArray(archive?.teamRecords) ? archive.teamRecords.map(asRecord) : []
    const onFile = standings.find((r) => r.champion)?.rosterId ?? null
    const missingHere = standings.length > 0 && onFile == null
    const missingInArchive = archive != null && !archive.championName && !records.some((r) => r.isChampion === true)
    if (!missingHere && !missingInArchive) continue

    const rows = await prisma.weeklyMatchup.findMany({
      where: { leagueId: platformLeagueId, seasonYear: season },
      select: { week: true, rosterId: true, pointsFor: true },
    })
    const ids = standings.length > 0 ? standings.map((r) => r.rosterId) : records.map((r) => String(r.rosterId))
    const finish = lastTeamStanding({ teams: ids.map((rosterId) => ({ rosterId, choppedAfter: null })), rows })
    // A different winner on file came from the platform. It stays, and so does the gap beside it.
    if (!finish || (onFile != null && onFile !== finish.champion)) continue

    if (missingHere) {
      await prisma.seasonResult.updateMany({ where: { leagueId, season: String(season), rosterId: finish.champion }, data: { champion: true } })
    }
    if (missingInArchive) {
      const recordOf = (id: string | null) => (id == null ? undefined : records.find((r) => String(r.rosterId) === id))
      const nameOf = (r: Json | undefined) => (r ? text(r.managerName) ?? text(r.teamName) : null)
      const champion = recordOf(finish.champion)
      const ownerId = text(champion?.ownerId)
      // Sleeper reuses roster numbers, so the season links to the winner's own team and never to whoever has it now.
      const teams = ownerId ? await prisma.leagueTeam.findMany({ where: { leagueId, platformUserId: ownerId }, select: { id: true }, take: 2 }) : []
      await prisma.leagueSeason.updateMany({
        where: { id: archive.id, championName: null },
        data: {
          championName: nameOf(champion),
          championAvatar: /\/avatars\/thumbs\/([^/?#]+)$/.exec(text(champion?.managerAvatar) ?? '')?.[1] ?? null,
          championTeamId: teams.length === 1 ? teams[0]!.id : null,
          runnerUpName: nameOf(recordOf(finish.runnerUp)),
          teamRecords: records.map((r) => ({
            ...r,
            isChampion: String(r.rosterId) === finish.champion,
            isRunnerUp: String(r.rosterId) === finish.runnerUp,
          })) as Prisma.InputJsonValue,
        },
      })
    }
    recorded += 1
  }
  return { recorded }
}
