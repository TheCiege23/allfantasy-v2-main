import { z } from 'zod'
import { defaultSeasonRules, seasonRulesSchema, SOCCER_TOURNAMENT_ROSTER_SIZE } from './seasonRules'
import { seasonArtworkSchema } from './seasonArtwork'
import { KBI_FORMAT, isFullKingBuffaloField, kbiFieldShape, seededRoomFieldSizes } from './seasonKbi'
import { buildSeasonFormatPreview, SFB16_PREVIEW_RULES, TOURNAMENT_LEAGUE_SIZE, TOURNAMENT_SPORT_FORMATS, type MlbPlanningDates } from './seasonFormatPreview'
import { DAILY_REDRAFT_ROSTER_LAYOUTS, dailyRedraftDraftableRosterSize } from '@/lib/sportConfig/dailySportRedraftRoster'

const cutSchema = z.object({
  advance: z.number().int().min(8).max(191).optional(),
  automaticPerLeague: z.number().int().min(0).max(14),
})
const competitionSchema = z.object({
  format: z.literal(KBI_FORMAT).optional(),
  openingLeagues: z.number().int().min(1).max(24).optional(),
  qualifierLeagues: z.number().int().min(1).max(24).optional(),
  finalLeagues: z.number().int().min(1).max(24).optional(),
  firstCut: cutSchema,
  secondCut: cutSchema,
  draftOrder: z.enum(['best_seed_first', 'best_seed_last']),
  finalTiebreaker: z.literal('frozen_draw'),
})
type Competition = z.infer<typeof competitionSchema>

export function defaultSeasonCompetition(): Competition {
  return {
    firstCut: { automaticPerLeague: 0 },
    secondCut: { automaticPerLeague: 0 },
    draftOrder: 'best_seed_first',
    finalTiebreaker: 'frozen_draw',
  }
}

function balancedLeagueCount(entrants: number) {
  return Math.max(1, Math.ceil(entrants / 14), Math.min(Math.floor(entrants / 8), Math.round(entrants / 11)))
}

/** Saved plans without a competition policy retain their original pool and cut rules. */
export function seasonFieldShape(participants: number, competition?: Competition) {
  if (competition?.format === KBI_FORMAT) return kbiFieldShape(participants)
  const legacyLeagueCount = Math.ceil(participants / 32) * 4
  const qualifiers = competition ? competition.firstCut.advance ?? Math.floor(participants / 2) : participants / 2
  const finalists = competition ? competition.secondCut.advance ?? Math.floor(qualifiers / 2) : qualifiers / 2
  return {
    counts: [participants, qualifiers, finalists] as const,
    leagueCounts: competition ? [
      competition.openingLeagues ?? balancedLeagueCount(participants),
      competition.qualifierLeagues ?? balancedLeagueCount(qualifiers),
      competition.finalLeagues ?? balancedLeagueCount(finalists),
    ] as const : [legacyLeagueCount, legacyLeagueCount / 2, legacyLeagueCount / 4] as const,
    bracketWeeks: Math.ceil(Math.log2(finalists)),
  }
}

