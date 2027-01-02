import type { LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import type { PirateNativeBaseFormat } from '@/lib/pirate/creation'
import { KOTH_DEFAULT_RULES, normalizeKingOfTheHillRules, type KingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { KOTH_DEFAULT_TEAMS, KOTH_TEAM_COUNTS, kothStartingBonus } from '@/lib/king-of-the-hill/creation'
/**
 * Create League v2 — client-side state shape (concept-first unified flow).
 *
 * Collects: concept -> sport + scoring preset -> teams + name -> draft type.
 * On submit, translates into `POST /api/leagues` (canonical) or `POST /api/tournament/create`.
 */

import { defaultMaxKeepers } from '@/lib/keeper/keeperSportDefaults'
import { SURVIVOR_TWIST_PRESET_DEFAULT, type SurvivorTwistPresetId } from '@/lib/survivor/survivorTwistPresets'
import type { LeagueTypeId, DraftTypeId } from '@/lib/league-creation-wizard/types'
import type { LineupMode } from '@/lib/redraft/lineupModeSwitch'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import {
  BEST_BALL_DRAFT_MODES,
  getDefaultBestBallSettings,
  type BestBallCreateSettings,
  type BestBallDraftMode,
  type BestBallModeId,
} from '@/lib/bestball/rules'
import type { PremiumAdvancedCreateState } from '@/lib/create-league-v2/simple-create'
import { dynastyDefaultRegularSeasonWeeksFor } from '@/lib/dynasty-core/constants'

/** Wizard-level draft type — superset of Prisma's DraftTypeId to accommodate execution modes. */
export type WizardDraftType = DraftTypeId | 'team' | 'auto' | 'offline'

export type SupportedSport =
  | 'NFL'
  | 'NBA'
  | 'MLB'
  | 'NHL'
  | 'NCAAF'
  | 'NCAAB'
  | 'SOCCER'

export const SUPPORTED_SPORTS: SupportedSport[] = [
  'NFL',
  'NBA',
  'MLB',
  'NHL',
  'NCAAF',
  'NCAAB',
  'SOCCER',
]

export type TradeReviewMode = 'none' | 'commissioner' | 'league_vote'
export type PprMode = 'standard' | 'half' | 'full'
export type ScoringSource = 'af' | 'sleeper' | 'espn' | 'yahoo'
export type SoccerPipeline = 'mls' | 'euro'
export type LeaguePrivacy = 'public' | 'private'

export type DynastyDraftMode = 'scheduled' | 'offline'
export type DynastyRookieOrderMethod = 'reverse_standings' | 'max_pf' | 'lottery' | 'weighted_lottery' | 'commissioner'
export type DynastyVisibility = 'public' | 'private'
export type DynastyMonetization = 'free' | 'paid'

export type CreateLeagueSectionKey = 'concept' | 'sport' | 'teams' | 'draft'
export type CreateMode = 'quick' | 'advanced'

export type DynastyCommissionerAiToggles = {
  scoringRecommendations: boolean
  rosterBalanceRecommendations: boolean
  playoffFormatRecommendations: boolean
  taxiRuleRecommendations: boolean
  draftSetupRecommendations: boolean
  antiTankingAlerts: boolean
  leagueHealthInsights: boolean
}

export type DynastyUserAiToggles = {
  dynastyOutlook: boolean
  rosterTimelineAnalysis: boolean
  contenderVsRebuilderGuidance: boolean
  startupDraftHelper: boolean
  rookieDraftHelper: boolean
  taxiStashRecommendations: boolean
  tradeAnalyzer: boolean
  futurePickValueGuidance: boolean
}

export interface DynastySetupState {
  startupDraftType: WizardDraftType
  draftMode: DynastyDraftMode
  draftDateUtc: string
  divisionCount: number
  scoringTemplateId: string
  rosterTemplateId: string
  playoffTeamCount: number
  playoffByeCount: number
  regularSeasonLength: number
  startupRosterDepth: number
  benchCount: number
  irCount: number
  taxiSlotCount: number
  taxiEligibilityYears: number
  taxiLockDeadlineWeek: number
  taxiAllowNonRookies: boolean
  taxiAllowMoveOutAfterDeadline: boolean
  rookieDraftRounds: number
  rookieDraftType: 'linear' | 'snake' | 'auction'
  rookieDraftOrderMethod: DynastyRookieOrderMethod
  futurePickTradeYears: number
  /** Option B slice: trailing startup-draft rounds become devy-only (NFL dynasty only). */
  devyRoundsEnabled: boolean
  /** Plain dynasty: a veterans draft, then a rookie draft (lib/draft-defaults/startupRookieDraft.ts). */
  splitStartupDraft?: boolean
  /** Plain dynasty: one extra startup round per taxi spot, taxi-eligible only, placed on taxi (lib/taxi/startupTaxiRounds.ts). Off by default. */
  startupTaxiRounds?: boolean
  devyRoundCount: number
  /**
   * Devy / C2C: one merged startup draft instead of a pro draft then a college draft. Off by default
   * (owner's rule, 2026-11-22; lib/draft-defaults/startupCollegeDraft.ts).
   */
  mergedCollegeDraft: boolean
  collegeScoring?: 'combined' | 'separate' | 'stash'
  collegeRegularSeasonWeeks?: number
  collegePlayoffTeams?: number
  waiverType: 'faab' | 'rolling' | 'reverse_standings'
  faabBudget: number
  visibility: DynastyVisibility
  monetization: DynastyMonetization
  commissionerAi: DynastyCommissionerAiToggles
  userAi: DynastyUserAiToggles
  introVideoUrl: string
  introPosterUrl: string
}

/** Keeper league — persisted via `conceptSetup` → `mapKeeperCreationFromWizard` on the server. */
export interface KeeperSetupState {
  keeperMaxKeepers: number
  keeperMaxYears: number
  /** Rounds EARLIER than the round he was drafted in: 1 = one round earlier, 0 = same round, -1 = one round later. */
  keeperRoundPenalty: number
  /** "Same round" only: which way the second of two same-round keepers moves. Absent = earlier. */
  keeperTieDirection?: 'earlier' | 'later'
  keeperWaiverAllowed: boolean
  /** Maps to League.keeperEligibilityRule */
  keeperEligibilityRule: 'any' | 'drafted_only' | 'no_waivers'
  introVideoUrl: string
  introPosterUrl: string
}

export interface BestBallSetupState extends BestBallCreateSettings {}

/** The sport's own keeper count (lib/keeper/keeperSportDefaults.ts): baseball and hockey keep 8, not 3. */
export function getDefaultKeeperSetup(sport?: string | null): KeeperSetupState {
  return {
    keeperMaxKeepers: defaultMaxKeepers(sport),
    keeperMaxYears: 3,
    keeperRoundPenalty: 1,
    keeperWaiverAllowed: true,
    keeperEligibilityRule: 'any',
    introVideoUrl: '/league-type-keeper-intro.mp4',
    introPosterUrl: '/league-type-keeper.png',
  }
}

export interface CreateLeagueV2State {
  pirateBaseFormat?: PirateNativeBaseFormat
  creationMode: CreateMode
  /** Null until the user explicitly picks a league concept (concept-first). */
  leagueType: LeagueTypeId | null
  /**
   * The manager picked a format themselves. Until they do, changing sport moves the format to that
   * sport's default (Survivor, else Guillotine, else Big Brother); after they do, a sport change
   * keeps their pick whenever the new sport allows it.
   */
  leagueTypeTouched: boolean
  /** IDP is a modifier, not a format. When true, leagueType stays 'redraft' and we pass leagueVariant: 'IDP'. */
  idpSelected: boolean
  /**
   * King of the Hill is a crown on a Redraft or a Keeper league, not a format of its own: `leagueType`
   * stays `redraft` or `keeper`, and these are the crown rules the league is created with. Absent or
   * null means the league is not King of the Hill (`isKingOfTheHillSelected`).
   */
  kingOfTheHill?: KothWizardRules | null
  /**
   * The FAAB budget as typed. Absent or empty = the format's default. Read it through
   * `createFaabBudget` (./faabBudget), which also says whether this league bids at all.
   */
  faabBudgetText?: string
  /** The most players a team may hold at a position. Absent = no limits. Read it through `createPositionLimits` (./positionLimits). */
  positionLimits?: Record<string, number>
  sport: SupportedSport
  /** Soccer-only: MLS vs European data pipeline. */
  soccerPipeline: SoccerPipeline | null
  /** Stable id from `lib/league-creation-preset/scoring-presets` */
  scoringPresetId: string
  teamCount: number
  zombieLeagueCount?: number
  /** Tournament-only: total managers across all feeder leagues. Must be one of TOURNAMENT_PARTICIPANT_POOL_SIZES_EXTENDED on the server. */
  tournamentPoolSize: number
  /** Survivor-only: number of tribes. Ignored for other league types. */
  survivorTribeCount: number
  /** Survivor Guilly only: starting tribes (2–4). Absent in a state restored from before it existed → 2. */
  survivorGuillotineTribeCount?: number
  /**
   * Survivor Guilly only: who runs the season. `allfantasy` (the default, and what an absent value means) forms the
   * tribes, dates and chops by itself wherever the season's dates are known; see `survivorGuillySeason.ts`.
   */
  survivorGuillotineRunBy?: 'allfantasy' | 'commissioner'
  /** Whether the creator occupies one of the Survivor cast seats. */
  survivorCommissionerParticipationMode: 'participating_player' | 'non_participating_host'
  /** Survivor-only: a LABEL. Dues are collected off the app; AllFantasy takes no payments. */
  survivorEntryFeeMode: 'free' | 'paid'
  /** Survivor-only: how many twists (idols, Exile, surprise tribes). See lib/survivor/survivorTwistPresets. */
  survivorTwistPreset: SurvivorTwistPresetId
  /** Survivor-only: optional dues per manager as typed (USD), shown in League Dues. */
  survivorDuesUsd: string
  draftType: WizardDraftType
  salaryCap?: { totalCap?: number; auctionHoldback?: number; franchiseTagEnabled?: boolean }
  /** Third-round reversal — snake drafts only. True whenever `reversalRound` is set. */
  thirdRoundReversal: boolean
  /**
   * The round the snake reverses at (3 = 3RR … 7 = 7RR); null/undefined = no reversal, or plain 3RR when
   * `thirdRoundReversal` is set by an older caller. Saved as `DraftSession.reversalRound`.
   */
  reversalRound?: number | null
  name: string
  /** When false, name updates from smart defaults when concept/sport/teams change. */
  nameTouched: boolean
  description: string
  privacy: LeaguePrivacy
  /** Every team also plays the week's median score (`League.medianGame`). */
  medianGame: boolean
  /** Guilly only: lineups set themselves — every team plays its best lineup (lib/guillotine/guillotineBestBall.ts). */
  guillotineBestBall: boolean
  /** NBA, NHL, MLB, NCAAB: daily, weekly or Lock-In lineups. Null or absent = the default (lib/create-league-v2/scoringAndLineups.ts). */
  lineupMode?: LineupMode | null
  /** Dynasty only: lineups set themselves — every team plays its best lineup (lib/dynasty/dynastyBestBall.ts). */
  dynastyBestBall: boolean
  /** The league skin picked at creation (lib/league/leagueCustomSkin.ts); null = the standard look. AF Commissioner. */
  leagueSkin?: LeagueCustomSkin | null
  /**
   * Guilly: two-week elimination periods (lib/guillotine/eliminationPeriods.ts). Absent = the sport's default
   * (MLB two weeks, everything else one; lib/guillotine/sportCreationDefaults.ts).
   */
  guillotineTwoWeekPeriods?: boolean
  /** Guilly elimination period, 1 to 4 weeks (lib/guillotine/eliminationPeriods.ts). Absent = the sport's default. */
  guillotinePeriodWeeks?: 1 | 2 | 3 | 4
  /** Guilly format: chop teams (default) or Wipeout, where the lowest teams lose their rosters and stay (lib/guillotine/wipeout.ts). */
  guillotineMode?: 'chop' | 'wipeout'
  /** Guilly in NBA / MLB / NHL: chops decided by roto (lib/guillotine/rotoChop.ts). Absent = the sport's default (MLB on). */
  guillotineRotoChops?: boolean
  draftDate: string
  draftTime: string
  /**
   * The manager chose to set the draft date after creating the league. The date and time are
   * then optional here and are NOT sent: the league is created with `draftDateUtc` null and the
   * commissioner sets it in League → Commissioner settings → Draft (DraftSettingsPanel).
   */
  draftScheduleLater: boolean
  timezone: string
  language: string
  scoringSource: ScoringSource
  tradeReviewMode: TradeReviewMode
  creatorRankLevel: number | null
  minRankLevel: number | null
  maxRankLevel: number | null
  dynasty: DynastySetupState
  keeper: KeeperSetupState
  bestBall: BestBallSetupState
  advancedSetup: PremiumAdvancedCreateState
  /** Legacy fields — derived from scoring preset on submit; kept for session hydration compatibility. */
  superflex: boolean
  tePremium: boolean
  tePremiumMultiplier: number
  /** NFL TE premium: extra points per tight-end catch (TE_PREMIUM_POINT_OPTIONS), null until chosen. */
  tePremiumPoints: number | null
  pprMode: PprMode
}

/*
 * NCAAF is 11 regular-season weeks: with its four-team playoff the final lands on week 13, not on
 * conference-championship week 14 (lib/league-defaults/ncaafPlayoffWindow.ts).
 *
 * NBA, MLB and NHL read the server's own table (`dynastyDefaultRegularSeasonWeeksFor`, from
 * dailySportSeasonShape.ts: 22 / 23 / 24). The wizard used to say 20 / 21 / 21, so a wizard-made dynasty
 * league crowned its champion two or three weeks before the sport's regular season ended (owner
 * delegated the decision 2026-12-02: one source of truth, playoffs finish with the real season).
 *
 * SOCCER is 36, not 34: with the wizard's four-team, two-round bracket a 34-week regular season ended in
 * gameweek 36 and left the last two gameweeks of a 38-gameweek season unplayed. 36 + 2 ends on 38, where
 * redraft's fitted bracket and the server's own dynasty fallback (35 + a three-round bracket) also end.
 */
function defaultDynastyBySport(sport: SupportedSport): Pick<DynastySetupState, 'benchCount' | 'irCount' | 'taxiSlotCount' | 'regularSeasonLength' | 'playoffTeamCount' | 'playoffByeCount' | 'startupRosterDepth'> {
  switch (sport) {
    case 'NBA':
      return { benchCount: 8, irCount: 3, taxiSlotCount: 4, regularSeasonLength: dynastyDefaultRegularSeasonWeeksFor('NBA'), playoffTeamCount: 6, playoffByeCount: 2, startupRosterDepth: 24 }
    // 4 taxi spots in every sport (owner 2026-11-30). MLB / NHL keep the deeper bench they got when they had none.
    case 'MLB':
      return { benchCount: 18, irCount: 4, taxiSlotCount: 4, regularSeasonLength: dynastyDefaultRegularSeasonWeeksFor('MLB'), playoffTeamCount: 6, playoffByeCount: 2, startupRosterDepth: 34 }
    case 'NHL':
      return { benchCount: 13, irCount: 3, taxiSlotCount: 4, regularSeasonLength: dynastyDefaultRegularSeasonWeeksFor('NHL'), playoffTeamCount: 6, playoffByeCount: 2, startupRosterDepth: 26 }
    case 'NCAAF':
      return { benchCount: 10, irCount: 2, taxiSlotCount: 4, regularSeasonLength: 11, playoffTeamCount: 4, playoffByeCount: 0, startupRosterDepth: 24 }
    case 'NCAAB':
      return { benchCount: 8, irCount: 2, taxiSlotCount: 4, regularSeasonLength: 16, playoffTeamCount: 4, playoffByeCount: 0, startupRosterDepth: 20 }
    case 'SOCCER':
      return { benchCount: 9, irCount: 2, taxiSlotCount: 4, regularSeasonLength: 36, playoffTeamCount: 4, playoffByeCount: 0, startupRosterDepth: 24 }
    case 'NFL':
    default:
      return { benchCount: 14, irCount: 3, taxiSlotCount: 4, regularSeasonLength: 14, playoffTeamCount: 6, playoffByeCount: 2, startupRosterDepth: 28 }
  }
}

export function getDefaultDynastySetup(sport: SupportedSport, draftType: WizardDraftType = 'snake'): DynastySetupState {
  const sportDefaults = defaultDynastyBySport(sport)
  return {
    startupDraftType: draftType,
    /*
     * 🛑 `'scheduled'` MADE THE DYNASTY FORM PERMANENTLY UNSUBMITTABLE, AND THE WIZARD HAD NO
     * WAY OUT OF IT.
     *
     * `form-completion.ts` raises a blocking `dynasty_draft_date` whenever the mode is
     * `scheduled` and `draftDateUtc` is empty, and it defaulted to `scheduled` with an empty
     * date. Nothing in the UI sets either field — `draftDateUtc` appears in exactly two places
     * in the codebase, this default and that validator — so the message ("set a date, or
     * switch draft mode to Offline") named two controls that do not exist. Production reflects
     * it: 165 dynasty leagues, every one an import, and ZERO created natively.
     *
     * ⚠ THE VALIDATION RULE IS KEPT, NOT DELETED. It is correct for anyone who does choose a
     * scheduled startup, and it will guard that choice the day the control exists. Only the
     * default moves.
     *
     * ⚠ AND NOTHING IS LOST BY DEFAULTING TO OFFLINE: the draft date is a real, editable
     * column (`LeagueSettings.draftDateUtc`) with a working post-create UI in
     * `DraftSettingsPanel`. This routes the commissioner to the screen that exists instead of
     * blocking creation on one that does not.
     */
    draftMode: 'offline',
    draftDateUtc: '',
    divisionCount: 0,
    scoringTemplateId: 'default',
    rosterTemplateId: `dynasty-${sport.toLowerCase()}`,
    playoffTeamCount: sportDefaults.playoffTeamCount,
    playoffByeCount: sportDefaults.playoffByeCount,
    regularSeasonLength: sportDefaults.regularSeasonLength,
    startupRosterDepth: sportDefaults.startupRosterDepth,
    benchCount: sportDefaults.benchCount,
    irCount: sportDefaults.irCount,
    taxiSlotCount: sportDefaults.taxiSlotCount,
    taxiEligibilityYears: 2,
    taxiLockDeadlineWeek: Math.max(1, Math.min(18, sportDefaults.regularSeasonLength - 1)),
    taxiAllowNonRookies: false,
    taxiAllowMoveOutAfterDeadline: true,
    rookieDraftRounds: 4,
    rookieDraftType: 'linear',
    rookieDraftOrderMethod: 'max_pf',
    futurePickTradeYears: 3,
    devyRoundsEnabled: false,
    splitStartupDraft: false,
    devyRoundCount: 2,
    mergedCollegeDraft: false,
    waiverType: 'faab',
    faabBudget: 100,
    visibility: 'private',
    monetization: 'free',
    commissionerAi: {
      scoringRecommendations: true,
      rosterBalanceRecommendations: true,
      playoffFormatRecommendations: true,
      taxiRuleRecommendations: true,
      draftSetupRecommendations: true,
      antiTankingAlerts: true,
      leagueHealthInsights: true,
    },
    userAi: {
      dynastyOutlook: true,
      rosterTimelineAnalysis: true,
      contenderVsRebuilderGuidance: true,
      startupDraftHelper: true,
      rookieDraftHelper: true,
      taxiStashRecommendations: true,
      tradeAnalyzer: true,
      futurePickValueGuidance: true,
    },
    introVideoUrl: '/league-type-dynasty-intro.mp4',
    introPosterUrl: '/league-type-dynasty.png',
  }
}

export function getDefaultBestBallSetup(
  sport: SupportedSport,
  mode: BestBallModeId = 'standard',
  draftType: WizardDraftType = 'snake',
): BestBallSetupState {
  const settings = getDefaultBestBallSettings(sport, mode, draftType === 'auction' || draftType === 'linear' || draftType === 'offline' || draftType === 'auto' || draftType === 'snake' ? draftType : 'snake')
  // The wizard starts every sport on WEEKLY lineups; daily is a choice the commissioner makes
  // (NBA / NHL / MLB only — lib/create-league-v2/bestBallWizard.ts). The sport profile's "daily"
  // default was never a choice anyone saw.
  return { ...settings, scoringPeriod: 'weekly', tieRule: settings.scoringPeriod === 'weekly' ? settings.tieRule : 'max_week' }
}

/**
 * The Best Ball block as it will be validated and saved.
 *
 * `state.bestBall` is captured once, when Best Ball is picked, and the wizard has no Best Ball
 * controls of its own — so its draft mode, 3RR, timezone and visibility went stale the moment
 * the manager changed the ordinary draft type, timezone or privacy. On NFL that made every
 * non-snake Best Ball league unsubmittable (`best_ball_3rr` with no 3RR control to clear it), and
 * `normalizeBestBallSettings` lets these nested values win, so the saved block disagreed with
 * the league's own draft type and timezone. The wizard's top-level choices are the source.
 */
export function resolveBestBallSetupForWizard(state: CreateLeagueV2State): BestBallSetupState {
  const bb = state.bestBall
  const draftMode = (BEST_BALL_DRAFT_MODES as readonly string[]).includes(state.draftType)
    ? (state.draftType as BestBallDraftMode)
    : bb.draftMode
  const draftDerived =
    draftMode === bb.draftMode
      ? null
      : getDefaultBestBallSettings(state.sport, bb.mode, draftMode)
  return {
    ...bb,
    ...(draftDerived
      ? {
          draftMode: draftDerived.draftMode,
          draftOrderType: draftDerived.draftOrderType,
          draftExecutionMode: draftDerived.draftExecutionMode,
          thirdRoundReversal: draftDerived.thirdRoundReversal,
          slowDraftClockMinutes: draftDerived.slowDraftClockMinutes,
          offlineEntryTracking: draftDerived.offlineEntryTracking,
        }
      : {}),
    // The wizard's own reversal choice decides, as for every other league: Best Ball used to switch 3RR on
    // for every NFL snake league with no control to see or clear it.
    thirdRoundReversal: draftMode === 'snake' && (state.thirdRoundReversal === true || state.reversalRound != null),
    timezone: state.timezone?.trim() || bb.timezone,
    language: state.language || bb.language,
    visibility: state.privacy === 'public' ? 'public' : 'private',
  }
}

export const DEFAULT_V2_STATE: CreateLeagueV2State = {
  creationMode: 'quick',
  leagueType: null,
  leagueTypeTouched: false,
  idpSelected: false,
  sport: 'NFL',
  soccerPipeline: null,
  scoringPresetId: '',
  teamCount: 12,
  zombieLeagueCount: 1,
  tournamentPoolSize: 32,
  survivorTribeCount: 4,
  survivorGuillotineTribeCount: 2,
  survivorGuillotineRunBy: 'allfantasy',
  // Owner's call, 2026-11-21: the commissioner plays by default; "Host only" is the switch.
  survivorCommissionerParticipationMode: 'participating_player',
  survivorEntryFeeMode: 'free',
  survivorTwistPreset: SURVIVOR_TWIST_PRESET_DEFAULT,
  survivorDuesUsd: '',
  draftType: 'snake',
  thirdRoundReversal: false,
  reversalRound: null,
  name: '',
  nameTouched: false,
  description: '',
  privacy: 'private',
  medianGame: false,
  guillotineBestBall: false,
  dynastyBestBall: false,
  lineupMode: null,
  leagueSkin: null,
  draftDate: '',
  draftTime: '',
  draftScheduleLater: false,
  timezone: 'America/New_York',
  language: 'en',
  scoringSource: 'af',
  tradeReviewMode: 'commissioner',
  creatorRankLevel: null,
  minRankLevel: null,
  maxRankLevel: null,
  dynasty: getDefaultDynastySetup('NFL', 'snake'),
  keeper: getDefaultKeeperSetup(),
  bestBall: getDefaultBestBallSetup('NFL', 'standard', 'snake'),
  advancedSetup: {},
  superflex: false,
  tePremium: false,
  tePremiumMultiplier: 1.5,
  tePremiumPoints: null,
  pprMode: 'half',
}

export const V2_STORAGE_KEY = 'af:create-league-v2:state'

/**
 * Autosave. LOCAL storage, not session storage: a commissioner who closes the tab half-way and
 * comes back tomorrow should find their league where they left it. Drafts from before this change
 * (session storage) are still read once and migrated. A draft older than 30 days is dropped —
 * by then the season, dates and defaults it captured are stale.
 */
export const V2_SAVED_AT_KEY = 'af:create-league-v2:savedAt'
const V2_DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000

function readStore(store: Storage | undefined): Partial<CreateLeagueV2State> | null {
  if (!store) return null
  const raw = store.getItem(V2_STORAGE_KEY)
  if (!raw) return null
  const parsed = JSON.parse(raw) as Partial<CreateLeagueV2State>
  return parsed && typeof parsed === 'object' ? parsed : null
}

export function loadPersistedV2State(): Partial<CreateLeagueV2State> | null {
  if (typeof window === 'undefined') return null
  try {
    const savedAt = getPersistedV2SavedAt()
    if (savedAt !== null && Date.now() - savedAt > V2_DRAFT_TTL_MS) {
      clearPersistedV2State()
      return null
    }
    return readStore(window.localStorage) ?? readStore(window.sessionStorage)
  } catch {
    return null
  }
}

/** When the draft was last saved (ms since epoch), or null when unknown. */
export function getPersistedV2SavedAt(): number | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(V2_SAVED_AT_KEY)
    const n = raw ? Number(raw) : NaN
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

export function persistV2State(state: CreateLeagueV2State): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(V2_STORAGE_KEY, JSON.stringify(state))
    window.localStorage.setItem(V2_SAVED_AT_KEY, String(Date.now()))
  } catch {
    // Quota / disabled storage — safe to ignore.
  }
}

