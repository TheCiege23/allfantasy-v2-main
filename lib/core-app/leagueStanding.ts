/**
 * WHERE YOU STAND IN EACH LEAGUE, IN ONE WORD (owner, 2026-12-01: "the system needs to do a better
 * job telling managers what leagues they have an active chance to make the playoffs in or what
 * leagues they are 'alive' in when it comes to guillotine leagues. Right now the system doesn't
 * show a significant difference").
 *
 * The facts already existed and were never put on the list: `myLeagues.ts` read the season
 * forecast's playoff odds into `viewerPlayoffOdds` and used them only to SORT, and a chopped
 * guillotine team showed a grey "ELIMINATED" chip that the quiet tier hid altogether. A league you
 * are fighting for and a league you are out of looked the same.
 *
 * PURE. Nothing invented: no odds on file → no playoff word at all (a record is not a forecast).
 *
 * ⚠ THE ODDS ARE A SIMULATION, NOT A CLINCH. 100% from a forecast is not "mathematically clinched",
 * so the extremes read "Playoff lock" and "Out of the race", never "Clinched"/"Eliminated" — those
 * words are kept for the exact standings model, which this list does not run.
 */

export type LeagueStandingKind = 'alive' | 'chopped' | 'lock' | 'in_hunt' | 'bubble' | 'long_shot' | 'out'
export type LeagueStandingTone = 'good' | 'warn' | 'bad'

export type LeagueStanding = {
  kind: LeagueStandingKind
  /** Short, upper-case badge text, e.g. "ALIVE", "IN THE HUNT · 64%". */
  label: string
  tone: LeagueStandingTone
  /** True while you can still win something here — what a sort or filter keys on. */
  live: boolean
}

export const LOCK_AT = 99
export const HUNT_AT = 50
export const BUBBLE_AT = 15
export const OUT_AT = 1

const pct = (n: number) => `${Math.round(n)}%`

export function leagueStanding(input: {
  guillotine: boolean
  /** Your team is out of this league (chopped, or eliminated by the platform). */
  eliminated: boolean
  /** Playoff probability 0–100 from the season forecast; null when none is on file. */
  playoffOdds: number | null | undefined
  /** The season is over, or has not started (pre-draft / drafting) — no race to report. */
  inSeason: boolean
}): LeagueStanding | null {
  if (input.guillotine) {
    if (input.eliminated) return { kind: 'chopped', label: 'CHOPPED', tone: 'bad', live: false }
    return input.inSeason ? { kind: 'alive', label: 'ALIVE', tone: 'good', live: true } : null
  }
  if (input.eliminated) return { kind: 'out', label: 'ELIMINATED', tone: 'bad', live: false }
  if (!input.inSeason) return null
  const odds = input.playoffOdds
  if (typeof odds !== 'number' || !Number.isFinite(odds) || odds < 0 || odds > 100) return null
  if (odds >= LOCK_AT) return { kind: 'lock', label: 'PLAYOFF LOCK', tone: 'good', live: true }
  if (odds >= HUNT_AT) return { kind: 'in_hunt', label: `IN THE HUNT · ${pct(odds)}`, tone: 'good', live: true }
  if (odds >= BUBBLE_AT) return { kind: 'bubble', label: `ON THE BUBBLE · ${pct(odds)}`, tone: 'warn', live: true }
  if (odds >= OUT_AT) return { kind: 'long_shot', label: `LONG SHOT · ${pct(odds)}`, tone: 'warn', live: true }
  return { kind: 'out', label: 'OUT OF THE RACE', tone: 'bad', live: false }
}
