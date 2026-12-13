import { getZombieCreationProfile, ZOMBIE_DEFAULT_MANAGERS } from './creationPolicy'
/**
 * Sport-specific season schedule for Zombie leagues.
 *
 * Zombie leagues have NO fantasy playoffs. Every week is a regular head-to-head week, and the season
 * runs the sport's full regular-season calendar (`getZombieCreationProfile(sport).scoringPeriods`,
 * the shared platform profile), so the last Zombie week ends before that sport's real playoffs begin.
 * Serums are never frozen by calendar phase: the only serum cut-off is a Horde victory
 * (lib/zombie/hordeTakeover.ts `serumAwardsOpen`).
 */

type ZombieSeasonPhase = 'setup' | 'early' | 'mid' | 'late' | 'finale' | 'complete'
type PhaseCopy = { early: string; mid: string; late: string; finale: string }

type ZombieSportSchedule = {
  sport: string
  label: string
  /** Last Zombie week = the sport's final regular-season week. No playoffs follow inside the league. */
  totalWeeks: number
  /** Week infection mechanics begin (usually week 1) */
  infectionStartWeek: number
  /** Always false: Zombie leagues never run fantasy playoffs. */
  hasPlayoffs: false
  /** Default managers per league; independent of the scoring calendar */
  defaultTeamCount: number
  /** Resolution day of the week (0=Sun, 1=Mon, ..., 6=Sat) */
  resolutionDayOfWeek: number
  /** Ambush deadline day of week */
  ambushDeadlineDayOfWeek: number
  /** Cron hour (UTC) for automation tick */
  automationHourUtc: number
  /** Weekly update default day of week */
  weeklyUpdateDayOfWeek: number
  /** Contiguous phases covering week 1..totalWeeks (flavor only; no rule changes by phase) */
  phases: Array<{ phase: ZombieSeasonPhase; startWeek: number; endWeek: number; label: string; description: string }>
  /** Known bye/break weeks where scoring pauses */
  breakWeeks: number[]
  /** Notes for commissioners */
  notes: string[]
}

/** Splits the regular season into four contiguous flavor phases ending exactly at `totalWeeks`. */
export function buildZombiePhases(totalWeeks: number, copy: PhaseCopy): ZombieSportSchedule['phases'] {
  if (!Number.isInteger(totalWeeks) || totalWeeks < 4) throw new Error('A Zombie season needs at least 4 weeks.')
  const earlyEnd = Math.max(1, Math.round(totalWeeks * 0.25))
  const midEnd = Math.max(earlyEnd + 1, Math.round(totalWeeks * 0.55))
  const lateEnd = Math.max(midEnd + 1, Math.min(totalWeeks - 1, Math.round(totalWeeks * 0.8)))
  return [
    { phase: 'early', startWeek: 1, endWeek: earlyEnd, label: 'Outbreak', description: copy.early },
    { phase: 'mid', startWeek: earlyEnd + 1, endWeek: midEnd, label: 'Spread', description: copy.mid },
    { phase: 'late', startWeek: midEnd + 1, endWeek: lateEnd, label: 'Siege', description: copy.late },
    { phase: 'finale', startWeek: lateEnd + 1, endWeek: totalWeeks, label: 'Last Stand', description: copy.finale },
  ]
}

const FINALE = (sport: string) => `Final regular-season weeks. No playoffs: the season ends before the ${sport} playoffs.`
const NO_PLAYOFFS_NOTE = 'No fantasy playoffs. Every week is a regular matchup and the season ends before the real playoffs begin.'

function schedule(key: string, label: string, profileSport: string, base: Omit<ZombieSportSchedule, 'sport' | 'label' | 'totalWeeks' | 'infectionStartWeek' | 'hasPlayoffs' | 'defaultTeamCount' | 'phases'>, copy: Omit<PhaseCopy, 'finale'>): ZombieSportSchedule {
  const totalWeeks = getZombieCreationProfile(profileSport).scoringPeriods
  return { sport: key, label, totalWeeks, infectionStartWeek: 1, hasPlayoffs: false, defaultTeamCount: ZOMBIE_DEFAULT_MANAGERS,
    phases: buildZombiePhases(totalWeeks, { ...copy, finale: FINALE(label) }), ...base, notes: [NO_PLAYOFFS_NOTE, ...base.notes] }
}

