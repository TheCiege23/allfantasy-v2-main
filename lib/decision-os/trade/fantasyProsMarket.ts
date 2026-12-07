import 'server-only'

import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'

const ranksSports = new Set(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF'])
const baseUrl = 'https://api.fantasypros.com/public/v2/json'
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

type Result = { status: 'available'; rows: FantasyProsRank[] } |
  { status: 'not_configured' | 'unsupported' | 'unavailable'; rows?: never }

/** This path serves a commercial app. A personal/free public API key is insufficient. */
export async function loadFantasyProsRankings(sport: string, season: number, fetcher: typeof fetch = fetch): Promise<Result> {
  if (!ranksSports.has(sport)) return { status: 'unsupported' }
  const token = process.env.FANTASYPROS_API_KEY?.trim()
  if (!token || process.env.FANTASYPROS_COMMERCIAL_LICENSE !== 'true') return { status: 'not_configured' }
  if (!Number.isInteger(season) || season < 2012 || season > 2100) return { status: 'unavailable' }
  const url = new URL(`${baseUrl}/${sport.toLowerCase()}/${season}/rankings`)
  url.searchParams.set('rankstats', 'true')
  try {
    const result = await fetcher(url, { headers: { Accept: 'application/json', 'x-api-key': token }, redirect: 'error',
      next: { revalidate: 900 }, signal: AbortSignal.timeout(2500) })
    if (!result.ok) return { status: 'unavailable' }
    const rows = parseFantasyProsRankings(await result.json(), sport, season)
    return rows?.length ? { status: 'available', rows } : { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}
