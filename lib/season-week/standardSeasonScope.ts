/**
 * Which leagues run the standard weekly season — a head-to-head schedule, weeks closed by the
 * finalizer and advanced by the roller, then a playoff bracket and a champion.
 *
 * 🛑 THE SCHEDULE AND PLAYOFF RUNTIMES ACCEPTED ONLY `sport === 'NFL' && format === 'redraft'`.
 * Every NFL keeper, dynasty and best-ball league — each of which gets a `RedraftSeason` with a
 * weekly schedule at draft completion — was refused every hourly roll (`FORMAT_NOT_SUPPORTED`) and
 * sat on week 1 forever: no standings past week 1, no bracket, no champion, no offseason, so no
 * keeper window either. NHL and NCAAB, whose weeks the finalizer can close (#1195, #1203), never
 * advanced for the same reason.
 *
 * Formats with an engine of their own stay out: guillotine, survivor, zombie, big brother and
 * tournament schedule and eliminate by their own rules, and letting the round-robin runtime
 * advance them would fight that engine.
 */
import { canRunSeasonForSport } from '@/lib/sport-scope'

export const STANDARD_WEEKLY_SEASON_FORMATS: ReadonlySet<string> = new Set([
  'redraft',
  'pirate',
  'keeper',
  'dynasty',
  'best_ball',
  'bestball',
  'idp',
  'devy',
  'c2c',
  'salary_cap',
  'salarycap',
])

/** `RedraftSeason.sport` stores config keys (`NCAAFB`); the sport scope speaks `LeagueSport`. */
export function seasonSportToLeagueSport(sport: string | null | undefined): string {
  const u = String(sport ?? '').trim().toUpperCase()
  if (u === 'NCAAFB') return 'NCAAF'
  if (u === 'NCAABB') return 'NCAAB'
  return u
}

export function runsStandardWeeklySeason(sport: string | null | undefined, format: string | null | undefined, season?: number | null): boolean {
  const f = String(format ?? 'redraft').trim().toLowerCase() || 'redraft'
  return canRunSeasonForSport(seasonSportToLeagueSport(sport), season) && STANDARD_WEEKLY_SEASON_FORMATS.has(f)
}

/**
 * Variants whose own engine pairs the teams and writes the season's week, however `League.leagueType` was saved:
 * zombie (`weeklyResolutionEngine`), guillotine (`nativeGuillotineWeek`), Survivor Guilly
 * (`survivor-guillotine/live`), season tournaments (`tournament/seasonScoring`) and, since 2026-12-30, Big Brother
 * (`big-brother/nativeBigBrotherWeek`).
 *
 * 🛑 `survivor` and `tournament_mode` are left out on purpose. Neither of them has an engine that writes
 * the season's week for a league saved as redraft, so it would sit on one week without the standard roller. (A Survivor
 * league created with a season plan is saved as `survivor`; its game moves the week, lib/survivor/survivorSeasonWeek.ts.)
 */
const OWN_WEEK_VARIANTS: ReadonlySet<string> = new Set(['zombie', 'guillotine', 'survivor_guillotine', 'season_tournament', 'big_brother'])

/**
 * The format that decides who runs a league's weeks: pass this, not the saved type alone, to
 * `runsStandardWeeklySeason`.
 *
 * An imported league taken over as Zombie stays `leagueType: 'redraft'`, and every Survivor Guilly and season
 * tournament league is created that way. The type alone made all three look like redraft here: their commissioner was
 * offered "Advance to week N" and "Regenerate schedule" over matchups their own engine had made, and the hourly
 * roller could move a taken-over Zombie league's week before that week had been resolved.
 *
 * It is a rule about WEEKS only. `rules.general.format` stays the saved type, because scoring, trades, waivers and
 * rosters read `=== 'redraft'` from it and a taken-over Zombie league needs all four.
 */
export function weeklySeasonFormat(league: { format?: string | null; variant?: string | null }): string {
  const variant = String(league.variant ?? '').trim().toLowerCase()
  return OWN_WEEK_VARIANTS.has(variant) ? variant : String(league.format ?? '')
}
