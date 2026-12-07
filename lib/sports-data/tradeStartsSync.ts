import 'server-only'

import { prisma } from '@/lib/prisma'
import { isTradeStartDay as isDay, mlbFixtures, nhlBoxscoreStarterRows, parseMlbConfirmedPitchers, parseMlbProbablePitchers,
  parseNhlBoxscoreStarts, parseSportsDataGoalies, tradeStartId as idOf, tradeStartRecord as asObj, tradeStartRows as rows,
  tradeStartText as str, tradeStartsCacheKey, type StartSport, type TradeStart } from '@/lib/decision-os/trade/liveTradeStarts'

async function json(url: URL | string, fetcher: typeof fetch, headers: Record<string, string>, ttl = 180) {
  try {
    const response = await fetcher(url, { headers: { Accept: 'application/json', ...headers }, redirect: 'error',
      next: { revalidate: ttl }, signal: AbortSignal.timeout(2500) })
    return response.ok ? await response.json() : null
  } catch { return null }
}

export async function fetchTradeStarts(sport: StartSport, firstDay: string, lastDay: string, today: string,
  fetcher: typeof fetch = fetch): Promise<TradeStart[]> {
  if (!isDay(firstDay) || !isDay(lastDay) || !isDay(today) || firstDay > lastDay || !Number.isFinite(Date.parse(today))) return []
  if (sport === 'MLB') {
    const url = new URL('https://statsapi.mlb.com/api/v1/schedule')
    url.search = new URLSearchParams({ sportId: '1', startDate: firstDay, endDate: lastDay, hydrate: 'probablePitcher,team' }).toString()
    const data = await json(url, fetcher, {})
    const probable = parseMlbProbablePitchers(data).filter((start) => start.day >= firstDay && start.day <= lastDay)
    const live = mlbFixtures(data).filter((game) => game.liveOrFinal && game.day === today).slice(0, 20)
    const confirmed = (await Promise.all(live.map(async (game) => parseMlbConfirmedPitchers(
      await json(`https://statsapi.mlb.com/api/v1/game/${game.gameId}/boxscore`, fetcher, {}), game)))).flat()
    return [...confirmed, ...probable.filter((row) => !confirmed.some((fact) => fact.gameId === row.gameId && fact.team === row.team))]
  }
  const nhlKey = process.env.SPORTSDATAIO_NHL_API_KEY?.trim()
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
  const official = async () => {
    const score = asObj(await json('https://api-web.nhle.com/v1/score/' + today, fetcher, {}, 90))
    const liveIds = rows(score.games).filter((game) => game.gameDate === today &&
      ['LIVE', 'CRIT', 'FINAL', 'OFF'].includes(String(game.gameState))).flatMap((game) => idOf(game.id) ?? [])
    const boxscores = await Promise.all(liveIds.slice(0, 17).map(async (id) => ({ id,
      box: await json(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`, fetcher, {}, 180) })))
    const ids = new Set(boxscores.flatMap(({ box, id }) => nhlBoxscoreStarterRows(box, id, today)
      .flatMap((starter) => starter.name ? [] : [starter.playerId])))
    const fullNames = new Map<string, string>()
    await Promise.all([...ids].map(async (id) => {
      const player = asObj(await json(`https://api-web.nhle.com/v1/player/${id}/landing`, fetcher, {}, 3600))
      const first = str(asObj(player.firstName).default), last = str(asObj(player.lastName).default)
      if (idOf(player.playerId) === id && first && last) fullNames.set(id, first + ' ' + last)
    }))
    return boxscores.flatMap(({ id, box }) => parseNhlBoxscoreStarts(box, id, today, fullNames))
  }
  const projected = nhlKey ? Promise.all([today, tomorrow].filter((day) => day >= firstDay && day <= lastDay).map(async (day) =>
    parseSportsDataGoalies(await json('https://api.sportsdata.io/v3/nhl/projections/json/StartingGoaltendersByDate/' + day,
      fetcher, { 'Ocp-Apim-Subscription-Key': nhlKey }), day))) : Promise.resolve([])
  const [actual, reports] = await Promise.all([today >= firstDay && today <= lastDay ? official() : [], projected])
  return [...actual, ...reports.flat().filter((row) => !actual.some((fact) => fact.day === row.day && fact.team === row.team && fact.opponent === row.opponent))]
}

export async function syncTradeStarts(now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const results = await Promise.all((['MLB', 'NHL'] as const).map(async (sport) => {
    const cacheKey = tradeStartsCacheKey(sport)
    try {
      const prior = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { expiresAt: true } })
      if (prior && prior.expiresAt.getTime() > now.getTime() + 25 * 60_000) return { sport, status: 'current' }
      const lastDay = new Date(Date.parse(today + 'T00:00:00Z') + (sport === 'MLB' ? 6 : 1) * 86_400_000).toISOString().slice(0, 10)
      const starts = await fetchTradeStarts(sport, today, lastDay, today)
      const expiresAt = new Date(now.getTime() + 50 * 60_000)
      const data = { sport, starts }
      await prisma.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, expiresAt, data }, update: { expiresAt, data } })
      return { sport, status: 'refreshed', starts: starts.length }
    } catch {
      return { sport, status: 'unavailable' }
    }
  }))
  return results
}
