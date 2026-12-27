import type { FinalPlace } from './playoffBoardModel'

/**
 * The order of the league list once a sport's playoffs have started (owner, 2026-12-24):
 *
 *   1. leagues you can still win, best chance first;
 *   2. sports whose playoffs have not started, best playoff chance first;
 *   3. leagues where you made the playoffs and cannot win the title, with the place you can still finish;
 *   4. dynasty, devy and C2C leagues you missed the playoffs in, best next pick first, no picks last;
 *   5. keeper leagues;
 *   6. redraft leagues.
 *
 * PURE and client-safe: the reads are in `leagueListOrder.ts`, the sections are built by `railSections`
 * (railArrange.ts), and every list of leagues draws from both. That is what keeps the list on /core, its
 * dropdown and the list inside a league in the same order.
 */

export type LeagueListGroup = 'hunt' | 'season' | 'place' | 'picks' | 'keeper' | 'redraft'

/** The one line that says why a league sits where it does. */
export type LeagueListFact =
  | { kind: 'title'; pct: number }
  | { kind: 'wins'; wins: number }
  | { kind: 'alive'; alive: number }
  /** No playoffs: first place wins it, and you are this many wins behind it. */
  | { kind: 'first'; behind: number; tied: boolean }
  | { kind: 'playoffs'; pct: number }
  | ({ kind: 'place' } & FinalPlace)
  | { kind: 'pick'; season: number; round: number; slot: number | null }
  | { kind: 'no-picks'; season: number }
  | { kind: 'missed' }
  | { kind: 'keeper' }

export type LeagueListRank = { group: LeagueListGroup; score: number; fact: LeagueListFact | null }

export type LeagueListRanks = {
  /** Sports whose fantasy playoffs have started. Empty: the list keeps its usual order. */
  started: string[]
  byLeague: Record<string, LeagueListRank>
}

export const NO_LEAGUE_RANKS: LeagueListRanks = { started: [], byLeague: {} }

export type NextPick = { season: number; round: number; slot: number | null }

export type LeagueStanding = {
  id: string
  sport: string | null
  season: number | null
  keeps: 'dynasty' | 'keeper' | 'none'
  /** `over`: the title is decided. `unknown`: nothing on file says where the season is. */
  stage: 'before' | 'season' | 'playoffs' | 'over' | 'unknown'
  /** No game has been played in it, and its status alone does not say its season has begun. */
  unplayed?: boolean
  /** A league that plays a bracket. Only these say that a sport's playoffs have started. */
  bracketed: boolean
  /** You can still win it. Null when that cannot be told. */
  alive: boolean | null
  /** You made the playoffs, or finished a season that has no playoffs. */
  qualified: boolean
  /** Your chance to win the title, 0–100, given who is already out. */
  titlePct: number | null
  playoffPct: number | null
  winsToTitle: number | null
  /** Teams left in an elimination league. */
  field: number | null
  /** A league with no playoffs, where first place wins it: how far you are from first. */
  first?: { behind: number; tied: boolean } | null
  place: FinalPlace | null
  /** Your best pick in the next draft; `none` when it is known you hold no pick; null when not on file. */
  pick: NextPick | 'none' | null
  /** The draft `pick` is about. */
  pickSeason: number | null
}

/**
 * Which sports have started their playoffs. The season asked is the newest one that has begun: a league from a
 * past season that was never renewed does not start this one early, and a league already made for next season
 * does not end it. (Two test leagues for 2027 and 2028 hid the playoffs of 60 others, 2026-12-25.)
 *
 * A finished league counts only once no league of that sport is still in its regular season, and only until as
 * many of the sport's leagues have moved on to a later one: by then the list is about the new season.
 */
