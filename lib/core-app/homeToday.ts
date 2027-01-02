import type { GlanceReason, GlanceRow, HomeGlance } from './homeGlance'
import type { LeagueListGroup, LeagueListRanks, NextPick } from './leagueListRank'
import type { RailMatchup, RailMatchups } from './railMatchups'
import { comparePriorities, rowPriorities, type Priority } from './managerPriorities'
import { likelyWins, winChance, type ChanceSide } from './winChance'

/**
 * The /core home as one question: what needs fixing today? (owner's approved design, 2026-12-30)
 *
 * One headline number, one main button, and every league once: the lineups to fix first, then what is waiting on you,
 * then the leagues with nothing to do. Filters and the full list live on the Leagues page.
 *
 * Pure and client-safe. The rows come from `buildHomeGlance` (with offers and waiver runs added by `withActivity`),
 * the win chances from `railMatchups.ts`, a finished league's place and next pick from `leagueListRank.ts`.
 */

export type HomePhase =
  /** At least one starter cannot play, or a starting spot is empty. */
  | 'fix'
  /** Nobody is out, but a starter is questionable. */
  | 'check'
  /** Nothing to change, and at least one season is being played. */
  | 'set'
  /** No season is being played. */
  | 'offseason'
  /** No league at all. */
  | 'none'

/** Something other than the lineup that is waiting for an answer: a trade offer, a waiver run, a draft, a questionable starter. */
export type HomeWaiting = { row: GlanceRow; priority: Priority }

export type HomeToday = {
  phase: HomePhase
  /** Lineups to fix, or to check when none needs fixing. The headline's number. */
  count: number
  /** The lineups to fix (or to check), what locks first at the top. */
  todo: GlanceRow[]
  waiting: HomeWaiting[]
  /** Being played, nothing to fix: title games first, then the ones you can still win. */
  fine: GlanceRow[]
  /** Finished, or out of it. */
  over: GlanceRow[]
  /** The next moment a lineup to fix locks. */
  lockAt: number | null
}

const has = (row: GlanceRow, ...kinds: GlanceReason['kind'][]) => row.reasons.some((r) => kinds.includes(r.kind))
const broken = (row: GlanceRow) => has(row, 'out', 'empty')

const begun = (iso: string | null | undefined, now: number) => iso != null && Date.parse(iso) <= now

/**
 * The row as it stands now. The list is built before it is read and the page stays open across kickoffs, so a game can
 * begin in between. Once the starter's own game has begun his spot is settled and is not something to fix any more.
 * When only the player coming in has begun, the spot still needs someone, but not him.
 */
export function rowNow(row: GlanceRow, now: number): GlanceRow {
  const { fixes, ...rest } = row
  if (!fixes?.some((f) => begun(f.lockAt, now))) return row
  const left = fixes.filter((f) => !begun(f.sitAt, now))
  const settled = fixes.length - left.length
  return {
    ...rest,
    reasons: row.reasons.flatMap((r): GlanceReason[] => r.kind !== 'out' ? [r] : r.count > settled ? [{ ...r, count: r.count - settled }] : []),
    ...(left.length ? {
      fixes: left.map((f) => (begun(f.lockAt, now) ? { ...f, start: null, slide: null, then: undefined, benchEmpty: false, lockAt: f.sitAt ?? null } : f)),
    } : {}),
  }
}

/** When this lineup's first fix locks. Null when no game time is on file. */
export function rowLock(row: GlanceRow, now: number): number | null {
  const times = (row.fixes?.length ? row.fixes.map((f) => f.lockAt) : [row.kickoff ?? null])
    .flatMap((iso) => (iso ? [Date.parse(iso)] : []))
    .filter((at) => at > now)
  return times.length ? Math.min(...times) : null
}

/** The points the fixes add, as far as they are projected. */
export function rowGain(row: GlanceRow): number {
  return (row.fixes ?? []).reduce((sum, f) => sum + (f.start?.points ?? 0), 0)
}

