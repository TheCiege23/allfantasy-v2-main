import { NCAAB_ROSTER_SLOTS, NCAAB_SLOT_MAP, resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { SOCCER_ROSTER_SLOTS, resolveSoccerRosterTemplate } from '@/lib/soccer-roster/SoccerRosterTemplates'
/**
 * Sport-specific configuration for redraft leagues.
 * Defines roster slots, scoring defaults, schedule parameters,
 * waiver timing, and playoff structures per sport.
 */
import { DAILY_SPORT_SEASON_SHAPE, playoffStartWeekFor, regularSeasonWeeksFor } from '@/lib/sportConfig/dailySportSeasonShape'
import { getCanonicalRedraftRosterSlotOrder, redraftTeamDefenseEnabled } from '@/lib/league-concepts/redraftDefaults'
import {
  DAILY_REDRAFT_ROSTER_LAYOUTS,
  DAILY_REDRAFT_WAIVER_PROCESSING_DAYS,
  dailyRedraftDraftableRosterSize,
  dailyRedraftFlexDefinitions,
  dailyRedraftReserveCount,
  dailyRedraftStarterSlotOrder,
  dailyRedraftTotalRosterSize,
  type DailyRedraftSport,
} from '@/lib/sportConfig/dailySportRedraftRoster'

export type RedraftSportConfig = {
  sport: string
  label: string
  /** Roster positions for starters */
  starterSlots: string[]
  /** Number of bench slots */
  benchSlots: number
  /** IR slots */
  irSlots: number
  /** Total roster size */
  totalRosterSize: number
  /** Default lineup frequency */
  lineupFrequency: 'weekly' | 'daily'
  /** Default scoring format */
  defaultScoringFormat: string
  /** Supported scoring formats */
  supportedScoringFormats: string[]
  /** Number of regular season weeks */
  regularSeasonWeeks: number
  /** Default playoff start week */
  defaultPlayoffStartWeek: number
  /** Default playoff team count */
  defaultPlayoffTeams: number
  /** Supported playoff sizes */
  supportedPlayoffSizes: number[]
  /** Default team count */
  defaultTeamCount: number
  /** Default draft rounds */
  defaultDraftRounds: number
  /** Default draft timer (seconds) */
  defaultDraftTimerSeconds: number
  /** Default waiver type */
  defaultWaiverType: 'faab' | 'rolling' | 'reverse_standings' | 'fcfs'
  /** Default FAAB budget */
  defaultFaabBudget: number
  /** Default waiver processing days (0=Sun, 1=Mon, ...) */
  defaultWaiverProcessDays: number[]
  /** Default waiver process time (UTC) */
  defaultWaiverProcessTimeUtc: string
  /** Default trade deadline week */
  defaultTradeDeadlineWeek: number
  /** Trade review period (hours) */
  tradeReviewPeriodHours: number
  /** Default matchup format */
  defaultMatchupFormat: 'h2h_points' | 'h2h_categories' | 'total_points' | 'roto'
  /** Supported matchup formats */
  supportedMatchupFormats: string[]
  /** Schedule notes */
  scheduleNotes: string[]
  /** Position eligibility rules */
  flexPositions: Record<string, string[]>
}

/**
 * NFL/NCAAF starters are derived from the redraft contract (lib/league-concepts/redraftDefaults.ts):
 * QB, RB, RB, WR, WR, TE, FLX, K, DEF — no DEF for NCAAF. Restating them here is how ffb371161's cut
 * lineup outlived the contract it was cut from.
 */
function redraftStarterSlots(sport: 'NFL' | 'NCAAF'): string[] {
  return getCanonicalRedraftRosterSlotOrder({
    includeBench: false,
    includeIr: false,
    defenseEnabled: redraftTeamDefenseEnabled(sport),
  })
}

/**
 * NBA / MLB / NHL roster fields come from the one redraft layout (lib/sportConfig/dailySportRedraftRoster.ts):
 * this config is what lineup validation falls back to when a league stores no layout, so it must be
 * the roster a new league is created and bootstrapped with. `extraFlexPositions` are eligibility
 * aliases for non-flex slots (e.g. MLB `OF` also takes LF/CF/RF).
 */
function dailyRosterFields(sport: DailyRedraftSport, extraFlexPositions: Record<string, string[]> = {}) {
  const layout = DAILY_REDRAFT_ROSTER_LAYOUTS[sport]
  const flexPositions: Record<string, string[]> = { ...extraFlexPositions }
  for (const flex of dailyRedraftFlexDefinitions(layout)) flexPositions[flex.slotName] = flex.allowedPositions
  return {
    starterSlots: dailyRedraftStarterSlotOrder(layout),
    benchSlots: layout.benchSlots,
    irSlots: dailyRedraftReserveCount(layout),
    totalRosterSize: dailyRedraftTotalRosterSize(layout),
    defaultDraftRounds: dailyRedraftDraftableRosterSize(layout),
    defaultWaiverProcessDays: [...DAILY_REDRAFT_WAIVER_PROCESSING_DAYS],
    flexPositions,
  }
}

export const REDRAFT_SPORT_CONFIGS: Record<string, RedraftSportConfig> = {
  nfl: {
    sport: 'nfl',
    label: 'NFL',
    starterSlots: redraftStarterSlots('NFL'),
    benchSlots: 6,
    irSlots: 1,
    totalRosterSize: 16,
    lineupFrequency: 'weekly',
    defaultScoringFormat: 'half_ppr',
    supportedScoringFormats: ['ppr', 'half_ppr', 'standard', 'idp'],
    regularSeasonWeeks: 14,
    defaultPlayoffStartWeek: 15,
    defaultPlayoffTeams: 6,
    supportedPlayoffSizes: [4, 6, 8],
    defaultTeamCount: 12,
    defaultDraftRounds: 15,
    defaultDraftTimerSeconds: 90,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessDays: [3], // Wednesday
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 11,
    tradeReviewPeriodHours: 24,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'h2h_categories', 'total_points'],
    scheduleNotes: [
      'NFL season: Weeks 1-18 (17 game weeks + 1 bye per team)',
      'Fantasy regular season typically Weeks 1-14, playoffs Weeks 15-17',
      'Thursday Night Football starts each week — early locks',
      'Monday Night Football ends each week — stat corrections Tuesday',
    ],
    flexPositions: {
      FLX: ['RB', 'WR', 'TE'],
      FLEX: ['RB', 'WR', 'TE'],
      SF: ['QB', 'RB', 'WR', 'TE'],
      SUPERFLEX: ['QB', 'RB', 'WR', 'TE'],
      SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
    },
  },
  nba: {
    sport: 'nba',
    ...dailyRosterFields('NBA'),
    label: 'NBA',
    lineupFrequency: 'daily',
    defaultScoringFormat: 'points',
    supportedScoringFormats: ['points', 'categories_9cat', 'categories_8cat'],
    regularSeasonWeeks: regularSeasonWeeksFor('NBA'),
    defaultPlayoffStartWeek: playoffStartWeekFor('NBA'),
    defaultPlayoffTeams: DAILY_SPORT_SEASON_SHAPE.NBA.playoffTeams,
    supportedPlayoffSizes: [4, 6, 8],
    defaultTeamCount: 12,
    defaultDraftTimerSeconds: 60,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 16,
    tradeReviewPeriodHours: 24,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'h2h_categories', 'roto'],
    scheduleNotes: [
      'NBA uses daily lineups — managers set lineups each day',
      'Weekly scoring aggregates daily totals for matchup results',
      'All-Star break (mid-February) reduces slate for ~1 week',
      'Back-to-backs affect player availability — bench depth critical',
    ],
  },
  mlb: {
    sport: 'mlb',
    ...dailyRosterFields('MLB', { OF: ['OF', 'LF', 'CF', 'RF'] }),
    label: 'MLB',
    lineupFrequency: 'daily',
    defaultScoringFormat: 'points',
    supportedScoringFormats: ['points', 'categories_5x5', 'categories_6x6'],
    regularSeasonWeeks: regularSeasonWeeksFor('MLB'),
    defaultPlayoffStartWeek: playoffStartWeekFor('MLB'),
    defaultPlayoffTeams: DAILY_SPORT_SEASON_SHAPE.MLB.playoffTeams,
    supportedPlayoffSizes: [4, 6, 8],
    defaultTeamCount: 12,
    defaultDraftTimerSeconds: 60,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 17,
    tradeReviewPeriodHours: 24,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'h2h_categories', 'roto'],
    scheduleNotes: [
      'MLB uses daily lineups — critical for pitcher streaming',
      'Weekly scoring aggregates daily totals',
      'All-Star break (~week 11) has reduced games',
      'Doubleheaders can spike daily scoring significantly',
      'September callups expand available player pool',
    ],
  },
  nhl: {
    sport: 'nhl',
    ...dailyRosterFields('NHL'),
    label: 'NHL',
    lineupFrequency: 'daily',
    defaultScoringFormat: 'points',
    supportedScoringFormats: ['points', 'categories'],
    regularSeasonWeeks: regularSeasonWeeksFor('NHL'),
    defaultPlayoffStartWeek: playoffStartWeekFor('NHL'),
    defaultPlayoffTeams: DAILY_SPORT_SEASON_SHAPE.NHL.playoffTeams,
    supportedPlayoffSizes: [4, 6, 8],
    defaultTeamCount: 12,
    defaultDraftTimerSeconds: 60,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 17,
    tradeReviewPeriodHours: 24,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'h2h_categories', 'roto'],
    scheduleNotes: [
      'NHL uses daily lineups — goalie starts are critical decisions',
      'Overtime and shootout scoring counts',
      'Trade deadline shifts roster values significantly',
    ],
  },
  ncaaf: {
    sport: 'ncaaf',
    label: 'College Football',
    // No DEF starter: no college team defense exists to draft (see redraftTeamDefenseEnabled).
    starterSlots: redraftStarterSlots('NCAAF'),
    benchSlots: 8,
    irSlots: 1,
    totalRosterSize: 17,
    lineupFrequency: 'weekly',
    defaultScoringFormat: 'half_ppr',
    supportedScoringFormats: ['ppr', 'half_ppr', 'standard'],
    // A 4-team bracket plays weeks 12-13 — NCAAF brackets end on week 13 (ncaafPlayoffWindow.ts).
    regularSeasonWeeks: 11,
    defaultPlayoffStartWeek: 12,
    defaultPlayoffTeams: 4,
    supportedPlayoffSizes: [4, 6],
    defaultTeamCount: 12,
    defaultDraftRounds: 16,
    defaultDraftTimerSeconds: 90,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessDays: [0], // Sunday
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 9,
    tradeReviewPeriodHours: 24,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'total_points'],
    scheduleNotes: [
      'Saturday-focused schedule with occasional weeknight games',
      'Bye weeks less uniform than NFL — check schedule carefully',
      'Conference championship weeks and bowl games extend season',
      'Shorter season means faster standings changes',
    ],
    flexPositions: {
      FLX: ['RB', 'WR', 'TE'],
      FLEX: ['RB', 'WR', 'TE'],
      SF: ['QB', 'RB', 'WR', 'TE'],
      SUPERFLEX: ['QB', 'RB', 'WR', 'TE'],
      SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
    },
  },
  /*
   * 🛑 COLLEGE BASKETBALL WAS A COPY OF NBA'S LINEUP, AND ITS PLAYERS ARE NOT LISTED THAT WAY (2026-11-29).
   * The feed gives NCAAB players G, F or C — 21,667 of 21,995 Rolling Insights rows in production — while
   * this config started PG, SG, SF, PF, C and let UTIL take only PG/SG/SF/PF/C. So a G or F player could start
   * nowhere but a G or F slot: every UTIL refused him, and a default lineup could not be filled at all. The
   * roster editor's own college template (NcaabRosterTemplates.ts) already had it right — G, F, C and a UTIL
   * that takes any of them — and production's NCAAB league shows the damage: about five guards per team
   * stacked into a two-guard G slot, almost nobody in UTIL. The defaults now ARE that template, and every
   * slot's eligibility comes from its slot map, so UTIL takes G, F and C.
   */
  ncaab: {
    sport: 'ncaab',
    label: 'College Basketball',
    starterSlots: (() => {
      const slots = resolveNcaabRosterTemplate('redraft').slots
      return (['G', 'F', 'C', 'UTIL'] as const).flatMap((k) => Array.from({ length: slots[k] ?? 0 }, () => k))
    })(),
    benchSlots: resolveNcaabRosterTemplate('redraft').slots.BN ?? 5,
    irSlots: resolveNcaabRosterTemplate('redraft').slots.IL ?? 2,
    totalRosterSize: Object.entries(resolveNcaabRosterTemplate('redraft').slots).filter(([k]) => k !== 'IL').reduce((n, [, c]) => n + c, 0),
    lineupFrequency: 'daily',
    defaultScoringFormat: 'points',
    supportedScoringFormats: ['points', 'categories'],
    regularSeasonWeeks: 16,
    defaultPlayoffStartWeek: 17,
    defaultPlayoffTeams: 4,
    supportedPlayoffSizes: [4, 6],
    defaultTeamCount: 10,
    defaultDraftRounds: 12,
    defaultDraftTimerSeconds: 60,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessDays: [1],
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 12,
    tradeReviewPeriodHours: 24,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'h2h_categories'],
    scheduleNotes: [
      'College basketball has daily lineups',
      'Conference tournaments and March Madness create scheduling variance',
      'Eliminated tournament teams stop scoring — bench depth critical',
      'Smaller rosters mean each start slot is high-value',
    ],
    flexPositions: {
      // Every playable slot the college editor offers, with its own eligibility (UTIL takes G, F and C).
      ...Object.fromEntries(
        NCAAB_ROSTER_SLOTS.filter((slot) => (slot.category === 'offense' || slot.category === 'flex') && slot.eligiblePositions.length > 0)
          .map((slot) => [slot.key, [...slot.eligiblePositions]]),
      ),
      // PG/SG/SF/PF stay exact: a player listed only "G" is not invented into a point guard
      // (zombie/recorded-box-score-replay.test.ts pins that rule). UTIL, G and F are what take him.
      G: NCAAB_SLOT_MAP.get('G')!.eligiblePositions,
      F: NCAAB_SLOT_MAP.get('F')!.eligiblePositions,
    },
  },
  /*
   * 🛑 SOCCER'S LINEUP RULES REFUSED THE PLAYERS ITS FEED SUPPLIES (2026-11-29). Rolling Insights lists soccer
   * players as "Defender", "Midfielder", "Forward", "Goalkeeper" (4,334 of 5,071 production rows with a
   * position), and this config had no eligibility at all: a slot took only its own exact token, so every one
   * of them was `starter_position_ineligible`. And its lineup (GK, 3-3-3, 5 BN) matched neither the roster
   * editor's soccer template (GK, 3-4-3, 4 BN — what a league is created with) nor the creation defaults.
   * The defaults now ARE the editor's redraft template, and each slot takes its slot map's positions plus
   * the feed's full words.
   */
  soccer: {
    sport: 'soccer',
    label: 'Soccer',
    starterSlots: (() => {
      const slots = resolveSoccerRosterTemplate('redraft').slots
      return (['GK', 'DEF', 'MID', 'FWD'] as const).flatMap((k) => Array.from({ length: slots[k] ?? 0 }, () => k))
    })(),
    benchSlots: resolveSoccerRosterTemplate('redraft').slots.BN ?? 4,
    irSlots: resolveSoccerRosterTemplate('redraft').slots.IR ?? 1,
    totalRosterSize: Object.entries(resolveSoccerRosterTemplate('redraft').slots).filter(([k]) => k !== 'IR').reduce((n, [, c]) => n + c, 0),
    lineupFrequency: 'weekly',
    defaultScoringFormat: 'points',
    supportedScoringFormats: ['points'],
    regularSeasonWeeks: 34,
    defaultPlayoffStartWeek: 35,
    defaultPlayoffTeams: 4,
    supportedPlayoffSizes: [4, 6],
    defaultTeamCount: 10,
    defaultDraftRounds: 15,
    defaultDraftTimerSeconds: 90,
    defaultWaiverType: 'faab',
    defaultFaabBudget: 100,
    defaultWaiverProcessDays: [2], // Tuesday
    defaultWaiverProcessTimeUtc: '10:00',
    defaultTradeDeadlineWeek: 28,
    tradeReviewPeriodHours: 48,
    defaultMatchupFormat: 'h2h_points',
    supportedMatchupFormats: ['h2h_points', 'total_points'],
    scheduleNotes: [
      'Matchweek-based scoring (Sat-Mon typically)',
      'International breaks create 2-week gaps',
      'Double gameweeks: some teams play twice — huge scoring potential',
      'Blank gameweeks: some teams don\'t play — bench depth critical',
      'Transfer windows affect player availability mid-season',
    ],
    flexPositions: (() => {
      // The feed's full words, alongside each slot map's own codes (the editor's slot list).
      const words: Record<string, string[]> = { GK: ['GOALKEEPER'], DEF: ['DEFENDER'], MID: ['MIDFIELDER'], FWD: ['FORWARD', 'ATTACKER'] }
      const out: Record<string, string[]> = {}
      for (const slot of SOCCER_ROSTER_SLOTS) {
        if ((slot.category !== 'offense' && slot.category !== 'flex') || slot.eligiblePositions.length === 0) continue
        const base = [...slot.eligiblePositions]
        out[slot.key] = [...new Set([...base, ...base.flatMap((pos) => words[pos] ?? [])])]
      }
      // Creation writes the goalkeeper slot as GKP (the registry's name); it is the same slot.
      if (out.GK) out.GKP = out.GK
      return out
    })(),
  },
}

export function getRedraftSportConfig(sport: string): RedraftSportConfig {
  const key = sport.toLowerCase().replace(/[^a-z]/g, '')
  return REDRAFT_SPORT_CONFIGS[key] ?? REDRAFT_SPORT_CONFIGS.nfl
}

export function getAllRedraftSportKeys(): string[] {
  return Object.keys(REDRAFT_SPORT_CONFIGS)
}