export function clearPersistedV2State(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(V2_STORAGE_KEY)
    window.localStorage.removeItem(V2_SAVED_AT_KEY)
  } catch {
    // ignore
  }
  try {
    window.sessionStorage.removeItem(V2_STORAGE_KEY)
  } catch {
    // ignore
  }
}

/** The crown rules the wizard edits. The base is the league type itself, so it is not held twice. */
export type KothWizardRules = Omit<KingOfTheHillRules, 'baseFormat'>

/** The crown rules a new league in this sport starts on: the bonus is the sport's own. */
export function defaultKothWizardRules(sport: CreateLeagueV2State['sport']): KothWizardRules {
  const { baseFormat: _base, ...rules } = KOTH_DEFAULT_RULES
  return { ...rules, crownBonus: kothStartingBonus(sport) }
}

/** The same rules after the sport changes. A bonus still on the old sport's number moves to the new one's; a chosen one stays. */
export function kothRulesForNewSport(rules: KothWizardRules, from: CreateLeagueV2State['sport'], to: CreateLeagueV2State['sport']): KothWizardRules {
  return rules.crownBonus === kothStartingBonus(from) ? { ...rules, crownBonus: kothStartingBonus(to) } : rules
}

/** True when the league being created is King of the Hill (on its Redraft or Keeper base). */
export function isKingOfTheHillSelected(state: Pick<CreateLeagueV2State, 'kingOfTheHill' | 'leagueType' | 'idpSelected'>): boolean {
  return state.kingOfTheHill != null && !state.idpSelected && (state.leagueType === 'redraft' || state.leagueType === 'keeper')
}

