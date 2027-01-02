import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'

/** One of a sport's best players by season projection, and the id that finds his catalog row. */
export type KnownPlayer = {
  sport: string
  name: string
  /** His place in his own sport, best first, from 0. */
  rank: number
  /** His id in `source`'s rows. Both null for the NFL, whose players are found by Sleeper id. */
  externalId: string | null
  source: string | null
  sleeperId: string | null
}

/**
 * One list across sports needs one scale. Ranks compare as they are between the pro leagues. College players and
 * soccer count as twenty times further down, so a good college player named James never sits above LeBron James.
 */
const FURTHER_DOWN: Record<string, number> = { NCAAF: 20, NCAAB: 20, SOCCER: 20 }
const place = (p: KnownPlayer) => (p.rank + 1) * (FURTHER_DOWN[p.sport] ?? 1)

/** Does a word of this name start with what was typed? "lebron j", "curry" and "jokic" (for Jokić) all do. */
export function nameStartsAtWord(name: string, term: string): boolean {
  const q = normalizeMatchName(term)
  return q.length >= 2 && ` ${normalizeMatchName(name)}`.includes(` ${q}`)
}

/** The catalog rows of these players: an exact id read, so nothing depends on where a name falls in the alphabet. */
export function knownPlayersWhere(players: readonly KnownPlayer[]): { OR: Array<Record<string, unknown>> } {
  const groups = new Map<string, KnownPlayer[]>()
  for (const p of players) groups.set(p.sport, [...(groups.get(p.sport) ?? []), p])
  return {
    OR: [...groups].map(([sport, of]) =>
      sport === 'NFL'
        ? { sport, sleeperId: { in: of.map((p) => p.sleeperId) } }
        : { sport, source: of[0]!.source, externalId: { in: of.map((p) => p.externalId) } },
    ),
  }
}

/** His place in `players`, or -1 for a row that is none of them. */
export function knownPlaceOf(
  players: readonly KnownPlayer[],
  row: { sport: string; source?: string | null; externalId?: string | null; sleeperId?: string | null },
): number {
  return players.findIndex(
    (p) => p.sport === row.sport && (p.sport === 'NFL' ? p.sleeperId === row.sleeperId : p.source === row.source && p.externalId === row.externalId),
  )
}

/** Best first, at most `limit`. Pure. */
export function matchKnownPlayers(players: readonly KnownPlayer[], term: string, limit: number): KnownPlayer[] {
  return players
    .filter((p) => nameStartsAtWord(p.name, term))
    .sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name))
    .slice(0, limit)
}
