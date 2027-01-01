import 'server-only'

/**
 * Server half of ./nativeMaxPf.ts: reads a native season's finished regular-season weeks, each team's
 * saved weekly lineups, its players' positions and their weekly stat lines, then hands them to the
 * pure computation. All Postgres; a handful of bulk reads, never one query per player.
 *
 * Daily and per-game formats use the individual scoring lines. Devy uses the official pro pool.
 * Best ball is the one shortcut: its weekly score already IS the optimal lineup, so Max PF = points for.
 */
import { prisma } from '@/lib/prisma'
import { buildBestBallSlots, buildLeagueStatScorer, leagueIsBestBall } from '@/lib/redraft/scoringEngine'
import { MLB_PITCHING_STAT_KEYS } from '@/lib/scoring-runtime/mlbStatNormalization'
import { thresholdGames, optimalGames, type Performance } from './optimalGames'
import { readGamesCountSetting } from '@/lib/redraft/gamesCount'
import { playerPositions, rosterForWeek } from './nativeMaxPf'
import { weeklyPitcherMax } from './weeklyPitcherMax'
import { readGamesLimits } from '@/lib/redraft/gamesLimits'
import { subtractDayLine } from '@/lib/guillotine/byeDay'
import { isDailyLineupScoringEnabled, dailySlotFor, loadDailyLineups, loadDailyLockStarts, daysInWindow, dayKey, daysOnRoster, lockStartOnFor, loadPlayerDailyStats } from '@/lib/redraft/dailyLineups'
import { gamesCountActive } from '@/lib/redraft/gamesCount'
import { leagueUsesDevyEngine } from '@/lib/devy/scoringEligibilityEngine'
import { nativeSeasonMaxPf, type NativeMaxPfResult, type NativeMaxPfTeam } from './nativeMaxPf'

export type NativeMaxPfLoad =
  | { kind: 'computed'; result: NativeMaxPfResult }
  | { kind: 'best_ball' }
  | { kind: 'unsupported'; reason: 'daily_lineups' | 'games_count' | 'devy_engine' | 'no_scoring' | 'no_slots' | 'no_finished_week' }

/** Slots a roster row can hold that can never start. */
const RESERVE_SLOTS = new Set(['ir', 'taxi', 'devy', 'reserve', 'injured_reserve'])
const LINEUP_SECTIONS = ['starters', 'bench']