/** The whole rule set the league will be created with, or null for any other league. */
export function kingOfTheHillRulesFor(state: Pick<CreateLeagueV2State, 'kingOfTheHill' | 'leagueType' | 'idpSelected'>): KingOfTheHillRules | null {
  if (!isKingOfTheHillSelected(state)) return null
  return normalizeKingOfTheHillRules({ ...state.kingOfTheHill, baseFormat: state.leagueType })
}

/** A King of the Hill league's sizes: its base's, within 4 to 20 (lib/king-of-the-hill/creation.ts). */
export function kothTeamCountOptions(baseOptions: readonly number[]): number[] {
  return baseOptions.filter((n) => KOTH_TEAM_COUNTS.includes(n))
}

/** The size a King of the Hill league lands on when the current one is not offered. */
export function fitKothTeamCount(teamCount: number, baseOptions: readonly number[]): number {
  const sizes = kothTeamCountOptions(baseOptions)
  if (sizes.includes(teamCount)) return teamCount
  return sizes.includes(KOTH_DEFAULT_TEAMS) ? KOTH_DEFAULT_TEAMS : sizes[0] ?? teamCount
}

export function getEffectiveLeagueType(state: CreateLeagueV2State): LeagueTypeId | null {
  if (state.idpSelected) return 'redraft'
  return state.leagueType
}

