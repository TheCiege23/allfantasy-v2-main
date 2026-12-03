/**
 * The Chopped Hall of Fame (2026-12-03): a Guilly league's records across every season it has played here,
 * worked out at read time from rows the chop already stores. No table of its own and nothing written — the
 * loader (./hallOfFameLoad.ts) gathers the rows, this file is the rules. Pure and client-safe.
 *
 * ⚠ MANAGERS ARE MATCHED ACROSS SEASONS BY OWNER, NEVER BY ROSTER ID. Each season has its own season
 * rosters (`RedraftRoster`), so a roster id names one team in one year; the same person carries the same
 * owner key (`managerUserId ?? ownerId`) every year. Every input below is already in owner keys — the loader
 * translates — so a record held across two years is one manager's, not two teams'.
 *
 * The records, and what each one means exactly:
 *   - champions          one per season with a champion on record (`LeagueChampionship`), newest first.
 *   - longestSurvivor    the most weeks a manager stayed alive in ONE season: weeks scored and not chopped.
 *   - closestEscape      the smallest margin a survivor stayed above the chop in a chop week. The margin is
 *                        measured against the HIGHEST chopped score that week — the score that was chopped —
 *                        not the engine's stored `marginAboveChopLine`, which is measured from the lowest
 *                        survivor and so is 0 for somebody every single week.
 *   - biggestCollapse    the largest drop from a manager's previous week to the week they were chopped.
 *   - dangerZoneEscapes  the most chop weeks survived from inside the danger zone, all seasons together.
 *   - comebacks          every team that came back through Redemption (`redemption_returned`).
 *   - pickemLeader       the all-time "Who's next?" leader: correct calls across every season.
 *
 * A season counts as finished when its champion is on record or its Guilly season is marked complete. A
 * league with no finished season still gets its records — they are records so far — and a league with no
 * weeks at all gets an empty Hall of Fame (`isEmpty`), never an error.
 */

export type HofWeekRow = {
  /** The manager: `managerUserId ?? ownerId`, the same key every season. */
  ownerKey: string
  /** The scoring period (the week; in a two-week league the period's last week). */
  period: number
  score: number
  chopped: boolean
  /** The engine's own danger-zone flag; null when not stored (the rule below then decides). */
  inDangerZone?: boolean | null
}

export type HofSeasonInput = {
  season: number
  finished: boolean
  champion: { ownerKey: string; pointsFor: number | null } | null
  weeks: HofWeekRow[]
}

export type HofPick = { season: number; week: number; pickerKey: string; pickedKey: string; at: string }
export type HofComeback = { ownerKey: string; season: number | null; week: number }

export type HallOfFameInput = {
  seasons: HofSeasonInput[]
  picks?: HofPick[]
  comebacks?: HofComeback[]
  /** Owner key -> the name to show. A key with no name shows `MANAGER_FALLBACK`. */
  names?: ReadonlyMap<string, string>
}

type Who = { ownerKey: string; name: string }

export type HallOfFame = {
  seasonsTracked: number
  finishedSeasons: number
  /** No weeks and no champions anywhere: the page says so rather than drawing empty records. */
  isEmpty: boolean
  champions: Array<Who & { season: number; pointsFor: number | null }>
  /** Managers with more than one title, most first. */
  dynasties: Array<Who & { titles: number; seasons: number[] }>
  longestSurvivor: (Who & { season: number; weeks: number; champion: boolean }) | null
  closestEscape: (Who & { season: number; week: number; score: number; choppedScore: number; margin: number }) | null
  biggestCollapse: (Who & { season: number; week: number; priorWeek: number; priorScore: number; choppedScore: number; drop: number }) | null
  dangerZoneEscapes: (Who & { escapes: number }) | null
  comebacks: Array<Who & { season: number | null; week: number }>
  pickemLeader: (Who & { correct: number; settled: number }) | null
}

export const MANAGER_FALLBACK = 'A manager'

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * The danger zone when the engine did not store it: the bottom quarter of the week's field, not chopped —
 * the definition ./GuillotineEliminationEngine.ts writes into the survival log.
 */
export function dangerZoneFor(week: readonly HofWeekRow[]): Set<string> {
  const ordered = [...week].sort((a, b) => b.score - a.score || a.ownerKey.localeCompare(b.ownerKey))
  const from = Math.floor(ordered.length * 0.75)
  return new Set(ordered.filter((r, i) => !r.chopped && i >= from).map((r) => r.ownerKey))
}

function byPeriod(rows: readonly HofWeekRow[]): Map<number, HofWeekRow[]> {
  const out = new Map<number, HofWeekRow[]>()
  for (const r of rows) out.set(r.period, [...(out.get(r.period) ?? []), r])
  return out
}