export function startedSports(rows: readonly LeagueStanding[]): string[] {
  const begun = rows.filter((r) => r.stage === 'season' || r.stage === 'playoffs' || r.stage === 'over')
  const out: string[] = []
  for (const sport of new Set(begun.flatMap((r) => r.sport ?? []))) {
    const season = Math.max(...begun.flatMap((r) => (r.sport === sport && r.season != null ? [r.season] : [])))
    const now = begun.filter((r) => r.sport === sport && r.season === season)
    const bracketed = now.filter((r) => r.bracketed)
    if (bracketed.some((r) => r.stage === 'playoffs')) { out.push(sport); continue }
    const movedOn = rows.filter((r) => r.sport === sport && r.season != null && r.season > season).length
    if (bracketed.some((r) => r.stage === 'over') && !bracketed.some((r) => r.stage === 'season') && movedOn < now.length) out.push(sport)
  }
  return out.sort()
}

/**
 * Your chance at the title, given who is already out. The stored odds are run on the whole field from its
 * seeds and do not know the playoff results, so each surviving team's share is measured against the
 * survivors only. Null unless every survivor has odds: a share of a partial field would read too high.
 */
export function titleChance(alive: readonly string[], team: string, oddsByTeam: ReadonlyMap<string, number>): number | null {
  if (!alive.includes(team)) return 0
  if (alive.length === 1) return 100
  const odds = alive.map((id) => oddsByTeam.get(id))
  if (odds.some((n) => n == null)) return null
  const total = odds.reduce<number>((sum, n) => sum + n!, 0)
  return total > 0 ? (oddsByTeam.get(team)! / total) * 100 : null
}

/** With no odds on file: an even chance in every game left, or one share of the teams left. */
function evenChance(r: LeagueStanding): number | null {
  if (r.field != null && r.field > 0) return 100 / r.field
  return r.winsToTitle != null ? 100 / 2 ** r.winsToTitle : null
}

function inSeason(r: LeagueStanding): LeagueListRank {
  const fact: LeagueListFact | null =
    r.first ? { kind: 'first', ...r.first } : r.playoffPct != null ? { kind: 'playoffs', pct: r.playoffPct } : r.field != null && r.alive ? { kind: 'alive', alive: r.field } : null
  return { group: 'season', score: r.playoffPct ?? r.titlePct ?? evenChance(r) ?? -1, fact }
}

function rankOne(r: LeagueStanding, started: boolean): LeagueListRank {
  if (!started) return inSeason(r)
  if ((r.stage === 'season' && r.alive !== false) || (r.stage === 'playoffs' && r.alive)) {
    /*
     * One win from the title is said as that, never as a percentage: the row's own matchup already shows your
     * chance to win this game, and the season odds behind `titlePct` would put a second, different number by it.
     */
    const fact: LeagueListFact | null =
      r.field != null ? { kind: 'alive', alive: r.field }
      : r.first ? { kind: 'first', ...r.first }
      : r.winsToTitle === 1 ? { kind: 'wins', wins: 1 }
      : r.stage === 'season' && r.playoffPct != null ? { kind: 'playoffs', pct: r.playoffPct }
      : r.titlePct != null ? { kind: 'title', pct: r.titlePct }
      : r.winsToTitle != null ? { kind: 'wins', wins: r.winsToTitle }
      : null
    return { group: 'hunt', score: r.titlePct ?? evenChance(r) ?? -1, fact }
  }
  if (r.qualified) {
    // Games still to play first, then the finishes already settled; the better place first in both.
    const p = r.place
    return {
      group: 'place',
      score: p ? (p.final ? 0 : 10_000) - p.best * 100 - p.worst : -100_000,
      fact: p ? { kind: 'place', ...p } : null,
    }
  }
  // Said plainly: the standing line under it ("outside playoff spots") reads as if there were still time.
  const missed: LeagueListFact | null = r.bracketed && (r.stage === 'playoffs' || r.stage === 'over') ? { kind: 'missed' } : null
  if (r.keeps === 'dynasty') {
    if (r.pick && r.pick !== 'none') {
      return { group: 'picks', score: 1_000_000 - r.pick.round * 1000 - (r.pick.slot ?? 999), fact: { kind: 'pick', ...r.pick } }
    }
    const none = r.pick === 'none'
    return { group: 'picks', score: none ? 0 : 1, fact: none && r.pickSeason != null ? { kind: 'no-picks', season: r.pickSeason } : missed }
  }
  if (r.keeps === 'keeper') return { group: 'keeper', score: 0, fact: { kind: 'keeper' } }
  return { group: 'redraft', score: 0, fact: missed }
}

