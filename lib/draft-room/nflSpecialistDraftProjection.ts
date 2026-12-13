import type { PrismaClient } from '@prisma/client'
import type { NormalizedDraftEntry } from '@/lib/draft-sports-models/types'
import { computeLeagueProjectedPoints, extractScoringSettings } from '@/lib/projections/leagueScoring'
import { canonicalName, canonicalPosition, canonicalTeam } from './player-canonical-identity'

const defenders = new Set(['DB', 'DL', 'LB', 'CB', 'S', 'DE', 'DT'])
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

type Player = Pick<NormalizedDraftEntry, 'playerId' | 'position' | 'team' | 'name' | 'draftIdProvenance'>

export function specialistPoints(player: Player, payload: unknown, rules: Record<string, unknown>) {
  const row = object(payload)
  const stats = object(row?.stats)
  if (!row || !stats || !canonicalName(player.name) || canonicalName(player.name) !== canonicalName(String(row.name ?? ''))) return null
  const position = canonicalPosition(player.position)
  if (position !== canonicalPosition(String(row.position ?? ''))) return null
  const team = canonicalTeam(player.team)
  if (!team || team !== canonicalTeam(String(row.team ?? ''))) return null

  // Sleeper also includes generic PPR totals, return yards and ADP in this object.
  // Never price a defender using team-defense weights or an offensive player total.
  const idp = defenders.has(position)
  if (!idp && position !== 'FB') return null
  const relevant = (key: string) => idp ? key.startsWith('idp_') : /^(rec$|rec_|rush_|fum$|fum_lost$)/.test(key)
  const line = Object.fromEntries(Object.entries(stats).filter(([key, value]) =>
    relevant(key) && typeof value === 'number' && Number.isFinite(value)))
  const weights = Object.fromEntries(Object.entries(rules).filter(([key]) => relevant(key)))
  const result = computeLeagueProjectedPoints(line, weights)
  return result && Number.isFinite(result.points) ? result.points : null
}

/** One unexpired projection week per board. No provider calls, old-season carry or replacement averages. */
export async function loadSpecialistPoints(db: PrismaClient, players: Player[], season: number, settings: unknown) {
  const scores = new Map<Player, number>()
  const rules = extractScoringSettings(settings)
  if (!rules || !Number.isInteger(season) || season < 2000) return scores
  const candidates = players.filter(player => {
    const pos = canonicalPosition(player.position)
    return (pos === 'FB' || defenders.has(pos)) && /^\d+$/.test(player.playerId ?? '') &&
      player.draftIdProvenance?.namespace === 'sleeper'
  })
  if (!candidates.length) return scores
  const where = { sport: 'NFL', season: String(season), source: 'sleeper', scoringPresetId: 'ppr' }
  // Choose the newest week before checking expiry. Never roll back to a still-valid older slate.
  const latest = await db.fantasyProjection.findFirst({
    where, orderBy: { week: 'desc' }, select: { week: true },
  })
  if (!latest || latest.week < 1 || latest.week > 18) return scores
  const rows = await db.fantasyProjection.findMany({
    where: { ...where, week: latest.week, expiresAt: { gt: new Date() }, playerId: { in: candidates.map(p => p.playerId!) } },
    select: { playerId: true, stats: true },
  })
  const byId = new Map(rows.map(row => [row.playerId, row.stats]))
  for (const player of candidates) {
    const points = specialistPoints(player, byId.get(player.playerId!), rules)
    if (points != null) scores.set(player, points)
  }
  return scores
}