export const seasonBlueprintSchema = z.object({
  version: z.literal(1).default(1),
  name: z.string().trim().min(3).max(120),
  sport: z.enum(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'NCAAF', 'SOCCER']),
  participants: z.number().int().min(12).max(288),
  competition: competitionSchema.optional(),
  startWeek: z.number().int().min(1).max(30),
  firstCutWeek: z.number().int().min(1).max(30),
  secondCutWeek: z.number().int().min(1).max(30),
  finalWeek: z.number().int().min(1).max(30),
  draftType: z.enum(['snake', 'auction', 'offline', 'auto']),
  scoring: z.enum(['ppr', 'half_ppr', 'standard', 'nba_points']),
  mlbRoto: z.enum(['mlb_5x5_roto', 'mlb_6x6_roto']).optional(),
  rosterSize: z.number().int().min(5).max(20),
  trades: z.boolean(),
  divisions: z.array(z.string().trim().min(1).max(40)).max(8),
  leagueNames: z.array(z.string().trim().min(1).max(60)).max(24),
  artwork: seasonArtworkSchema.optional(),
  tiebreakers: z.array(z.enum(['best_week', 'wins', 'previous_seed', 'points_against'])).min(1).max(3),
  rules: seasonRulesSchema.optional(),
  redraftBufferHours: z.number().int().min(1).max(168),
}).superRefine((c, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message })
  if (!(c.startWeek <= c.firstCutWeek && c.firstCutWeek < c.secondCutWeek && c.secondCutWeek < c.finalWeek)) error('Each scoring stage must finish before the next stage begins.')
  if (c.sport === 'NFL' && c.finalWeek > 18) error('NFL tournaments must end by week 18.')
  if (c.sport === 'NBA' && c.scoring !== 'nba_points') error('NBA tournaments use points scoring for comparable cross-league seeds.')
  if (c.sport === 'NFL' && c.scoring === 'nba_points') error('Choose NFL scoring for an NFL tournament.')
  if (c.sport === 'MLB' && (c.scoring !== 'standard' || c.competition?.format !== KBI_FORMAT)) error('Choose an MLB scoring preset for the seeded tournament.')
  if (c.mlbRoto && c.sport !== 'MLB') error('Rotisserie scoring is available only for MLB tournaments.')
  if ((c.sport === 'NHL' || c.sport === 'NCAAB' || c.sport === 'SOCCER') && (c.scoring !== 'standard' || c.competition?.format !== KBI_FORMAT)) error(c.sport + ' seeded tournaments use standard points scoring.')
  const kbi = c.competition?.format === KBI_FORMAT
  if (c.rules?.leagueMedian && (!kbi || c.sport !== 'NFL')) error('League median is available for NFL 12-manager tournaments.')
  if (c.sport === 'NCAAF' && (!kbi || c.scoring !== 'ppr')) error('College football tournaments use the 12-manager format and PPR scoring.')
  if (kbi) {
    const sizes = seededRoomFieldSizes(c.sport)
    if (!sizes.includes(c.participants)) error('Choose a 12-manager ' + c.sport + ' field between 12 and ' + sizes.at(-1) + '.')
    if (isFullKingBuffaloField(c.sport, c.participants) && c.divisions.length !== 2) error('The 240-manager field requires two divisions.')
    if (c.trades || c.competition?.draftOrder !== 'best_seed_first') error('This format uses seeded redrafts and disables trades.')
    const policy = c.competition
    if (policy && (policy.openingLeagues !== undefined || policy.qualifierLeagues !== undefined || policy.finalLeagues !== undefined ||
      [policy.firstCut, policy.secondCut].some(cut => cut.advance !== undefined || cut.automaticPerLeague !== 0))) {
      error('The 12-manager format uses the published field size to determine room and cut counts.')
    }
    if (c.tiebreakers.join(',') !== 'wins,points_against') error('Use record and points against for the seeded standings policy.')
    if (c.secondCutWeek - c.firstCutWeek < 2 || c.finalWeek - c.secondCutWeek < 2) error('Reserve a full draft bye before each new scoring stage.')
  } else if (c.participants < 64 || c.participants > 192 || c.tiebreakers.includes('points_against')) {
    error('This format accepts 64–192 managers and its original tiebreakers.')
  }
  const { counts, leagueCounts, bracketWeeks } = seasonFieldShape(c.participants, c.competition)
  if (!c.competition && c.participants % 4 !== 0) error('Use a multiple of four or select configurable qualification.')
  if (c.competition) {
    if (!kbi && !(counts[0] > counts[1] && counts[1] > counts[2] && counts[2] >= 8)) error('Both cuts must reduce the field, with at least eight finalists.')
    for (const [index, leagues] of leagueCounts.entries()) {
      const entrants = counts[index]!
      if (entrants < 8 * leagues || entrants > 14 * leagues) error('Round ' + (index + 1) + ' needs 8–14 entrants per league.')
    }
    for (const [index, cut] of [c.competition.firstCut, c.competition.secondCut].entries()) {
      const leagues = leagueCounts[index]!
      if (cut.automaticPerLeague > Math.floor(counts[index]! / leagues)) error('Cut ' + (index + 1) + ' assigns more automatic berths than the smallest league can fill.')
      if (cut.automaticPerLeague * leagues > counts[index + 1]!) error('Cut ' + (index + 1) + ' has more automatic berths than advancing spots.')
    }
  }
  if (!kbi && c.finalWeek - c.secondCutWeek !== bracketWeeks) error('Reserve exactly ' + bracketWeeks + ' weekly bracket matchups after the second cut to crown the winner in the final week.')
  if (new Set(c.tiebreakers).size !== c.tiebreakers.length) error('Tiebreakers must be unique.')
  if (new Set(c.leagueNames.map(n => n.toLowerCase())).size !== c.leagueNames.length) error('League names must be unique.')
  if (new Set(c.divisions.map(n => n.toLowerCase())).size !== c.divisions.length) error('Division names must be unique.')
  const count = leagueCounts[0]
  const draftTargets = new Set<string>()
  for (const row of c.rules?.calendar.draftOverrides ?? []) {
    const key = JSON.stringify([row.stage, row.scope, row.target])
    if (draftTargets.has(key)) error('Provide only one draft override per target and stage.')
    draftTargets.add(key)
    const valid = row.scope === 'division'
      ? row.stage === 1 && c.divisions.slice(0, count).includes(row.target)
      : Array.from({ length: leagueCounts[row.stage - 1]! }, (_, i) => seasonLeagueKey(row.stage, i + 1)).includes(row.target)
    if (!valid) error('Draft override target ' + row.target + ' has no league in stage ' + row.stage + '.')
  }
  if (c.artwork && c.artwork.divisions.length !== c.divisions.length) error('Artwork must match every named division.')
  if (c.artwork && c.artwork.leagues.length !== count) error('Artwork must match every opening league.')
  if (c.leagueNames.length && c.leagueNames.length !== count) error('Provide all ' + count + ' opening league names, or leave names blank to generate them.')
})

