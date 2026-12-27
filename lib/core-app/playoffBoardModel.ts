/**
 * The playoff picture a league is drawn from: the championship bracket, the consolation bracket, and
 * where YOU are in them.
 *
 * PURE. Every source (Sleeper's stored bracket, the week's pairings on other platforms, AllFantasy's own
 * bracket, or today's standings before the playoffs start) becomes the same `BoardGameInput` list, and
 * one assembler turns it into columns. So an imported league's preview, its league page and a league
 * hosted here draw the same picture. The reads are in `playoffBoard.ts`.
 *
 * ── 🛑 THE LAST ROUND IS NOT ONE GAME ──────────────────────────────────────────────
 *
 * A bracket's last round holds the title game AND the third- and fifth-place games. Only the games that
 * lead to the title are drawn as the bracket; the others are listed under it by the place they decide.
 * See `lib/league-import/sleeper/bracketPlacements.ts` for what reading them all as "the final" cost.
 */

export type BoardTeam = {
  id: string
  name: string
  avatarUrl: string | null
  record: string | null
  seed: number | null
  isYou: boolean
}

export type WeekState = 'final' | 'live' | 'upcoming'

/** One game before it is laid out. `from` says which earlier game fills an empty side. */
export type BoardGameInput = {
  key: string
  round: number
  weeks: number[]
  a: string | null
  b: string | null
  winner?: string | null
  /** The place this game's winner takes: 1 is the title. Null for an ordinary round. */
  place?: number | null
  /** A game between teams already out of the title race, when the source does not say for which place. */
  offPath?: boolean
  fromA?: { kind: 'winner' | 'loser'; game: string } | null
  fromB?: { kind: 'winner' | 'loser'; game: string } | null
  /** Scores the source already holds; otherwise they are summed from the weekly results. */
  scoreA?: number | null
  scoreB?: number | null
}

export type BoardSlot = {
  team: BoardTeam | null
  score: number | null
  /** The game this side is waiting on, when nobody fills it yet. */
  from: { kind: 'winner' | 'loser'; game: string } | null
}

export type BoardGame = {
  key: string
  round: number
  weeks: number[]
  a: BoardSlot
  b: BoardSlot
  winnerId: string | null
  place: number | null
  state: WeekState
  isYours: boolean
  /** The earlier games that feed this one, kept after its sides are filled so the lines can still be drawn. */
  sources: string[]
}

export type RoundName = 'first' | 'quarter' | 'semi' | 'final'

export type BoardRound = { round: number; name: RoundName; weeks: number[]; games: BoardGame[]; byes: BoardTeam[] }

export type Bracket = {
  rounds: BoardRound[]
  /** Third place, fifth place and so on, best place first. */
  placements: BoardGame[]
  winner: BoardTeam | null
}

export type YourPath = {
  in: 'championship' | 'consolation' | 'none'
  /**
   * `playing`: a game this round. `waiting`: through, or on a bye, with the next opponent to come.
   * `placement`: out of the title race, playing for a place. `out`: no games left. `won`: won the bracket.
   */
  status: 'playing' | 'waiting' | 'placement' | 'out' | 'won'
  seed: number | null
  next: BoardGame | null
  /** Wins from the bracket's title, counting the next game. Null when the title is out of reach. */
  winsToTitle: number | null
  /** The game you lost, when you are out of the race. */
  lostTo: { name: string; week: number; you: number | null; them: number | null } | null
  /** Who you could meet after the next game: the two sides still to play for it. */
  afterNext: { weeks: number[]; name: RoundName; opponents: BoardTeam[] } | null
}

export type PlayoffBoard = {
  season: number
  currentWeek: number | null
  startWeek: number
  endWeek: number
  teamCount: number
  /** `projected`: the playoffs have not started; these are today's standings. */
  state: 'projected' | 'live' | 'complete'
  /** The platform published this bracket. False when it was worked out from pairings or standings. */
  published: boolean
  championship: Bracket
  consolation: Bracket | null
  you: YourPath | null
}

/* ── One bracket ──────────────────────────────────────────────────────── */

function roundNameFor(index: number, count: number): RoundName {
  const left = count - 1 - index
  return left === 0 ? 'final' : left === 1 ? 'semi' : left === 2 ? 'quarter' : 'first'
}

