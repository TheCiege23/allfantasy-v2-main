import 'server-only'
import { createHash } from 'node:crypto'
import { riFetchRows } from '@/lib/workers/providers/rollingInsightsRest'
import { parseRiScheduleSeason } from '@/lib/sports-data/riSeasonSchedule'
import { officialMlbSeasonCacheKey, readOfficialMlbSeasonSnapshot } from '@/lib/sports-data/officialSurvivorScoringSchedule'
import { assessSeasonCalendar, type CalendarCoverage, type CalendarGame } from './seasonCalendarCoverage'
import type { SeasonBlueprint } from './seasonBlueprint'

export function seasonContractHash(value: unknown): string {
  const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, val]) => [k, canonical(val)])) : v
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}

type SeasonCalendarProvider = 'rolling_insights' | 'mlb_statsapi'
export type VerifiedSeasonCalendar = CalendarCoverage & { provider: SeasonCalendarProvider; season: number; checkedAt: string; digest: string }
export async function fetchSeasonCalendarGames(
  config: SeasonBlueprint,
  provider: SeasonCalendarProvider = config.sport === 'MLB' ? 'mlb_statsapi' : 'rolling_insights',
): Promise<{ games: CalendarGame[]; season: number; provider: SeasonCalendarProvider }> {
  if (config.sport !== 'MLB' && config.sport !== 'NFL' && config.sport !== 'NBA') {
    throw new Error('Live ' + config.sport + ' tournament calendars need provider certification before publication.')
  }
  const year = config.rules?.calendar.regularSeasonStartsAt ? new Date(config.rules.calendar.regularSeasonStartsAt).getUTCFullYear() : NaN
  if (!Number.isInteger(year)) throw new Error('Set the regular-season bounds before checking the provider schedule.')
  if (provider === 'mlb_statsapi') {
    if (config.sport !== 'MLB') throw new Error('The official MLB schedule only verifies baseball tournaments.')
    const { prisma } = await import('@/lib/prisma')
    const snapshot = await prisma.sportsDataCache.findUnique({ where: { cacheKey: officialMlbSeasonCacheKey(year) } })
    const games = snapshot && snapshot.expiresAt > new Date() ? readOfficialMlbSeasonSnapshot(snapshot.data) : null
    if (!games) throw new Error('The official MLB schedule has not synced yet. Your plan is saved. Check again before opening registration.')
    return { games, season: year, provider }
  }
  const response = await riFetchRows('schedule_season', { sport: config.sport, season: year, timeoutMs: 15000 })
  if (response.error || response.notModified || response.unsupported) throw new Error('A fresh season schedule is unavailable. Try again after the provider feed is available.')
  const games = parseRiScheduleSeason(response.rows, config.sport)
  // The parser skips malformed vendor rows. Never certify a silently truncated schedule.
  if (games.length !== response.rows.length) throw new Error('The provider returned malformed schedule rows. Calendar verification is blocked.')
  return { games, season: year, provider }
}
export async function verifySeasonCalendar(config: SeasonBlueprint): Promise<VerifiedSeasonCalendar> {
  const { games, season: year, provider } = await fetchSeasonCalendarGames(config)
  const report = assessSeasonCalendar(config, games)
  const evidence = { ...report, provider, season: year }
  return { ...evidence, checkedAt: new Date().toISOString(), digest: seasonContractHash({ config, evidence }) }
}
