import type { EspnFantasyGame } from '@/lib/providers/espnUrls'

export const espnDailySports = {
  MLB: { game: 'flb', path: 'baseball', seasonOffset: 0 },
  NBA: { game: 'fba', path: 'basketball', seasonOffset: 1 },
  NHL: { game: 'fhl', path: 'hockey', seasonOffset: 1 },
} as const satisfies Record<string, { game: EspnFantasyGame; path: string; seasonOffset: number }>

type DailySport = keyof typeof espnDailySports
const scoped = /^(?:(\d{4}):)?(MLB|NBA|NHL):(?:(\d{4}):)?(\d+)$/i
const espnHosts = new Set(['fantasy.espn.com', 'lm-api-reads.fantasy.espn.com'])

function espnDailyInput(input: string) {
  const value = input.trim()
  const id = scoped.exec(value)
  if (id) return id[1] && id[3] ? null : { sport: id[2]!.toUpperCase() as DailySport, leagueId: id[4], appYear: id[1] ?? id[3] }
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || !espnHosts.has(url.hostname)) return null
  for (const [sport, config] of Object.entries(espnDailySports)) {
    if (url.pathname.split('/')[1] === config.path || url.pathname.includes('/games/' + config.game + '/')) {
      return { sport: sport as DailySport, leagueId: url.searchParams.get('leagueId') ?? url.pathname.match(/\/leagues\/(\d+)/)?.[1],
        hostYear: url.searchParams.get('seasonId') ?? url.pathname.match(/\/seasons\/(\d{4})/)?.[1] }
    }
  }
  return null
}

export function isEspnDailySource(input: string) {
  return espnDailyInput(input) != null
}

export function parseEspnDailySource(input: string, now = new Date()) {
  const source = espnDailyInput(input)
  if (!source?.leagueId || !/^\d{1,16}$/.test(source.leagueId)) {
    throw new Error('Use an ESPN baseball, basketball or hockey league URL, or enter a sport-qualified league ID.')
  }
  const { sport, leagueId, appYear, hostYear } = source
  const config = espnDailySports[sport]
  const year = now.getUTCFullYear()
  const currentSeason = config.seasonOffset && now.getUTCMonth() < 8 ? year - 1 : year
  const season = hostYear != null ? Number(hostYear) - config.seasonOffset : appYear != null ? Number(appYear) : currentSeason
  if (!Number.isInteger(season) || season < 2010 || season > 2100) throw new Error('Enter a valid ESPN season.')
  return { sport, leagueId, season, hostSeason: season + config.seasonOffset, ...config }
}
