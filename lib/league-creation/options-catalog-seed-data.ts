import { PIRATE_TEAM_COUNT_OPTIONS } from '@/lib/pirate/creation'
import { DYNASTY_TEAM_COUNTS, REDRAFT_TEAM_COUNTS, capToRealLeague } from '@/lib/league/teamCountLimits'
import { getZombieCreationTeamCounts } from '@/lib/zombie/creationPolicy'
import type { SupportedSport } from '@/lib/create-league-v2/state'
import { SURVIVOR_CREATE_CAST_SIZES } from '@/lib/league-creation-wizard/sport-team-limits'
import { guillotineTeamCountOptions } from '@/lib/guillotine/teamCountLimits'
import { SURVIVOR_CREATION_DRAFT_MODES, SURVIVOR_CREATION_SPORTS } from '@/lib/survivor/survivorCreationAvailability'
import { KEEPER_EVEN_TEAM_COUNTS, KEEPER_ODD_TEAM_COUNTS } from '@/lib/league/oddTeamLeagues'
import { sgCreateTeamCounts } from '@/lib/survivor-guillotine/createFit'
import { KOTH_CREATE_SPORTS, KOTH_DRAFT_TYPES, KOTH_SCORING_PRESETS, KOTH_TEAM_COUNTS } from '@/lib/king-of-the-hill/creation'

type CreateMode = 'quick' | 'advanced'

interface LeagueCreateConceptSeed {
  id: string
  title: string
  subtitle: string
  introVideoUrl: string
  introPosterUrl: string
}

export interface LeagueCreateOptionsCatalog {
  version: number
  defaultTimezone: string
  supportedModes: CreateMode[]
  concepts: LeagueCreateConceptSeed[]
  sports: SupportedSport[]
  allowedSportsByConcept: Record<string, SupportedSport[]>
  allowedDraftTypesByConcept: Record<string, string[]>
  allowedScoringPresetsByConceptSport: Record<string, Partial<Record<SupportedSport, string[]>>>
  teamCountOptionsByConceptSport: Record<string, Partial<Record<SupportedSport, number[]>>>
}

const ALL_SPORTS: SupportedSport[] = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER']

const SURVIVOR_ALLOWED_SPORTS: SupportedSport[] = [...SURVIVOR_CREATION_SPORTS]

const UNIVERSAL_CREATE_TEAM_COUNTS = [...REDRAFT_TEAM_COUNTS]
const DYNASTY_CREATE_TEAM_COUNTS = [...DYNASTY_TEAM_COUNTS]
/** Even sizes from 8 (as before) up to the NFL's 32 teams, for formats that draft NFL players beside college ones. */
const NFL_PRO_BOUND_EVEN_TEAM_COUNTS = Array.from({ length: 13 }, (_, i) => 8 + i * 2)

/** 1,700 draftable NCAAF devy prospects (rounded down from 1,772) over 10 DEVY seats a team. */
const NCAAF_DEVY_MAX_TEAMS = 170

const KEEPER_TEAM_COUNTS_WITH_ODD = [...KEEPER_EVEN_TEAM_COUNTS, ...KEEPER_ODD_TEAM_COUNTS].sort((a, b) => a - b)

