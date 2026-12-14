import { nflScoringDifferences, object } from './scoringDifferences'
import { isEligibleForSlot } from '@/lib/core-app/rosterSlots'
import { optimizeProjectedLineup, teamScoreDistribution } from '@/lib/decision-os/lineup/projectedLineup'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { scoreStatsWithCategories } from '@/lib/scoring-runtime/categoryMath'
import { normalizeNflTeamDefenseWeeklyStats, normalizeNflWeeklyStats } from '@/lib/scoring-runtime/nflStatNormalization'
import { applyPositionPremium } from '@/lib/scoring/positionPremium'
import type { RatedPlayer } from '../engine/scoring'

export type StudyPlayer = {
  rosterId: string
  id: string
  position: string
  verified: boolean
  unavailable: boolean
  projection: Record<string, number> | null
  finals: { week: number; stats: unknown }[]
}

const positions = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
function starters(settings: unknown) {
  const entries = Object.entries(object(object(settings).starter_slots))
  const slots = entries.filter(([, count]) => count !== 0).map(([key, count]) => {
    const slot = key === 'FLX' ? 'FLEX' : key === 'SF' || key === 'SUPER_FLEX' ? 'SFLEX' : key
    const eligible = positions.filter(p => isEligibleForSlot(slot, p, 'NFL'))
    return { slot, count: typeof count === 'number' ? count : NaN, eligible }
  })
  return slots.length && slots.every(s => s.eligible.length && Number.isInteger(s.count) && s.count > 0 && s.count <= 32)
    ? slots : null
}

// Private next-week study. No fallback to the provider's PPR total. The same
// league weights score each observation, preserving within-player covariance.
export function studyPlayerWeek(input: {
  season: number; week: number; rosterIds: string[]; settings: unknown; players: StudyPlayer[]
}) {
  const { settings, rosterIds, players, week } = input
  const slots = starters(settings)
  const rules = resolveLeagueScoringRules({ sport: 'NFL', settings, season: input.season })
  if (!rules || !slots || week < 1 || week > 18 || !Number.isInteger(week) ||
    rosterIds.length < 2 || new Set(rosterIds).size !== rosterIds.length ||
    players.some(p => !p.id.trim() || !rosterIds.includes(p.rosterId)) ||
    new Set(players.map(p => p.id)).size !== players.length) return null
  const { categories, overrides, positionPremium } = rules
  const preset = object(object(settings).sportConfig).scoringPreset
  const explicit = categories.some(c => Number.isFinite(overrides[c.key]))
  if (!explicit && !['PPR', 'HALF_PPR', 'STANDARD'].includes(String(preset))) return null
  const weight = (name: string) => overrides[name] ?? categories.find(c => c.key === name)?.defaultPoints
  const conflicts = nflScoringDifferences(settings, input.season)

  function score(raw: unknown, position: string) {
    const line = position === 'DEF' ? normalizeNflTeamDefenseWeeklyStats(raw) : normalizeNflWeeklyStats(raw)
    if (position === 'TE' && line.rec != null) line.te_premium = line.rec
    const usable = categories.some(c => weight(c.key) !== 0 &&
      Object.prototype.hasOwnProperty.call(line, c.tierStatKey ?? c.key))
    if (!usable) return null
    const points = scoreStatsWithCategories(categories, applyPositionPremium('NFL', positionPremium ?? null, line, position), overrides)
    return Number.isFinite(points) ? points : null
  }

  const counts = { unavailable: 0, identity: 0, unpriced: 0, history: 0, rated: 0 }
  const rated = new Map<string, RatedPlayer[]>()
  for (const p of players) {
    if (p.unavailable) { counts.unavailable++; continue }
    if (!p.verified || !positions.includes(p.position)) { counts.identity++; continue }
    const mean = score(p.projection, p.position)
    if (mean === null) { counts.unpriced++; continue }
    const samples = new Map<number, number>()
    for (const f of p.finals) {
      if (!Number.isInteger(f.week) || f.week < 1 || f.week >= week) continue
      const value = score(f.stats, p.position)
      if (value === null) continue
      if (samples.has(f.week) && samples.get(f.week) !== value) return null
      samples.set(f.week, value)
    }
    if (samples.size < 3) { counts.history++; continue }
    const values = [...samples.values()]
    const center = values.reduce((sum, v) => sum + v, 0) / values.length
    const sd = Math.sqrt(values.reduce((sum, v) => sum + (v - center) ** 2, 0) / (values.length - 1))
    if (!Number.isFinite(sd) || sd <= 0) { counts.history++; continue }
    const list = rated.get(p.rosterId) ?? []
    list.push({ id: p.id, positions: [p.position], mean, sd })
    rated.set(p.rosterId, list)
    counts.rated++
  }
  const teams = rosterIds.map(id => {
    const roster = rated.get(id) ?? []
    const missing = optimizeProjectedLineup(roster, slots).unfilledSlots.map(s => s.slot)
    if (missing.length) return { id, missing, distribution: null }
    const { mean, sd } = teamScoreDistribution(roster, slots)
    return { id, missing, distribution: { mean, sd } }
  })
  const ready = !conflicts.length && !counts.identity && !counts.unpriced && !counts.history &&
    teams.every(t => t.distribution)
  return { counts, conflicts, missing: teams.flatMap(t => t.missing),
    teams: ready ? teams.map(t => ({ id: t.id, ...t.distribution! })) : null }
}
