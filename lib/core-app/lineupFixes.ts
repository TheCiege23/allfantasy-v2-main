import type { CoverOptions } from './lineupCover'

/**
 * The spots in one lineup that score nothing as it stands, and the bench player who should take each:
 * what the /core home says about a league that has something to fix.
 *
 * Pure. `dash34.ts` holds the rosters, the injury feed, the fixtures and the projections, and hands in
 * who can legally fill a spot (`lineupCover.ts`).
 */

export type FixPlayer = {
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
}

type SlotMove = { name: string; toSlot: string; fromSlot: string }

/**
 * My Team's own answer for one spot. `start` is null when it names nobody; `could` is true when somebody on the bench
 * fits all the same, so the home never says that nobody does.
 */
export type SpotAnswer = {
  start: { id: string; points: number | null } | null
  moves: Array<SlotMove & { id: string | null }>
  could?: boolean
}

export type LineupFix = {
  kind: 'out' | 'empty'
  /** The league's own name for the spot ("RB", "SUPER_FLEX"), or null when its template is not on file. */
  slot: string | null
  /** Who to sit. Null for an empty spot. */
  sit: (FixPlayer & { status: string }) | null
  /** Who to start instead. Null when nobody on the bench can, or we cannot say who. */
  start: (FixPlayer & { points: number | null }) | null
  /** A starter who has to move first, so that `start` has a spot to go to. */
  slide: SlotMove | null
  /** The other starters who have to move, when one is not enough. */
  then?: SlotMove[]
  /** The bench was read and nobody on it can take the spot: the answer is a free agent. */
  benchEmpty: boolean
  /** The last moment to make the change: the earliest kickoff among everyone who has to move. ISO, football only. */
  lockAt: string | null
  /** When `sit`'s own game starts. From then on this spot is settled, whoever was going to take it. */
  sitAt?: string | null
}

export type OpenSpot = {
  index: number
  slot: string | null
  out: { id: string; status: string } | null
}

type Known = FixPlayer & { kickoff: Date | null }

/** The first bench player not already used for another spot. A projection of zero means he is not expected to play. */
function pick(cover: CoverOptions, used: ReadonlySet<string>): SpotAnswer {
  const direct = cover.direct.find((d) => d.id && !used.has(d.id) && d.points !== 0)
  if (direct?.id) return { start: { id: direct.id, points: direct.points ?? null }, moves: [] }
  const chain = cover.chain
  if (chain?.fill && chain.fillId && !used.has(chain.fillId) && chain.fillPoints !== 0) {
    return {
      start: { id: chain.fillId, points: chain.fillPoints ?? null },
      moves: [{ id: chain.moveId ?? null, name: chain.move, toSlot: chain.toSlot, fromSlot: chain.fromSlot }],
    }
  }
  return { start: null, moves: [] }
}

const face = ({ name, position, team, imageUrl }: Known): FixPlayer => ({ name, position, team, imageUrl })

export function buildLineupFixes(args: {
  spots: readonly OpenSpot[]
  /** False for a sport whose games and projections this read does not hold: the spot is named, the swap is not. */
  canName: boolean
  /** My Team's answer for this spot. Null when it has none, and then `coverOf` is asked. */
  answerOf?: (spot: OpenSpot) => SpotAnswer | null
  coverOf: (spot: OpenSpot, used: ReadonlySet<string>) => CoverOptions
  player: (id: string) => Known | null
}): LineupFix[] {
  const used = new Set<string>()
  const fixes = args.spots.map((spot): LineupFix => {
    const out = spot.out ? args.player(spot.out.id) : null
    const answer = args.canName ? args.answerOf?.(spot) ?? pick(args.coverOf(spot, used), used) : null
    const choice = answer?.start ?? null
    const start = choice ? args.player(choice.id) : null
    if (choice && start) used.add(choice.id)
    // The starters who change spots have to move before their own games too.
    const moves = start ? answer!.moves : []
    const movers = moves.map((move) => (move.id ? args.player(move.id) : null))
    const [slide, ...then] = moves.map(({ name, toSlot, fromSlot }) => ({ name, toSlot, fromSlot }))
    const kickoffs = [out, start, ...movers].flatMap((p) => (p?.kickoff ? [p.kickoff.getTime()] : []))
    return {
      kind: spot.out ? 'out' : 'empty',
      slot: spot.slot,
      sit: spot.out && out ? { ...face(out), status: spot.out.status } : null,
      start: choice && start ? { ...face(start), points: choice.points } : null,
      slide: slide ?? null,
      ...(then.length ? { then } : {}),
      benchEmpty: args.canName && !choice && !answer?.could,
      lockAt: kickoffs.length ? new Date(Math.min(...kickoffs)).toISOString() : null,
      sitAt: out?.kickoff?.toISOString() ?? null,
    }
  })
  return fixes.sort(compareFixes)
}

/** What locks first; then the swap worth most. A spot with no time on file comes last. */
export function compareFixes(a: LineupFix, b: LineupFix): number {
  const at = (f: LineupFix) => (f.lockAt ? Date.parse(f.lockAt) : Infinity)
  const left = at(a)
  const right = at(b)
  return (left === right ? 0 : left - right) || (b.start?.points ?? -1) - (a.start?.points ?? -1)
}

/* ── The game to watch ──────────────────────────────────────────────────────────────────────── */

export type WatchGame = {
  /** Club codes: "BUF" at "MIA". */
  away: string
  home: string
  startsAt: string
  /** Different players you start who are in it, and in how many of your leagues. */
  players: number
  leagues: number
}

/** The next slate's game with the most of your starters in it. Null when none has two. */
export function pickWatchGame(
  starters: ReadonlyArray<{ leagueId: string; playerId: string; club: string | null }>,
  games: ReadonlyArray<{ away: string | null; home: string | null; startsAt: Date | null }>,
  now: Date,
): WatchGame | null {
  const end = now.getTime() + 6 * 86_400_000
  type Game = { away: string; home: string; at: number }
  const byClub = new Map<string, Game>()
  for (const g of games) {
    const at = g.startsAt?.getTime()
    if (!g.away || !g.home || at == null || at <= now.getTime() || at > end) continue
    for (const club of [g.away, g.home]) {
      const held = byClub.get(club)
      if (!held || at < held.at) byClub.set(club, { away: g.away, home: g.home, at })
    }
  }
  const tally = new Map<string, { game: Game; players: Set<string>; leagues: Set<string> }>()
  for (const s of starters) {
    const game = s.club ? byClub.get(s.club) : undefined
    if (!game) continue
    const key = `${game.away}@${game.home}`
    let row = tally.get(key)
    if (!row) tally.set(key, (row = { game, players: new Set(), leagues: new Set() }))
    row.players.add(s.playerId)
    row.leagues.add(s.leagueId)
  }
  const best = [...tally.values()].sort(
    (a, b) => b.players.size - a.players.size || b.leagues.size - a.leagues.size || a.game.at - b.game.at,
  )[0]
  if (!best || best.players.size < 2) return null
  return {
    away: best.game.away,
    home: best.game.home,
    startsAt: new Date(best.game.at).toISOString(),
    players: best.players.size,
    leagues: best.leagues.size,
  }
}