const ZOMBIE_SEASON_SCHEDULES: Record<string, ZombieSportSchedule> = {
  nfl: schedule('nfl', 'NFL', 'NFL', {
    resolutionDayOfWeek: 2, ambushDeadlineDayOfWeek: 3, automationHourUtc: 14, weeklyUpdateDayOfWeek: 2,
    breakWeeks: [], // individual player byes are handled by lineups
    notes: [
      'NFL weeks run Thursday-Monday. Resolution on Tuesday after stat corrections.',
      'Runs all 18 NFL regular-season weeks; the NFL playoffs start after Week 18.',
      'Bye weeks affect individual players but not the zombie scoring week.',
    ],
  }, { early: 'Infection begins. First Zombies emerge.', mid: 'Horde grows. Weapons and serums appear.', late: 'Survivors consolidate. Combat intensifies.' }),
  nba: schedule('nba', 'NBA', 'NBA', {
    resolutionDayOfWeek: 1, ambushDeadlineDayOfWeek: 2, automationHourUtc: 14, weeklyUpdateDayOfWeek: 1,
    breakWeeks: [10],
    notes: [
      'NBA uses daily lineups. Weekly aggregate determines matchup winners.',
      'All-Star break (approx week 10) has reduced slates.',
      'Trade deadline (approx week 12-13) can shift roster values significantly.',
    ],
  }, { early: 'Infection begins. Daily lineups critical.', mid: 'Horde grows. Back-to-backs create scoring variance.', late: 'Trade deadline reshuffles values. Survivors dig in.' }),
  mlb: schedule('mlb', 'MLB', 'MLB', {
    resolutionDayOfWeek: 1, ambushDeadlineDayOfWeek: 2, automationHourUtc: 14, weeklyUpdateDayOfWeek: 1,
    breakWeeks: [11],
    notes: [
      'MLB uses daily lineups. Weekly aggregate determines matchup winners.',
      'All-Star break (approx week 11) has no games for ~4 days.',
      'Doubleheaders can create massive single-day scoring spikes.',
    ],
  }, { early: 'Infection begins. Pitcher streaming matters.', mid: 'Mid-season form. Doubleheaders create spikes.', late: 'Trade deadline reshuffles. Pennant race intensity.' }),
  nhl: schedule('nhl', 'NHL', 'NHL', {
    resolutionDayOfWeek: 1, ambushDeadlineDayOfWeek: 2, automationHourUtc: 14, weeklyUpdateDayOfWeek: 1,
    breakWeeks: [],
    notes: [
      'NHL uses daily lineups. Goalie decisions drive scoring variance.',
      'Trade deadline (approx week 14) can shift roster values.',
      'Overtime and shootout goals count toward fantasy scoring.',
    ],
  }, { early: 'Infection begins. Goalie starts critical.', mid: 'Horde expands. Condensed schedule periods.', late: 'Trade deadline impact. Survivors dig in.' }),
  ncaaf: schedule('ncaaf', 'College Football', 'NCAAF', {
    resolutionDayOfWeek: 0, ambushDeadlineDayOfWeek: 1, automationHourUtc: 16, weeklyUpdateDayOfWeek: 0,
    breakWeeks: [],
    notes: [
      'College football is Saturday-focused. Resolution on Sunday.',
      'The current college football profile has 15 scoring periods and ends before bowl season and the College Football Playoff.',
    ],
  }, { early: 'Infection begins. Early-season chaos.', mid: 'Conference play heats up. Horde grows.', late: 'Rivalry weeks. Survivors cling on.' }),
  ncaab: schedule('ncaab', 'College Basketball', 'NCAAB', {
    resolutionDayOfWeek: 1, ambushDeadlineDayOfWeek: 2, automationHourUtc: 14, weeklyUpdateDayOfWeek: 1,
    breakWeeks: [],
    notes: [
      'College basketball uses daily lineups.',
      'The season ends before the NCAA Tournament (March Madness).',
      'Default field: 20 managers. Review roster depth and infection pressure when changing field size.',
    ],
  }, { early: 'Infection begins. Non-conference play.', mid: 'Conference play. Upsets create scoring spikes.', late: 'Conference races tighten. Survivors fight for position.' }),
  soccer: schedule('soccer', 'Soccer', 'SOCCER', {
    resolutionDayOfWeek: 2, ambushDeadlineDayOfWeek: 3, automationHourUtc: 14, weeklyUpdateDayOfWeek: 2,
    breakWeeks: [], // Matchweeks already exclude calendar gaps; do not skip scoring rounds.
    notes: [
      'Soccer follows matchweeks (Sat-Mon). Resolution on Tuesday.',
      'Competition calendars differ. International breaks are calendar gaps, not skipped matchweek numbers.',
      'Double and blank gameweeks test bench depth.',
    ],
  }, { early: 'Infection begins. Matchweek rhythm establishes.', mid: 'International breaks. Double gameweeks create spikes.', late: 'Transfer window reshuffles. Blank gameweeks test depth.' }),
}

export function getZombieSeasonSchedule(sport: string): ZombieSportSchedule {
  const key = sport.toLowerCase().replace(/[^a-z]/g, '')
  return ZOMBIE_SEASON_SCHEDULES[key] ?? ZOMBIE_SEASON_SCHEDULES.nfl
}

/**
 * The last week an imported league's outbreak runs: its own regular season, never past the Zombie schedule a
 * native league of that sport plays. The in-place conversion copies the provider's schedule through this week
 * and the takeover refuses any matchup after it, so both must read this one function.
 *
 * Until 2026-12-13 both capped at `seasonLength` in sportRulesConfig, a hand-kept number shorter than the real
 * schedule in five sports (NFL 17 vs 18, NBA 23 vs 25, MLB 23 vs 27, NHL 23 vs 28, NCAAF 14 vs 15), so an
 * imported league without playoffs lost its last 1-5 weeks.
 */
export function importedZombieFinalWeek(sport: string, season: { totalWeeks: number; playoffStartWeek: number }): number {
  return Math.min(season.totalWeeks, season.playoffStartWeek - 1, getZombieSeasonSchedule(sport).totalWeeks)
}

export function getCurrentPhase(sport: string, week: number): ZombieSeasonPhase {
  const schedule = getZombieSeasonSchedule(sport)
  for (const phase of schedule.phases) {
    if (week >= phase.startWeek && week <= phase.endWeek) return phase.phase
  }
  if (week > schedule.totalWeeks) return 'complete'
  return 'setup'
}

/** Summary for display in UI */
export function getScheduleSummary(sport: string): {
  totalWeeks: number
  phases: Array<{ label: string; weeks: string; description: string }>
  breakWeeks: number[]
  notes: string[]
} {
  const s = getZombieSeasonSchedule(sport)
  return {
    totalWeeks: s.totalWeeks,
    phases: s.phases.map((p) => ({ label: p.label, weeks: `Wk ${p.startWeek}-${p.endWeek}`, description: p.description })),
    breakWeeks: s.breakWeeks,
    notes: s.notes,
  }
}
