import { isBestBallLeagueRow, type BestBallLeagueFields } from '@/lib/core-app/leagueBestBall'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { resolveLeagueStage, type LeagueStageInput } from '@/lib/league-stage/leagueStage'
import type { StoryWindow } from './types'

type LeagueFields = LeagueStageInput & BestBallLeagueFields & {
  scoring?: string | null
  guillotineMode?: boolean | null
  survivorMode?: boolean | null
}

const OFFSEASON = new Set(['setup', 'draft', 'drafting', 'pre_draft', 'predraft', 'post_draft', 'preseason', 'pre_season', 'offseason', 'off_season', 'closed', 'ended', 'renewal_pending', 'complete', 'completed', 'finished', 'archived', 'renewal'])
const ACTIVE = new Set(['active', 'inseason', 'in_season', 'playoffs', 'postseason', 'post_season', 'regular_season'])
const DAY_MS = 86_400_000

export function resolveStoryWindow(league: LeagueFields, week: number | null, now: Date, nativeSeasonStatus?: string): StoryWindow {
  const stage = (nativeSeasonStatus || resolveLeagueStage(league) || '').trim().toLowerCase().replace(/[- ]/g, '_')
  const format = league.guillotineMode || league.survivorMode ? 'elimination' :
    /^roto(?:isserie)?$/i.test(league.scoring?.trim() ?? '') ? 'roto' :
    weeklyFormat(league)
  const phase = !OFFSEASON.has(stage) && (ACTIVE.has(stage) || week != null) ? 'weekly' : 'offseason'
  return { phase, format, bestBall: isBestBallLeagueRow(league), since: now.getTime() - (phase === 'weekly' ? 7 : 90) * DAY_MS, now: now.getTime() }
}
