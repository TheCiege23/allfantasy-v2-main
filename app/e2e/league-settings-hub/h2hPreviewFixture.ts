import type { H2HManager, LeagueH2HPayload, RecordGame, RecordStreak, RecordWeek } from '@/lib/league-history/sleeperH2HService'
import type { LeagueH2HResponse } from '@/lib/league-settings-hub/leagueRecords'

/**
 * Dev preview only: a head-to-head payload for the Record Book's League Records and Rivalries cards.
 *
 * The real payload is built on the server (lib/league-history/sleeperH2HService is `server-only`), so
 * the preview plays out four seasons of a made-up league here and adds them up the plain way. Every
 * number on the card comes from those games, so the card is internally consistent; it is sample data,
 * not a second implementation anything else reads.
 */
export function previewLeagueH2H(names: readonly string[], viewerIndex = 0): LeagueH2HResponse {
  const ids = names.map((_, i) => `owner-${i + 1}`)
  const seasons = ['2022', '2023', '2024', '2025']
  const WEEKS = 14
  // Small deterministic generator: the same league on every load.
  let seed = 20261214
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
  type Game = { season: string; week: number; a: number; b: number; ap: number; bp: number }
  const games: Game[] = []
  for (const season of seasons) {
    for (let week = 1; week <= WEEKS; week += 1) {
      // Round robin by rotation.
      const order = ids.map((_, i) => i)
      const rot = (week - 1) % (order.length - 1)
      const ring = [order[0], ...order.slice(1 + rot), ...order.slice(1, 1 + rot)]
      for (let i = 0; i < ring.length / 2; i += 1) {
        const a = ring[i]
        const b = ring[ring.length - 1 - i]
        const score = (who: number) => Math.round((92 + (11 - who) * 1.9 + rand() * 62) * 100) / 100
        games.push({ season, week, a, b, ap: score(a), bp: score(b) })
      }
    }
  }

  const r1 = (n: number) => Math.round(n * 10) / 10
  const managers: H2HManager[] = ids.map((ownerId, i) => {
    const mine = games.filter((g) => g.a === i || g.b === i)
    const pts = mine.map((g) => (g.a === i ? g.ap : g.bp))
    const avg = pts.reduce((s, p) => s + p, 0) / pts.length
    const byOpponent = ids
      .map((oid, o) => ({ oid, o }))
      .filter(({ o }) => o !== i)
      .map(({ oid, o }) => {
        const met = mine.filter((g) => g.a === o || g.b === o)
        const margins = met.map((g) => (g.a === i ? g.ap - g.bp : g.bp - g.ap))
        const closestIdx = margins.reduce((best, m, k) => (best < 0 || Math.abs(m) < Math.abs(margins[best]) ? k : best), -1)
        return {
          opponentOwnerId: oid,
          wins: margins.filter((m) => m > 0).length,
          losses: margins.filter((m) => m < 0).length,
          ties: margins.filter((m) => m === 0).length,
          avgMargin: margins.length ? r1(margins.reduce((s, m) => s + m, 0) / margins.length) : 0,
          closest: closestIdx >= 0 ? { season: met[closestIdx].season, week: met[closestIdx].week, margin: r1(margins[closestIdx]) } : null,
        }
      })
    return {
      ownerId,
      name: names[i],
      avatar: null,
      teamName: null,
      games: mine.length,
      avgPoints: r1(avg),
      high: Math.max(...pts),
      low: Math.min(...pts),
      stdev: r1(Math.sqrt(pts.reduce((s, p) => s + (p - avg) ** 2, 0) / pts.length)),
      topHalfPct: 50,
      trend: null,
      byOpponent,
    }
  })

  const weeks: RecordWeek[] = games.flatMap((g) => [
    { ownerId: ids[g.a], points: g.ap, season: g.season, week: g.week },
    { ownerId: ids[g.b], points: g.bp, season: g.season, week: g.week },
  ])
  const decided: RecordGame[] = games
    .filter((g) => g.ap !== g.bp)
    .map((g) => ({
      winnerOwnerId: ids[g.ap > g.bp ? g.a : g.b],
      loserOwnerId: ids[g.ap > g.bp ? g.b : g.a],
      margin: Math.round(Math.abs(g.ap - g.bp) * 100) / 100,
      season: g.season,
      week: g.week,
    }))
  const last = games[games.length - 1]
  const streak = (wantWin: boolean): RecordStreak | null => {
    let best: RecordStreak | null = null
    ids.forEach((ownerId, i) => {
      let run: Game[] = []
      const close = (active: boolean) => {
        if (run.length && (!best || run.length > best.length)) {
          best = { ownerId, length: run.length, fromSeason: run[0].season, fromWeek: run[0].week, toSeason: run[run.length - 1].season, toWeek: run[run.length - 1].week, active }
        }
      }
      for (const g of games.filter((x) => x.a === i || x.b === i)) {
        const won = g.a === i ? g.ap > g.bp : g.bp > g.ap
        if (won === wantWin && g.ap !== g.bp) run.push(g)
        else {
          close(false)
          run = []
        }
      }
      const tail = run[run.length - 1]
      close(Boolean(tail && tail.season === last.season && tail.week === last.week))
    })
    return best
  }
  let bestSeasonAvg: LeagueH2HPayload['records']['bestSeasonAvg'] = null
  let mostSeasonPoints: NonNullable<LeagueH2HPayload['records']['mostSeasonPoints']> | null = null
  for (const season of seasons) {
    ids.forEach((ownerId, i) => {
      const pts = games.filter((g) => g.season === season && (g.a === i || g.b === i)).map((g) => (g.a === i ? g.ap : g.bp))
      const avg = Math.round((pts.reduce((s, p) => s + p, 0) / pts.length) * 100) / 100
      if (!bestSeasonAvg || avg > bestSeasonAvg.avg) bestSeasonAvg = { ownerId, season, avg, games: pts.length }
      const points = Math.round(pts.reduce((s, p) => s + p, 0) * 100) / 100
      if (!mostSeasonPoints || points > mostSeasonPoints.points) mostSeasonPoints = { ownerId, season, points, games: pts.length }
    })
  }

  const h2h: LeagueH2HPayload = {
    version: 2,
    fetchedAt: '2026-12-14T12:00:00.000Z',
    staleAsOf: null,
    sleeperLeagueId: 'kn-2026',
    source: 'sleeper',
    seasons,
    managers,
    totalGames: games.length,
    records: {
      highestWeek: weeks.reduce((a, b) => (b.points > a.points ? b : a)),
      lowestWeek: weeks.reduce((a, b) => (b.points < a.points ? b : a)),
      biggestBlowout: decided.reduce((a, b) => (b.margin > a.margin ? b : a)),
      closestGame: decided.reduce((a, b) => (b.margin < a.margin ? b : a)),
      longestWinStreak: streak(true),
      longestLossStreak: streak(false),
      bestSeasonAvg,
      mostSeasonPoints,
    },
    latestWeekAwards: null,
    missing: [],
  }
  return { supported: true, viewerSleeperUserId: ids[viewerIndex] ?? null, h2h }
}
