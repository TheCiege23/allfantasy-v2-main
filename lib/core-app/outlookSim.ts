/**
 * Season Outlook — the simulation itself, with no I/O.
 *
 * This file is PURE and CLIENT-SAFE on purpose. It used to live inside `seasonOutlook.ts`, which is
 * `server-only`, and that meant a scenario ("what if I lose my RB1 for three weeks?") needed a
 * round trip and a fresh server simulation per click. Moved here, the same model runs in the
 * browser against the same inputs, so the scenario panel and the headline numbers cannot be two
 * different models that happen to agree.
 *
 * ⚠ THE MODEL IS UNCHANGED FROM THE ONE `seasonOutlook.ts` DOCUMENTS. Each team's weekly score is a
 * normal draw from its own fitted mean and spread; the remaining schedule is the real one; seeding is
 * wins, then points for. Two things were added, and both are opt-in so the headline stays what the
 * matchup screens agree with:
 *
 *   1. `byeTeams` — a first-round bye is now played as one. The old bracket paired a six-team field
 *      1v6, 2v5, 3v4, which is not how any platform runs a six-team playoff.
 *   2. `simulateOddsBands` — the uncertainty RANGE. The headline treats each team's fitted average as
 *      known; the range re-draws it from its standard error (σ/√n) in batches and reports the spread.
 *      It is a separate run, so the headline itself does not move.
 *
 * ⚠ SEEDED, NOT Math.random(). The same inputs give the same numbers, on the server and in the
 * browser. A percentage that moves when nothing changed reads as instability in the league.
 */

type SimProfile = { mu: number; sigma: number; n: number }

export type SimTeam = {
  rosterId: string
  wins: number
  losses: number
  /** Final tied games, counted as half a win for modeled qualification. */
  ties?: number
  pointsFor: number
  /** Null when the team has too few completed weeks to model. */
  profile: SimProfile | null
}

/**
 * A game already under way: the points each side has on the board, and the share of each side's
 * week still to play (0 = every starter finished, 1 = nobody has played).
 *
 * 🛑 WITHOUT THIS A LIVE GAME WAS A FRESH PRE-GAME DRAW. A week is only "played" once final, so on
 * Monday night a 5.6-point lead with every starter done was simulated as the 29% game it looked like
 * before kickoff (HailShiva, week 4 of 2026): the card read 51.9% while the settled result gave 65.1%.
 */
type SimLiveScore = { a: number; b: number; restA: number; restB: number }

export type SimGame = { week: number; a: string; b: string; live?: SimLiveScore }

export type SimInput = {
  teams: SimTeam[]
  /** Unplayed regular-season games, from the real schedule. */
  remaining: SimGame[]
  playoffTeams: number
  /** Seeds that skip the first playoff round. 0 when the field is a power of two. */
  byeTeams: number
  /**
   * The league also plays the week's median (Sleeper `league_average_match`): every remaining week
   * is a second game, won by the top half of that week's scores. Base `wins`/`losses`/`ties` must
   * already include the median results of the weeks played.
   */
  medianGame?: boolean
}

/**
 * A change to one team's expected weekly score — how a scenario (an injury, a trade, a waiver add, a
 * lineup call) enters the model. Expressed in points per week so every kind of move is comparable.
 */
export type SimAdjustment = {
  rosterId: string
  /** Inclusive. Null or absent means from the first remaining week. */
  fromWeek?: number | null
  /** Inclusive. Null or absent means through the end of the season, playoffs included. */
  toWeek?: number | null
  points: number
}

/** A result fixed in advance. Points are still sampled, so points-for tiebreaks stay realistic. */
export type ForcedResult = { week: number; a: string; b: string; winner: string }

type SimRunView = {
  /** Roster ids that made the field in this run. */
  field: ReadonlySet<string>
  finalWins: (rosterId: string) => number
  /** Final regular-season points for, in this run. Draft-order odds rank non-playoff teams by it. */
  finalPoints: (rosterId: string) => number
  /**
   * Who won one remaining game in this run, by its week and pairing (either order). Null when the game
   * is not on the schedule or was not played out — a game with an unmodelled team is skipped.
   */
  winnerOf: (week: number, a: string, b: string) => string | null
}

type SimOptions = {
  iterations: number
  seed: number
  adjustments?: readonly SimAdjustment[]
  forced?: readonly ForcedResult[]
  /** Replace this team's remaining opponents with a league-average team (the schedule driver). */
  neutralScheduleFor?: string | null
  onRun?: (run: SimRunView) => void
}

export type OddsCounts = { playoff: number; bye: number; title: number }

type TeamFinish = {
  /** Index = final regular-season wins; value = runs that ended there. */
  winsHist: number[]
  /** Of the runs ending on that many wins, how many made the field. */
  inByWins: number[]
  /** Median final points for. */
  pointsP50: number
}

export type SimTally = {
  iterations: number
  counts: Record<string, OddsCounts>
  /** The last team into the field, per run: how many wins it had, and how many points. */
  cut: { winsHist: number[]; pointsP10: number; pointsP50: number; pointsP90: number }
  /**
   * Every team's finish distribution. Kept for all teams, not just the reader's, so one simulation
   * serves every manager in the league — the run does not depend on who is looking at it.
   */
  finishes: Record<string, TeamFinish>
}

