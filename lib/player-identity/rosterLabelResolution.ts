/**
 * Which unresolved NFL roster ids can still be named from what the id or the roster itself says.
 * Pure: the registry read lives in `resolveRosterPlayerIdentities.ts`.
 *
 * Measured on production 2026-12-12 (`scripts/report-player-id-match-rate.ts`), the NFL ids the
 * shared matcher could not tie to a player record were almost all one of three things:
 *
 *  - TEAM DEFENCES. ESPN `-16026`, native `CIN` / `nfl:def:ARI`, Fleaflicker `2345`, pasted Yahoo
 *    `seahawks|DEF|SEA` — every platform spells a defence its own way, and the matcher knew none of
 *    them. 199 ESPN slots, 12 native, most Fleaflicker misses.
 *  - PASTED YAHOO PLAYERS (`yahoo-paste:<name>|<pos>|<team>`). The paste import has resolved these
 *    since 2026-11-26, but a league imported before that still holds them: 0 of 153 matched.
 *  - Players the roster LABELS (`player_metadata`: name, position, club) but no id bridge reaches.
 *
 * 🛑 THE SHARED DEFENCE ID IS THE TEAM CODE, NOT A NEW ONE. Sleeper's id for a defence is its club
 * code, and `SportsPlayer` already holds a row for each (`sleeperId 'MIN'`, "Minnesota Vikings",
 * position DEF). `teamDefenseCrosswalk.ts` already maps ESPN and Fleaflicker defences onto it for the
 * score sync; this is the same answer for every other reader.
 *
 * NEVER A GUESS. A defence must be named by its id or by labels that agree (`teamDefenseSleeperId`);
 * a player needs his name, a recognised current club and a compatible position, and a name that
 * fits two people is refused — the Yahoo paste rule (`yahooSnapshotPlayerIds.ts`), not a new one.
 */
import { nflTeamCodeOf, teamDefenseSleeperId } from '@/lib/core-app/teamDefenseCrosswalk'
import { declaredSleeperId } from '@/lib/core-app/declaredSleeperId'
import { espnDefenseTeamAbbreviation } from '@/lib/league-import/espn/espnTeamDefenseIds'
import { isNativePlatform } from '@/lib/league/isNativeLeague'

/** What a roster says about one of its players, e.g. `Roster.playerData.player_metadata[id]`. */
export type RosterPlayerLabel = { name?: string | null; position?: string | null; team?: string | null }
export type RosterPlayerLabels = Readonly<Record<string, RosterPlayerLabel | null | undefined>>

/** A player to look up by name, club and position. */
export type NflPlayerRef = { id: string; name: string; position: string; team: string }

const DEFENSE_POSITIONS = new Set(['DEF', 'DST', 'D/ST'])
const PASTE_PREFIX = 'yahoo-paste:'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** `yahoo-paste:ja'marr chase|WR|CIN` → its three parts, or null for any other id. */
export function parseYahooPasteId(id: string): { name: string; position: string; team: string } | null {
  if (!id.startsWith(PASTE_PREFIX)) return null
  const parts = id.slice(PASTE_PREFIX.length).split('|')
  if (parts.length !== 3) return null
  const [name, position, team] = parts.map((p) => p.trim())
  return name ? { name, position: position.toUpperCase(), team: team.toUpperCase() } : null
}

/**
 * The team code of a defence, from the id alone or from labels that agree, else null.
 * `platform` is the roster's platform (`espn`, `manual`, `yahoo`, …).
 */
export function teamDefenseId(platform: string | null | undefined, id: string, label?: RosterPlayerLabel | null): string | null {
  const p = text(platform).toLowerCase()
  const raw = id.trim()
  if (!raw) return null

  const prefixed = /^(?:nfl:)?def:([A-Za-z]{2,4})$/i.exec(raw)
  if (prefixed) return nflTeamCodeOf(prefixed[1])

  const paste = parseYahooPasteId(raw)
  if (paste) {
    if (!DEFENSE_POSITIONS.has(paste.position)) return null
    return teamDefenseSleeperId('yahoo', { playerId: raw, position: paste.position, team: paste.team, playerName: paste.name })
  }

  // A native or Sleeper roster names a defence by its club code (`CIN`). Only an exact current code.
  if ((p === 'sleeper' || isNativePlatform(p)) && /^[A-Z]{2,3}$/.test(raw)) {
    return nflTeamCodeOf(raw) === raw ? raw : null
  }

  // ESPN's id IS the team (`-16000 - proTeamId`); labels may only confirm it.
  if (p === 'espn' && espnDefenseTeamAbbreviation(raw)) {
    return teamDefenseSleeperId('espn', { playerId: raw, position: label?.position ?? '', team: label?.team, playerName: label?.name })
  }

  // Anything else (Fleaflicker `2345`) says nothing by itself; only labels that agree can name it.
  if (label && DEFENSE_POSITIONS.has(text(label.position).toUpperCase())) {
    return teamDefenseSleeperId(p, { playerId: raw, position: label.position, team: label.team, playerName: label.name })
  }
  return null
}

/**
 * For NFL ids the matcher did not resolve: the ones that are already a Sleeper id (a declared
 * `sleeper:<id>`, or a defence's team code) and the ones to look up by name.
 */
export function planRosterLabelResolution(
  platform: string | null | undefined,
  ids: readonly string[],
  labels?: RosterPlayerLabels | null,
): { direct: Map<string, string>; refs: NflPlayerRef[] } {
  const direct = new Map<string, string>()
  const refs: NflPlayerRef[] = []
  const p = text(platform).toLowerCase()
  for (const id of ids) {
    const label = labels?.[id] ?? null
    const declared = declaredSleeperId(id)
    if (declared) {
      direct.set(id, declared)
      continue
    }
    const defense = teamDefenseId(p, id, label)
    if (defense) {
      direct.set(id, defense)
      continue
    }
    const paste = parseYahooPasteId(id)
    if (paste) {
      if (!DEFENSE_POSITIONS.has(paste.position)) refs.push({ id, ...paste })
      continue
    }
    /*
     * A label is only a lookup key on a platform whose ids are not already Sleeper's or a native
     * league's (those resolve by id or not at all), and only with all three parts.
     */
    if (!label || p === 'sleeper' || isNativePlatform(p)) continue
    const name = text(label.name)
    const position = text(label.position).toUpperCase()
    const team = text(label.team).toUpperCase()
    if (name && position && team && !DEFENSE_POSITIONS.has(position)) refs.push({ id, name, position, team })
  }
  return { direct, refs }
}
