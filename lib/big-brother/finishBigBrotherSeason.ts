import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { nativeLeagueStatusForLifecycle } from '@/lib/league/nativeLeagueStatus'
import { enterRedraftOffseason } from '@/lib/redraft/offseason/RedraftOffseasonService'
import { loadBigBrotherRosterLinks } from './rosterLinks'

/**
 * End a Big Brother season the way every other format's season ends: a champion on record, the season archived, and
 * the league in the offseason.
 *
 * 🛑 THE FINALE NAMED A WINNER AND NOTHING ELSE HAPPENED. The result was one chat message and one log row. No champion
 * was saved, the season never closed and the league never reached its offseason, so there was no trophy, no history and
 * no way to start next year. The owner's rule is that the Big Brother winner IS the league champion.
 *
 * Every write is an upsert or a guarded update, because the score job offers a finished season again until its league
 * is archived: a failure part-way is retried, not lost.
 */
const SEASON_ACTOR = 'system:big-brother-season'

/** League states a finished season moves to `completed`; the archive refuses anything else. */
const STATES_BEFORE_COMPLETION = ['setup', 'pre_draft', 'drafting', 'post_draft', 'in_season', 'playoffs'] as const

export interface BigBrotherFinishInput {
  rosters: Array<{ id: string; points: number }>
  winnerId: string
  /** Jury votes each finalist received. */
  finaleVotes: Record<string, number>
  /** Roster id -> the round it was evicted in. */
  evictedInRound: Map<string, number>
}

/** Pure: first place first. The winner, the other finalists by jury votes, then every evicted team, latest out first. */
export function rankBigBrotherFinish(input: BigBrotherFinishInput): string[] {
  const { winnerId, finaleVotes, evictedInRound } = input
  const byPoints = (a: { id: string; points: number }, b: { id: string; points: number }) => b.points - a.points || a.id.localeCompare(b.id)
  const winner = input.rosters.filter((r) => r.id === winnerId)
  const finalists = input.rosters.filter((r) => r.id !== winnerId && !evictedInRound.has(r.id)).sort((a, b) => (finaleVotes[b.id] ?? 0) - (finaleVotes[a.id] ?? 0) || byPoints(a, b))
  const evicted = input.rosters.filter((r) => r.id !== winnerId && evictedInRound.has(r.id)).sort((a, b) => evictedInRound.get(b.id)! - evictedInRound.get(a.id)! || byPoints(a, b))
  return [...winner, ...finalists, ...evicted].map((r) => r.id)
}

export type FinishBigBrotherSeasonResult = { championRosterId: string | null; archived: boolean; reason?: string }

export async function finishBigBrotherSeason(leagueId: string, seasonYear: number): Promise<FinishBigBrotherSeasonResult> {
  const none = (reason: string): FinishBigBrotherSeasonResult => ({ championRosterId: null, archived: false, reason })
  const [season, published, cycles, results] = await Promise.all([
    prisma.redraftSeason.findFirst({
      where: { leagueId, season: seasonYear },
      orderBy: { createdAt: 'desc' },
      select: { id: true, season: true, rosters: { select: { id: true, ownerId: true, ownerName: true, teamName: true, pointsFor: true } } },
    }),
    prisma.bigBrotherAuditLog.findFirst({ where: { leagueId, eventType: 'finale_vote' }, orderBy: { createdAt: 'desc' }, select: { metadata: true } }),
    prisma.bigBrotherCycle.findMany({ where: { leagueId, evictedRosterId: { not: null } }, select: { week: true, evictedRosterId: true } }),
    prisma.teamWeekResult.findMany({ where: { leagueId, season: seasonYear, status: 'final' }, select: { rosterId: true, totalPoints: true } }),
  ])
  if (!season) return none('season_not_found')
  const finale = published?.metadata as { winnerRosterId?: unknown; votesByFinalist?: unknown } | null
  const winnerId = typeof finale?.winnerRosterId === 'string' ? finale.winnerRosterId : null
  if (!winnerId) return none('no_winner_yet')

  const { links } = await loadBigBrotherRosterLinks(leagueId, season.id)
  const redraftFor = new Map(links.map((l) => [l.rosterId, l.redraftRosterId]))
  const points = new Map<string, number>()
  for (const r of results) if (Number.isFinite(r.totalPoints)) points.set(r.rosterId, (points.get(r.rosterId) ?? 0) + r.totalPoints)
  const order = rankBigBrotherFinish({
    rosters: links.map((l) => ({ id: l.rosterId, points: points.get(l.rosterId) ?? 0 })),
    winnerId,
    finaleVotes: finale?.votesByFinalist && typeof finale.votesByFinalist === 'object' ? (finale.votesByFinalist as Record<string, number>) : {},
    evictedInRound: new Map(cycles.map((c) => [c.evictedRosterId!, c.week])),
  })
  const champion = season.rosters.find((r) => r.id === redraftFor.get(winnerId)) ?? null
  if (!champion) return none('champion_not_linked')

  // Next year's draft may already be open; the champion is still saved, and nothing drags the league back.
  const newer = await prisma.redraftSeason.findFirst({ where: { leagueId, season: { gt: season.season } }, select: { id: true } })
  await prisma.$transaction(async (tx) => {
    await tx.redraftSeason.updateMany({ where: { id: season.id, status: { not: 'complete' } }, data: { status: 'complete' } })
    const record = {
      championUserId: champion.ownerId,
      teamName: champion.teamName ?? champion.ownerName ?? null,
      pointsFor: Math.round((points.get(winnerId) ?? champion.pointsFor) * 100) / 100,
      playoffRecord: null,
      recordedBy: SEASON_ACTOR,
    }
    await tx.leagueChampionship.upsert({
      where: { leagueId_season: { leagueId, season: season.season } },
      create: { leagueId, season: season.season, ...record },
      update: record,
    })
    if (newer) return
    await tx.league.updateMany({ where: { id: leagueId, lifecycleState: { in: [...STATES_BEFORE_COMPLETION] } }, data: { lifecycleState: 'completed' } })
    const status = nativeLeagueStatusForLifecycle('completed')
    if (status) {
      await tx.league.updateMany({ where: { id: leagueId, lifecycleState: 'completed', platform: { in: [...NATIVE_PLATFORM_VALUES], mode: 'insensitive' } }, data: { status } })
    }
  })
  if (newer) return { championRosterId: champion.id, archived: false, reason: 'newer_season_exists' }

  try {
    const offseason = await enterRedraftOffseason(season.id, SEASON_ACTOR, { finishOrder: order.map((id) => redraftFor.get(id)).filter((id): id is string => Boolean(id)) })
    if (!offseason.ok) {
      console.error('[big-brother] season archive declined', JSON.stringify({ seasonId: season.id, code: offseason.code }))
      return { championRosterId: champion.id, archived: false, reason: offseason.code }
    }
    return { championRosterId: champion.id, archived: true }
  } catch (error) {
    console.error('[big-brother] season archive failed', { seasonId: season.id, error })
    return { championRosterId: champion.id, archived: false, reason: 'archive_failed' }
  }
}
