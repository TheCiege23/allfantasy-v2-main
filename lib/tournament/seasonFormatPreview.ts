export const TOURNAMENT_LEAGUE_SIZE = 12

type SportFormat = {
  label: string
  maxOpeningLeagues: number
  openingEnd: number
  qualifierEnd: number
  finalEnd: number
}

export const TOURNAMENT_SPORT_FORMATS = {
  NFL: { label: 'NFL', maxOpeningLeagues: 20, openingEnd: 9, qualifierEnd: 14, finalEnd: 17 },
  MLB: { label: 'MLB', maxOpeningLeagues: 24, openingEnd: 11, qualifierEnd: 22, finalEnd: 25 },
  NBA: { label: 'NBA', maxOpeningLeagues: 24, openingEnd: 11, qualifierEnd: 20, finalEnd: 24 },
  NHL: { label: 'NHL', maxOpeningLeagues: 24, openingEnd: 11, qualifierEnd: 20, finalEnd: 24 },
  NCAAF: { label: 'College football', maxOpeningLeagues: 12, openingEnd: 7, qualifierEnd: 10, finalEnd: 13 },
  NCAAB: { label: 'College basketball', maxOpeningLeagues: 16, openingEnd: 9, qualifierEnd: 15, finalEnd: 18 },
  SOCCER: { label: 'Soccer', maxOpeningLeagues: 20, openingEnd: 11, qualifierEnd: 20, finalEnd: 26 },
} satisfies Record<string, SportFormat>

export function seededQualifierLeagueCount(openingLeagues: number) {
  return Math.min(openingLeagues, Math.max(2, Math.ceil(openingLeagues / 2)))
}

export type TournamentPreviewSport = keyof typeof TOURNAMENT_SPORT_FORMATS

export const TOURNAMENT_DRAFT_PREVIEWS = {
  snake: { label: 'Snake', order: 'Seeds set the first-round pick order. Later rounds snake.' },
  auction: { label: 'Auction', order: 'Seeds set nomination order. Each manager starts with the same budget.' },
  offline: { label: 'Offline', order: 'Commissioners get a seeded pick order to use when recording draft results.' },
  auto: { label: 'Auto', order: 'Auto-draft selects players in the seeded pick order.' },
}

export const MLB_2027_PLANNED_DATES = { opensOn: '2027-03-24', endsOn: '2027-09-26' }
export type MlbPlanningDates = { opensOn: string; endsOn: string }

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

function calendarDay(value: string): number {
  const timestamp = Date.parse(value + 'T00:00:00Z')
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN
}

export function mlbTournamentPlanningWeeks(dates: MlbPlanningDates) {
  const days = (calendarDay(dates.endsOn) - calendarDay(dates.opensOn)) / DAY_MS + 1
  return Number.isFinite(days) ? Math.min(TOURNAMENT_SPORT_FORMATS.MLB.finalEnd, Math.floor(days / 7)) : 0
}

export type SeasonFormatPlan = {
  name: string
  sport: Exclude<TournamentPreviewSport, 'NFL'>
  openingLeagues: number
  draftType: keyof typeof TOURNAMENT_DRAFT_PREVIEWS
  mlbDates?: MlbPlanningDates
}

export const SFB16_PREVIEW_RULES = {
  starters: 10,
  bench: 10,
  faab: 100,
} as const

const SEASON_PHASES = ['Opening round', 'Qualifier', 'Points final'] as const

export function buildSeasonFormatPreview(sport: TournamentPreviewSport, openingLeagues: number, mlbDates?: MlbPlanningDates) {
  const { maxOpeningLeagues, openingEnd, qualifierEnd, finalEnd } = TOURNAMENT_SPORT_FORMATS[sport]
  if (!Number.isInteger(openingLeagues) || openingLeagues < 1 || openingLeagues > maxOpeningLeagues) {
    throw new RangeError('Opening league count is out of range for this sport.')
  }

  const qualifierLeagues = seededQualifierLeagueCount(openingLeagues)
  const leagueCounts = [openingLeagues, qualifierLeagues, 1]
  const weeks = sport === 'MLB' && mlbDates ? mlbTournamentPlanningWeeks(mlbDates) : 0
  const dated = !!mlbDates && weeks >= 5
  const scoringWeeks = weeks - 2
  const finalLength = Math.max(1, Math.round(scoringWeeks * 2 / 23))
  const openingLength = Math.max(1, Math.min(scoringWeeks - finalLength - 1, Math.round(scoringWeeks * 11 / 23)))
  const [firstCut, secondCut, final] = dated ? [openingLength, weeks - finalLength - 1, weeks] : [openingEnd, qualifierEnd, finalEnd]
  const startWeeks = [1, firstCut + 2, secondCut + 2]
  const endWeeks = [firstCut, secondCut, final]
  const dateAt = (week: number, offset = 0) => new Date(calendarDay(mlbDates!.opensOn) + (week - 1) * WEEK_MS + offset * DAY_MS).toISOString().slice(0, 10)

  return SEASON_PHASES.map((name, index) => ({
    name,
    draft: index + 1,
    redraftWeek: index === 0 ? null : startWeeks[index]! - 1,
    startWeek: startWeeks[index]!,
    endWeek: endWeeks[index]!,
    leagues: leagueCounts[index]!,
    managers: leagueCounts[index]! * TOURNAMENT_LEAGUE_SIZE,
    eliminated: index === 0 ? 0 : (leagueCounts[index - 1]! - leagueCounts[index]!) * TOURNAMENT_LEAGUE_SIZE,
    ...(dated ? { dates: {
      startsOn: dateAt(startWeeks[index]!), endsOn: dateAt(endWeeks[index]!, 6),
      redraftStartsOn: index === 0 ? null : dateAt(startWeeks[index]! - 1),
    } } : {}),
  }))
}