export function assembleBracket(args: {
  games: readonly BoardGameInput[]
  teams: ReadonlyMap<string, BoardTeam>
  weekState: (week: number) => WeekState
  /** A team's points over the round's weeks, or null when none are stored. */
  scoreOf: (teamId: string, weeks: readonly number[]) => number | null
  /**
   * Whether a finished game with no stored winner may move its winner on. Off for a lower bracket whose
   * losers might be the ones who advance (a toilet bowl): the score is still shown, the next slot waits.
   */
  advanceFromScores: boolean
  /** Games known to lead to the title when the platform left the links between rounds out. */
  titleGames?: ReadonlySet<string>
  /** Who a team plays in those weeks. Fills a side the platform has not named and gives no link for. */
  opponentOf?: (teamId: string, weeks: readonly number[]) => string | null
}): Bracket | null {
  const inputs = [...args.games].sort((x, y) => x.round - y.round || x.key.localeCompare(y.key, 'en', { numeric: true }))
  if (inputs.length === 0) return null
  const decided = new Map<string, { winner: string | null; loser: string | null }>()
  const built = new Map<string, BoardGame>()
  /** Each team's last decided game: how a side with no link got here. */
  const lastGame = new Map<string, { key: string; won: boolean }>()
  const lostEarlier = new Set<string>()
  const cameFrom = new Map<string, Array<{ key: string; won: boolean }>>()

  for (const g of inputs) {
    const fill = (id: string | null, from: BoardGameInput['fromA']) =>
      id ?? (from ? (from.kind === 'winner' ? decided.get(from.game)?.winner : decided.get(from.game)?.loser) ?? null : null)
    let a = fill(g.a, g.fromA)
    let b = fill(g.b, g.fromB)
    if (args.opponentOf && !g.fromA && !g.fromB) {
      // Neither side named: a title game is between two teams still unbeaten who meet that week.
      if (!a && !b && args.titleGames?.has(g.key)) {
        const taken = new Set([...built.values()].filter((o) => o.round === g.round).flatMap((o) => [o.a.team?.id, o.b.team?.id]))
        a = [...lastGame.keys()].find((id) => {
          const other = args.opponentOf!(id, g.weeks)
          return other != null && !taken.has(id) && !lostEarlier.has(id) && !lostEarlier.has(other)
        }) ?? null
      }
      if (a && !b) b = args.opponentOf(a, g.weeks)
      else if (b && !a) a = args.opponentOf(b, g.weeks)
    }
    cameFrom.set(g.key, ([[a, g.fromA], [b, g.fromB]] as const).flatMap(([id, from]) => {
      if (from) return [{ key: from.game, won: from.kind === 'winner' }]
      const last = args.titleGames && id ? lastGame.get(id) : null
      return last ? [last] : []
    }))
    const states = g.weeks.map(args.weekState)
    const state: WeekState = states.length && states.every((s) => s === 'final') ? 'final' : states.some((s) => s !== 'upcoming') ? 'live' : 'upcoming'
    // Before kickoff a stored 0 is a scheduled game, not a score.
    const score = (id: string | null, own: number | null | undefined) =>
      id == null || state === 'upcoming' ? null : own ?? args.scoreOf(id, g.weeks)
    const sa = score(a, g.scoreA)
    const sb = score(b, g.scoreB)
    const stored = g.winner && (g.winner === a || g.winner === b) ? g.winner : null
    let winner = stored
    if (!winner && state === 'final' && a && b && sa != null && sb != null && (sa > 0 || sb > 0)) {
      const seedA = args.teams.get(a)?.seed
      const seedB = args.teams.get(b)?.seed
      // A level playoff game goes to the better seed on every platform that has not said otherwise. With no
      // seeds to compare, nobody is named: the platform's own winner arrives with its next bracket.
      winner = sa > sb ? a : sb > sa ? b : seedA != null && seedB != null ? (seedA < seedB ? a : b) : null
    }
    const loser = winner ? (winner === a ? b : a) : null
    if (stored || args.advanceFromScores) {
      decided.set(g.key, { winner, loser })
      if (winner) lastGame.set(winner, { key: g.key, won: true })
      if (loser) {
        lastGame.set(loser, { key: g.key, won: false })
        lostEarlier.add(loser)
      }
    }
    const slot = (id: string | null, points: number | null, from: BoardGameInput['fromA']): BoardSlot => ({
      team: id ? args.teams.get(id) ?? { id, name: id, avatarUrl: null, record: null, seed: null, isYou: false } : null,
      score: points,
      from: id ? null : from ?? null,
    })
    const slotA = slot(a, sa, g.fromA)
    const slotB = slot(b, sb, g.fromB)
    built.set(g.key, {
      key: g.key,
      round: g.round,
      weeks: g.weeks,
      a: slotA,
      b: slotB,
      winnerId: winner,
      place: g.place ?? null,
      state: winner && state !== 'final' ? 'final' : state,
      isYours: Boolean(slotA.team?.isYou || slotB.team?.isYou),
      sources: cameFrom.get(g.key)!.map((from) => from.key),
    })
  }

  /* Walk back from the title game, winners only, in drawing order: each side's feeder above the next. */
  const byKey = new Map(inputs.map((g) => [g.key, g]))
  const titles = inputs.filter((g) => g.place === 1)
  const main: string[] = []
  const visit = (key: string) => {
    if (main.includes(key)) return
    const g = byKey.get(key)
    if (!g || g.offPath || (g.place != null && g.place !== 1)) return
    for (const from of cameFrom.get(key)!) if (from.won) visit(from.key)
    main.push(key)
  }
  if (titles.length === 1) {
    visit(titles[0]!.key)
    // Played for the title, with the seat it fills still empty.
    for (const g of inputs) if (args.titleGames?.has(g.key)) visit(g.key)
  }
  // No single title game on file: every ordinary game is drawn by round rather than a final being guessed.
  const path = main.length > 0 ? main : inputs.filter((g) => !g.offPath && (g.place == null || g.place === 1)).map((g) => g.key)
  const onPath = new Set(path)

  const roundNumbers = [...new Set(path.map((k) => built.get(k)!.round))].sort((x, y) => x - y)
  const rounds: BoardRound[] = roundNumbers.map((round, i) => {
    const games = path.map((k) => built.get(k)!).filter((g) => g.round === round)
    return { round, name: roundNameFor(i, roundNumbers.length), weeks: games[0]?.weeks ?? [], games, byes: [] }
  })
  // A team placed straight into a later round sat out the rounds before it.
  if (rounds.length > 1) {
    const first = rounds[0]!
    const playing = new Set(first.games.flatMap((g) => [g.a.team?.id, g.b.team?.id]))
    const second = path.map((k) => byKey.get(k)!).filter((g) => g.round === rounds[1]!.round)
    for (const g of second) {
      for (const [id, from] of [[g.a, g.fromA], [g.b, g.fromB]] as const) {
        const team = id ? args.teams.get(id) : null
        if (team && !from && !playing.has(team.id)) first.byes.push(team)
      }
    }
    first.byes.sort((x, y) => (x.seed ?? 99) - (y.seed ?? 99))
  }

  const title = titles.length === 1 ? built.get(titles[0]!.key) ?? null : null
  return {
    rounds,
    placements: inputs
      .filter((g) => !onPath.has(g.key))
      .map((g) => built.get(g.key)!)
      .sort((x, y) => (x.place ?? 99) - (y.place ?? 99) || x.round - y.round),
    winner: title?.winnerId ? args.teams.get(title.winnerId) ?? null : null,
  }
}

