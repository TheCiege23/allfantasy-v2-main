import 'server-only'
import type { Prisma } from '@prisma/client'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { prisma } from '@/lib/prisma'
import { nflRegularSlate } from '@/lib/redraft/lineupLock'
import { object } from '@/lib/core/forecast/scoringDifferences'
import { isGroupLocked, readSettingsLock } from '@/lib/league/settingsLock'
import { scoringReviewDifferences } from './scoringReview'
import { digest, latestReview, ruleVersion } from './scoringReviewVersion'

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
      leagueSize: true, auditLogs: latestReview },
  })
  if (!league) return null
  const rows = scoringReviewDifferences(league, language)
  if (!rows.length) return null
  const season = await db.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season: league.season } },
    select: { currentWeek: true, totalWeeks: true, status: true, sport: true,
      rosters: { orderBy: { id: 'asc' }, select: { id: true, teamName: true } },
      schedule: { where: { status: { not: 'scheduled' } }, select: { week: true } } },
  })
  const window = season?.sport === 'NFL' && season.status === 'active' &&
    season.currentWeek >= 1 && season.currentWeek < season.totalWeeks && season.totalWeeks <= 18
    ? { from: season.currentWeek + 1, through: season.totalWeeks } : null
  const teams = season?.rosters ?? []
  const locked = isGroupLocked(readSettingsLock(league.settings, league.season), 'scoring', new Date())
  const dates: { week: number; kickoff: string }[] = []
  if (!locked && window && teams.length >= 2 && (!league.leagueSize || league.leagueSize === teams.length)) {
    const games = await db.sportsGame.findMany({
      where: { sport: 'NFL', season: league.season, week: { gte: window.from, lte: window.through } },
      select: { week: true, startTime: true, seasonType: true },
    })
    const now = Date.now()
    for (let week = window.from; week <= window.through; week++) {
      if (season?.schedule.some(m => m.week >= week)) continue
      const slate = games.filter(g => g.week === week)
      // Require a regular-season anchor. Include earlier untyped kickoffs
      // in the same slate using the lineup lock's provider filter.
      if (!slate.some(g => g.seasonType === 'regular') ||
        slate.some(g => g.seasonType === 'regular' && !g.startTime)) continue
      const times = nflRegularSlate(slate).map(g => g.startTime!.getTime())
      if (times.length && Math.min(...times) > now) dates.push({ week, kickoff: new Date(Math.min(...times)).toISOString() })
    }
  }
  const rules = ruleVersion(league)
  const last = league.auditLogs?.[0]
  const prior = object(last?.entityId === rules ? last.metadata : null)
  const scope = digest([rules, teams, league.leagueSize, window?.through, league.lifecycleState, locked,
    rows.map(({ field, effective, stored }) => [field, effective, stored])])
  const pending = prior.choice === 'propose' && prior.scope === scope && dates.find(d => d.week === prior.week && d.kickoff === prior.kickoff)
  const choice = pending ? 'propose' : prior.choice === 'keep' || prior.choice === 'defer' ? prior.choice : null
  return {
    rows, window, season: league.season, leagueId, rules, scope, locked, dates, teams,
    version: digest([scope, window, dates, last?.id]), choice, proposedWeek: pending ? pending.week : null,
  } as const
}