export function buildHallOfFame(input: HallOfFameInput): HallOfFame {
  const nameOf = (ownerKey: string) => input.names?.get(ownerKey) ?? MANAGER_FALLBACK
  const who = (ownerKey: string): Who => ({ ownerKey, name: nameOf(ownerKey) })
  const seasons = [...input.seasons].sort((a, b) => a.season - b.season)

  const champions = seasons
    .filter((s) => s.champion)
    .map((s) => ({ ...who(s.champion!.ownerKey), season: s.season, pointsFor: s.champion!.pointsFor }))
    .reverse()

  const titles = new Map<string, number[]>()
  for (const c of champions) titles.set(c.ownerKey, [...(titles.get(c.ownerKey) ?? []), c.season])
  const dynasties = [...titles]
    .filter(([, s]) => s.length > 1)
    .map(([ownerKey, s]) => ({ ...who(ownerKey), titles: s.length, seasons: [...s].sort((a, b) => a - b) }))
    .sort((a, b) => b.titles - a.titles || a.seasons[0]! - b.seasons[0]! || a.ownerKey.localeCompare(b.ownerKey))

  let longestSurvivor: HallOfFame['longestSurvivor'] = null
  let closestEscape: HallOfFame['closestEscape'] = null
  let biggestCollapse: HallOfFame['biggestCollapse'] = null
  const escapes = new Map<string, number>()

  for (const s of seasons) {
    const weeks = byPeriod(s.weeks)

    // Longest survivor: weeks alive. Ties go to the earlier season (they set it first), then the champion.
    const alive = new Map<string, number>()
    for (const r of s.weeks) if (!r.chopped) alive.set(r.ownerKey, (alive.get(r.ownerKey) ?? 0) + 1)
    for (const [ownerKey, n] of [...alive].sort((a, b) => a[0].localeCompare(b[0]))) {
      const champion = s.champion?.ownerKey === ownerKey
      if (!longestSurvivor || n > longestSurvivor.weeks || (n === longestSurvivor.weeks && longestSurvivor.season === s.season && champion && !longestSurvivor.champion)) {
        longestSurvivor = { ...who(ownerKey), season: s.season, weeks: n, champion }
      }
    }

    for (const [period, rows] of [...weeks].sort((a, b) => a[0] - b[0])) {
      const choppedRows = rows.filter((r) => r.chopped)
      if (choppedRows.length === 0) continue // a week without a chop has no escape and no danger to survive
      const cut = Math.max(...choppedRows.map((r) => r.score))
      const stored = rows.some((r) => r.inDangerZone != null)
      const computed = stored ? null : dangerZoneFor(rows)
      for (const r of rows) {
        if (r.chopped) continue
        const margin = round1(r.score - cut)
        if (margin >= 0 && (!closestEscape || margin < closestEscape.margin)) {
          closestEscape = { ...who(r.ownerKey), season: s.season, week: period, score: r.score, choppedScore: cut, margin }
        }
        if (stored ? r.inDangerZone === true : computed!.has(r.ownerKey)) escapes.set(r.ownerKey, (escapes.get(r.ownerKey) ?? 0) + 1)
      }
    }

    // Biggest collapse: the chop week's score against the same manager's previous scored week.
    for (const r of s.weeks) {
      if (!r.chopped) continue
      const prior = s.weeks
        .filter((x) => x.ownerKey === r.ownerKey && x.period < r.period)
        .sort((a, b) => b.period - a.period)[0]
      if (!prior) continue
      const drop = round1(prior.score - r.score)
      if (drop > 0 && (!biggestCollapse || drop > biggestCollapse.drop)) {
        biggestCollapse = { ...who(r.ownerKey), season: s.season, week: r.period, priorWeek: prior.period, priorScore: prior.score, choppedScore: r.score, drop }
      }
    }
  }

  const topEscape = [...escapes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
  const dangerZoneEscapes = topEscape ? { ...who(topEscape[0]), escapes: topEscape[1] } : null

  const comebacks = [...(input.comebacks ?? [])]
    .sort((a, b) => (b.season ?? 0) - (a.season ?? 0) || b.week - a.week || a.ownerKey.localeCompare(b.ownerKey))
    .map((c) => ({ ...who(c.ownerKey), season: c.season, week: c.week }))

  const pickemLeader = pickemLeaderFor(input.picks ?? [], seasons)

  return {
    seasonsTracked: seasons.length,
    finishedSeasons: seasons.filter((s) => s.finished || s.champion).length,
    isEmpty: champions.length === 0 && seasons.every((s) => s.weeks.length === 0),
    champions,
    dynasties,
    longestSurvivor,
    closestEscape,
    biggestCollapse,
    dangerZoneEscapes,
    comebacks,
    pickemLeader: pickemLeader ? { ...who(pickemLeader.ownerKey), correct: pickemLeader.correct, settled: pickemLeader.settled } : null,
  }

  function pickemLeaderFor(picks: readonly HofPick[], all: readonly HofSeasonInput[]) {
    // The latest pick per picker, season and week counts — the rule ./nextChopPick.ts `latestPicks` uses.
    const latest = new Map<string, HofPick>()
    for (const p of picks) {
      const key = `${p.pickerKey}:${p.season}:${p.week}`
      const prior = latest.get(key)
      if (!prior || p.at > prior.at) latest.set(key, p)
    }
    const choppedIn = new Map<string, Set<string>>()
    for (const s of all) for (const r of s.weeks) if (r.chopped) {
      const key = `${s.season}:${r.period}`
      choppedIn.set(key, (choppedIn.get(key) ?? new Set()).add(r.ownerKey))
    }
    const rows = new Map<string, { ownerKey: string; correct: number; settled: number }>()
    for (const p of latest.values()) {
      const fell = choppedIn.get(`${p.season}:${p.week}`)
      if (!fell) continue
      const row = rows.get(p.pickerKey) ?? { ownerKey: p.pickerKey, correct: 0, settled: 0 }
      row.settled += 1
      if (fell.has(p.pickedKey)) row.correct += 1
      rows.set(p.pickerKey, row)
    }
    // Most right, then fewer picks to get there, then a stable key — ./nextChopPick.ts's order. Nobody right: no leader.
    const best = [...rows.values()].sort((a, b) => b.correct - a.correct || a.settled - b.settled || a.ownerKey.localeCompare(b.ownerKey))[0]
    return best && best.correct > 0 ? best : null
  }
}
