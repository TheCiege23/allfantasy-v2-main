import 'server-only'

import { prisma } from '@/lib/prisma'
import { createRng, gaussian, seedFromString } from '@/lib/core-app/outlookSim'
import { getGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
import { applyImmunity, immuneRosterIds, readAdvanced, scheduledChops } from '@/lib/guillotine/chopSchedule'
import { resolveGuillotineEndgame } from '@/lib/guillotine/endgameRules'
import { periodEndWeek, previousPeriodEnd, readPeriodWeeks, weeksInPeriod } from '@/lib/guillotine/eliminationPeriods'

type Scores = { before: number; after: number }
type History = { rosterId: string; weekOrPeriod: number; periodPoints: number }

export function simulateChopChange(scores: ReadonlyMap<string, Scores>, history: History[], chops: number, seed: string) {
  if (!Number.isInteger(chops) || chops < 1 || scores.size <= chops ||
    [...scores.values()].some(({ before, after }) => !Number.isFinite(before) || !Number.isFinite(after))) return null
  const teams = [...scores].sort(([a], [b]) => a.localeCompare(b)).map(([id, score]) => {
    const rows = history.filter((row) => row.rosterId === id)
    if (rows.some((row) => !Number.isFinite(row.periodPoints)) || rows.length < 3 || new Set(rows.map((row) => row.weekOrPeriod)).size !== rows.length) return null
    const mean = rows.reduce((sum, row) => sum + row.periodPoints, 0) / rows.length
    const sigma = Math.sqrt(rows.reduce((sum, row) => sum + (row.periodPoints - mean) ** 2, 0) / (rows.length - 1))
    return sigma > 0 && Number.isFinite(sigma) ? { id, ...score, sigma } : null
  })
  if (teams.some((team) => team == null)) return null
  const valid = teams.filter((team) => team != null)
  const result = new Map(valid.map(({ id }) => [id, { before: 0, after: 0 }]))
  const rng = createRng(seedFromString(seed))
  const runs = 2000
  for (let i = 0; i < runs; i++) {
    const draws = valid.map((team) => ({ ...team, noise: gaussian(rng, 0, team.sigma) }))
    for (const side of ['before', 'after'] as const) {
      draws.sort((a, b) => a[side] + a.noise - b[side] - b.noise || a.id.localeCompare(b.id))
      for (const team of draws.slice(0, chops)) result.get(team.id)![side]++
    }
  }
  for (const row of result.values()) {
    row.before = Math.round(row.before * 100 / runs)
    row.after = Math.round(row.after * 100 / runs)
  }
  return result
}

export async function loadTradeChopScenario(args: {
  league: { id: string; season: number; settings: unknown; guillotineEndgame?: string | null }
  activeIds: string[]
  project: (weeks: number[]) => Promise<ReadonlyMap<string, Scores> | null>
}) {
  const { league, activeIds } = args
  const [config, season] = await Promise.all([
    getGuillotineConfig(league.id),
    prisma.guillotineSeason.findFirst({ where: { leagueId: league.id, season: league.season },
      select: { currentScoringPeriod: true, currentTeamsActive: true, isInFinalStage: true, status: true },
      orderBy: { createdAt: 'desc' } }),
  ])
  if (!config || !season || season.status === 'complete' || season.isInFinalStage || season.currentTeamsActive !== activeIds.length) return null
  const active = resolveGuillotineEndgame(league)
  if (activeIds.length <= active.threshold) return null
  const periodWeeks = readPeriodWeeks(league.settings)
  const start = config.eliminationStartWeek
  const week = periodEndWeek(Math.max(season.currentScoringPeriod + 1, start), start, periodWeeks)
  if (config.eliminationEndWeek != null && week > config.eliminationEndWeek) return null
  const advanced = readAdvanced(league.settings)
  const chops = Math.min(scheduledChops(advanced, week, config.teamsPerChop), activeIds.length - active.threshold)
  if (chops < 1) return null
  const [scores, history] = await Promise.all([
    args.project(weeksInPeriod(week, periodWeeks)),
    prisma.guillotinePeriodScore.findMany({ where: { leagueId: league.id, season: league.season,
      rosterId: { in: activeIds }, weekOrPeriod: { lt: week } },
      select: { rosterId: true, weekOrPeriod: true, periodPoints: true } }),
  ])
  if (!scores || scores.size !== activeIds.length || activeIds.some((id) => !scores.has(id))) return null
  const previous = history.filter((row) => row.weekOrPeriod === previousPeriodEnd(week, periodWeeks))
  if (advanced.immunity === 'top_scorer' && week > start && previous.length !== activeIds.length) return null
  const immunity = applyImmunity(activeIds.map((rosterId) => ({ rosterId })), immuneRosterIds(advanced, previous, activeIds), chops)
  const candidates = new Map(immunity.candidates.map(({ rosterId }) => [rosterId, scores.get(rosterId)!]))
  const odds = candidates.size === chops
    ? new Map([...candidates.keys()].map((id) => [id, { before: 100, after: 100 }]))
    : simulateChopChange(candidates, history, chops, `${league.id}:${league.season}:${week}`)
  const round = (number: number) => Math.round(number * 100) / 100
  return new Map(activeIds.map((id) => {
    const risk = odds?.get(id)
    const protectedTeam = immunity.protectedIds.includes(id)
    const margin = (side: keyof Scores) => {
      const other = [...candidates].filter(([key]) => key !== id).map(([, score]) => score[side]).sort((a, b) => a - b)
      return other.length >= chops ? round(scores.get(id)![side] - other[chops - 1]!) : null
    }
    return [id, { week, before: protectedTeam ? null : margin('before'), after: protectedTeam ? null : margin('after'),
      beforeChopPct: protectedTeam ? 0 : risk?.before ?? null, afterChopPct: protectedTeam ? 0 : risk?.after ?? null,
      protected: protectedTeam }]
  }))
}