export async function loadNativeMaxPf(args: {
  leagueId: string
  league: { sport: string | null; settings: unknown; leagueVariant: string | null; leagueType: string | null; bestBallMode?: boolean | null }
  seasonId: string
  season: number
  playoffStartWeek: number
  /** `RedraftRoster.id`s — the engine's team ids. */
  teamIds: readonly string[]
}): Promise<NativeMaxPfLoad> {
  const sport = String(args.league.sport ?? 'NFL').toUpperCase()
  if (leagueIsBestBall(args.league)) return { kind: 'best_ball' }
  const daily = isDailyLineupScoringEnabled(args.league.settings, sport)
  const gameMode = readGamesCountSetting(args.league.settings, sport)
  const byGame = gamesCountActive(args.league.settings, sport)
  const devy = await leagueUsesDevyEngine(args.leagueId)
  const scorer = buildLeagueStatScorer({ sport, settings: args.league.settings, season: args.season })
  if (!scorer && !devy) return { kind: 'unsupported', reason: 'no_scoring' }
  const slots = buildBestBallSlots(sport, args.league.settings)
  if (slots.length === 0) return { kind: 'unsupported', reason: 'no_slots' }

  // A week counts once every one of its regular-season games is final.
  const matchups = await prisma.redraftMatchup.findMany({
    where: { seasonId: args.seasonId, isMedianMatchup: false, week: { lt: args.playoffStartWeek > 0 ? args.playoffStartWeek : 1000 } },
    select: { week: true, status: true },
  })
  const done = new Map<number, boolean>()
  for (const m of matchups) done.set(m.week, (done.get(m.week) ?? true) && m.status === 'final')
  const weeks = [...done].filter(([, final]) => final).map(([w]) => w).sort((a, b) => a - b)
  if (weeks.length === 0) return { kind: 'unsupported', reason: 'no_finished_week' }

  const [links, rosterRows] = await Promise.all([
    prisma.roster.findMany({ where: { redraftRosterId: { in: [...args.teamIds] } }, select: { id: true, redraftRosterId: true } }),
    // Dropped players too: a week's saved lineup can name someone the team has since released.
    prisma.redraftRosterPlayer.findMany({
      where: { rosterId: { in: [...args.teamIds] } },
      select: { rosterId: true, playerId: true, position: true, sport: true, slotType: true, droppedAt: true, team: true, addedAt: true, acquisitionType: true, isKept: true },
    }),
  ])
  const teamByAfRoster = new Map(links.filter((l) => l.redraftRosterId).map((l) => [l.id, l.redraftRosterId as string]))
  const assignments = teamByAfRoster.size
    ? await prisma.afRosterLineupAssignment.findMany({
        where: { rosterId: { in: [...teamByAfRoster.keys()] }, season: args.season, week: { lte: weeks.at(-1)! }, section: { in: LINEUP_SECTIONS } },
        select: { rosterId: true, week: true, playerId: true },
      })
    : []

  const saved = new Map<string, Map<number, string[]>>()
  for (const a of assignments) {
    const team = teamByAfRoster.get(a.rosterId)
    if (!team) continue
    const byWeek = saved.get(team) ?? new Map<number, string[]>()
    const list = byWeek.get(a.week) ?? []
    list.push(a.playerId)
    byWeek.set(a.week, list)
    saved.set(team, byWeek)
  }

  const positionOf = new Map<string, string | null>()
  const sportOf = new Map<string, string>()
  const current = new Map<string, string[]>()
  for (const r of rosterRows) {
    if (!positionOf.get(r.playerId)) positionOf.set(r.playerId, r.position ?? null)
    if (!sportOf.has(r.playerId)) sportOf.set(r.playerId, String(r.sport ?? sport).toUpperCase())
    if (r.droppedAt == null && !RESERVE_SLOTS.has(String(r.slotType ?? '').trim().toLowerCase())) {
      current.set(r.rosterId, [...(current.get(r.rosterId) ?? []), r.playerId])
    }
  }

  const teams: NativeMaxPfTeam[] = args.teamIds.map((teamId) => ({
    teamId,
    saved: [...(saved.get(teamId) ?? new Map()).entries()].map(([week, playerIds]) => ({ week, playerIds })),
    current: current.get(teamId) ?? [],
  }))

  const playerIds = [...new Set([...assignments.map((a) => a.playerId), ...rosterRows.map((r) => r.playerId)])]
  if (devy) {
    const states = await prisma.devyPlayerState.findMany({
      where: { leagueId: args.leagueId, rosterId: { in: [...args.teamIds] } },
      select: { rosterId: true, playerId: true, bucketState: true },
    })
    for (const team of teams) {
      const pool = states.filter(p => p.rosterId === team.teamId)
      if (pool.length) team.current = pool.filter(p => ['active_starter','active_bench'].includes(p.bucketState)).map(p => p.playerId)
    }
  }
  // The regular scorer uses the counted games directly in best-N and lock-in mode.
  const limits = byGame ? null : readGamesLimits(args.league.settings, sport)
  if ((daily || byGame) && !devy && scorer) {
    const threshold = limits && (limits.goalieMinStarts || limits.inningsMax || limits.inningsMin || limits.pitcherStartsMax)
    const { gamesCountDb, loadWeekGameScores } = await import('@/lib/redraft/gamesCountStore')
    const { resolveDailySportWeekWindow } = await import('@/lib/season-week/dailySportSeasonStarts')
    const { ensureDailySportSeasonStart } = await import('@/lib/season-week/deriveDailySportSeasonStart')
    const { heldFromSeasonStart } = await import('@/lib/redraft/bestBallWeekRoster')
    const { guillotineByeDayKey } = await import('@/lib/guillotine/byeDayLoad')
    const perWeek = gameMode.mode === 'best_n' ? gameMode.n : gameMode.mode === 'lock_in' ? 1 : 1000
    const lines = new Map(teams.map(t => [t.teamId, [] as Performance[]]))
    const weeklyPoints = new Map<string,number>()
    for (const week of weeks) {
      const bye = await guillotineByeDayKey({leagueId:args.leagueId, sport, settings:args.league.settings, season:args.season, week})
      const games = byGame ? await loadWeekGameScores(gamesCountDb(prisma), {playerIds, sport, season:args.season, week}) : null
      if (games && !games.size) return {kind:'unsupported',reason:'games_count'}
      if (!daily) {
        for (const [id, entries] of games ?? []) {
          const points = entries.filter(g => g.day !== bye).map(g => scorer(g.stats,positionOf.get(id) ?? null))
          weeklyPoints.set(id+':'+week, points.sort((a,b)=>b-a).slice(0,perWeek).reduce((a,b)=>a+b,0))
        }
        continue
      }
      if (!resolveDailySportWeekWindow(sport,args.season,week)) await ensureDailySportSeasonStart(sport,args.season,{db:prisma as never})
      const window = resolveDailySportWeekWindow(sport,args.season,week)
      if (!window) return {kind:'unsupported',reason:'daily_lineups'}
      const [savedDays, locks, stats] = await Promise.all([
        loadDailyLineups(prisma,{redraftRosterIds:args.teamIds,window}),
        loadDailyLockStarts(prisma,{sport,season:args.season,week}),
        games ? null : loadPlayerDailyStats(prisma,{playerIds,sport,season:args.season,window}),
      ])
      if (stats && !stats.size) return {kind:'unsupported',reason:'daily_lineups'}
      const days = daysInWindow(window).filter(d=>dayKey(d)!==bye)
      const seen = new Set<string>()
      for (const p of rosterRows) {
        const held = heldFromSeasonStart(p) ? {...p,addedAt:null} : p
        for (const day of daysOnRoster(held,days,lockStartOnFor(locks,p))) {
          const slot = dailySlotFor(savedDays,p.rosterId,p.playerId,day) ?? p.slotType
          if (RESERVE_SLOTS.has(slot.toLowerCase())) continue
          const key = dayKey(day)
          const unique = [p.rosterId,p.playerId,key].join('|')
          if (seen.has(unique)) continue
          seen.add(unique)
          const line = stats?.get(p.playerId)?.get(key)
          const entries = games?.get(p.playerId)?.filter(g=>g.day===key)
          if (!line && !entries?.length) continue
          const points = line ? scorer(line.stats,p.position) : Math.max(...(entries ?? []).map(g=>scorer(g.stats,p.position)))
          const positions=playerPositions(p.position)
          const raw=line?.stats ?? {}
          const goalie = sport==='NHL' && positions.includes('G') && Object.keys(raw).some(k=>k.startsWith('g_'))
          const pitcher = sport==='MLB' && Object.keys(raw).some(k=>MLB_PITCHING_STAT_KEYS.has(k))
          const count=goalie ? raw.gp ?? 1 : pitcher ? raw.outs ?? Math.round((raw.ip??0)*3) : undefined
          lines.get(p.rosterId)!.push({day:key,week,playerId:p.playerId,positions,points,count,starts:raw.gs})
        }
      }
    }
    const maxPfByTeam = daily
      ? new Map([...lines].map(([id, rows])=>[id,threshold && limits ? thresholdGames(rows,slots,limits) : optimalGames(rows,slots,perWeek,limits?.gamesPlayedCaps)]))
      : nativeSeasonMaxPf({weeks,teams,slots,positionOf:id=>positionOf.get(id)??null,pointsOf:(id,w)=>weeklyPoints.get(id+':'+w)??null}).maxPfByTeam
    return {kind:'computed',result:{weeks,maxPfByTeam,carried:0,fromCurrent:0}}
  }
  const stats = playerIds.length
    ? await prisma.playerWeeklyScore.findMany({
        where: { playerId: { in: playerIds }, season: args.season, week: { in: weeks } },
        select: { playerId: true, week: true, sport: true, stats: true, fantasyPts: true },
      })
    : []
  if (limits?.pitcherStartsMax && !devy && scorer) {
    const { guillotineByeDayKey } = await import('@/lib/guillotine/byeDayLoad')
    const days = await prisma.playerDailyScore.findMany({
      where: { season: args.season, week: { in: weeks }, playerId: { in: playerIds }, sport: 'MLB' },
      select: { playerId: true, week: true, scoringDay: true, stats: true },
    })
    const byPlayer = new Map<string, { day: string; stats: Record<string,number> }[]>()
    for (const row of days) {
      const key = row.playerId + ':' + row.week
      const list = byPlayer.get(key) ?? []
      list.push({day: row.scoringDay.toISOString().slice(0,10), stats: (row.stats ?? {}) as Record<string,number>})
      byPlayer.set(key, list)
    }
    const weekly = new Map(stats.filter(r => r.sport === 'MLB').map(r => [r.playerId + ':' + r.week, (r.stats ?? {}) as Record<string,number>]))
    const totals = new Map<string,number>()
    let carried = 0, fromCurrent = 0
    for (const week of weeks) {
      const bye = await guillotineByeDayKey({leagueId:args.leagueId, sport, settings:args.league.settings, season:args.season, week})
      for (const team of teams) {
        const roster = rosterForWeek(team,week)
        if (roster.source === 'carried') carried++
        if (roster.source === 'current') fromCurrent++
        const players = []
        for (const playerId of new Set(roster.playerIds)) {
          const key = playerId + ':' + week
          const raw = weekly.get(key)
          if (!raw) continue
          const dailyRows = byPlayer.get(key) ?? []
          if (raw.gs > dailyRows.reduce((n,d) => n + (d.stats.gs ?? 0), 0)) return {kind:'unsupported',reason:'daily_lineups'}
          players.push({playerId, positions: playerPositions(positionOf.get(playerId)),
            stats: subtractDayLine(raw, dailyRows.find(d => d.day === bye)?.stats),
            days: dailyRows.filter(d => d.day !== bye)})
        }
        const value = weeklyPitcherMax(players, slots, limits.pitcherStartsMax, (s,id) => scorer(s,positionOf.get(id) ?? null))
        totals.set(team.teamId, Math.round(((totals.get(team.teamId) ?? 0) + value)*100)/100)
      }
    }
    return {kind:'computed',result:{weeks,maxPfByTeam:totals,carried,fromCurrent}}
  }
  const points = new Map<string, number>()
  for (const s of stats) {
    if (String(s.sport ?? '').toUpperCase() !== (sportOf.get(s.playerId) ?? sport)) continue
    points.set(`${s.playerId}:${s.week}`, devy ? Number(s.fantasyPts ?? 0) : scorer!((s.stats ?? {}) as Record<string, number>, positionOf.get(s.playerId) ?? null))
  }

  if (devy && !stats.some(s=>s.fantasyPts != null)) return {kind:'unsupported',reason:'devy_engine'}
  return {
    kind: 'computed',
    result: nativeSeasonMaxPf({
      weeks,
      teams,
      positionOf: (id) => positionOf.get(id) ?? null,
      pointsOf: (id, week) => points.get(`${id}:${week}`) ?? null,
      slots,
    }),
  }
}