export type SeasonBlueprint = z.infer<typeof seasonBlueprintSchema>

export function seasonDraftBoardType(mode: SeasonBlueprint['draftType']): 'auction' | 'snake' {
  return mode === 'auction' ? 'auction' : 'snake'
}

export const seasonLeagueKey = (stage: number, leagueNumber: number) => 'stage-' + stage + '-league-' + leagueNumber

export function defaultSeasonBlueprint(sport: 'NFL' | 'NBA' = 'NBA'): SeasonBlueprint {
  return { version: 1, name: '', sport, participants: 64, startWeek: 1,
    firstCutWeek: sport === 'NBA' ? 10 : 6, secondCutWeek: sport === 'NBA' ? 20 : 13,
    finalWeek: sport === 'NBA' ? 24 : 17, draftType: 'snake', scoring: sport === 'NBA' ? 'nba_points' : 'ppr',
    rosterSize: sport === 'NBA' ? 12 : 15, trades: false, divisions: [], leagueNames: [],
    tiebreakers: ['best_week', 'wins', 'previous_seed'], redraftBufferHours: 24 }
}

export function defaultKbiSeasonBlueprint(participants = 36, sport: SeasonBlueprint['sport'] = 'NFL'): SeasonBlueprint {
  const format = TOURNAMENT_SPORT_FORMATS[sport]
  const defaults = sport === 'MLB' || sport === 'NHL' || sport === 'NCAAB' || sport === 'SOCCER'
    ? {
      ...defaultSeasonBlueprint('NBA'), sport, scoring: 'standard' as const,
      rosterSize: sport === 'MLB' ? 16 : sport === 'NHL' ? dailyRedraftDraftableRosterSize(DAILY_REDRAFT_ROSTER_LAYOUTS.NHL) : sport === 'SOCCER' ? SOCCER_TOURNAMENT_ROSTER_SIZE : 12,
    }
    : sport === 'NCAAF' ? { ...defaultSeasonBlueprint('NFL'), sport, rosterSize: 16 } : defaultSeasonBlueprint(sport)
  return { ...defaults, participants, firstCutWeek: format.openingEnd, secondCutWeek: format.qualifierEnd, finalWeek: format.finalEnd,
    competition: { ...defaultSeasonCompetition(), format: KBI_FORMAT },
    tiebreakers: ['wins', 'points_against'], divisions: isFullKingBuffaloField(sport, participants) ? ['Black', 'Gold'] : [] }
}