/* ── Where you are ────────────────────────────────────────────────────── */

function gamesOf(b: Bracket): BoardGame[] {
  return [...b.rounds.flatMap((r) => r.games), ...b.placements]
}

const has = (g: BoardGame, id: string) => g.a.team?.id === id || g.b.team?.id === id

/** The other side of your game, or null while it is undecided. */
export function opponentIn(g: BoardGame): BoardSlot | null {
  if (g.a.team?.isYou) return g.b
  if (g.b.team?.isYou) return g.a
  return null
}

export function yourPathIn(args: { championship: Bracket; consolation: Bracket | null; you: BoardTeam | null }): YourPath | null {
  const { you } = args
  if (!you) return null
  const inside = (b: Bracket | null) => b != null && (gamesOf(b).some((g) => has(g, you.id)) || b.rounds.some((r) => r.byes.some((t) => t.id === you.id)))
  const which = inside(args.championship) ? ('championship' as const) : inside(args.consolation) ? ('consolation' as const) : null
  if (!which) return { in: 'none', status: 'out', seed: you.seed, next: null, winsToTitle: null, lostTo: null, afterNext: null }
  const bracket = which === 'championship' ? args.championship : args.consolation!
  const mainGames = bracket.rounds.flatMap((r) => r.games)
  const lost = mainGames.find((g) => has(g, you.id) && g.winnerId && g.winnerId !== you.id) ?? null
  const ahead = gamesOf(bracket)
    .filter((g) => has(g, you.id) && !g.winnerId)
    .sort((x, y) => x.round - y.round)
  const next = ahead[0] ?? null
  const lostSlot = lost ? opponentIn(lost) : null
  const mine = lost ? (lost.a.team?.isYou ? lost.a : lost.b) : null
  const lostTo = lost && lostSlot?.team
    ? { name: lostSlot.team.name, week: lost.weeks[lost.weeks.length - 1] ?? 0, you: mine?.score ?? null, them: lostSlot.score }
    : null
  if (bracket.winner?.id === you.id) return { in: which, status: 'won', seed: you.seed, next: null, winsToTitle: 0, lostTo: null, afterNext: null }
  if (!next) {
    // Through to a round the platform has not filled in yet: still in it, with the opponent to come.
    const wonAt = Math.max(-1, ...bracket.rounds.map((r, i) => (r.games.some((g) => g.winnerId === you.id) ? i : -1)))
    if (!lost && !bracket.winner && wonAt >= 0 && wonAt < bracket.rounds.length - 1) {
      return { in: which, status: 'waiting', seed: you.seed, next: null, winsToTitle: bracket.rounds.length - 1 - wonAt, lostTo: null, afterNext: null }
    }
    return { in: which, status: 'out', seed: you.seed, next: null, winsToTitle: null, lostTo, afterNext: null }
  }
  if (lost || !mainGames.includes(next)) return { in: which, status: 'placement', seed: you.seed, next, winsToTitle: null, lostTo, afterNext: null }

  const at = bracket.rounds.findIndex((r) => r.games.includes(next))
  const after = bracket.rounds[at + 1]?.games.find((g) => g.a.from?.game === next.key || g.b.from?.game === next.key) ?? null
  let afterNext: YourPath['afterNext'] = null
  if (after) {
    const other = after.a.from?.game === next.key ? after.b : after.a
    const feeder = other.from ? mainGames.find((g) => g.key === other.from!.game) : null
    const opponents = other.team ? [other.team] : feeder ? [feeder.a.team, feeder.b.team].filter((t): t is BoardTeam => t != null) : []
    afterNext = { weeks: after.weeks, name: bracket.rounds[at + 1]!.name, opponents }
  }
  return {
    in: which,
    status: opponentIn(next)?.team ? 'playing' : 'waiting',
    seed: you.seed,
    next,
    winsToTitle: bracket.rounds.length - at,
    lostTo: null,
    afterNext,
  }
}