/**
 * A league made early for next season reads "in season" as soon as its draft is done. It has not begun while an
 * older season of that sport has been played and nobody has played in it. (One 2027 test league hid the playoffs
 * of 60 others the moment its draft ended, 2026-12-27.)
 */
function withoutEarlyLeagues(rows: readonly LeagueStanding[]): LeagueStanding[] {
  const playing = new Map<string, number>()
  for (const r of rows) {
    if (!r.sport || r.season == null || r.unplayed || r.stage === 'before' || r.stage === 'unknown') continue
    playing.set(r.sport, Math.max(r.season, playing.get(r.sport) ?? r.season))
  }
  return rows.map((r) => {
    const season = r.sport ? playing.get(r.sport) : undefined
    return r.unplayed && r.season != null && season != null && r.season > season ? { ...r, stage: 'before', alive: null, qualified: false } : r
  })
}

export function rankLeagueList(all: readonly LeagueStanding[]): LeagueListRanks {
  const rows = withoutEarlyLeagues(all)
  const started = startedSports(rows)
  if (started.length === 0) return NO_LEAGUE_RANKS
  const on = new Set(started)
  return { started, byLeague: Object.fromEntries(rows.map((r) => [r.id, rankOne(r, r.sport != null && on.has(r.sport))])) }
}

/**
 * Where a row of the list goes, when its place in the list decides that: a keeper league whose season is over
 * for you opens on the players to keep. Null: the row goes wherever that list's rows go.
 */
export function leagueListHref(id: string, ranks: LeagueListRanks | null | undefined): string | null {
  return ranks?.byLeague[id]?.fact?.kind === 'keeper' ? `/core/keepers?league=${encodeURIComponent(id)}` : null
}

/* ── Next year's picks ────────────────────────────────────────────────── */

export type SlotTeam = { id: string; wins: number; losses: number; ties: number; pointsFor: number }

/**
 * About where each team drafts next year: the teams that missed the playoffs in reverse order of record
 * (less scoring first on a tie), then the playoff teams the same way. The order most dynasty leagues use,
 * so it is an estimate and is always shown as one: a lottery or a hand-set order can differ.
 */
export function estimatedDraftSlots(teams: readonly SlotTeam[], qualified: ReadonlySet<string>): Map<string, number> {
  if (!teams.some((t) => t.wins + t.losses + t.ties > 0)) return new Map()
  const rate = (t: SlotTeam) => (t.wins + t.ties / 2) / Math.max(1, t.wins + t.losses + t.ties)
  const last = (t: SlotTeam) => Number(qualified.has(t.id))
  const worstFirst = [...teams].sort((a, b) => last(a) - last(b) || rate(a) - rate(b) || a.pointsFor - b.pointsFor || a.id.localeCompare(b.id))
  return new Map(worstFirst.map((t, i) => [t.id, i + 1]))
}

/** Your best pick in the next draft, or `none` when every pick is on file and none is yours. */
export function bestNextPick(args: {
  picks: ReadonlyArray<{ season: number; round: number; ownerTeamId: string; originalTeamId: string }>
  season: number
  teamId: string
  slots: ReadonlyMap<string, number>
  /** Every pick of that draft is listed. False: an empty answer means "not on file", not "no picks". */
  complete: boolean
}): NextPick | 'none' | null {
  const mine = args.picks
    .filter((p) => p.season === args.season && p.ownerTeamId === args.teamId)
    .map((p) => ({ season: p.season, round: p.round, slot: args.slots.get(p.originalTeamId) ?? null }))
    .sort((a, b) => a.round - b.round || (a.slot ?? 999) - (b.slot ?? 999))
  return mine[0] ?? (args.complete ? 'none' : null)
}
