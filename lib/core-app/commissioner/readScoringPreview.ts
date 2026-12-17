import 'server-only'
import { Prisma } from '@prisma/client'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { prisma } from '@/lib/prisma'
import { nflRegularSlate } from '@/lib/redraft/lineupLock'
import { object } from '@/lib/core/forecast/scoringDifferences'
import { isGroupLocked, readSettingsLock } from '@/lib/league/settingsLock'
import { scoringReviewDifferences, supportsScoringReview } from './scoringReview'
import { recentReviews, scoringReceipts, scoringInUse } from './scoringReceipts'
import { digest, ruleVersion } from './scoringReviewVersion'

export async function readScoringPreview(leagueId: string, userId: string, language?: string) {
  if (!leagueId || !userId || !await canCommissionerAct(leagueId, userId, 'scoring')) return null
  return loadReview(prisma, leagueId, language)
}

// Called only after checking scoring access. Use the same snapshot shape at confirmation.
export async function loadReview(db: Prisma.TransactionClient, leagueId: string, language?: string) {
  const league = await db.league.findUnique({
    where: { id: leagueId },
    select: { id: true, sport: true, platform: true, season: true, leagueType: true, leagueVariant: true,
      guillotineMode: true, bestBallMode: true, isDynasty: true, settings: true, lifecycleState: true,
      leagueSize: true, auditLogs: recentReviews },
  })
  if (!league || !supportsScoringReview(league)) return null
  const rows = scoringReviewDifferences(league, language)
  const receipts = scoringReceipts(league.auditLogs ?? [], language)
  if (!rows.length && !receipts.length) return null
  const season = await db.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season: league.season } },
    select: { currentWeek: true, totalWeeks: true, status: true, sport: true,
      rosters: { orderBy: { id: 'asc' }, select: { id: true, teamName: true } },
      schedule: { where: { OR: [
        { status: { not: 'scheduled' } }, { homeScore: { not: 0 } }, { awayScore: { not: 0 } },
        { lineupSnapshots: { not: Prisma.AnyNull } },
      ] }, select: { week: true } },
      playoffMatchups: { where: { OR: [
        { status: { in: ['active', 'live', 'final'] } }, { winnerRosterId: { not: null } },
        { homeScore: { not: null } }, { awayScore: { not: null } },
      ] }, select: { round: { select: { endsAt: true } } } } },
  })
  const window = season?.sport === 'NFL' && season.status === 'active' &&
    season.currentWeek >= 1 && season.currentWeek < season.totalWeeks && season.totalWeeks <= 18
    ? { from: season.currentWeek + 1, through: season.totalWeeks } : null
  const teams = season?.rosters ?? []
  const locked = isGroupLocked(readSettingsLock(league.settings, league.season), 'scoring', new Date())
  const dates: { week: number; kickoff: string }[] = []
  if (rows.length && !locked && window && teams.length >= 2 && (!league.leagueSize || league.leagueSize === teams.length)) {
    const games = await db.sportsGame.findMany({
      where: { sport: 'NFL', season: league.season, week: { gte: window.from, lte: window.through } },
      select: { week: true, startTime: true, seasonType: true, status: true },
    })
    const now = Date.now()
    for (let week = window.from; week <= window.through; week++) {
      if (season?.schedule.some(m => m.week >= week)) continue
      const slate = games.filter(g => g.week === week)
      // Require a regular-season anchor. Include earlier untyped kickoffs
      // in the same slate using the lineup lock's provider filter.
      if (!slate.some(g => g.seasonType === 'regular') ||
        slate.some(g => g.seasonType === 'regular' && !g.startTime)) continue
      const regular = nflRegularSlate(slate)
      if (regular.some(game => /^(live|active|in.progress|in|final|completed|finished)$/i.test(game.status ?? ''))) continue
      const times = regular.map(g => g.startTime!.getTime())
      const start = Math.min(...times)
      if (!Number.isFinite(start) || start <= now) continue
      // A completed earlier round does not consume next week's rules.
      if (season?.playoffMatchups?.some(m => !m.round?.endsAt || m.round.endsAt.getTime() >= start)) continue
      dates.push({ week, kickoff: new Date(start).toISOString() })
    }
  }
  const rules = ruleVersion(league)
  const last = league.auditLogs?.[0]
  const prior = object(last?.entityId === rules ? last.metadata : null)
  const scope = digest([rules, teams, league.leagueSize, window?.through, league.lifecycleState, locked,
    rows.map(({ field, effective, stored }) => [field, effective, stored])])
  const pending = prior.choice === 'propose' && prior.scope === scope && dates.find(d => d.week === prior.week && d.kickoff === prior.kickoff)
  const choice = pending ? 'propose' : prior.choice === 'keep' || prior.choice === 'defer' ? prior.choice : null
  // Phase 3.2 receipts already contain all comparison fields. Never infer a
  // cancellable proposal from a warning alone or from an older receipt.
  const exact = pending && window && receipts[0]?.id === last?.id &&
    prior.season === league.season && prior.through === window.through &&
    digest(prior.teams) === digest(teams.map(team => team.id)) &&
    digest(prior.differences) === digest(rows.map(({ field, stored, effective }) => ({ field, stored, effective })))
  const cancelId = exact && pending && window &&
    !await scoringInUse(db, leagueId, league.season, pending.week, window.through) ? last.id : null
  return {
    receipts, cancelId,
    rows, window, season: league.season, leagueId, rules, scope, locked, dates, teams,
    version: digest([scope, window, dates, last?.id]), choice, proposedWeek: pending ? pending.week : null,
  } as const
}