/** Where a team can still finish, counting from 1. `final`: nothing left to play can move it. */
export type FinalPlace = { best: number; worst: number; final: boolean }

/**
 * The place a team that made the playoffs is playing for once the title is out of reach: "3rd or 4th" while
 * its placement game is ahead, one number once it is settled. Null while it can still win the title, or
 * when it is not in this bracket.
 *
 * ⚠ CHAMPIONSHIP BRACKET ONLY. A lower bracket may be a toilet bowl, where winning means finishing LAST, and
 * nothing on file says which one a league plays, so no place is ever read from it.
 *
 * With no placement game on file, a team is somewhere among those knocked out in its round: the two
 * semifinal losers share 3rd and 4th, and a round before that shares the places below, down to the field.
 */
export function finalPlaceIn(bracket: Bracket, teamId: string, fieldSize: number): FinalPlace | null {
  const settled = (place: number): FinalPlace => ({ best: place, worst: place, final: true })
  if (bracket.winner?.id === teamId) return settled(1)
  const main = bracket.rounds.flatMap((r) => r.games)
  const lostAt = bracket.rounds.findIndex((r) => r.games.some((g) => has(g, teamId) && g.winnerId != null && g.winnerId !== teamId))
  if (lostAt < 0) return null
  const lastRound = bracket.rounds.length - 1
  // Several games in the last round: the title game was never named, so losing one of them says nothing.
  if (lostAt === lastRound) return bracket.rounds[lastRound]!.games.length === 1 ? settled(2) : null

  const mine = bracket.placements.filter((g) => has(g, teamId))
  const decided = mine.find((g) => g.place != null && g.winnerId != null)
  if (decided) return settled(decided.winnerId === teamId ? decided.place! : decided.place! + 1)
  // The placement games still open to this team: its next one, and whatever that one feeds.
  const open = mine.filter((g) => g.winnerId == null)
  const reach = new Set(open.length ? open : [])
  for (let grew = reach.size > 0; grew; ) {
    grew = false
    for (const g of bracket.placements) {
      if (!reach.has(g) && [...reach].some((from) => g.sources.includes(from.key))) {
        reach.add(g)
        grew = true
      }
    }
  }
  const places = [...reach].flatMap((g) => (g.place != null ? [g.place, g.place + 1] : []))
  if (places.length) return { best: Math.min(...places), worst: Math.max(...places), final: false }

  const best = 2 ** (lastRound - lostAt) + 1
  const worst = Math.max(best, Math.min(2 ** (lastRound - lostAt + 1), fieldSize))
  return { best, worst, final: open.length === 0 && (best === worst || main.every((g) => g.winnerId != null)) }
}