function mainSport(rows: readonly GlanceRow[]): string | null {
  const counts = new Map<string | null, number>()
  for (const r of rows) counts.set(r.sport ?? null, (counts.get(r.sport ?? null) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

const GROUP_ORDER: LeagueListGroup[] = ['hunt', 'season', 'place', 'picks', 'keeper', 'redraft']

export function buildHomeToday(args: {
  glance: HomeGlance
  leagueCount: number
  now: number
  /** Leagues where you play for the title this week. */
  titleGames?: ReadonlySet<string>
  ranks?: LeagueListRanks | null
}): HomeToday {
  const { glance, now } = args
  const title = args.titleGames ?? new Set<string>()
  const rows = [...glance.needs, ...glance.set].flatMap((g) => [g.league, ...g.islands]).map((r) => rowNow(r, now))
  const rank = (r: GlanceRow) => args.ranks?.byLeague[r.id]
  // Finished, or nothing left to win in it: knocked out, missed the playoffs, or your place is settled.
  const finished = (r: GlanceRow) => {
    const mine = rank(r)
    return r.standing === 'chopped' || r.standing === 'out' || r.stage === 'over'
      || (mine != null && ['picks', 'keeper', 'redraft'].includes(mine.group)) || (mine?.fact?.kind === 'place' && mine.fact.final)
  }
  /*
   * The off-season is about the sport you mostly play: with twenty football leagues finished and one NBA league going,
   * "All set" would hide the only thing left to do in football. That NBA league is still listed.
   */
  const main = mainSport(rows)
  const live = rows.filter((r) => (r.sport ?? null) === main && !finished(r) && (r.stage ?? 'season') === 'season')

  const byUrgency = (a: GlanceRow, b: GlanceRow) => {
    const left = rowLock(a, now) ?? Infinity
    const right = rowLock(b, now) ?? Infinity
    return Number(finished(a)) - Number(finished(b))
      || (left === right ? 0 : left - right)
      || Number(title.has(b.id)) - Number(title.has(a.id))
      || rowGain(b) - rowGain(a)
  }
  const fixes = rows.filter(broken).sort(byUrgency)
  const checks = rows.filter((r) => !broken(r) && has(r, 'questionable')).sort(byUrgency)
  const phase: HomePhase = args.leagueCount === 0 ? 'none'
    : fixes.length ? 'fix'
    : checks.length ? 'check'
    : live.length || rows.some((r) => has(r, 'drafting')) ? 'set'
    : rows.some((r) => (r.sport ?? null) === main && finished(r)) ? 'offseason'
    : 'set'
  const todo = fixes.length ? fixes : checks
  const listed = new Set(todo.map((r) => r.id))

  // One line per league: a league already listed for its lineup says its offers there.
  const waiting = rows
    .filter((r) => !listed.has(r.id) && r.reasons.length > 0)
    .flatMap((row) => {
      const priority = rowPriorities(row, now)[0]
      return priority ? [{ row, priority }] : []
    })
    .sort((a, b) => Number(b.priority.kind === 'draft') - Number(a.priority.kind === 'draft') || comparePriorities(a.priority, b.priority))
  for (const w of waiting) listed.add(w.row.id)

  const place = (r: GlanceRow) => {
    const group = rank(r)?.group
    return group ? GROUP_ORDER.indexOf(group) : GROUP_ORDER.length
  }
  const byChance = (a: GlanceRow, b: GlanceRow) =>
    Number(title.has(b.id)) - Number(title.has(a.id)) || place(a) - place(b) || (rank(b)?.score ?? -1) - (rank(a)?.score ?? -1)
  const quiet = rows.filter((r) => !listed.has(r.id))
  const lock = fixes.map((r) => rowLock(r, now)).filter((at): at is number => at != null)
  return {
    phase,
    count: todo.length,
    todo,
    waiting,
    fine: quiet.filter((r) => !finished(r)).sort(byChance),
    over: quiet.filter(finished).sort(byChance),
    lockAt: lock.length ? Math.min(...lock) : null,
  }
}

/* ── This week's games ──────────────────────────────────────────────────────────────────────── */

/** One league's game this week, with only what the home draws from it. */
export type HomeGame = {
  opponent: string | null
  you: ChanceSide
  them: ChanceSide
  /** Somebody has scored. */
  scored: boolean
  week: number
}

function gameOf(m: RailMatchup): HomeGame | null {
  // No opponent, no chance: an elimination league, a week off, or a league won on categories.
  if (m.unpaired || m.noGame || m.eliminated || m.byCategory || m.guillotine) return null
  return {
    opponent: m.opponentTeam,
    you: { score: m.yourScore, spread: m.yourProjection?.spread ?? null },
    them: { score: m.opponentScore, spread: m.opponentProjection?.spread ?? null },
    scored: m.scored,
    week: m.week,
  }
}

export function homeGames(rail: RailMatchups | null): Record<string, HomeGame> {
  return Object.fromEntries(Object.entries(rail?.byLeague ?? {}).flatMap(([id, m]) => {
    const game = gameOf(m)
    return game ? [[id, game]] : []
  }))
}

/** Your chance now, and with the suggested players in. `after` only when it is higher. */
export function gameChance(game: HomeGame | undefined, row?: GlanceRow): { now: number | null; after: number | null } {
  if (!game) return { now: null, after: null }
  const now = winChance(game)
  const adding = (row?.fixes ?? []).flatMap((f) => (f.start?.points ? [f.start.points] : []))
  const after = now != null && adding.length ? winChance({ ...game, adding }) : null
  return { now, after: after != null && now != null && after > now ? after : null }
}

/** "2 or 3 wins": from every game with a chance on it. */
export function likelyResult(rows: readonly GlanceRow[], games: Readonly<Record<string, HomeGame>>) {
  return likelyWins(rows.flatMap((r) => gameChance(games[r.id]).now ?? []))
}

/* ── The off-season ─────────────────────────────────────────────────────────────────────────── */

export type HomeOffseason = {
  /** The league where you pick earliest, and that pick. */
  pick: { row: GlanceRow; pick: NextPick } | null
  /** Finished leagues you won, and how many finishes are known. */
  titles: number
  finishes: number
  /** AllFantasy leagues you run whose season is over. */
  renew: GlanceRow[]
}

export function buildOffseason(rows: readonly GlanceRow[], ranks: LeagueListRanks | null | undefined): HomeOffseason {
  let pick: HomeOffseason['pick'] = null
  let titles = 0
  let finishes = 0
  for (const row of rows) {
    const fact = ranks?.byLeague[row.id]?.fact
    if (fact?.kind === 'place' && fact.final) {
      finishes += 1
      if (fact.best === 1) titles += 1
    }
    if (fact?.kind !== 'pick') continue
    const { season, round, slot } = fact
    const sooner = !pick || (round - pick.pick.round || (slot ?? 999) - (pick.pick.slot ?? 999)) < 0
    if (sooner) pick = { row, pick: { season, round, slot } }
  }
  return {
    pick,
    titles,
    finishes,
    renew: rows.filter((r) => r.isCommissioner && r.stage === 'over' && (r.platform ?? '').toLowerCase() === 'allfantasy'),
  }
}
