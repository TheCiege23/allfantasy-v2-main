import 'server-only'

/**
 * Position limits against the database: find each player's position, then ask the pure rule in
 * ./positionLimits.ts. A league with no limits costs nothing here — no read happens.
 */
import { leaguePositionLimits, hasPositionLimits, positionLimitBreach, positionLimitGroup, positionLimitMessage, type PositionLimitBreach } from '@/lib/league/positionLimits'
import { reservePlayerIds } from '@/lib/league/rosterLimit'
import { loadDroppedPlayerPositions } from '@/lib/waiver-wire/dropped-player-waivers'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'

/** Every field required: a read that leaves one out would quietly mean "no limits". */
export type PositionLimitLeague = { sport: unknown; platform: string | null; settings: unknown }

/** Positions written on the roster's own lineup rows, for a player our player table does not know. */
function positionsOnRows(playerData: unknown): Map<string, string> {
  const out = new Map<string, string>()
  const sections = playerData && typeof playerData === 'object' ? (playerData as { lineup_sections?: unknown }).lineup_sections : null
  if (!sections || typeof sections !== 'object') return out
  for (const rows of Object.values(sections as Record<string, unknown>)) {
    if (!Array.isArray(rows)) continue
    for (const row of rows as Array<{ id?: unknown; player_id?: unknown; position?: unknown } | string | null>) {
      if (!row || typeof row !== 'object') continue
      const id = String(row.id ?? row.player_id ?? '')
      if (id && typeof row.position === 'string' && !out.has(id)) out.set(id, row.position)
    }
  }
  return out
}

/** `name:Josh Allen:QB:BUF` says its own position. */
function positionInId(id: string): string | null {
  return /^name:[^:]*:([^:]+):/.exec(id)?.[1] ?? null
}

/**
 * Each player's position: our player table first, then the roster row, then the id itself. Players nobody
 * knows are absent, and the rule does not count them.
 */
export async function loadLimitPositions(sport: string, ids: readonly string[], rosters: readonly unknown[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)]
  const out = new Map<string, string>()
  const known = await loadDroppedPlayerPositions(wanted, sport)
  const rows = rosters.map(positionsOnRows)
  for (const id of wanted) {
    for (const position of [known.get(id), ...rows.map((r) => r.get(id)), positionInId(id)]) {
      if (!position || !positionLimitGroup(sport, position)) continue
      out.set(id, position)
      break
    }
  }
  return out
}

/** The players that count: everyone but IR, taxi and devy, as for the roster size. */
export function countedPlayerIds(playerData: unknown): string[] {
  const reserve = reservePlayerIds(playerData)
  return getRosterPlayerIds(playerData).filter((id) => !reserve.has(id))
}

export type PositionLimitMove = { key: string; before: readonly string[]; after: readonly string[] }

/** Each team's breach, by `key`, for teams a set of moves would push over a limit. */
export async function positionLimitBreaches(
  league: PositionLimitLeague | null | undefined,
  moves: readonly PositionLimitMove[],
  rosters: readonly unknown[],
): Promise<Map<string, PositionLimitBreach>> {
  const out = new Map<string, PositionLimitBreach>()
  const limits = leaguePositionLimits(league)
  if (!hasPositionLimits(limits)) return out
  const sport = String(league?.sport ?? 'NFL')
  const positions = await loadLimitPositions(sport, moves.flatMap((m) => [...m.before, ...m.after]), rosters)
  for (const move of moves) {
    const breach = positionLimitBreach({
      sport,
      limits,
      before: move.before.map((id) => positions.get(id)),
      after: move.after.map((id) => positions.get(id)),
    })
    if (breach) out.set(move.key, breach)
  }
  return out
}

/**
 * Why this team may not make this add (with its drop already taken out of `after`), or null.
 *
 * A failed read refuses nothing: a fair move is never lost to this check.
 */
export async function positionLimitRefusal(
  league: PositionLimitLeague | null | undefined,
  before: unknown,
  after: unknown,
): Promise<string | null> {
  try {
    const breaches = await positionLimitBreaches(league, [{ key: 'team', before: countedPlayerIds(before), after: countedPlayerIds(after) }], [before, after])
    const breach = breaches.get('team')
    return breach ? positionLimitMessage(breach) : null
  } catch (error) {
    console.warn('[position-limits] check failed, allowing the move', error instanceof Error ? error.message : error)
    return null
  }
}