/** Every team that has not lost on the way to the title: the ones who can still win it. */
export function aliveForTitle(bracket: Bracket): string[] {
  if (bracket.winner) return [bracket.winner.id]
  const out = new Set<string>()
  const seen = new Set<string>()
  for (const round of bracket.rounds) {
    for (const team of round.byes) seen.add(team.id)
    for (const g of round.games) {
      for (const side of [g.a, g.b]) {
        if (!side.team) continue
        seen.add(side.team.id)
        if (g.winnerId && g.winnerId !== side.team.id) out.add(side.team.id)
      }
    }
  }
  return [...seen].filter((id) => !out.has(id))
}

/* ── Where the games come from ────────────────────────────────────────── */

/** The weeks round `round` (1-based) is played in. */
export function roundWeeks(startWeek: number, round: number, roundLengths: readonly number[]): number[] {
  let at = startWeek
  for (let r = 1; r < round; r += 1) at += roundLengths[r - 1] ?? roundLengths[roundLengths.length - 1] ?? 1
  const length = roundLengths[round - 1] ?? roundLengths[roundLengths.length - 1] ?? 1
  return Array.from({ length }, (_, i) => at + i)
}

/** Seeds in bracket order for a field of `size` (a power of two): 1–8, 4–5, 3–6, 2–7. */
function seedOrder(size: number): number[] {
  let order = [1]
  while (order.length < size) {
    const n = order.length * 2
    order = order.flatMap((s, i) => (i % 2 === 0 ? [s, n + 1 - s] : [n + 1 - s, s]))
  }
  return order
}

/**
 * The bracket the league would play if the season ended today: best seed against worst, with the top
 * seeds sitting out round one when the field is not a power of two. `seeds` is the field, best first.
 */
export function projectedGames(seeds: readonly string[], startWeek: number, roundLengths: readonly number[], prefix = ''): BoardGameInput[] {
  if (seeds.length < 2) return []
  let size = 2
  while (size < seeds.length) size *= 2
  type Entry = { id: string | null; from: BoardGameInput['fromA'] }
  let entries: Entry[] = seedOrder(size).map((s) => ({ id: seeds[s - 1] ?? null, from: null }))
  const games: BoardGameInput[] = []
  const rounds = Math.log2(size)
  let no = 1
  for (let round = 1; round <= rounds; round += 1) {
    const next: Entry[] = []
    for (let i = 0; i < entries.length; i += 2) {
      let x = entries[i]!
      let y = entries[i + 1]!
      // The better seed on top of its own game, wherever the game sits in the bracket.
      if (x.id != null && y.id != null && seeds.indexOf(y.id) < seeds.indexOf(x.id)) [x, y] = [y, x]
      if (round === 1 && (x.id == null || y.id == null)) {
        next.push(x.id == null ? y : x)
        continue
      }
      const key = `${prefix}${no}`
      no += 1
      games.push({
        key, round, weeks: roundWeeks(startWeek, round, roundLengths),
        a: x.id, b: y.id, fromA: x.from, fromB: y.from, place: round === rounds ? 1 : null,
      })
      next.push({ id: null, from: { kind: 'winner', game: key } })
    }
    entries = next
  }
  return games
}