export type PlayableSeasonSelection = {
  sport: SeasonBlueprint['sport']
  openingLeagues: number
  draftType: SeasonBlueprint['draftType']
  mlbDates?: MlbPlanningDates
  fishBowl?: boolean
}

export function playableSeasonDefaults(selection: PlayableSeasonSelection): SeasonBlueprint {
  const { sport, openingLeagues, draftType } = selection
  const config = { ...defaultKbiSeasonBlueprint(openingLeagues * TOURNAMENT_LEAGUE_SIZE, sport), draftType }
  if (sport === 'NFL' && selection.fishBowl) return withFishBowlSeasonPreset(config)
  if (sport !== 'MLB' || !selection.mlbDates) return config
  const [opening, qualifier, final] = buildSeasonFormatPreview(sport, openingLeagues, selection.mlbDates)
  const rules = defaultSeasonRules(sport, config.scoring)
  // Keep the selected date range as a draft until the commissioner reviews actual games and locks.
  rules.calendar.regularSeasonStartsAt = selection.mlbDates.opensOn + 'T00:00:00.000Z'
  rules.calendar.regularSeasonEndsAt = selection.mlbDates.endsOn + 'T23:59:59.999Z'
  rules.calendar.periods = Array.from({ length: final!.endWeek }, (_, index) => ({
    number: index + 1, startsAt: '', endsAt: '', finalizesAt: '',
  }))
  rules.calendar.drafts = [1, 2, 3].map(stage => ({ stage, startsAt: '', completeBy: '' }))
  return { ...config, firstCutWeek: opening!.endWeek, secondCutWeek: qualifier!.endWeek, finalWeek: final!.endWeek, rules }
}

export function withFishBowlSeasonPreset(config: SeasonBlueprint): SeasonBlueprint {
  const rules = config.rules ?? defaultSeasonRules('NFL', config.scoring)
  return {
    ...config, rosterSize: SFB16_PREVIEW_RULES.starters + SFB16_PREVIEW_RULES.bench, trades: false,
    rules: {
      ...rules, leagueMedian: true, bench: SFB16_PREVIEW_RULES.bench,
      starters: [{ position: 'SUPERFLEX', count: 2 }, { position: 'FLEX', count: SFB16_PREVIEW_RULES.starters - 2 }],
      waivers: { ...rules.waivers, mode: 'faab', budget: SFB16_PREVIEW_RULES.faab },
      calendar: {
        ...rules.calendar, scheduleReviewed: false,
        periods: rules.calendar.periods.length ? rules.calendar.periods : Array.from({ length: config.finalWeek - config.startWeek + 1 }, (_, index) => ({
          number: config.startWeek + index, startsAt: '', endsAt: '', finalizesAt: '',
        })),
        drafts: rules.calendar.drafts.length ? rules.calendar.drafts : [1, 2, 3].map(stage => ({ stage, startsAt: '', completeBy: '' })),
      },
    },
  }
}