// ── Random numbers ─────────────────────────────────────────────────────

/** mulberry32. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A share of the week still to play; anything unreadable is a whole week, never a frozen score. */
function clampShare(v: number | undefined): number {
  return v == null || !Number.isFinite(v) ? 1 : Math.min(1, Math.max(0, v))
}

/** Box–Muller, one value per call. Exported for the scenario explainer's chop simulation. */
export function gaussian(rng: () => number, mu: number, sigma: number): number {
  const u = Math.max(rng(), 1e-12)
  const v = rng()
  return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/** A stable 32-bit seed from a string (the platform league id). */
export function seedFromString(value: string): number {
  let seed = 0
  for (let i = 0; i < value.length; i += 1) seed = (seed * 31 + value.charCodeAt(i)) >>> 0
  return seed || 1
}

/**
 * Standard bracket byes: the gap to the next power of two. A six-team field gives two byes, a
 * seven-team field one, a four- or eight-team field none. Used only when a league declares nothing.
 */
export function standardByes(playoffTeams: number): number {
  if (playoffTeams < 2) return 0
  let size = 1
  while (size < playoffTeams) size *= 2
  return size - playoffTeams
}

function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length
  if (n === 0) return 0
  const pos = (n - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

// ── The season ─────────────────────────────────────────────────────────

type Prepared = {
  ids: string[]
  index: Map<string, number>
  mu: Float64Array
  sigma: Float64Array
  n: Float64Array
  has: Uint8Array
  baseWins: Float64Array
  baseTies: Float64Array
  basePoints: Float64Array
  ga: Int32Array
  gb: Int32Array
  adjA: Float64Array
  adjB: Float64Array
  /** Points already on the board per slot, and the share of the week left to draw (1 = unplayed). */
  liveA: Float64Array
  liveB: Float64Array
  restA: Float64Array
  restB: Float64Array
  forcedWinner: Int32Array
  /** `${week}|${a}|${b}` (both orders) → slot, for the real pairings only. */
  slotOf: Map<string, number>
  playoffAdj: Float64Array
  playoffTeams: number
  byeTeams: number
  maxWins: number
  /** Median game: the slots of each remaining week, in week order. Empty without the median game. */
  medianWeeks: number[][]
}

function prepare(input: SimInput, opts: Pick<SimOptions, 'adjustments' | 'forced' | 'neutralScheduleFor'>): Prepared {
  const teams = input.teams
  const ids = teams.map((t) => t.rosterId)
  const index = new Map(ids.map((id, i) => [id, i]))
  const size = teams.length
  const mu = new Float64Array(size + 1)
  const sigma = new Float64Array(size + 1)
  const n = new Float64Array(size + 1)
  const has = new Uint8Array(size + 1)
  const baseWins = new Float64Array(size)
  const baseTies = new Float64Array(size)
  const basePoints = new Float64Array(size)
  teams.forEach((t, i) => {
    baseWins[i] = t.wins
    baseTies[i] = t.ties ?? 0
    basePoints[i] = t.pointsFor
    if (t.profile) {
      mu[i] = t.profile.mu
      sigma[i] = t.profile.sigma
      n[i] = Math.max(1, t.profile.n)
      has[i] = 1
    }
  })

  /*
   * The league-average opponent lives at index `size` — a phantom used only by the schedule driver.
   * Its mean and spread are the averages of every modelled team, so "a neutral schedule" means
   * "the typical team in THIS league", not a generic number.
   */
  const modelled = teams.filter((t) => t.profile)
  if (modelled.length > 0) {
    mu[size] = modelled.reduce((a, t) => a + t.profile!.mu, 0) / modelled.length
    sigma[size] = modelled.reduce((a, t) => a + t.profile!.sigma, 0) / modelled.length
    n[size] = 1e9
    has[size] = 1
  }

  const neutral = opts.neutralScheduleFor ? index.get(opts.neutralScheduleFor) ?? -1 : -1
  /** Marks a phantom slot in `ga`/`gb`: the league-average team, never tallied. */
  const PHANTOM = -1

  const real = input.remaining.filter((g) => index.has(g.a) && index.has(g.b))

  /*
   * 🛑 THE NEUTRAL SCHEDULE SPLITS A GAME IN TWO; IT DOES NOT JUST SWAP ONE SIDE.
   *
   * The first version replaced only the tracked team's opponent with the phantom. That also took
   * the game away from the REAL opponent — every rival silently lost one game per week of your
   * schedule, their win totals fell, and "your schedule" read as worth twenty points of playoff
   * odds in a league where your opponents averaged 0.6 points above the mean. Measured on the
   * production copy, then fixed: each of your games becomes (you vs average) and (them vs average),
   * so the only thing that changes is who YOU play.
   */
  type Slot = { week: number; a: number; b: number; ida: string | null; idb: string | null; forceable: boolean; liveA?: number; liveB?: number; restA?: number; restB?: number }
  const slots: Slot[] = []
  for (const g of real) {
    const a = index.get(g.a)!
    const b = index.get(g.b)!
    if (neutral >= 0 && (a === neutral || b === neutral)) {
      const other = a === neutral ? b : a
      // Each real side keeps its own board; the league-average phantom always plays a whole week.
      const side = (i: number) => (!g.live ? {} : i === a ? { liveA: g.live.a, restA: g.live.restA } : { liveA: g.live.b, restA: g.live.restB })
      slots.push({ week: g.week, a: neutral, b: PHANTOM, ida: ids[neutral], idb: null, forceable: false, ...side(neutral) })
      slots.push({ week: g.week, a: other, b: PHANTOM, ida: ids[other], idb: null, forceable: false, ...side(other) })
    } else {
      slots.push({ week: g.week, a, b, ida: g.a, idb: g.b, forceable: true, ...(g.live ? { liveA: g.live.a, liveB: g.live.b, restA: g.live.restA, restB: g.live.restB } : {}) })
    }
  }

  const count = slots.length
  const ga = new Int32Array(count)
  const gb = new Int32Array(count)
  const adjA = new Float64Array(count)
  const adjB = new Float64Array(count)
  const liveA = new Float64Array(count)
  const liveB = new Float64Array(count)
  const restA = new Float64Array(count).fill(1)
  const restB = new Float64Array(count).fill(1)
  const forcedWinner = new Int32Array(count).fill(-1)
  const slotOf = new Map<string, number>()
  const lastWeek = real.reduce((m, g) => Math.max(m, g.week), 0)

  const inRange = (a: SimAdjustment, week: number) =>
    (a.fromWeek == null || week >= a.fromWeek) && (a.toWeek == null || week <= a.toWeek)

  const gamesLeft = new Float64Array(size)
  slots.forEach((g, k) => {
    ga[k] = g.a
    gb[k] = g.b
    liveA[k] = g.liveA ?? 0
    liveB[k] = g.liveB ?? 0
    restA[k] = clampShare(g.restA)
    restB[k] = clampShare(g.restB)
    if (g.a >= 0) gamesLeft[g.a] += 1
    if (g.b >= 0) gamesLeft[g.b] += 1
    for (const adj of opts.adjustments ?? []) {
      if (!inRange(adj, g.week)) continue
      if (adj.rosterId === g.ida) adjA[k] += adj.points
      if (adj.rosterId === g.idb) adjB[k] += adj.points
    }
    if (!g.forceable) return
    slotOf.set(`${g.week}|${g.ida}|${g.idb}`, k)
    slotOf.set(`${g.week}|${g.idb}|${g.ida}`, k)
    for (const f of opts.forced ?? []) {
      if (f.week !== g.week) continue
      const same = (f.a === g.ida && f.b === g.idb) || (f.a === g.idb && f.b === g.ida)
      if (!same) continue
      forcedWinner[k] = index.get(f.winner) ?? -1
    }
  })

  const playoffAdj = new Float64Array(size)
  for (const adj of opts.adjustments ?? []) {
    const i = index.get(adj.rosterId)
    if (i == null) continue
    if (adj.toWeek == null || adj.toWeek > lastWeek) playoffAdj[i] += adj.points
  }

  const playoffTeams = Math.max(1, Math.min(size, Math.floor(input.playoffTeams)))
  const byeTeams = Math.max(0, Math.min(playoffTeams - 1, Math.floor(input.byeTeams)))

  /*
   * The median game: one more game per team per remaining week. Its result needs the whole week's
   * scores, so the run plays the week's slots first and then splits the field (see `runSeasons`).
   */
  const medianWeeks: number[][] = []
  if (input.medianGame) {
    const byWeek = new Map<number, number[]>()
    slots.forEach((g, k) => {
      const list = byWeek.get(g.week)
      if (list) list.push(k)
      else byWeek.set(g.week, [k])
    })
    for (const week of [...byWeek.keys()].sort((x, y) => x - y)) {
      const ks = byWeek.get(week)!
      medianWeeks.push(ks)
      const seen = new Set<number>()
      for (const k of ks) for (const i of [slots[k].a, slots[k].b]) if (i >= 0) seen.add(i)
      for (const i of seen) gamesLeft[i] += 1
    }
  }

  /* The most wins any team can finish on — the length of every win histogram. */
  let maxWins = 0
  for (let i = 0; i < size; i += 1) maxWins = Math.max(maxWins, baseWins[i] + gamesLeft[i])

  return {
    ids, index, mu, sigma, n, has, baseWins, baseTies, basePoints, ga, gb, adjA, adjB, liveA, liveB, restA, restB, forcedWinner, slotOf, playoffAdj,
    playoffTeams, byeTeams, maxWins, medianWeeks,
  }
}

/**
 * One playoff bracket over a seeded field (indices in seed order). Returns the champion's index.
 *
 * With byes: seeds below the bye line play first, highest against lowest, and the survivors slot in
 * behind the bye seeds in that order — so in a six-team field the 1 seed meets the 4/5 winner and the
 * 2 seed meets the 3/6 winner. That is a FIXED bracket, which is what the platforms run; it does not
 * re-seed after an upset. Without byes: highest against lowest from the start, and an odd round gives
 * its top seed a pass — the old behaviour, unchanged.
 */
function playBracket(
  field: number[],
  byeTeams: number,
  rng: () => number,
  mu: Float64Array,
  sigma: Float64Array,
  has: Uint8Array,
  playoffAdj: Float64Array,
): number {
  const game = (x: number, y: number) => {
    if (!has[x] || !has[y]) return x
    const sx = gaussian(rng, mu[x] + playoffAdj[x], sigma[x])
    const sy = gaussian(rng, mu[y] + playoffAdj[y], sigma[y])
    return sx >= sy ? x : y
  }

  let bracket = field
  if (byeTeams > 0 && byeTeams < field.length) {
    const byes = field.slice(0, byeTeams)
    const first = field.slice(byeTeams)
    const through: number[] = []
    if (first.length % 2 === 1) through.push(first[0])
    const playing = first.length % 2 === 1 ? first.slice(1) : first
    for (let i = 0, j = playing.length - 1; i < j; i += 1, j -= 1) through.push(game(playing[i], playing[j]))
    bracket = [...byes, ...through]
  }

  while (bracket.length > 1) {
    const next: number[] = []
    if (bracket.length % 2 === 1) next.push(bracket[0])
    const contenders = bracket.length % 2 === 1 ? bracket.slice(1) : bracket
    for (let i = 0, j = contenders.length - 1; i < j; i += 1, j -= 1) next.push(game(contenders[i], contenders[j]))
    bracket = next
  }
  return bracket[0]
}

type RunSink = {
  playoff: Float64Array
  bye: Float64Array
  title: Float64Array
}

/**
 * Work that can be paused: each `yield` is a stopping point. The browser and small callers run it
 * straight through (`finishSteps`); a server page hands it to `simTurns.ts`, which answers other
 * visitors in between.
 *
 * 🛑 PAUSING CANNOT MOVE A NUMBER. Every season draws from its own seed and nothing here reads a clock,
 * so a run played in two hundred pieces gives the same tally, digit for digit, as one played at once.
 */
export type SimSteps<T> = Generator<void, T, void>

/** Run paused work to its end without stopping. */
export function finishSteps<T>(steps: SimSteps<T>): T {
  for (;;) {
    const next = steps.next()
    if (next.done) return next.value
  }
}

/** Simulated games between two stopping points: about a millisecond of work. */
const GAMES_PER_STEP = 5_000

function* runSeasons(
  p: Prepared,
  iterations: number,
  seed: number,
  mu: Float64Array,
  sink: RunSink,
  extra?: {
    cutWins?: number[]
    cutPoints?: number[]
    /** size × (maxWins + 1), row-major. */
    finishWins?: Float64Array
    finishIn?: Float64Array
    /** size × iterations, row-major. */
    finishPoints?: Float64Array
    onRun?: (run: SimRunView) => void
  },
): SimSteps<void> {
  const size = p.ids.length
  const phantom = size
  const seasonsPerStep = Math.max(1, Math.floor(GAMES_PER_STEP / Math.max(1, p.ga.length)))
  const wins = new Float64Array(size)
  const points = new Float64Array(size)
  const order = new Array<number>(size)
  /* Who won each slot this run; -1 when the slot was skipped. Only kept when someone is watching. */
  const slotWinner = extra?.onRun ? new Int32Array(p.ga.length) : null
  /* Each slot's two scores this run — the median game ranks a week by them. NaN: slot not played. */
  const median = p.medianWeeks.length > 0
  const scoreA = median ? new Float64Array(p.ga.length) : null
  const scoreB = median ? new Float64Array(p.ga.length) : null
  const weekScores = new Map<number, number>()

  for (let it = 0; it < iterations; it += 1) {
    const rng = createRng(seed + it * 9973)
    wins.set(p.baseWins)
    points.set(p.basePoints)

    for (let k = 0; k < p.ga.length; k += 1) {
      const rawA = p.ga[k]
      const rawB = p.gb[k]
      const a = rawA < 0 ? phantom : rawA
      const b = rawB < 0 ? phantom : rawB
      if (slotWinner) slotWinner[k] = -1
      if (scoreA && scoreB) {
        scoreA[k] = NaN
        scoreB[k] = NaN
      }
      if (!p.has[a] || !p.has[b]) continue
      /*
       * Points on the board, plus a draw for the share of the week still to play: that share of the
       * weekly mean, and the spread of a partial week (independent increments, so √share). An
       * unplayed game is board 0 and share 1 — exactly the old draw, from the same random numbers.
       */
      const ra = p.restA[k]
      const rb = p.restB[k]
      const sa = p.liveA[k] + gaussian(rng, ra * (mu[a] + p.adjA[k]), Math.sqrt(ra) * p.sigma[a])
      const sb = p.liveB[k] + gaussian(rng, rb * (mu[b] + p.adjB[k]), Math.sqrt(rb) * p.sigma[b])
      if (a !== phantom) points[a] += sa
      if (b !== phantom) points[b] += sb
      if (scoreA && scoreB) {
        scoreA[k] = sa
        scoreB[k] = sb
      }
      const forced = p.forcedWinner[k]
      const winner = forced >= 0 ? forced : sa >= sb ? a : b
      if (winner !== phantom) wins[winner] += 1
      if (slotWinner) slotWinner[k] = winner === phantom ? -1 : winner
    }

    /*
     * The median game, week by week: the top half of the teams that played wins it — the rule
     * `advanceWeek` (standingsModel.ts) scores a played week by. Level scores on the line split the
     * win; with continuous draws that is vanishingly rare, but it keeps the total at half the field.
     * The league-average phantom never takes a place in the field.
     */
    if (scoreA && scoreB) {
      for (const ks of p.medianWeeks) {
        weekScores.clear()
        for (const k of ks) {
          if (Number.isNaN(scoreA[k])) continue
          if (p.ga[k] >= 0) weekScores.set(p.ga[k], scoreA[k])
          if (p.gb[k] >= 0) weekScores.set(p.gb[k], scoreB[k])
        }
        const m = weekScores.size
        if (m < 2) continue
        const sorted = [...weekScores.values()].sort((x, y) => y - x)
        const half = Math.floor(m / 2)
        const lastIn = sorted[half - 1]
        const firstOut = sorted[half]
        let level = 0
        let levelIn = 0
        if (lastIn === firstOut) {
          for (const v of sorted) if (v === lastIn) level += 1
          for (let s = 0; s < half; s += 1) if (sorted[s] === lastIn) levelIn += 1
        }
        for (const [i, v] of weekScores) {
          if (lastIn === firstOut && v === lastIn) wins[i] += levelIn / level
          else if (v >= lastIn) wins[i] += 1
        }
      }
    }

    for (let i = 0; i < size; i += 1) order[i] = i
    order.sort((x, y) => (wins[y] + p.baseTies[y] / 2) - (wins[x] + p.baseTies[x] / 2) || points[y] - points[x])

    const field = order.slice(0, p.playoffTeams)
    for (const i of field) sink.playoff[i] += 1
    for (let s = 0; s < p.byeTeams; s += 1) sink.bye[order[s]] += 1

    if (extra) {
      const cut = field[field.length - 1]
      if (extra.cutWins) extra.cutWins[Math.round(wins[cut])] = (extra.cutWins[Math.round(wins[cut])] ?? 0) + 1
      if (extra.cutPoints) extra.cutPoints.push(points[cut])
      if (extra.finishWins && extra.finishIn && extra.finishPoints) {
        const width = extra.finishWins.length / size
        for (let i = 0; i < size; i += 1) {
          const w = Math.min(width - 1, Math.max(0, Math.round(wins[i])))
          extra.finishWins[i * width + w] += 1
          extra.finishPoints[i * iterations + it] = points[i]
        }
        for (const i of field) {
          const w = Math.min(width - 1, Math.max(0, Math.round(wins[i])))
          extra.finishIn[i * width + w] += 1
        }
      }
      if (extra.onRun) {
        const set = new Set(field.map((i) => p.ids[i]))
        extra.onRun({
          field: set,
          finalWins: (id) => {
            const i = p.index.get(id)
            return i == null ? 0 : wins[i]
          },
          finalPoints: (id) => {
            const i = p.index.get(id)
            return i == null ? 0 : points[i]
          },
          winnerOf: (week, a, b) => {
            const k = p.slotOf.get(`${week}|${a}|${b}`)
            if (k == null || !slotWinner) return null
            const w = slotWinner[k]
            return w >= 0 ? p.ids[w] : null
          },
        })
      }
    }

    const champ = playBracket(field, p.byeTeams, rng, mu, p.sigma, p.has, p.playoffAdj)
    if (champ != null && champ < size) sink.title[champ] += 1

    if ((it + 1) % seasonsPerStep === 0) yield
  }
}

function dense(hist: number[], length: number): number[] {
  return Array.from({ length }, (_, i) => hist[i] ?? 0)
}

/**
 * Play the remaining season `iterations` times with each team's fitted average taken as known.
 * This is the headline number.
 */
export function simulateSeason(input: SimInput, opts: SimOptions): SimTally {
  return finishSteps(simulateSeasonSteps(input, opts))
}

/** `simulateSeason`, with stopping points. */
export function* simulateSeasonSteps(input: SimInput, opts: SimOptions): SimSteps<SimTally> {
  const p = prepare(input, opts)
  const size = p.ids.length
  const sink: RunSink = {
    playoff: new Float64Array(size),
    bye: new Float64Array(size),
    title: new Float64Array(size),
  }
  const cutWins: number[] = []
  const cutPoints: number[] = []
  const iterations = Math.max(1, Math.floor(opts.iterations))
  const histLength = Math.max(0, Math.ceil(p.maxWins)) + 1
  const finishWins = new Float64Array(size * histLength)
  const finishIn = new Float64Array(size * histLength)
  const finishPoints = new Float64Array(size * iterations)

  yield* runSeasons(p, iterations, opts.seed, p.mu, sink, {
    cutWins,
    cutPoints,
    finishWins,
    finishIn,
    finishPoints,
    onRun: opts.onRun,
  })

  const counts: Record<string, OddsCounts> = {}
  p.ids.forEach((id, i) => {
    counts[id] = { playoff: sink.playoff[i], bye: sink.bye[i], title: sink.title[i] }
  })

  cutPoints.sort((a, b) => a - b)

  const finishes: Record<string, TeamFinish> = {}
  for (const [i, id] of p.ids.entries()) {
    /* Sorting one total per season for every team is real work too: about a millisecond a team. */
    yield
    const pts = finishPoints.slice(i * iterations, (i + 1) * iterations).sort()
    finishes[id] = {
      winsHist: Array.from(finishWins.subarray(i * histLength, (i + 1) * histLength)),
      inByWins: Array.from(finishIn.subarray(i * histLength, (i + 1) * histLength)),
      pointsP50: quantile(pts, 0.5),
    }
  }

  return {
    iterations,
    counts,
    cut: {
      winsHist: dense(cutWins, histLength),
      pointsP10: quantile(cutPoints, 0.1),
      pointsP50: quantile(cutPoints, 0.5),
      pointsP90: quantile(cutPoints, 0.9),
    },
    finishes,
  }
}

type OddsBand = { lo: number; hi: number }
export type TeamBands = { playoff: OddsBand; bye: OddsBand; title: OddsBand }

/** How many times each team's average is re-drawn for the range. */
export const PARAM_BATCHES = 10
/** Below this many seasons a batch's own sampling noise swamps the thing being measured. */
const MIN_BATCH_RUNS = 100

/**
 * The uncertainty range around each team's odds, in percentage points.
 *
 * ⚠ WHAT THE RANGE MEANS, BECAUSE A BAND WITH NO STATED MEANING IS DECORATION. A team fitted on four
 * weeks has an average we barely know; one fitted on forty has an average we know well. Each batch
 * re-draws every team's average from N(μ, σ/√n) — its standard error — and plays the season out.
 * The band is the 10th–90th percentile of the batch results, so it widens exactly where the data is
 * thin and it also carries the simulation's own sampling noise. It is NOT a confidence interval on
 * the league's future; it is how much the number would move if we had fitted the teams differently.
 */
export function simulateOddsBands(input: SimInput, opts: BandOptions): Record<string, TeamBands> {
  return finishSteps(simulateOddsBandsSteps(input, opts))
}

type BandOptions = Pick<SimOptions, 'seed' | 'adjustments' | 'forced'> & { iterations: number; batches?: number }

/** `simulateOddsBands`, with stopping points. */
export function* simulateOddsBandsSteps(input: SimInput, opts: BandOptions): SimSteps<Record<string, TeamBands>> {
  const p = prepare(input, opts)
  const size = p.ids.length
  const batches = Math.max(2, Math.floor(opts.batches ?? PARAM_BATCHES))
  const perBatch = Math.max(MIN_BATCH_RUNS, Math.floor(opts.iterations / batches))

  const results = {
    playoff: Array.from({ length: size }, () => new Float64Array(batches)),
    bye: Array.from({ length: size }, () => new Float64Array(batches)),
    title: Array.from({ length: size }, () => new Float64Array(batches)),
  }

  const drawn = new Float64Array(p.mu.length)
  for (let b = 0; b < batches; b += 1) {
    const paramRng = createRng((opts.seed ^ 0x9e3779b9) + b * 7919)
    drawn.set(p.mu)
    for (let i = 0; i < size; i += 1) {
      if (!p.has[i]) continue
      drawn[i] = gaussian(paramRng, p.mu[i], p.sigma[i] / Math.sqrt(p.n[i]))
    }
    const sink: RunSink = {
      playoff: new Float64Array(size),
      bye: new Float64Array(size),
      title: new Float64Array(size),
    }
    yield* runSeasons(p, perBatch, opts.seed + 1_000_003 * (b + 1), drawn, sink)
    for (let i = 0; i < size; i += 1) {
      results.playoff[i][b] = (sink.playoff[i] / perBatch) * 100
      results.bye[i][b] = (sink.bye[i] / perBatch) * 100
      results.title[i][b] = (sink.title[i] / perBatch) * 100
    }
  }

  const band = (values: Float64Array): OddsBand => {
    const sorted = Float64Array.from(values).sort()
    return { lo: quantile(sorted, 0.1), hi: quantile(sorted, 0.9) }
  }

  const out: Record<string, TeamBands> = {}
  p.ids.forEach((id, i) => {
    out[id] = {
      playoff: band(results.playoff[i]),
      bye: band(results.bye[i]),
      title: band(results.title[i]),
    }
  })
  return out
}

/** Widen a band so it always contains the headline it sits beside. */
export function bandAround(band: OddsBand, headline: number): OddsBand {
  return { lo: Math.min(band.lo, headline), hi: Math.max(band.hi, headline) }
}

export const pctOf = (count: number, iterations: number) => (iterations > 0 ? (count / iterations) * 100 : 0)

// ── Deterministic facts (no simulation) ────────────────────────────────

/**
 * Clinched or eliminated, by arithmetic rather than by a percentage that rounds to 0 or 100.
 *
 * Eliminated: at least `playoffTeams` other teams ALREADY have more wins than you can reach. Clinched:
 * fewer than `playoffTeams` other teams can even reach your current total. Ties are resolved against
 * you in both tests, because the points tiebreak is not decided yet.
 */
/**
 * Regular-season games a team has left: its remaining head-to-head games, plus — in a median league —
 * one median game for every remaining week it plays.
 */
function gamesLeftFor(input: SimInput, rosterId: string): number {
  const games = input.remaining.filter((g) => g.a === rosterId || g.b === rosterId)
  return games.length + (input.medianGame ? new Set(games.map((g) => g.week)).size : 0)
}

export function mathStatus(input: SimInput, rosterId: string): 'clinched' | 'eliminated' | null {
  const me = input.teams.find((t) => t.rosterId === rosterId)
  if (!me) return null
  const left = (id: string) => gamesLeftFor(input, id)
  const recordPoints = (t: SimTeam) => t.wins + (t.ties ?? 0) / 2
  const myMax = recordPoints(me) + left(rosterId)
  const others = input.teams.filter((t) => t.rosterId !== rosterId)
  const surelyAbove = others.filter((t) => recordPoints(t) > myMax).length
  if (surelyAbove >= input.playoffTeams) return 'eliminated'
  const canReach = others.filter((t) => recordPoints(t) + left(t.rosterId) >= recordPoints(me)).length
  if (canReach < input.playoffTeams) return 'clinched'
  return null
}

export type ScheduleStrength = {
  /** Mean fitted weekly score of the opponents already played. Null with no modelled opponents. */
  pastOpponentMu: number | null
  remainingOpponentMu: number | null
  /** 1 = hardest in the league. Null when not rankable. */
  pastRank: number | null
  remainingRank: number | null
  leagueMu: number | null
  pastGames: number
  remainingGames: number
}

/**
 * Strength of schedule, past and remaining, kept apart.
 *
 * ⚠ BOTH HALVES USE EACH OPPONENT'S FITTED AVERAGE, NOT WHAT THEY SCORED AGAINST YOU. Points against is
 * luck as much as strength — a 150-point week from a middling team does not make it a hard opponent.
 * The same yardstick on both halves is what makes "you have had it easy; it gets harder" a comparison
 * rather than two different measurements side by side.
 */
export function scheduleStrength(
  input: SimInput,
  played: readonly SimGame[],
): Record<string, ScheduleStrength> {
  const muOf = new Map(input.teams.map((t) => [t.rosterId, t.profile?.mu ?? null]))
  const modelled = input.teams.filter((t) => t.profile)
  const leagueMu = modelled.length ? modelled.reduce((a, t) => a + t.profile!.mu, 0) / modelled.length : null

  const mean = (games: readonly SimGame[], id: string) => {
    const opp = games
      .filter((g) => g.a === id || g.b === id)
      .map((g) => muOf.get(g.a === id ? g.b : g.a))
      .filter((v): v is number => typeof v === 'number')
    return { value: opp.length ? opp.reduce((a, v) => a + v, 0) / opp.length : null, games: opp.length }
  }

  const rows = input.teams.map((t) => ({
    id: t.rosterId,
    past: mean(played, t.rosterId),
    rest: mean(input.remaining, t.rosterId),
  }))

  const rankBy = (pick: (r: (typeof rows)[number]) => number | null) => {
    const ranked = rows.filter((r) => pick(r) != null).sort((x, y) => pick(y)! - pick(x)!)
    return new Map(ranked.map((r, i) => [r.id, i + 1]))
  }
  const pastRank = rankBy((r) => r.past.value)
  const restRank = rankBy((r) => r.rest.value)

  const out: Record<string, ScheduleStrength> = {}
  for (const r of rows) {
    out[r.id] = {
      pastOpponentMu: r.past.value,
      remainingOpponentMu: r.rest.value,
      pastRank: pastRank.get(r.id) ?? null,
      remainingRank: restRank.get(r.id) ?? null,
      leagueMu,
      pastGames: r.past.games,
      remainingGames: r.rest.games,
    }
  }
  return out
}

export type Milestones = {
  /** Regular-season games per team, played plus remaining. */
  totalGames: number
  /** Fewest final wins that get you in at least half the time. Null when none does. */
  winsForLikely: number | null
  /** Fewest final wins that get you in nine times in ten. */
  winsForSafe: number | null
  /** The cut line: wins of the last team in, most common value and the range covering 80%. */
  cutWinsMedian: number | null
  cutWinsLow: number | null
  cutWinsHigh: number | null
  cutPointsMedian: number | null
  cutPointsLow: number | null
  cutPointsHigh: number | null
  /** Your most likely final win total. */
  projectedWins: number | null
  projectedPoints: number | null
  /** P(in | final wins = w), in percent, for each reachable w (index = w). Null where no run ended there. */
  oddsByWins: Array<number | null>
  currentWins: number
  maxWins: number
}

const MIN_RUNS_FOR_A_RECORD = 40

export function readMilestones(
  tally: Pick<SimTally, 'iterations' | 'cut' | 'finishes'>,
  input: SimInput,
  rosterId: string,
): Milestones | null {
  const me = input.teams.find((t) => t.rosterId === rosterId)
  const tracked = tally.finishes[rosterId]
  if (!me || !tracked || !me.profile) return null
  const left = gamesLeftFor(input, rosterId)
  const maxWins = me.wins + left

  const oddsByWins: Array<number | null> = []
  for (let w = 0; w <= maxWins; w += 1) {
    const runs = tracked.winsHist[w] ?? 0
    oddsByWins[w] = w < me.wins || runs < MIN_RUNS_FOR_A_RECORD ? null : ((tracked.inByWins[w] ?? 0) / runs) * 100
  }

  const firstAt = (threshold: number) => {
    for (let w = me.wins; w <= maxWins; w += 1) {
      const v = oddsByWins[w]
      if (v != null && v >= threshold) return w
    }
    return null
  }

  const histQuantile = (hist: number[], q: number) => {
    const total = hist.reduce((a, v) => a + v, 0)
    if (total === 0) return null
    let seen = 0
    for (let w = 0; w < hist.length; w += 1) {
      seen += hist[w]
      if (seen >= total * q) return w
    }
    return hist.length - 1
  }

  return {
    totalGames: me.wins + me.losses + (me.ties ?? 0) + left,
    winsForLikely: firstAt(50),
    winsForSafe: firstAt(90),
    cutWinsMedian: histQuantile(tally.cut.winsHist, 0.5),
    cutWinsLow: histQuantile(tally.cut.winsHist, 0.1),
    cutWinsHigh: histQuantile(tally.cut.winsHist, 0.9),
    cutPointsMedian: tally.iterations > 0 ? tally.cut.pointsP50 : null,
    cutPointsLow: tally.iterations > 0 ? tally.cut.pointsP10 : null,
    cutPointsHigh: tally.iterations > 0 ? tally.cut.pointsP90 : null,
    projectedWins: histQuantile(tracked.winsHist, 0.5),
    projectedPoints: tally.iterations > 0 ? tracked.pointsP50 : null,
    oddsByWins,
    currentWins: me.wins,
    maxWins,
  }
}

// ── Rooting guide ──────────────────────────────────────────────────────

export type RootingGame = {
  week: number
  a: string
  b: string
  /** Your playoff %, in the runs where `a` won this game. */
  ifA: number
  /** Your playoff %, in the runs where `b` won it. */
  ifB: number
  /** Whose win helps you more. */
  rootFor: string
}

/** Below this many runs on either side of a game, its conditional percentage is noise. */
const MIN_ROOTING_RUNS = 200
/** A game whose two outcomes move you by less than this many points is not worth naming. */
const MIN_ROOTING_GAP = 3

/**
 * The other games in one week, ranked by how much their result moves YOUR playoff odds.
 *
 * ⚠ CONDITIONAL ON ONE RUN, NOT ONE FORCED RUN PER OUTCOME. Every game is observed inside the same
 * unforced simulation, so each percentage is P(you make it | that team won) — the other games keep
 * their real likelihoods rather than being frozen at 50/50. A game with an unmodelled team is never
 * played out, so it never appears here.
 *
 * ⚠ A NAMED GAME CLEARS BOTH A SAMPLE FLOOR AND A GAP FLOOR. With 2,000 runs a lopsided game leaves
 * one side thin, and sampling noise alone can open a gap of two or three points between outcomes
 * that do not affect you at all. Below either floor the game is left out rather than shown.
 */
export function rootingGuide(input: SimInput, opts: RootingOptions): RootingGame[] {
  return finishSteps(rootingGuideSteps(input, opts))
}

type RootingOptions = { iterations: number; seed: number; youId: string; week: number; limit?: number }

/** `rootingGuide`, with stopping points. */
export function* rootingGuideSteps(input: SimInput, opts: RootingOptions): SimSteps<RootingGame[]> {
  const games = input.remaining.filter((g) => g.week === opts.week && g.a !== opts.youId && g.b !== opts.youId)
  if (games.length === 0) return []
  const tallies = games.map(() => ({ aRuns: 0, aIn: 0, bRuns: 0, bIn: 0 }))

  yield* simulateSeasonSteps(input, {
    iterations: opts.iterations,
    seed: opts.seed,
    onRun: (run) => {
      const meIn = run.field.has(opts.youId)
      games.forEach((g, i) => {
        const winner = run.winnerOf(g.week, g.a, g.b)
        if (winner == null) return
        const t = tallies[i]
        if (winner === g.a) {
          t.aRuns += 1
          if (meIn) t.aIn += 1
        } else {
          t.bRuns += 1
          if (meIn) t.bIn += 1
        }
      })
    },
  })

  return games
    .flatMap((g, i) => {
      const t = tallies[i]
      if (t.aRuns < MIN_ROOTING_RUNS || t.bRuns < MIN_ROOTING_RUNS) return []
      const ifA = (t.aIn / t.aRuns) * 100
      const ifB = (t.bIn / t.bRuns) * 100
      if (Math.abs(ifA - ifB) < MIN_ROOTING_GAP) return []
      return [{ week: g.week, a: g.a, b: g.b, ifA, ifB, rootFor: ifA >= ifB ? g.a : g.b }]
    })
    .sort((x, y) => Math.abs(y.ifA - y.ifB) - Math.abs(x.ifA - x.ifB))
    .slice(0, opts.limit ?? 4)
}