export function isDynastyConcept(type: LeagueTypeId | null): boolean {
  return type === 'dynasty' || type === 'devy' || type === 'c2c'
}

/** Mirrors server-side TOURNAMENT_PARTICIPANT_POOL_SIZES_EXTENDED; keep in sync. */
export const TOURNAMENT_POOL_SIZE_OPTIONS: readonly number[] = [32, 64, 72, 96, 128, 144, 160, 192, 216, 224] as const

export { isFormComplete } from './form-completion'

/** @deprecated Multi-step flow removed — kept for imports that still reference page ids. */
export type V2PageId = 'setup' | 'identity' | 'scoring' | 'review'

/** @deprecated */
export const V2_PAGES: readonly V2PageId[] = ['setup', 'identity', 'scoring', 'review'] as const

/** @deprecated */
export const V2_PAGE_LABELS: Record<V2PageId, string> = {
  setup: 'Setup',
  identity: 'Identity',
  scoring: 'Scoring',
  review: 'Review',
}

/** @deprecated */
export function isSetupComplete(s: CreateLeagueV2State): boolean {
  return Boolean(getEffectiveLeagueType(s) && s.sport && s.teamCount > 0 && s.draftType)
}

/** @deprecated */
export function isIdentityComplete(s: CreateLeagueV2State): boolean {
  return s.name.trim().length >= 3 && s.name.trim().length <= 100
}

/** @deprecated */
export function isScoringComplete(_s: CreateLeagueV2State): boolean {
  return true
}

/** @deprecated */
export function canAdvance(page: V2PageId, state: CreateLeagueV2State): boolean {
  switch (page) {
    case 'setup':
      return isSetupComplete(state)
    case 'identity':
      return isIdentityComplete(state)
    case 'scoring':
      return isScoringComplete(state)
    case 'review':
      return analyzeCreateLeagueCompletion(state).length === 0
  }
}

/** Football-like sports where the Scoring page detail panel applies. */
export function isFootballLike(sport: SupportedSport): boolean {
  return sport === 'NFL' || sport === 'NCAAF'
}
