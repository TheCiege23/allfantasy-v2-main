import 'server-only'

import { prisma } from '@/lib/prisma'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'

const ranksSports = new Set(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF'])
const maxRows = 8000
const distinct = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value)
const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
const field = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : null

export type FantasyProsRank = { name: string; team: string | null; position: string | null; adp: number | null; consensus: number | null }

export function parseFantasyProsRankings(body: unknown, sport: string, season: number): FantasyProsRank[] | null {
  if (!distinct(body) || typeof body.sport !== 'string' || body.sport.toUpperCase() !== sport ||
    Number(body.season) !== season || !Array.isArray(body.players) || body.players.length > maxRows) return null
  return body.players.flatMap((row) => {
    if (!distinct(row)) return []
    const name = field(row.player_name)
    const adp = positive(row.rank_adp)
    const consensus = positive(row.rank_ecr)
    if (!name || (adp == null && consensus == null)) return []
    return [{ name, team: field(row.player_team_id), position: field(row.player_position_id), adp, consensus }]
  })
}

export function matchFantasyProsRank(rows: FantasyProsRank[], player: { name: string; team?: string | null; position?: string | null }) {
  const key = normalizeMatchName(player.name)
  if (!key) return null
  const normalize = (value: string | null | undefined) => value?.trim().toUpperCase()
  const candidates = rows.filter((row) => normalizeMatchName(row.name) === key &&
    (!player.team || !row.team || normalize(player.team) === normalize(row.team)) &&
    (!player.position || !row.position || row.position.split(/[/,]/).some((pos) =>
      player.position!.split(/[/,]/).some((known) => normalize(pos) === normalize(known)))))
  return candidates.length === 1 ? candidates[0]! : null
}

export type FantasyProsResult = { status: 'available'; rows: FantasyProsRank[] } |
  { status: 'not_configured' | 'unsupported' | 'unavailable'; rows?: never }


export function fantasyProsFeedRejection(sport: string, season: number) {
  if (!ranksSports.has(sport)) return 'unsupported' as const
  if (!process.env.FANTASYPROS_API_KEY?.trim() || process.env.FANTASYPROS_COMMERCIAL_LICENSE !== 'true') return 'not_configured' as const
  if (!Number.isInteger(season) || season < 2012 || season > 2100) return 'unavailable' as const
  return null
}

export function fantasyProsRankingsCacheKey(sport: string, season: number) {
  return 'fantasypros:rankings:v1:' + sport + ':' + season
}

export async function loadFantasyProsRankings(sport: string, season: number): Promise<FantasyProsResult> {
  const rejection = fantasyProsFeedRejection(sport, season)
  if (rejection) return { status: rejection }
  try {
    const stored = await prisma.sportsDataCache.findUnique({
      where: { cacheKey: fantasyProsRankingsCacheKey(sport, season) }, select: { data: true, expiresAt: true },
    })
    if (stored && stored.expiresAt > new Date() && Array.isArray(stored.data) && stored.data.length) {
      return { status: 'available', rows: stored.data as FantasyProsRank[] }
    }
  } catch {}
  return { status: 'unavailable' }
}