const LEAGUE_CREATE_OPTIONS_CATALOG_UNCAPPED: LeagueCreateOptionsCatalog = {
  version: 1,
  defaultTimezone: 'America/New_York',
  supportedModes: ['quick', 'advanced'],
  concepts: [
    {
      id: 'redraft',
      title: 'Redraft',
      subtitle: 'Fresh draft every season',
      introVideoUrl: '/media/create-league/concept/videos/Redraft.mp4',
      introPosterUrl: '/images/league-types/redraft.png',
    },
    {
      id: 'pirate',
      title: 'Pirate',
      subtitle: 'Win matchups and steal unprotected players',
      introVideoUrl: '/media/league-intros/pirate-claim.mp4',
      introPosterUrl: '/images/league-types/pirate-hero.png',
    },
    {
      id: 'dynasty',
      title: 'Dynasty',
      subtitle: 'Keep your core forever',
      introVideoUrl: '/league-type-dynasty-intro.mp4',
      introPosterUrl: '/media/league-intros/dynasty-poster.jpg',
    },
    {
      id: 'keeper',
      title: 'Keeper',
      subtitle: 'Hold a few, draft the rest',
      introVideoUrl: '/league-type-keeper-intro.mp4',
      introPosterUrl: '/league-type-keeper.png',
    },
    {
      id: 'best_ball',
      title: 'Best Ball',
      subtitle: 'Set and forget',
      introVideoUrl: '/league-type-best-ball-intro.mp4',
      introPosterUrl: '/league-type-best-ball.png',
    },
    {
      id: 'idp',
      title: 'IDP',
      subtitle: 'Individual defensive players',
      introVideoUrl: '/league-type-idp-intro.mp4',
      introPosterUrl: '/media/league-intros/idp-poster.jpg',
    },
    {
      id: 'salary_cap',
      title: 'Salary Cap',
      subtitle: 'Budget-based rosters',
      introVideoUrl: '/league-type-salary-cap-intro.mp4',
      introPosterUrl: '/league-type-salary-cap.png',
    },
    {
      id: 'devy',
      title: 'Devy',
      subtitle: 'Draft college prospects',
      introVideoUrl: '/league-type-devy-intro.mp4',
      introPosterUrl: '/league-type-devy.png',
    },
    {
      id: 'c2c',
      title: 'C2C',
      subtitle: 'College to pros',
      introVideoUrl: '/league-type-c2c-intro.mp4',
      introPosterUrl: '/media/league-intros/c2c-poster.jpg',
    },
    {
      id: 'guillotine',
      title: 'Guilly',
      subtitle: 'Lowest score is eliminated',
      introVideoUrl: '/league-type-guillotine-intro.mp4',
      introPosterUrl: '/league-type-guillotine.png',
    },
    {
      // A redraft shell with tribes, hidden powers and a scheduled chop (lib/survivor-guillotine/).
      id: 'survivor_guillotine',
      title: 'Survivor Guilly',
      subtitle: 'Tribes, idols and weekly chops',
      introVideoUrl: '/league-type-survivor-guilly-intro.mp4',
      introPosterUrl: '/media/league-intros/survivor-guilly-poster.jpg',
    },
    {
      // A Redraft or Keeper league with a crown: the King scores a weekly bonus until he is dethroned,
      // and a dethroned King loses players to waivers (lib/king-of-the-hill/).
      id: 'king_of_the_hill',
      title: 'King of the Hill',
      subtitle: 'One team wears the crown. Everyone plays to take it.',
      introVideoUrl: '/media/league-intros/king-of-the-hill.mp4',
      introPosterUrl: '/media/league-intros/king-of-the-hill-poster.jpg',
    },
    {
      id: 'zombie',
      title: 'Zombie',
      subtitle: 'Infection-style survival',
      introVideoUrl: '/league-type-zombie-intro.mp4',
      introPosterUrl: '/media/league-intros/zombie-poster.jpg',
    },
    {
      id: 'survivor',
      title: 'Survivor',
      subtitle: 'Vote players off',
      introVideoUrl: '/league-type-survivor-intro.mp4',
      introPosterUrl: '/media/league-intros/survivor-poster.jpg',
    },
    // Tournament Mode has no card here: a tournament is several leagues feeding one bracket, and it
    // is created on its own screen (/tournament-hub/new), not through this single-league form. It was
    // retired from creation on 2026-07-23 and brought back by the owner on 2026-11-22
    // (lib/league-creation/retiredConcepts.ts).
    {
      id: 'big_brother',
      title: 'Big Brother',
      subtitle: 'Weekly nominations',
      introVideoUrl: '/league-type-big-brother-intro.mp4',
      introPosterUrl: '/league-type-big-brother.png',
    },
  ],
  sports: ALL_SPORTS,
  allowedSportsByConcept: {
    redraft: ALL_SPORTS,
    pirate: ALL_SPORTS,
    dynasty: ALL_SPORTS,
    keeper: ALL_SPORTS,
    best_ball: ALL_SPORTS,
    idp: ['NFL', 'NCAAF'],
    salary_cap: ALL_SPORTS,
    // NBA joined 2026-12-21, once college basketball prospects had a class year, a recruiting rank to order the
    // devy board by, and a draft-graduation writer (contracts/cbbd GAPS B-08, B-09). The college side is NCAAB.
    devy: ['NFL', 'NCAAF', 'NBA'],
    // 2026-11-24 (owner's decision): C2C is an NFL or NBA league with a college lineup, the engine that scores
    // both sides. A college-sport C2C league drafted no pro players at all, so big C2C leagues now run on NFL /
    // NBA, sized by the pro player pool rather than the real league.
    c2c: ['NFL', 'NBA'],
    /*
     * Only sports whose weekly finalizer can run. A guillotine league needs a completed week
     * before it can eliminate a roster. This list controls both the wizard and create API.
     * All seven since 2026-12-02 (owner: "make sure this works for all 7 sports"): NCAAF is week-keyed and
     * NCAAB / SOCCER are date-windowed in the finalizer (lib/redraft/weekFinalizer.ts, weekGames.ts).
     */
    guillotine: ALL_SPORTS,
    // The Survivor Guilly engine schedules NFL weeks and NBA scoring periods only.
    survivor_guillotine: ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER', 'NCAAF'],
    king_of_the_hill: [...KOTH_CREATE_SPORTS],
    zombie: [...ALL_SPORTS],
    survivor: SURVIVOR_ALLOWED_SPORTS,
    tournament: ALL_SPORTS,
    big_brother: ALL_SPORTS,
  },
  allowedDraftTypesByConcept: {
    // A slow Redraft is a snake draft with a longer pick clock, not a create API draft type.
    // Mock drafts are not a league: every league's draft room has its own mock draft, so
    // `mock_draft` is not offered at create (it only ever built a real snake draft).
    redraft: ['snake', 'linear', 'auction', 'offline', 'auto'],
    pirate: ['snake', 'auction', 'offline', 'auto'],
    dynasty: ['snake', 'linear', 'auction', 'offline', 'auto'],
    keeper: ['snake', 'linear', 'auction', 'slow_draft', 'offline', 'auto', 'team'],
    best_ball: ['snake', 'linear', 'auction', 'offline', 'auto'],
    idp: ['snake', 'linear', 'auction', 'offline', 'auto'],
    salary_cap: ['auction', 'snake', 'offline', 'auto'],
    devy: ['snake', 'linear', 'auction', 'offline', 'auto'],
    c2c: ['snake', 'linear', 'auction', 'offline', 'auto'],
    // No linear for Guilly (owner, 2026-12-02): every redraft type except linear.
    guillotine: ['snake', 'auction', 'offline', 'auto'],
    survivor_guillotine: [...SURVIVOR_CREATION_DRAFT_MODES],
    // Whatever its base offers (lib/king-of-the-hill/creation.ts); the base's own rules narrow it.
    king_of_the_hill: [...KOTH_DRAFT_TYPES],
    zombie: ['snake', 'offline', 'auto'],
    survivor: [...SURVIVOR_CREATION_DRAFT_MODES],
    tournament: ['snake', 'linear', 'auction', 'offline', 'auto'],
    big_brother: ['snake', 'offline', 'auto'],
  },
  // NFL: every concept offering Full PPR also offers ESPN default, Sleeper default and Classic.
  allowedScoringPresetsByConceptSport: {
    redraft: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_standard', 'fb_espn_ppr', 'fb_sleeper_ppr'],
      NBA: ['nba_points', 'nba_big_premium', 'nba_8cat', 'nba_9cat', 'nba_9cat_roto'],
      MLB: ['mlb_points', 'mlb_c_premium', 'mlb_5x5_each', 'mlb_5x5_most', 'mlb_5x5_roto', 'mlb_6x6_each', 'mlb_6x6_most', 'mlb_6x6_roto'],
      NHL: ['nhl_points', 'nhl_d_premium', 'nhl_cats_each', 'nhl_cats_most', 'nhl_cats_roto'],
      NCAAF: ['ncaaf_half_ppr', 'ncaaf_ppr', 'ncaaf_standard'],
      NCAAB: ['ncaab_points', 'ncaab_big_premium'],
      SOCCER: ['soc_points', 'soc_def_premium'],
    },
    pirate: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_standard', 'fb_espn_ppr', 'fb_sleeper_ppr'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAF: ['ncaaf_half_ppr', 'ncaaf_ppr', 'ncaaf_standard'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    dynasty: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_superflex', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'],
      NBA: ['nba_points', 'nba_big_premium', 'nba_8cat', 'nba_9cat', 'nba_9cat_roto'],
      MLB: ['mlb_points', 'mlb_c_premium', 'mlb_5x5_each', 'mlb_5x5_most', 'mlb_5x5_roto', 'mlb_6x6_each', 'mlb_6x6_most', 'mlb_6x6_roto'],
      NHL: ['nhl_points', 'nhl_d_premium', 'nhl_cats_each', 'nhl_cats_most', 'nhl_cats_roto'],
      NCAAF: ['ncaaf_half_ppr', 'ncaaf_ppr'],
      NCAAB: ['ncaab_points', 'ncaab_big_premium'],
      SOCCER: ['soc_points', 'soc_def_premium'],
    },
    keeper: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_standard', 'fb_espn_ppr', 'fb_sleeper_ppr'],
      NBA: ['nba_points', 'nba_big_premium', 'nba_8cat', 'nba_9cat', 'nba_9cat_roto'],
      MLB: ['mlb_points', 'mlb_c_premium', 'mlb_5x5_each', 'mlb_5x5_most', 'mlb_5x5_roto', 'mlb_6x6_each', 'mlb_6x6_most', 'mlb_6x6_roto'],
      NHL: ['nhl_points', 'nhl_d_premium', 'nhl_cats_each', 'nhl_cats_most', 'nhl_cats_roto'],
      NCAAF: ['ncaaf_half_ppr', 'ncaaf_ppr', 'ncaaf_standard'],
      NCAAB: ['ncaab_points', 'ncaab_big_premium'],
      SOCCER: ['soc_points', 'soc_def_premium'],
    },
    best_ball: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAF: ['ncaaf_half_ppr'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    idp: {
      NFL: ['idp_balanced'],
      NCAAF: ['idp_balanced'],
    },
    salary_cap: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAF: ['ncaaf_half_ppr'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    devy: {
      NFL: ['fb_half_ppr', 'fb_superflex'],
      NCAAF: ['ncaaf_half_ppr'],
      NBA: ['nba_points'],
    },
    c2c: {
      NFL: ['fb_half_ppr', 'fb_superflex'],
      NBA: ['nba_points'],
      NCAAF: ['ncaaf_half_ppr'],
      NCAAB: ['ncaab_points'],
    },
    guillotine: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'],
      NCAAF: ['ncaaf_half_ppr'],
      NBA: ['nba_points'],
      NHL: ['nhl_points'],
      MLB: ['mlb_points'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    // Points only: the crown is decided on a weekly total, and the King's bonus is added to it.
    king_of_the_hill: Object.fromEntries(KOTH_CREATE_SPORTS.map((sport) => [sport, [...KOTH_SCORING_PRESETS[sport]]])),
    // Weekly totals decide every chop, so NBA, MLB and NHL are points only (categories have no single total).
    survivor_guillotine: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
      NCAAF: ['ncaaf_half_ppr'],
    },
    zombie: {
      NFL: ['fb_half_ppr'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAF: ['ncaaf_half_ppr'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    survivor: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'],
      NCAAF: ['ncaaf_half_ppr'],
      NBA: ['nba_points'],
      NHL: ['nhl_points'],
      MLB: ['mlb_points'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    tournament: {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_standard', 'fb_espn_ppr', 'fb_sleeper_ppr'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAF: ['ncaaf_half_ppr'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
    big_brother: {
      NFL: ['fb_half_ppr'],
      NBA: ['nba_points'],
      MLB: ['mlb_points'],
      NHL: ['nhl_points'],
      NCAAF: ['ncaaf_half_ppr'],
      NCAAB: ['ncaab_points'],
      SOCCER: ['soc_points'],
    },
  },
  teamCountOptionsByConceptSport: {
    redraft: {
      NFL: UNIVERSAL_CREATE_TEAM_COUNTS,
      NBA: UNIVERSAL_CREATE_TEAM_COUNTS,
      MLB: UNIVERSAL_CREATE_TEAM_COUNTS,
      NHL: UNIVERSAL_CREATE_TEAM_COUNTS,
      NCAAF: UNIVERSAL_CREATE_TEAM_COUNTS,
      NCAAB: UNIVERSAL_CREATE_TEAM_COUNTS,
      SOCCER: UNIVERSAL_CREATE_TEAM_COUNTS,
    },
    pirate: PIRATE_TEAM_COUNT_OPTIONS,
    dynasty: {
      NFL: DYNASTY_CREATE_TEAM_COUNTS,
      NBA: DYNASTY_CREATE_TEAM_COUNTS,
      MLB: DYNASTY_CREATE_TEAM_COUNTS,
      NHL: DYNASTY_CREATE_TEAM_COUNTS,
      NCAAF: DYNASTY_CREATE_TEAM_COUNTS,
      NCAAB: DYNASTY_CREATE_TEAM_COUNTS,
      SOCCER: DYNASTY_CREATE_TEAM_COUNTS,
    },
    // Keeper runs 4–20 for these four sports. Even sizes are free; odd sizes (5–19) are an AF
    // Commissioner option: listed so the server accepts them,
    // refused at POST /api/leagues without the plan, and shown locked in the wizard
    // (lib/league/oddTeamLeagues.ts). Redraft has offered every size from 2 to 32 all along.
    keeper: {
      NFL: KEEPER_TEAM_COUNTS_WITH_ODD,
      NBA: KEEPER_TEAM_COUNTS_WITH_ODD,
      MLB: KEEPER_TEAM_COUNTS_WITH_ODD,
      NHL: KEEPER_TEAM_COUNTS_WITH_ODD,
      NCAAF: [4, 6, 8, 10, 12, 14, 16],
      NCAAB: [4, 6, 8, 10, 12, 14, 16],
      SOCCER: [4, 6, 8, 10, 12, 14, 16],
    },
    best_ball: {
      NFL: [4, 6, 8, 10, 12, 14, 16],
      NBA: [4, 6, 8, 10, 12, 14, 16],
      MLB: [4, 6, 8, 10, 12, 14, 16],
      NHL: [4, 6, 8, 10, 12, 14, 16],
      NCAAF: [4, 6, 8, 10, 12, 14, 16],
      NCAAB: [4, 6, 8, 10, 12, 14, 16],
      SOCCER: [4, 6, 8, 10, 12, 14, 16],
    },
    // IDP joined the big-league sizes 2026-11-24: the owner's Road To Glory commissioner runs a 140-team NCAAF
    // and a 34-team NFL IDP league. NFL stops at the real league (32; an import keeps its own size), college as dynasty.
    idp: {
      NFL: NFL_PRO_BOUND_EVEN_TEAM_COUNTS,
      NCAAF: DYNASTY_CREATE_TEAM_COUNTS,
    },
    salary_cap: {
      NFL: [8, 10, 12, 14, 16],
      NBA: [8, 10, 12, 14, 16],
      MLB: [8, 10, 12, 14, 16],
      NHL: [8, 10, 12, 14, 16],
      NCAAF: [8, 10, 12, 14, 16],
      NCAAB: [8, 10, 12, 14, 16],
      SOCCER: [8, 10, 12, 14, 16],
    },
    /*
     * Owner's decisions, 2026-11-22: an NFL-based Devy or C2C league goes up to 32 teams (the size of
     * the real league), and a college-sport Devy or C2C league goes up to the college maximum. The
     * owner's own college leagues run 140 and 180 teams.
     *
     * College Devy is bounded by its prospects, not by 250: its DEVY seats are filled from the devy
     * pool (production, 2026-11-22: 1,772 draftable NCAAF prospects; the NCAAF Devy template holds
     * 10 DEVY seats per team). `NCAAF_DEVY_MAX_TEAMS` sizes it so the devy rounds cannot run dry.
     */
    devy: {
      NFL: NFL_PRO_BOUND_EVEN_TEAM_COUNTS,
      NCAAF: DYNASTY_CREATE_TEAM_COUNTS.filter((n) => n <= NCAAF_DEVY_MAX_TEAMS),
      // Capped at the real league (30) below. 30 teams at 5 devy seats is 150 prospects; 920 carry a recruiting rank.
      NBA: DYNASTY_CREATE_TEAM_COUNTS.filter((n) => n >= 8),
    },
    c2c: {
      // From 8 teams up to what the pro player pool can fill (the supply check trims the list).
      NFL: DYNASTY_CREATE_TEAM_COUNTS.filter((n) => n >= 8),
      NBA: DYNASTY_CREATE_TEAM_COUNTS.filter((n) => n >= 8),
      NCAAF: DYNASTY_CREATE_TEAM_COUNTS,
      NCAAB: DYNASTY_CREATE_TEAM_COUNTS,
    },
    // Guilly: 4–27 teams single elimination, up to 35 with double-elimination weeks — the
    // same for every sport (lib/guillotine/teamCountLimits.ts). A commissioner on a short
    // schedule adds double-chop weeks in league settings to finish a large league in time.
    guillotine: Object.fromEntries(ALL_SPORTS.map((sport) => [sport, guillotineTeamCountOptions()])),
    // Every size whose season the create transaction can fit to exactly three finalists — the
    // same function that fits it, so the catalog cannot offer a size the server then refuses.
    survivor_guillotine: Object.fromEntries((['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER', 'NCAAF'] as const).map((s) => [s, sgCreateTeamCounts(s)])),
    // 4 to 20; the base (Redraft or Keeper) narrows it for the sport, and odd sizes follow the base's plan gate.
    king_of_the_hill: Object.fromEntries(KOTH_CREATE_SPORTS.map((sport) => [sport, [...KOTH_TEAM_COUNTS]])),
    zombie: Object.fromEntries(ALL_SPORTS.map(sport => [sport, getZombieCreationTeamCounts(sport)])),
    // `SURVIVOR_CAST_SIZE_OPTIONS` is every cast size the season engine accepts (the deleted
    // `POST /api/league/create` clamped to it, deleted 2026-12-12). New leagues are offered the 16 / 20
    // subset of it; read it rather than restating it.
    survivor: {
      NFL: [...SURVIVOR_CREATE_CAST_SIZES],
      NCAAF: [...SURVIVOR_CREATE_CAST_SIZES],
      NBA: [...SURVIVOR_CREATE_CAST_SIZES],
      NHL: [...SURVIVOR_CREATE_CAST_SIZES],
      MLB: [...SURVIVOR_CREATE_CAST_SIZES],
      NCAAB: [...SURVIVOR_CREATE_CAST_SIZES],
      SOCCER: [...SURVIVOR_CREATE_CAST_SIZES],
    },
    tournament: {
      NFL: [32, 64, 96, 128, 160, 192, 224],
      NBA: [32, 64, 96, 128, 160, 192, 224],
      MLB: [32, 64, 96, 128, 160, 192, 224],
      NHL: [32, 64, 96, 128, 160, 192, 224],
      NCAAF: [32, 64, 96, 128, 160, 192, 224],
      NCAAB: [32, 64, 96, 128, 160, 192, 224],
      SOCCER: [32, 64, 96, 128, 160, 192, 224],
    },
    big_brother: {
      NFL: [12, 14, 16, 18],
      NBA: [12, 14, 16, 18],
      MLB: [12, 14, 16, 18],
      NHL: [12, 14, 16, 18],
      NCAAF: [12, 14, 16, 18],
      NCAAB: [12, 14, 16, 18],
      SOCCER: [12, 14, 16, 18],
    },
  },
}

/**
 * The catalog the form and the server read: every team-count list capped at the real league's size
 * for pro sports (`capToRealLeague`, lib/league/teamCountLimits.ts). Applied once, here, so the
 * wizard's pills, `getTeamCountOptions` and the create handler's catalog check cannot disagree.
 */
export const LEAGUE_CREATE_OPTIONS_CATALOG_V1: LeagueCreateOptionsCatalog = {
  ...LEAGUE_CREATE_OPTIONS_CATALOG_UNCAPPED,
  teamCountOptionsByConceptSport: Object.fromEntries(
    Object.entries(LEAGUE_CREATE_OPTIONS_CATALOG_UNCAPPED.teamCountOptionsByConceptSport).map(([concept, bySport]) => [
      concept,
      Object.fromEntries(
        Object.entries(bySport).map(([sport, counts]) => [sport, capToRealLeague(sport, concept, counts ?? [])]),
      ),
    ]),
  ),
}