/**
 * The bracket read from who actually played whom, for a platform that publishes pairings but no bracket.
 *
 * A pair of teams who have not lost a playoff game is a championship game; a pair from the field where
 * one already has is a placement game; everyone else's games are the lower bracket. Later rounds the
 * platform has not paired yet are left as open slots, never guessed from a template.
 *
 * Null when round one pairs a team from the field with one outside it, or leaves the wrong number of teams
 * resting: the field was worked out from the standings, and that pairing proves it wrong.
 */
export function gamesFromPairings(args: {
  field: readonly string[]
  startWeek: number
  roundLengths: readonly number[]
  /** Pairings by week, as stored. */
  pairs: ReadonlyMap<number, ReadonlyArray<readonly [string, string]>>
  weekState: (week: number) => WeekState
  scoreOf: (teamId: string, weeks: readonly number[]) => number | null
}): { championship: BoardGameInput[]; lower: BoardGameInput[] } | null {
  if (!(args.pairs.get(args.startWeek)?.length)) return null
  const field = new Set(args.field)
  const opening = args.pairs.get(args.startWeek)!
  if (opening.some(([a, b]) => field.has(a) !== field.has(b))) return null
  const playing = opening.filter(([a, b]) => field.has(a) && field.has(b)).length * 2
  if (args.field.length - playing !== 2 ** Math.ceil(Math.log2(args.field.length)) - args.field.length) return null
  let alive = new Map<string, BoardGameInput['fromA']>(args.field.map((id) => [id, null]))
  const championship: BoardGameInput[] = []
  const lower: BoardGameInput[] = []
  const rounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, args.field.length))))
  let no = 1
  for (let round = 1; round <= rounds; round += 1) {
    const weeks = roundWeeks(args.startWeek, round, args.roundLengths)
    const pairs = args.pairs.get(weeks[0]!) ?? []
    const main = pairs.filter(([x, y]) => alive.has(x) && alive.has(y))
    const next = new Map<string, BoardGameInput['fromA']>()
    const paired = new Set<string>()
    const unresolved: string[] = []
    for (const [a, b] of main) {
      const key = String(no)
      no += 1
      paired.add(a)
      paired.add(b)
      championship.push({ key, round, weeks, a, b, fromA: alive.get(a) ?? null, fromB: alive.get(b) ?? null, place: round === rounds && main.length === 1 ? 1 : null })
      const sa = args.scoreOf(a, weeks)
      const sb = args.scoreOf(b, weeks)
      const done = weeks.every((w) => args.weekState(w) === 'final') && sa != null && sb != null && (sa > 0 || sb > 0)
      // Level: the better seed moves on, the same rule `assembleBracket` draws. Left open, the next round's
      // real pairing would hold a team this loop thinks is out, and the final would be filed as a placement game.
      const better = args.field.indexOf(a) < args.field.indexOf(b) ? a : b
      if (done) next.set(sa! > sb! ? a : sb! > sa! ? b : better, { kind: 'winner', game: key })
      else unresolved.push(key)
    }
    for (const [a, b] of pairs) {
      if (paired.has(a) || paired.has(b)) continue
      const game = { key: `L${no}`, round, weeks, a, b }
      no += 1
      if (field.has(a) && field.has(b)) championship.push({ ...game, offPath: true })
      else lower.push(game)
    }
    if (main.length === 0) {
      // Not paired yet: hold the open games this round needs, waiting on the round before.
      const waiting = [...alive].map(([id, from]) => ({ id: id.startsWith('?') ? null : id, from }))
      for (let i = 0; i + 1 < waiting.length; i += 2) {
        const key = String(no)
        no += 1
        championship.push({ key, round, weeks, a: waiting[i]!.id, b: waiting[i + 1]!.id, fromA: waiting[i]!.from, fromB: waiting[i + 1]!.from, place: round === rounds ? 1 : null })
        next.set(`?${key}`, { kind: 'winner', game: key })
      }
    } else {
      for (const [id, from] of alive) if (!paired.has(id)) next.set(id, from)
      for (const key of unresolved) next.set(`?${key}`, { kind: 'winner', game: key })
    }
    alive = next
  }
  return { championship, lower }
}