export function buildSeasonBlueprint(input: unknown) {
  const config = seasonBlueprintSchema.parse(input)
  const { counts, leagueCounts, bracketWeeks } = seasonFieldShape(config.participants, config.competition)
  const kbi = config.competition?.format === KBI_FORMAT
  const seededFinalName = config.mlbRoto ? 'Roto final' : 'Points final'
  const stages = counts.map((participants, index) => {
    const leagueCount = leagueCounts[index]!
    const cut = kbi && index < 2 ? { automaticPerLeague: 0 } : index === 0 ? config.competition?.firstCut : index === 1 ? config.competition?.secondCut : undefined
    const advance = counts[index + 1]
    const qualification = cut && advance !== undefined ? {
      advance,
      automaticPerLeague: cut.automaticPerLeague,
      wildcards: advance - cut.automaticPerLeague * leagueCount,
    } : undefined
    const sizes = Array.from({ length: leagueCount }, (_, i) => Math.floor(participants / leagueCount) + (i < participants % leagueCount ? 1 : 0))
    return { number: index + 1, name: ['Opening qualifier', 'Reseed and redraft', kbi ? seededFinalName : 'Championship bracket'][index]!,
      participants, leagueCount, sizes, draft: index + 1,
      ...(qualification ? { qualification } : {}),
      startWeek: index === 0 ? config.startWeek : (index === 1 ? config.firstCutWeek : config.secondCutWeek) + (kbi ? 2 : 1),
      endWeek: index === 0 ? config.firstCutWeek : index === 1 ? config.secondCutWeek : config.finalWeek }
  })
  const finalists = counts[2]!
  const bracketSize = kbi ? finalists : 2 ** bracketWeeks
  return { config, stages, bracketWeeks, bracketSize, byes: bracketSize - finalists,
    warnings: [
      'Weekly points and seeds reset after each qualifier; every stage starts with a fresh draft.',
      'Final leagues have independent player pools. Cross-league opponents may roster the same athlete.',
      'Exact dates, time zones, scoring-period locks and stat-correction deadlines must be verified before launch.',
      ...(config.sport === 'NBA' ? ['NBA short weeks, All-Star break and games-played limits need a verified season calendar.'] : []),
      ...(config.sport === 'NFL' && config.finalWeek === 18 ? ['Week 18 may include rested starters; week 17 is the suggested final.'] : []),
    ] }
}

/** Serpentine placement balances high and low seeds across independent draft pools. */
export function distributeSeeds(seeds: string[], leagueCount: number): string[][] {
  if (!Number.isInteger(leagueCount) || leagueCount < 1 || leagueCount > seeds.length) throw new Error('Invalid league count')
  if (new Set(seeds).size !== seeds.length) throw new Error('Duplicate entrant')
  const pools: string[][] = Array.from({ length: leagueCount }, () => [])
  const capacities = pools.map((_, i) => Math.floor(seeds.length / leagueCount) + (i < seeds.length % leagueCount ? 1 : 0))
  let next = 0
  for (let row = 0; next < seeds.length; row++) {
    for (let col = 0; col < leagueCount && next < seeds.length; col++) {
      const index = row % 2 ? leagueCount - 1 - col : col
      if (pools[index]!.length < capacities[index]!) pools[index]!.push(seeds[next++]!)
    }
  }
  return pools
}

/** Standard bracket order keeps the top seeds apart until the latest possible round. */
export function buildSeededBracket(finalists: string[]) {
  if (finalists.length < 2 || new Set(finalists).size !== finalists.length) throw new Error('Need distinct finalists')
  const size = 2 ** Math.ceil(Math.log2(finalists.length))
  let order = [1, 2]
  for (let width = 4; width <= size; width *= 2) order = order.flatMap(seed => [seed, width + 1 - seed])
  return Array.from({ length: size / 2 }, (_, i) => {
    const a = order[i * 2]!, b = order[i * 2 + 1]!
    return { seedA: a, seedB: b, teamA: finalists[a - 1] ?? null, teamB: finalists[b - 1] ?? null }
  })
}


export type BlueprintStaffRole = 'viewer' | 'co_commissioner' | 'live_co_commissioner'
export type SavedSeasonBlueprint = ReturnType<typeof buildSeasonBlueprint> & {
  tournamentId: string
  revision: string
  isOwner: boolean
  currentStage?: number
  championName?: string
  missedDrafts?: Array<{ stage: number; key: string; completeBy: string }>
  canEditSettings: boolean
  publication?: { id: string; hash: string; sourceRevision: string; calendarDigest: string; publishedAt: string; checkedAt: string; regularGames: number; pendingGames: number; excludedGames: number }
  canReviewRecovery?: boolean
  staff: Array<{ userId: string; username: string; displayName: string; role: BlueprintStaffRole }>
}
