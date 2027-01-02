'use client'

import { readerLocale } from '@/lib/i18n/appLocale'
import { CoreDepthLockCta } from '@/components/core-app/CoreDepthLockCta'
import { supportsSeparateStartupDrafts } from '@/lib/draft-defaults/startupCollegeDraft'
import { upgradePathForPlan } from '@/lib/monetization/upgradeDestination'

import { isPirateNativeBaseFormat, PIRATE_NATIVE_BASE_FORMATS } from '@/lib/pirate/creation'
import { GUILLOTINE_SINGLE_ELIMINATION_MAX_TEAMS, guillotineNeedsDoubleElimination } from '@/lib/guillotine/teamCountLimits'
import { guillotineWizardTicks } from '@/lib/guillotine/sportCreationDefaults'
import { SurvivorSeasonPreview } from './SurvivorSeasonPreview'
import { CollegeCompetitionOptions, CollegeCompetitionReview } from './CollegeCompetitionSetup'
import { ZombieCreationOptions } from './ZombieCreationOptions'
import { BestBallRulesSummary, BestBallSetupPanel } from './BestBallSetupPanel'
import { bestBallCompetitionOf, fitBestBallToTeamCount } from '@/lib/create-league-v2/bestBallWizard'
import { bestBallPoolCheckForWizard, playerSupplyCheckForWizard, survivorAvailabilityForWizard, survivorAvailabilityMessage } from '@/lib/create-league-v2/form-completion'
import { isSurvivorDefaultFormatSport } from '@/lib/survivor/survivorCreationAvailability'
import { survivorGuillySeasonForWizard } from '@/lib/create-league-v2/survivorGuillySeason'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getFormatExplainer } from '@/lib/create-league-v2/format-explainers'
import {
  fieldsTouchedByPatch,
  issuesForStep,
  placeIssues,
  visibleFieldErrors,
  type CreateWizardField,
} from '@/lib/create-league-v2/step-validation'
import { CREATE_LEAGUE } from '@/lib/analytics/eventNames'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download, Lock, Minus, Plus, X } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { makeNativeLeagueHref } from '@/lib/league/makeNativeLeague'
import { CreateLeagueVideoTile } from '@/components/create-league-v2/CreateLeagueVideoTile'
import { FormatLinkTile } from '@/components/create-league-v2/FormatLinkTile'
import { FORMAT_LINKS } from '@/lib/create-league-v2/format-links'
import { useEntitlements } from '@/hooks/useEntitlements'
import { LEAGUE_CUSTOM_SKIN_COPY, LEAGUE_CUSTOM_SKINS, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { canRunSeasonForSport } from '@/lib/sport-scope'
import {
  SUPPORTED_SPORTS,
  getDefaultBestBallSetup,
  getDefaultDynastySetup,
  getDefaultKeeperSetup,
  getEffectiveLeagueType,
  isDynastyConcept,
  resolveBestBallSetupForWizard,
  defaultKothWizardRules,
  fitKothTeamCount,
  isKingOfTheHillSelected,
  kingOfTheHillRulesFor,
  kothRulesForNewSport,
  kothTeamCountOptions,
  type CreateLeagueV2State,
  type KothWizardRules,
  type SupportedSport,
  type WizardDraftType,
} from '@/lib/create-league-v2/state'
import { MIN_CREATE_FAAB_BUDGET, createFaabBudget, defaultCreateFaabBudget } from '@/lib/create-league-v2/faabBudget'
import { MAX_FAAB_BUDGET, formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import { createPositionLimits } from '@/lib/create-league-v2/positionLimits'
import { hasPositionLimits } from '@/lib/league/positionLimits'
import { positionLimitOptions } from '@/lib/league/positionLimitsFit'
import { positionLimitText, positionLimitsMessages, positionLimitsSummary } from '@/lib/core-app/messages/positionLimits'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { describeLeague } from '@/lib/create-league-v2/describeLeague'
import {
  KOTH_BASE_FORMATS,
  KOTH_CROWN_BONUS_MAX,
  KOTH_CROWN_BONUS_MIN,
  KOTH_CROWN_MODES,
  KOTH_DROP_COUNT_MAX,
  KOTH_DROP_COUNT_MIN,
  isKothCrownBonus,
  kingOfTheHillRuleLines,
  kothBaseText,
  kothCrownModeText,
  type KothBaseFormat,
} from '@/lib/king-of-the-hill/rules'
import { kothBonusHint } from '@/lib/king-of-the-hill/creation'
import {
  getDraftTypeOptions,
  getIdpDraftTypeOptions,
  getDefaultTeamCount,
  getTeamCountOptions,
  getSurvivorTribeOptions,
  getScoringPresetOptionsForSelection,
  isSportAllowedForType,
  isThirdRoundReversalAvailable,
  resolveValidScoringPresetIdForSelection,
} from '@/lib/create-league-v2/rules-engine'
import { ODD_TEAM_MEDIAN_LEAGUE_TYPES, isOddTeamCount, lockedOddTeamCounts, oddTeamGateLeagueWord, teamCountOptionsForPlan } from '@/lib/league/oddTeamLeagues'
import {
  IMPORT_LEAGUE_PROVIDERS,
  PREMIUM_ADVANCED_CREATE_KEYS,
  PREMIUM_ADVANCED_CREATE_LABELS,
  getEnabledPremiumAdvancedSettings,
  type ImportProviderOption,
  type PremiumAdvancedCreateKey,
} from '@/lib/create-league-v2/simple-create'
import { LEAGUE_TYPE_MEDIA, SPORT_MEDIA } from '@/lib/create-league-v2/theme'
import { getClientLeagueCreateOptionsCatalog } from '@/lib/create-league-v2/options-catalog-client'
import { timezoneLabel, timezoneOptions } from '@/lib/create-league-v2/device-timezone'
import { CheckBox, HelpTip } from '@/components/create-league-v2/WizardControls'
import { LineupModePicker, ScoringKindPicker, lineupModeLabel } from '@/components/create-league-v2/ScoringAndLineupOptions'
import { lineupChoiceForWizard, scoringKindOf, scoringKindsOf } from '@/lib/create-league-v2/scoringAndLineups'
import { SelectionCheck } from '@/components/ui/selection-check'
import { TE_PREMIUM_MAX_POINTS, TE_PREMIUM_POINT_OPTIONS, normalizeTePremiumPoints, sportOffersTePremium } from '@/lib/nfl-scoring/nflScoringSeedForCreate'
import { DEFAULT_STARTUP_CAP_BY_SPORT } from '@/lib/salary-cap/constants'
import { getDraftTypeMedia } from '@/lib/league-media/draftTypeMedia'
import { ScoringLabel } from '@/components/league-labels/ScoringLabel'
import { scoringLabelIdForWizard } from '@/lib/league-labels/liveValues'
import type { DraftTypeId, LeagueTypeId } from '@/lib/league-creation-wizard/types'
import {
  applyDynastySportPresetToSetup,
  findDynastySportPreset,
  getDynastySportPresets,
  matchDynastySportPreset,
} from '@/lib/dynasty-core/DynastySportPresets'
import { DYNASTY_CREATION_OPTIONS_COPY, DYNASTY_FORMAT_UI_COPY, DYNASTY_REVIEW_COPY, SPLIT_STARTUP_COPY, STARTUP_TAXI_ROUNDS_COPY, dynastyFormatLang, dynastySportPresetCopy } from '@/lib/i18n/dynasty-format-copy'
import type { LeagueSport } from '@prisma/client'
import { resolveDynastyCreationRoster } from '@/lib/league-creation/canonical/dynastyCreationRoster'

type WizardStep = 'sport' | 'basics' | 'draft' | 'review'

type WizardProps = {
  allowSurvivorCreation?: boolean
  state: CreateLeagueV2State
  onChange: (patch: Partial<CreateLeagueV2State>) => void
  completionIssues: { code: string; message: string }[]
  fieldErrors: Partial<Record<string, string>> | null
  submitError: string | null
  submitting: boolean
  onSubmit: () => void
  onCancel: () => void
  /** Imported leagues this manager commissions, which can be converted to native leagues. */
  importedLeagues?: ImportedLeagueSummary[]
  /** Autosave: when the draft was last written (ms). */
  lastSavedAt?: number | null
  /** When a saved draft was restored on arrival (ms). */
  restoredAt?: number | null
  onStartOver?: () => void
  /** The step to open on. The three-question flow (QuickCreate) hands over on the step that needs the manager. */
  initialStep?: WizardStep
  /** Why the three questions handed over (Create found something only this step can fix). Shown on open. */
  initialNotice?: string | null
  /** Back on the first step returns to the three questions. Absent: Back is off there, as before. */
  onBackToQuick?: () => void
}

function formatSavedAgo(ts: number, now: number): string {
  const mins = Math.round((now - ts) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} hr ago`
  return new Date(ts).toLocaleDateString(readerLocale())
}

/*
 * Four steps. Summary used to sit between Draft and Review and repeated four settings plus the
 * AF Commissioner panel; both now live on Review, where the manager confirms anyway.
 */
const STEP_ORDER: readonly WizardStep[] = ['sport', 'basics', 'draft', 'review']

/** The four familiar formats, shown as a compact row beneath the specialties. */
const CLASSIC_FORMATS: readonly string[] = ['redraft', 'dynasty', 'keeper', 'best_ball']
/** Specialty order on the Basics step: the elimination and social formats lead. */
const SPECIALTY_ORDER: readonly string[] = ['survivor', 'pirate', 'guillotine', 'survivor_guillotine', 'king_of_the_hill', 'big_brother', 'zombie', 'salary_cap', 'devy', 'c2c', 'idp']

/*
 * Tile grids: two to a row on a phone, one to a row under 320px. On a 280px cover screen (Galaxy Fold)
 * two columns left each tile 42px of text, so "Survivor" and "Big Brother" ran past their tiles.
 */
const TILE_GRID_4 = 'grid grid-cols-1 gap-2.5 min-[320px]:grid-cols-2 sm:gap-3 xl:grid-cols-4'
const TILE_GRID_3 = 'grid grid-cols-1 gap-2.5 min-[320px]:grid-cols-2 sm:gap-3 xl:grid-cols-3'

function specialtyRank(id: string): number {
  const index = SPECIALTY_ORDER.indexOf(id)
  return index === -1 ? SPECIALTY_ORDER.length : index
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/*
 * ⚠ 16PX BELOW `sm`, NOT 14. iOS Safari zooms the whole page into any focused field whose font is
 * under 16px and does not zoom back out, so every tap on the name, date or time field left the
 * wizard magnified and scrolled sideways. 48px tall is the touch floor on Android (Material) and
 * clears Apple's 44pt.
 */
/**
 * TE premium amount: one-tap choices up to +2, or Custom for any decimal (0 < x ≤ 5).
 * Custom keeps its own text so "1." can be typed on the way to "1.35".
 */
function TePremiumAmountPicker({
  value,
  onChange,
  t,
}: {
  value: number | null
  onChange: (points: number | null) => void
  t: (key: string) => string
}) {
  const isPreset = typeof value === 'number' && (TE_PREMIUM_POINT_OPTIONS as readonly number[]).includes(value)
  const [customOpen, setCustomOpen] = useState(typeof value === 'number' && !isPreset)
  const [customText, setCustomText] = useState(typeof value === 'number' && !isPreset ? String(value) : '')
  const customInvalid = customOpen && customText.trim() !== '' && normalizeTePremiumPoints(Number(customText)) === null
  const chip = (active: boolean) =>
    cx(
      'min-h-11 rounded-lg border px-2 text-sm font-bold transition touch-manipulation',
      active
        ? 'border-violet-500 bg-violet-600 text-white'
        : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] text-[color:var(--text-primary)] hover:border-violet-400',
    )
  return (
    <div className="space-y-2" data-testid="g30-te-premium-points">
      <span className="block text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
        {tx(t, 'createLeague.g30.tePremium.amount', 'Extra points per TE catch')}
      </span>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-7" role="group" aria-label={tx(t, 'createLeague.g30.tePremium.amount', 'Extra points per TE catch')}>
        {TE_PREMIUM_POINT_OPTIONS.map((points) => (
          <button
            key={points}
            type="button"
            aria-pressed={!customOpen && value === points}
            className={chip(!customOpen && value === points)}
            onClick={() => {
              setCustomOpen(false)
              onChange(points)
            }}
            data-testid={`g30-te-premium-option-${points}`}
          >
            +{points}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={customOpen}
          className={chip(customOpen)}
          onClick={() => {
            setCustomOpen(true)
            onChange(normalizeTePremiumPoints(Number(customText)))
          }}
          data-testid="g30-te-premium-custom"
        >
          {tx(t, 'createLeague.g30.tePremium.custom', 'Custom')}
        </button>
      </div>
      {customOpen ? (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[color:var(--text-secondary)]">{tx(t, 'createLeague.g30.tePremium.customLabel', 'Custom +')}</span>
          <input
            type="text"
            inputMode="decimal"
            value={customText}
            placeholder="1.35"
            onChange={(event) => {
              const text = event.target.value.replace(/[^0-9.]/g, '')
              setCustomText(text)
              onChange(text.trim() === '' ? null : normalizeTePremiumPoints(Number(text)))
            }}
            className={cx(fieldClass(customInvalid || customText.trim() === ''), 'w-28')}
            aria-invalid={customInvalid || undefined}
            data-testid="g30-te-premium-custom-input"
          />
          <span className="text-xs text-[color:var(--text-tertiary)]">
            {tx(t, 'createLeague.g30.tePremium.customHint', 'Any amount above 0, up to {{max}}').replace('{{max}}', String(TE_PREMIUM_MAX_POINTS))}
          </span>
        </label>
      ) : null}
    </div>
  )
}

function fieldClass(hasError = false): string {
  return cx(
    'block min-h-12 w-full min-w-0 rounded-xl border bg-[color:var(--surface-card)] px-3 py-2 text-base font-semibold text-[color:var(--text-primary)] shadow-sm outline-none transition focus:ring-2 focus:ring-violet-500/25 sm:min-h-11 sm:text-sm',
    hasError
      ? 'border-rose-400 focus:border-rose-500'
      : 'border-[color:var(--border-subtle)] focus:border-violet-500',
  )
}

function getLeagueTypeLabel(t: (key: string) => string, leagueType: LeagueTypeId, fallback = leagueType.replaceAll('_', ' ')): string {
  const key = `createLeague.g30.leagueType.${leagueType}`
  const translated = t(key)
  // '' is the dictionary still loading (LanguageProviderClient): show the fallback, not an empty tile.
  return translated === key || translated === '' ? fallback : translated
}

/** The "?" explanations, English fallback beside each dictionary key. */
const HELP = {
  formats: ['createLeague.g30.help.formats', 'Specialty formats add a twist to the season: Survivor votes managers off, Guilly cuts the lowest score every week, Big Brother has weekly nominations, and Zombie spreads like an infection. Classic formats play a normal season. Each tile says how it plays.'],
  teams: ['createLeague.g30.help.teams', 'How many managers play in the league. Some formats only allow certain sizes, so − and + step through the sizes this format allows.'],
  privacy: ['createLeague.g30.help.privacy', "Private leagues are invite-only. Public leagues can also show up in AllFantasy's league finder, where other players can find them."],
  draftType: ['createLeague.g30.help.draftType', 'Snake: the pick order reverses every round. Linear: the same order every round. Auction: managers bid a budget on players. Auto: the computer drafts for every team. Offline: draft in person, then the commissioner enters the picks.'],
  scoring: ['createLeague.g30.help.scoring', 'How players earn points. PPR means points per reception: Full PPR gives 1 point per catch, Half PPR gives 0.5, and Standard gives none. Category leagues (some NBA and MLB options) rank teams by stat categories instead of points.'],
  draftDate: ['createLeague.g30.help.draftDate', 'Pick a date and time now, or choose Schedule later to invite managers first. You can set or change the draft date any time in Commissioner settings → Draft.'],
  timezone: ['createLeague.g30.help.timezone', "The draft time is set in this timezone, and it is your league's home timezone. It starts on your device's timezone."],
  tePremium: ['createLeague.g30.help.tePremium', 'TE premium gives tight ends extra points for every catch, on top of the league\'s normal points per catch. Turn it on, then choose how much each tight-end catch is worth.'],
  medianGame: ['createLeague.g30.help.medianGame', 'Each week every team also plays the league median score. Beat it for an extra win, so a high score in a bad matchup still counts.'],
  devy: ['createLeague.g30.help.devy', 'Extra draft rounds for college players. You hold their rights until they turn pro.'],
  keeperMax: ['createLeague.g30.help.keeperMax', 'How many players each team may carry over into next season. Everyone else goes back into the draft pool.'],
  keeperCost: ['createLeague.g30.help.keeperCost', 'The draft pick you give up to keep a player. Same round: a player drafted in round 5 costs your round 5 pick. One round earlier: your round 4 pick. One round later: your round 6 pick.'],
  keeperYears: ['createLeague.g30.help.keeperYears', 'How many seasons in a row the same player can be kept before he goes back into the draft. "No limit" means forever.'],
  advanced: ['createLeague.g30.help.advanced', 'Optional extras that come with an AF Commissioner plan: Commissioner Intelligence tools, automatic trade approval and league health monitoring. Every format and setting above is free.'],
} as const

function help(t: (key: string) => string, which: keyof typeof HELP): string {
  const [key, fallback] = HELP[which]
  return tx(t, key, fallback)
}

/** When the draft is, as the summary and preview show it. */
function draftWhenLabel(t: (key: string) => string, state: CreateLeagueV2State): string {
  if (state.draftScheduleLater === true) return tx(t, 'createLeague.g30.draftWhen.later', 'Schedule later')
  // The zone is part of the time: "8:00 PM" alone cannot be checked on the review step.
  if (state.draftDate && state.draftTime) return `${state.draftDate} ${state.draftTime} · ${timezoneLabel(state.timezone)}`
  return state.draftDate || t('createLeague.g30.empty')
}

/** The format as a manager reads it — "Best Ball", not `best_ball`. */
function conceptLabel(t: (key: string) => string, state: CreateLeagueV2State): string {
  if (state.idpSelected) return 'IDP'
  if (isKingOfTheHillSelected(state)) {
    return `${tx(t, 'createLeague.g30.leagueType.king_of_the_hill', 'King of the Hill')} (${state.leagueType === 'keeper' ? 'Keeper' : 'Redraft'})`
  }
  const leagueType = getEffectiveLeagueType(state) ?? 'redraft'
  return getLeagueTypeLabel(t, leagueType, getClientLeagueCreateOptionsCatalog().concepts.find((concept) => concept.id === leagueType)?.title)
}

/** Survivor Guilly: who runs the season (English; the dictionaries hold both languages). */
const SG_RUN_COPY = {
  allfantasy: { label: 'AllFantasy runs it', hint: 'We set the tribes, the dates and every weekly chop. The last manager standing wins.' },
  commissioner: { label: 'I run it', hint: 'You set the tribes, captains and dates. Three finalists play for the title.' },
} as const
/** Why AllFantasy cannot run it (`sgHandsOffFit`). */
const SG_RUN_OFF_COPY = {
  no_dates: 'Not ready yet: the dates for this season have not been added.',
  uneven_tribes: 'Needs a size that splits into equal tribes, such as 12, 18 or 24.',
  season_too_short: 'Too few weeks are left this season for this many managers.',
} as const

function SurvivorGuillyReviewTiles({ state, onEdit }: { state: CreateLeagueV2State; onEdit?: () => void }) {
  const { t } = useLanguage()
  const season = survivorGuillySeasonForWizard(state)
  const runBy = season.handsOff ? 'allfantasy' : 'commissioner'
  return (
    <>
      <SummaryTile label={tx(t, 'createLeague.g30.sg.run', 'Who runs the season?')} value={tx(t, `createLeague.g30.sg.run.${runBy}`, SG_RUN_COPY[runBy].label)} onEdit={onEdit} testId="g30-review-edit-sg-run" />
      <SummaryTile label={tx(t, 'createLeague.g30.sg.tribes', 'Starting tribes')} value={String(season.tribeCount)} onEdit={onEdit} testId="g30-review-edit-sg-tribes" />
    </>
  )
}

/** `t()` returns the key itself when a dictionary lacks it; fall back to English rather than show a key. */
function tx(t: (key: string) => string, key: string, fallback: string): string {
  const translated = t(key)
  // '' is the dictionary still loading (LanguageProviderClient): show the fallback, not an empty tile.
  return translated === key || translated === '' ? fallback : translated
}

/** A scoring preset's name. Presets with a `createLeague.scoringPreset.<id>` key are translated; the rest keep their English label. */
function scoringPresetLabel(t: (key: string) => string, preset: { id: string; label: string }): string {
  return tx(t, `createLeague.scoringPreset.${preset.id}`, preset.label)
}

function getPremiumLabel(t: (key: string) => string, key: PremiumAdvancedCreateKey): string {
  const translated = t(`createLeague.g30.advanced.${key}`)
  return translated === `createLeague.g30.advanced.${key}`
    ? PREMIUM_ADVANCED_CREATE_LABELS[key]
    : translated
}

function chooseSurvivorTribeCount(teamCount: number, current: number): number {
  const options = getSurvivorTribeOptions(teamCount)
  return options.includes(current) ? current : (options[0] ?? 2)
}

export function nextStateForSport(state: CreateLeagueV2State, sport: SupportedSport): Partial<CreateLeagueV2State> {
  // A format the manager has not picked follows the sport's default. A picked format is kept when
  // the new sport allows it; one it does not (guillotine is not offered for NCAAB or soccer) falls
  // back to the sport's default too, or the wizard would submit a pairing the server refuses.
  const chosen = getEffectiveLeagueType(state) ?? 'redraft'
  const leagueType = state.leagueTypeTouched === true && isSportAllowedForType(sport, chosen)
    ? chosen
    : defaultLeagueTypeForSport(sport)
  const idpSelected = state.idpSelected && (sport === 'NFL' || sport === 'NCAAF')
  // King of the Hill runs in every sport, so it stays chosen whenever its Redraft or Keeper base does.
  const kothSelected = isKingOfTheHillSelected(state) && leagueType === chosen
  const scoringPresetId = resolveValidScoringPresetIdForSelection('', {
    leagueType,
    sport,
    idpSelected,
    kothSelected,
  })
  const draftOptions = idpSelected ? getIdpDraftTypeOptions() : getDraftTypeOptions(leagueType, sport)
  const draftType = draftOptions.some((option) => option.id === state.draftType)
    ? state.draftType
    : (draftOptions[0]?.id ?? 'snake') as WizardDraftType

  const next: Partial<CreateLeagueV2State> = {
    sport,
    ...(leagueType !== chosen ? { leagueType } : {}),
    // A limit names a position, and the same letter is another position in another sport.
    ...(sport !== state.sport ? { positionLimits: undefined } : {}),
    idpSelected,
    kingOfTheHill: kothSelected && state.kingOfTheHill ? kothRulesForNewSport(state.kingOfTheHill, state.sport, sport) : null,
    draftType,
    // The server refuses a soccer league without a pipeline, and the wizard had no control for
    // it, so soccer could never be submitted. The player pool is European whichever is chosen
    // (the pipeline is stored, not read by the pool), so default to it rather than offer a
    // choice that changes nothing.
    soccerPipeline: sport === 'SOCCER' ? (state.soccerPipeline ?? 'euro') : null,
    scoringPresetId,
    // Like the scoring: a pick made for another sport or format does not follow, the new one starts on its own default.
    lineupMode: null,
    teamCount: getTeamCountOptions(sport, leagueType, state.soccerPipeline).includes(state.teamCount)
      ? state.teamCount : getDefaultTeamCount(sport, leagueType, state.soccerPipeline),
    ...(leagueType === 'survivor' ? { survivorTribeCount: chooseSurvivorTribeCount(
      getTeamCountOptions(sport, leagueType, state.soccerPipeline).includes(state.teamCount)
        ? state.teamCount : getDefaultTeamCount(sport, leagueType, state.soccerPipeline),
      state.survivorTribeCount,
    ) } : {}),
    dynasty: fitDynastySetupToTeamCount(getDefaultDynastySetup(sport, state.draftType), getTeamCountOptions(sport, leagueType, state.soccerPipeline).includes(state.teamCount) ? state.teamCount : getDefaultTeamCount(sport, leagueType, state.soccerPipeline)),
    keeper: getDefaultKeeperSetup(sport),
    bestBall: bestBallSetupForTeamCount(sport, state.draftType, getTeamCountOptions(sport, leagueType, state.soccerPipeline).includes(state.teamCount) ? state.teamCount : getDefaultTeamCount(sport, leagueType, state.soccerPipeline)),
  }
  if (!kothSelected) return next
  return { ...next, teamCount: fitKothTeamCount(next.teamCount ?? state.teamCount, getTeamCountOptions(sport, leagueType, state.soccerPipeline)) }
}

function fitDynastySetupToTeamCount(setup: CreateLeagueV2State['dynasty'], teamCount: number) {
  const playoffTeamCount = Math.min(setup.playoffTeamCount, Math.max(2, teamCount))
  return { ...setup, playoffTeamCount, playoffByeCount: 2 ** Math.ceil(Math.log2(playoffTeamCount)) - playoffTeamCount }
}

function bestBallSetupForTeamCount(sport: CreateLeagueV2State['sport'], draftType: WizardDraftType, teamCount: number) {
  const setup = getDefaultBestBallSetup(sport, 'standard', draftType)
  return { ...setup, playoffTeams: Math.min(setup.playoffTeams, teamCount) }
}

export function nextStateForLeagueType(state: CreateLeagueV2State, leagueType: LeagueTypeId): Partial<CreateLeagueV2State> {
  const draftTypeOptions = getDraftTypeOptions(leagueType, state.sport)
  const leaving = getEffectiveLeagueType(state)
  const leftForcedDraftType = leaving != null && leaving !== leagueType &&
    (getDraftTypeOptions(leaving, state.sport).length === 1 || (leaving === 'salary_cap' && state.draftType === 'auction'))
  const enteringSalaryCap = leagueType === 'salary_cap' && leaving !== leagueType
  const draftType = !enteringSalaryCap && !leftForcedDraftType && draftTypeOptions.some((option) => option.id === state.draftType)
    ? state.draftType
    : (draftTypeOptions[0]?.id ?? 'snake') as WizardDraftType
  const scoringPresetId = resolveValidScoringPresetIdForSelection('', {
    leagueType,
    sport: state.sport,
    idpSelected: false,
  })

  return {
    leagueType,
    idpSelected: false,
    // Picking a format tile leaves King of the Hill; its own tile puts the crown back (below).
    kingOfTheHill: null,
    scoringPresetId,
    lineupMode: null,
    draftType,
    // Zombie and Survivor Guilly open on their own default size rather than keeping the last
    // format's: both seasons are designed around it (a 22-team Survivor Guilly is the default rules).
    teamCount: (leagueType === 'zombie' || leagueType === 'survivor_guillotine') && getEffectiveLeagueType(state) !== leagueType
      ? getDefaultTeamCount(state.sport, leagueType, state.soccerPipeline)
      : getTeamCountOptions(state.sport, leagueType, state.soccerPipeline).includes(state.teamCount)
      ? state.teamCount : getDefaultTeamCount(state.sport, leagueType, state.soccerPipeline),
    ...(leagueType === 'survivor' ? { survivorTribeCount: chooseSurvivorTribeCount(
      getTeamCountOptions(state.sport, leagueType, state.soccerPipeline).includes(state.teamCount)
        ? state.teamCount : getDefaultTeamCount(state.sport, leagueType, state.soccerPipeline),
      state.survivorTribeCount,
    ) } : {}),
    dynasty: fitDynastySetupToTeamCount(getDefaultDynastySetup(state.sport, draftType), getTeamCountOptions(state.sport, leagueType, state.soccerPipeline).includes(state.teamCount) ? state.teamCount : getDefaultTeamCount(state.sport, leagueType, state.soccerPipeline)),
    keeper: getDefaultKeeperSetup(state.sport),
    bestBall: bestBallSetupForTeamCount(state.sport, draftType, getTeamCountOptions(state.sport, leagueType, state.soccerPipeline).includes(state.teamCount) ? state.teamCount : getDefaultTeamCount(state.sport, leagueType, state.soccerPipeline)),
  }
}

/** The format a brand-new create starts on. */
/**
 * Each sport starts on its first currently available specialty. NBA opens the Survivor
 * creation pilot; the underlying format engine remains available for existing leagues.
 */
export const SPORT_DEFAULT_FORMATS: readonly LeagueTypeId[] = ['survivor', 'guillotine', 'big_brother']

export function defaultLeagueTypeForSport(sport: SupportedSport): LeagueTypeId {
  return SPORT_DEFAULT_FORMATS.find((leagueType) =>
    (leagueType !== 'survivor' || !survivorAvailabilityForWizard(sport)) &&
    isSportAllowedForType(sport, leagueType) &&
    // NFL Survivor is offered but not preselected: a fresh NFL create still starts on Guillotine.
    (leagueType !== 'survivor' || isSurvivorDefaultFormatSport(sport))) ?? 'redraft'
}

/**
 * The starting state for a fresh create (no import, nothing restored from this tab): the sport's
 * default format, built with the same transition a tap on that tile runs, so the draft type, team
 * size and scoring preset are ones the format accepts — not Redraft's left in place.
 */
export function freshCreateLeagueState(base: CreateLeagueV2State): CreateLeagueV2State {
  const leagueType = defaultLeagueTypeForSport(base.sport)
  // Seed the format's own default cast: the transition below keeps any size the format accepts,
  // and Redraft's 12 is a valid Survivor cast now, so a fresh NBA Survivor would otherwise start
  // at 12 instead of 16.
  const start = {
    ...base,
    leagueType: base.leagueType ?? 'redraft',
    leagueTypeTouched: false,
    teamCount: getDefaultTeamCount(base.sport, leagueType, base.soccerPipeline),
  }
  return { ...start, ...nextStateForLeagueType(start, leagueType) }
}

/** IDP is a redraft shell with defensive players; it carries its own draft and scoring lists. */
export function nextStateForIdp(state: CreateLeagueV2State): Partial<CreateLeagueV2State> {
  const next = nextStateForLeagueType(state, 'redraft')
  const draftOptions = getIdpDraftTypeOptions()
  return {
    ...next,
    idpSelected: true,
    draftType: draftOptions.some((option) => option.id === state.draftType)
      ? state.draftType
      : (draftOptions[0]?.id ?? 'snake') as WizardDraftType,
    scoringPresetId: resolveValidScoringPresetIdForSelection('', {
      leagueType: 'redraft', sport: state.sport, idpSelected: true,
    }),
  }
}

/**
 * King of the Hill is a Redraft or a Keeper league with a crown on top (lib/king-of-the-hill/). The base
 * league's own transition runs first, so every base setting is one that format accepts; then the crown
 * rules go on, the size is fitted to 4 to 20 and the scoring to a points preset.
 */
export function nextStateForKingOfTheHill(state: CreateLeagueV2State, base?: KothBaseFormat): Partial<CreateLeagueV2State> {
  const already = isKingOfTheHillSelected(state)
  const leagueType: KothBaseFormat = base ?? (already && state.leagueType === 'keeper' ? 'keeper' : 'redraft')
  const next = nextStateForLeagueType(state, leagueType)
  return {
    ...next,
    kingOfTheHill: already && state.kingOfTheHill ? state.kingOfTheHill : defaultKothWizardRules(state.sport),
    teamCount: fitKothTeamCount(next.teamCount ?? state.teamCount, getTeamCountOptions(state.sport, leagueType, state.soccerPipeline)),
    scoringPresetId: resolveValidScoringPresetIdForSelection(already ? state.scoringPresetId : '', {
      leagueType, sport: state.sport, idpSelected: false, kothSelected: true,
    }),
  }
}

function useEnsureSimpleDefaults(state: CreateLeagueV2State, onChange: WizardProps['onChange']) {
  useEffect(() => {
    if (state.leagueType && state.scoringPresetId) return
    const leagueType = state.leagueType ?? 'redraft'
    onChange({
      leagueType,
      scoringPresetId: resolveValidScoringPresetIdForSelection(state.scoringPresetId, {
        leagueType,
        sport: state.sport,
        idpSelected: state.idpSelected,
        kothSelected: isKingOfTheHillSelected(state),
      }),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onChange, state.idpSelected, state.leagueType, state.scoringPresetId, state.sport])
}

/** Which step owns each completion issue, so Review can send the manager straight to the fix. */
const ISSUE_STEP: Record<string, WizardStep> = {
  sport_required: 'sport',
  concept_required: 'basics',
  team_count_required: 'basics',
  team_count_invalid: 'basics',
  survivor_tribes_invalid: 'basics',
  // Keep in step with CODE_PLACEMENT in lib/create-league-v2/step-validation.ts.
  survivor_season_too_short: 'draft',
  survivor_draft_in_past: 'draft',
  survivor_cast_too_large: 'basics',
  survivor_unavailable: 'basics',
  survivor_dues_invalid: 'basics',
  koth_rules_invalid: 'basics',
  faab_budget_invalid: 'basics',
  league_name_invalid: 'basics',
  tournament_pool_invalid: 'basics',
  tournament_pool_mismatch: 'basics',
  best_ball_pool: 'basics',
  player_supply: 'basics',
}

export function stepForIssue(code: string): WizardStep {
  return ISSUE_STEP[code] ?? 'draft'
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(query.matches)
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches)
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}

export function CreateLeagueWizard(props: WizardProps) {
  const { t, language } = useLanguage()
  const [interactive, setInteractive] = useState(false)
  useEffect(() => setInteractive(true), [])
  const [activeStep, setActiveStep] = useState<WizardStep>(props.initialStep ?? 'sport')
  const [importOpen, setImportOpen] = useState(false)
  const entitlements = useEntitlements()
  const isCommissioner = entitlements.hasCommissioner
  const reducedMotion = usePrefersReducedMotion()
  const navRef = useRef<HTMLElement | null>(null)
  const firstRender = useRef(true)

  useEnsureSimpleDefaults(props.state, props.onChange)

  const enabledPremium = getEnabledPremiumAdvancedSettings(props.state.advancedSetup)

  // A premium toggle restored from sessionStorage (or left on after a plan lapsed) is still sent
  // on submit, and the server answers 403 — while the checkbox is disabled, so it cannot be
  // cleared. Drop them once we know the manager is not entitled.
  const { onChange } = props
  const hasStalePremium = !entitlements.loading && !isCommissioner && enabledPremium.length > 0
  const hasStaleSkin = !entitlements.loading && !isCommissioner && props.state.leagueSkin != null
  useEffect(() => {
    if (hasStalePremium) onChange({ advancedSetup: {} })
  }, [hasStalePremium, onChange])
  useEffect(() => {
    if (hasStaleSkin) onChange({ leagueSkin: null })
  }, [hasStaleSkin, onChange])
  const canCreate = props.completionIssues.length === 0

  // ── Validation, per step and per field ──────────────────────────────────────────────────
  // A blank form does not open covered in red: a field's error shows once it is edited, and every
  // error on a step shows once the manager tries to leave that step with Next.
  const [touched, setTouched] = useState<ReadonlySet<CreateWizardField>>(() => new Set())
  // A hand-off from Create opens with its step already attempted, so the problem is in red and named.
  const [attemptedSteps, setAttemptedSteps] = useState<ReadonlySet<WizardStep>>(
    () => new Set(props.initialNotice && props.initialStep ? [props.initialStep] : []),
  )
  const [stepNotice, setStepNotice] = useState<string | null>(props.initialNotice ?? null)
  const stepAreaRef = useRef<HTMLElement | null>(null)
  /** Bumped by every blocked Next, so a second tap scrolls again even when the errors did not change. */
  const [revealTick, setRevealTick] = useState(0)
  const placed = useMemo(() => placeIssues(props.completionIssues, props.state), [props.completionIssues, props.state])
  const clientFieldErrors = useMemo(
    () => visibleFieldErrors(placed, { touched, attemptedSteps }),
    [placed, touched, attemptedSteps],
  )
  // Server errors from a failed submit win: they are what the server actually refused.
  const mergedFieldErrors = useMemo(
    () => ({ ...clientFieldErrors, ...(props.fieldErrors ?? {}) }) as Partial<Record<string, string>>,
    [clientFieldErrors, props.fieldErrors],
  )
  const onFieldChange = useCallback(
    (patch: Partial<CreateLeagueV2State>) => {
      const fields = fieldsTouchedByPatch(patch)
      if (fields.length > 0) {
        setTouched((prev) => {
          if (fields.every((f) => prev.has(f))) return prev
          const next = new Set(prev)
          fields.forEach((f) => next.add(f))
          return next
        })
      }
      setStepNotice(null)
      onChange(patch)
    },
    [onChange],
  )

  // ── Funnel analytics: step and field NAMES only, never what was typed ───────────────────
  const reportedErrors = useRef(new Set<string>())
  useEffect(() => {
    for (const issue of placed) {
      if (!issue.field || !(issue.field in clientFieldErrors)) continue
      const key = `${issue.field}:${issue.code}`
      if (reportedErrors.current.has(key)) continue
      reportedErrors.current.add(key)
      sendProductAnalyticsBeacon(CREATE_LEAGUE.VALIDATION_ERROR, {
        step: issue.step,
        field: issue.field,
        code: issue.code,
        leagueType: props.state.leagueType ?? 'redraft',
      })
    }
  }, [placed, clientFieldErrors, props.state.leagueType])

  const stepEnteredAt = useRef<{ step: WizardStep; at: number } | null>(null)
  const submitAttempted = useRef(false)
  const restoredOnOpen = useRef(Boolean(props.restoredAt))
  useEffect(() => {
    sendProductAnalyticsBeacon(CREATE_LEAGUE.FUNNEL_OPEN, { flow: 'g30', restored: restoredOnOpen.current })
    let abandoned = false
    const abandon = () => {
      if (submitAttempted.current || abandoned) return
      abandoned = true
      sendProductAnalyticsBeacon(CREATE_LEAGUE.FUNNEL_ABANDON, { flow: 'g30', step: stepEnteredAt.current?.step ?? 'sport' })
    }
    // `pagehide` covers closing the tab and navigating away; the cleanup covers in-app routing.
    window.addEventListener('pagehide', abandon)
    return () => {
      window.removeEventListener('pagehide', abandon)
      abandon()
    }
  }, [])
  useEffect(() => {
    const prev = stepEnteredAt.current
    if (prev && prev.step !== activeStep) {
      sendProductAnalyticsBeacon(CREATE_LEAGUE.STEP_DURATION, { flow: 'g30', step: prev.step, ms: Date.now() - prev.at })
    }
    stepEnteredAt.current = { step: activeStep, at: Date.now() }
    sendProductAnalyticsBeacon(CREATE_LEAGUE.STEP_ENTER, { flow: 'g30', step: activeStep, index: STEP_ORDER.indexOf(activeStep) })
  }, [activeStep])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  /*
   * ⚠ ON A PHONE THE NEXT BUTTON IS BELOW A LONG STEP, so changing step without scrolling leaves
   * the manager in the middle of the new step with no sign that it changed. Bring the progress
   * bar back into view — only when it has scrolled off, so a desktop click on a step tab that is
   * already on screen does not jump the page.
   */
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    const nav = navRef.current
    if (!nav || typeof nav.scrollIntoView !== 'function') return
    if (nav.getBoundingClientRect().top < 0) {
      nav.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
    }
  }, [activeStep, reducedMotion])

  /*
   * ⚠ A BLOCKED NEXT MUST SHOW WHAT BLOCKED IT. The red message renders under the step and the
   * field error beside the field, and on a phone both can be a screen or more away from the Next
   * bar: measured 2026-12-03 on Basics, the league name box sat 1,263px below the top and the
   * message 2,282px, so tapping Next with no name looked like it did nothing. So bring the FIRST
   * problem on the step into view and put the cursor in it. Runs after the render that drew the
   * errors: goNext bumps `revealTick` in the same batch that draws them.
   */
  useEffect(() => {
    if (revealTick === 0) return
    const root = stepAreaRef.current
    if (!root) return
    const target =
      root.querySelector<HTMLElement>('[aria-invalid="true"], [data-field-error]') ??
      root.querySelector<HTMLElement>('[data-testid="g30-step-notice"]')
    if (!target) return
    const disclosure = target.closest('details')
    if (disclosure) disclosure.open = true
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
    }
    if (target.matches('input, select, textarea, button')) target.focus({ preventScroll: true })
    // Only a blocked Next scrolls; editing a field must never yank the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTick])

  const activeIndex = STEP_ORDER.indexOf(activeStep)
  const nextStep = STEP_ORDER[Math.min(STEP_ORDER.length - 1, activeIndex + 1)] ?? 'review'
  const goToStep = (step: WizardStep) => {
    if (STEP_ORDER.indexOf(step) < activeIndex) {
      sendProductAnalyticsBeacon(CREATE_LEAGUE.STEP_BACK, { flow: 'g30', from: activeStep, to: step })
    }
    setStepNotice(null)
    setActiveStep(step)
  }
  const goBack = () => goToStep(STEP_ORDER[Math.max(0, activeIndex - 1)] ?? 'sport')
  // Step tabs can skip ahead. Next brings the user back to the first required field they missed.
  const goNext = () => {
    const firstBlockedStep = STEP_ORDER.slice(0, activeIndex + 1)
      .find((step) => issuesForStep(placed, step).length > 0)
    if (firstBlockedStep) {
      const [blocking] = issuesForStep(placed, firstBlockedStep)
      setActiveStep(firstBlockedStep)
      setRevealTick((n) => n + 1)
      setAttemptedSteps((prev) => new Set([...prev, firstBlockedStep]))
      setStepNotice(blocking.message)
      return
    }
    sendProductAnalyticsBeacon(CREATE_LEAGUE.STEP_COMPLETE, { flow: 'g30', step: activeStep })
    goToStep(nextStep)
  }
  const stepsWithIssues = new Set(props.completionIssues.map((issue) => stepForIssue(issue.code)))

  return (
    <div className="min-h-screen bg-[color:var(--surface-app)] text-[color:var(--text-primary)]" data-testid="g30-create-league-wizard">
      <fieldset disabled={!interactive || props.submitting} aria-busy={!interactive || props.submitting} className="m-0 min-w-0 border-0 p-0">
      {/*
        Bottom padding below `sm` is the fixed action bar plus the home indicator, so the last
        field on a step is never hidden behind Back / Next. Side padding honours the notch in
        landscape on iPhone.
      */}
      <main className="mx-auto grid max-w-7xl gap-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-4 sm:gap-6 sm:px-6 sm:pb-10 sm:pt-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:py-10">
        <section ref={stepAreaRef} className="min-w-0 space-y-4 sm:space-y-5">
          <header className="space-y-3">
            <div className="flex min-h-11 items-center">
              <Image src="/brand/allfantasy-wordmark-transparent.png" alt="AllFantasy" width={1294} height={306} priority className="h-auto w-36 max-w-full sm:w-52" />
            </div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-violet-600 dark:text-violet-300 sm:text-xs">
              {t('createLeague.g30.eyebrow')}
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <h1 className="text-[1.75rem] font-black leading-tight tracking-tight sm:text-4xl">
                  {t('createLeague.g30.title')}
                </h1>
                {/* No page intro (2026-11-26): each step's card already says what to choose. */}
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex min-h-11 w-full shrink-0 touch-manipulation items-center justify-center gap-2 rounded-xl border border-violet-500/35 bg-violet-600/10 px-4 text-sm font-bold text-violet-700 transition hover:bg-violet-600/15 dark:text-violet-200 sm:w-auto"
                data-testid="g30-import-league-button"
              >
                <Download aria-hidden="true" className="h-4 w-4" />
                {t('createLeague.g30.import.button')}
              </button>
            </div>
            {props.importedLeagues && props.importedLeagues.length > 0 ? (
              <ImportedLeaguesCard leagues={props.importedLeagues} />
            ) : null}
            <Link href="/league-types/faq" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-violet-700 underline underline-offset-4 dark:text-violet-200">Compare league types & rules (opens in a new tab)</Link>
          </header>

          {props.restoredAt ? (
            <div
              className="flex flex-col gap-2 rounded-xl border border-violet-500/30 bg-violet-600/10 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              role="status"
              data-testid="g30-draft-restored"
            >
              <span>
                <span className="font-bold">Welcome back.</span> We kept your progress from {formatSavedAgo(props.restoredAt, now)}.
              </span>
              {props.onStartOver ? (
                <button
                  type="button"
                  onClick={() => {
                    props.onStartOver?.()
                    setTouched(new Set())
                    setAttemptedSteps(new Set())
                    setStepNotice(null)
                    setActiveStep('sport')
                  }}
                  className="min-h-11 self-start rounded-lg border border-[color:var(--border-subtle)] px-3 text-xs font-bold text-[color:var(--text-secondary)] hover:border-violet-400 sm:self-auto"
                  data-testid="g30-start-over"
                >
                  Start over
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3 text-xs font-bold text-[color:var(--text-secondary)]">
            <span data-testid="g30-step-progress">
              Step {activeIndex + 1} of {STEP_ORDER.length}
            </span>
            {props.lastSavedAt ? (
              <span className="text-[color:var(--text-tertiary)]" aria-live="polite" data-testid="g30-autosave">
                Progress saved {formatSavedAgo(props.lastSavedAt, now)}
              </span>
            ) : null}
          </div>

          <nav ref={navRef} className="scroll-mt-3" aria-label={t('createLeague.g30.steps.aria')}>
            <ol className="grid grid-cols-4 gap-1 sm:gap-2">
              {STEP_ORDER.map((step, index) => {
                const selected = activeStep === step
                const visited = index < activeIndex
                const needsAttention = visited && stepsWithIssues.has(step)
                return (
                  <li key={step} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => goToStep(step)}
                      aria-current={selected ? 'step' : undefined}
                      className={cx(
                        'flex min-h-14 w-full touch-manipulation flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold transition sm:min-h-12 sm:flex-row sm:justify-start sm:gap-2 sm:border sm:px-2.5 sm:text-xs',
                        selected
                          ? 'text-violet-700 dark:text-violet-200 sm:border-violet-500 sm:bg-violet-600 sm:text-[#ffffff] sm:shadow-lg sm:shadow-violet-600/20 sm:dark:text-[#ffffff]'
                          : 'text-[color:var(--text-secondary)] sm:border-[color:var(--border-subtle)] sm:bg-[color:var(--surface-card)] [@media(hover:hover)]:hover:text-[color:var(--text-primary)] sm:[@media(hover:hover)]:hover:border-violet-400',
                      )}
                      data-testid={`g30-step-${step}`}
                    >
                      <span
                        aria-hidden="true"
                        className={cx(
                          'grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-black transition sm:h-6 sm:w-6 sm:text-[11px]',
                          selected
                            ? 'border-violet-500 bg-violet-600 text-[#ffffff] sm:border-[rgba(255,255,255,0.4)] sm:bg-[rgba(255,255,255,0.15)]'
                            : needsAttention
                              ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-200'
                              : visited
                                ? 'border-violet-500/60 bg-violet-600/15 text-violet-700 dark:text-violet-200'
                                : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card)]',
                        )}
                      >
                        {needsAttention ? '!' : visited ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : index + 1}
                      </span>
                      <span className="block max-w-full truncate">{t(`createLeague.g30.steps.${step}`)}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </nav>

          <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] p-3.5 shadow-xl shadow-black/5 sm:p-5">
            {activeStep === 'sport' ? (
              <SportStep state={props.state} onChange={onFieldChange} />
            ) : null}
            {activeStep === 'basics' ? (
              <LeagueBasicsStep allowSurvivorCreation={props.allowSurvivorCreation} state={props.state} onChange={onFieldChange} fieldErrors={mergedFieldErrors} hasCommissioner={isCommissioner} />
            ) : null}
            {activeStep === 'draft' ? (
              <DraftStep state={props.state} onChange={onFieldChange} fieldErrors={mergedFieldErrors} />
            ) : null}
            {activeStep === 'review' ? (
              <ReviewCreateStep
                state={props.state}
                completionIssues={props.completionIssues}
                submitError={props.submitError}
                onFixIssue={(code) => goToStep(stepForIssue(code))}
                onScheduleLater={() => props.onChange({ draftScheduleLater: true })}
                onEditStep={goToStep}
                onChange={props.onChange}
                hasCommissioner={isCommissioner}
                entitlementsLoading={entitlements.loading}
              />
            ) : null}
          </div>

          {/*
            Below `sm` the action row is a bar fixed to the bottom of the screen, where a thumb is,
            padded for the iPhone home indicator and the Android gesture bar. From `sm` up it is the
            ordinary inline row. Cancel stays in the page flow on a phone: it is the one action a
            stray tap should not reach.
          */}
          {stepNotice ? (
            <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-700 dark:text-rose-200" data-testid="g30-step-notice">
              {stepNotice}
            </p>
          ) : null}

          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[color:var(--border-subtle)] bg-[color:color-mix(in_srgb,var(--surface-app)_95%,transparent)] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-3 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.35)] backdrop-blur-md sm:static sm:z-auto sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none">
            <div className="flex items-center gap-3 sm:justify-between">
              <button
                type="button"
                onClick={props.onCancel}
                disabled={props.submitting}
                className="hidden min-h-11 rounded-xl border border-[color:var(--border-subtle)] px-4 text-sm font-bold text-[color:var(--text-secondary)] transition hover:border-violet-400 disabled:opacity-60 sm:inline-flex sm:items-center"
              >
                {t('createLeague.v2.cancel')}
              </button>
              <div className="flex flex-1 gap-3 sm:flex-none">
                <button
                  type="button"
                  onClick={activeStep === 'sport' && props.onBackToQuick ? props.onBackToQuick : goBack}
                  disabled={(activeStep === 'sport' && !props.onBackToQuick) || props.submitting}
                  data-testid="g30-back"
                  className="inline-flex min-h-12 touch-manipulation items-center justify-center gap-1 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] px-4 text-sm font-bold text-[color:var(--text-secondary)] transition hover:border-violet-400 disabled:opacity-50 sm:min-h-11 sm:bg-transparent"
                >
                  <ChevronLeft aria-hidden="true" className="-ml-1 h-4 w-4" />
                  {t('createLeague.g30.back')}
                </button>
                {activeStep === 'review' ? (
                  <button
                    type="button"
                    onClick={() => {
                      submitAttempted.current = true
                      props.onSubmit()
                    }}
                    disabled={!canCreate || props.submitting}
                    className="inline-flex min-h-12 flex-1 touch-manipulation items-center justify-center rounded-xl bg-violet-600 px-5 text-sm font-black text-[#ffffff] shadow-lg shadow-violet-600/25 transition hover:bg-violet-500 active:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-11 sm:flex-none"
                    data-testid="g30-create-league-submit"
                  >
                    {props.submitting ? t('createLeague.g30.creating') : t('createLeague.v2.create')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={goNext}
                    data-testid="g30-next"
                    className="inline-flex min-h-12 flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-5 text-sm font-black text-[#ffffff] shadow-lg shadow-violet-600/25 transition hover:bg-violet-500 active:bg-violet-700 sm:min-h-11 sm:flex-none"
                  >
                    {t('createLeague.g30.next')}
                    <span className="font-semibold text-[rgba(255,255,255,0.75)]">· {t(`createLeague.g30.steps.${nextStep}`)}</span>
                    <ChevronRight aria-hidden="true" className="-mr-1 h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="flex justify-center sm:hidden">
            <button
              type="button"
              onClick={props.onCancel}
              disabled={props.submitting}
              className="min-h-11 touch-manipulation px-4 text-sm font-bold text-[color:var(--text-tertiary)] underline-offset-4 hover:underline disabled:opacity-60"
            >
              {t('createLeague.v2.cancel')}
            </button>
          </div>
        </section>

        <aside className="min-w-0 lg:sticky lg:top-20 lg:h-fit">
          <LeaguePreviewCard
            state={props.state}
            language={language}
            enabledPremiumCount={enabledPremium.length}
          />
        </aside>
      </main>
      </fieldset>

      {importOpen ? <ImportLeagueModal onClose={() => setImportOpen(false)} /> : null}
    </div>
  )
}

export type ImportedLeagueSummary = { id: string; name: string; sport: string }

/**
 * Imported leagues this manager commissions, offered for conversion to a native league. The id
 * is the anchor the `/core` import screen links to (`/create-league#imported-leagues`), and it
 * opens itself when arrived at that way.
 */
function ImportedLeaguesCard({ leagues }: { leagues: ImportedLeagueSummary[] }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#imported-leagues') setOpen(true)
  }, [])
  return (
    <details
      id="imported-leagues"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
      className="group scroll-mt-4 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)]"
      data-testid="g30-imported-leagues"
    >
      <summary className="flex min-h-12 cursor-pointer touch-manipulation list-none items-center justify-between gap-3 px-4 py-3 text-sm font-bold [&::-webkit-details-marker]:hidden">
        <span>
          {tx(t, 'createLeague.g30.imported.title', 'Make an imported league native')}
          <span className="ml-2 rounded-full bg-violet-600/15 px-2 py-0.5 text-[11px] font-black text-violet-700 dark:text-violet-200">{leagues.length}</span>
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <ul className="space-y-2 border-t border-[color:var(--border-subtle)] p-3">
        {leagues.map((league) => (
          <li key={league.id}>
            <a
              href={makeNativeLeagueHref(league.id)}
              className="flex min-h-12 touch-manipulation items-center justify-between gap-3 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] px-3 py-2 text-sm transition hover:border-violet-400"
            >
              <span className="min-w-0">
                <span className="block truncate font-bold">{league.name || tx(t, 'createLeague.g30.imported.unnamed', 'Imported league')}</span>
                <span className="block text-xs text-[color:var(--text-tertiary)]">{league.sport}</span>
              </span>
              <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-[color:var(--text-tertiary)]" />
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}

const setupMessages = defineMessages({
  en: {
    title: 'Describe your league',
    label: 'Include a sport, team count and format. Try “12-team NFL redraft, snake draft, PPR”.',
    review: 'Use these settings',
    note: 'This resets format defaults. Review every step before creating the league.',
    manual: 'Try one supported sport and size with Redraft, Dynasty or Keeper. You can also choose settings below.',
    applied: 'Settings added. Continue through the wizard to review them.',
  },
  es: {
    title: 'Describe tu liga',
    label: 'Incluye deporte, equipos y formato. Prueba “NFL, 12 equipos, redraft, snake, PPR”.',
    review: 'Usar estos ajustes',
    note: 'Se restablecen los ajustes del formato. Revisa cada paso antes de crear la liga.',
    manual: 'Prueba un deporte y un tamaño válidos con Redraft, Dynasty o Keeper. También puedes elegir los ajustes abajo.',
    applied: 'Ajustes añadidos. Continúa y revísalos antes de crear la liga.',
  },
})

function DescribeSetup({ state, onChange }: Pick<WizardProps, 'state' | 'onChange'>) {
  const { language } = useLanguage()
  const m = messagesFor(setupMessages, language)
  const { hasCommissioner, loading } = useEntitlements()
  const [text, setText] = useState('')
  const [applied, setApplied] = useState(false)
  const parsed = describeLeague(text)

  function suggestion() {
    if (!parsed || !isSportAllowedForType(parsed.sport, parsed.format)) return null
    const { format, count, sport, draft, scoring } = parsed
    const base = { ...state, ...nextStateForSport(state, sport) }
    const valid = teamCountOptionsForPlan(getTeamCountOptions(sport, format, base.soccerPipeline), format, hasCommissioner)
    if (!valid.includes(count)) return null
    const patch = nextStateForLeagueType({ ...base, teamCount: count }, format)
    const choices = getDraftTypeOptions(format, sport)
    const draftType = draft || patch.draftType
    if (!draftType || !choices.some(c => c.id === draftType)) return null
    const presets = getScoringPresetOptionsForSelection({ leagueType: format, sport, idpSelected: false, kothSelected: false })
    const preset = presets.find(p => {
      const label = (p.id + ' ' + p.label).toLowerCase().replace(/[_-]/g, ' ')
      if (!scoring) return p.id === patch.scoringPresetId
      return /ppr/.test(label) && !/te premium|superflex/.test(label) && (/half|0\.5/.test(label) === (scoring === 'half'))
    })
    if (scoring && !preset) return null
    const changes: Partial<CreateLeagueV2State> = {
      ...nextStateForSport(state, sport), ...patch, leagueTypeTouched: true, teamCount: count,
      draftType, medianGame: isOddTeamCount(count),
      scoringPresetId: preset?.id ?? patch.scoringPresetId,
      dynasty: fitDynastySetupToTeamCount(getDefaultDynastySetup(sport, draftType), count),
    }
    return { changes, description: [sport, count, format, draftType, preset?.label].filter(Boolean).join(' · ') }
  }

  const preview = suggestion()
  return <details className="rounded-xl border border-current/25 p-3">
    <summary className="cursor-pointer font-semibold">{m.title}</summary>
    <label className="mt-3 block text-sm">{m.label}
      <input className="mt-2 block w-full rounded-lg border border-current/30 bg-transparent p-3 text-base"
        maxLength={250} value={text} onChange={e => { setText(e.target.value); setApplied(false) }} />
    </label>
    {preview ? <>
      <p className="my-2 text-sm">{preview.description}</p>
      <p className="mb-2 text-sm">{m.note}</p>
      <button type="button" className="min-h-11 rounded-lg bg-teal-300 px-4 font-semibold text-slate-950"
        disabled={loading || applied} onClick={() => { onChange(preview.changes); setApplied(true) }}>{m.review}</button>
    </> : text && <p className="mt-2 text-sm">{m.manual}</p>}
    {applied && <p role="status">{m.applied}</p>}
  </details>
}

export function SportStep({ state, onChange }: Pick<WizardProps, 'state' | 'onChange'>) {
  const { t } = useLanguage()

  return (
    <section className="space-y-4" data-testid="g30-sport-step">
      <StepHeader title={t('createLeague.g30.sport.title')} body={t('createLeague.g30.sport.body')} />
      <DescribeSetup state={state} onChange={onChange} />
      <div className={TILE_GRID_4}>
        {SUPPORTED_SPORTS.map((sport) => {
          const selected = state.sport === sport
          const media = SPORT_MEDIA[sport]
          /*
           * ⚠ SAY WHAT WILL NOT WORK, AT THE MOMENT OF CHOOSING. A sport outside
           * `SEASON_CAPABLE_SPORTS` (lib/sport-scope.ts) cannot run a season end
           * to end: its matchups never finalize and the league sits at week 1
           * forever with nothing red anywhere. Choosing the sport is the last
           * point where that is cheap to know. That list is the authority — this
           * comment once said "only NFL" long after it stopped being true.
           *
           * ⚠ LABELLED, NOT BLOCKED, AND THAT IS A DELIBERATE CHOICE. The tile
           * supports `disabled`, and using it would also remove draft-only and
           * Decision-OS use of those sports, which work fine. The harm here is
           * being MISLED, not being able to choose — so the fix is to stop
           * misleading. Swap to `disabled` if the product decision changes.
           */
          const seasonCapable = canRunSeasonForSport(sport)
          return (
            <CreateLeagueVideoTile
              key={sport}
              title={t(`createLeague.sport.${sport.toLowerCase()}`)}
              hint={
                seasonCapable
                  // Each sport says what it is; seven cards reading "Full season with weekly scoring" said nothing.
                  ? tx(t, `createLeague.g30.sport.cardHint.${sport.toLowerCase()}`, t('createLeague.g30.sport.cardHint'))
                  : tx(t, 'createLeague.g30.sport.noScoringHint', 'Draft and league tools only — no weekly scoring yet')
              }
              selected={selected}
              media={media}
              onSelect={() => onChange(nextStateForSport(state, sport))}
              testId={`g30-sport-${sport}`}
            />
          )
        })}
      </div>
      {/* The tile hint is short enough for a two-column phone grid; say it in full once chosen. */}
      {canRunSeasonForSport(state.sport) ? null : (
        <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-sm leading-6" data-testid="g30-sport-season-note">
          {tx(t, 'createLeague.g30.sport.noScoringNote', 'Weekly scoring is not wired for this sport yet. You can draft and use league tools, but weekly matchups will not be scored.')}
        </p>
      )}
    </section>
  )
}

export function LeagueBasicsStep({
  state,
  onChange,
  fieldErrors,
  hasCommissioner = false,
  allowSurvivorCreation,
}: Pick<WizardProps, 'state' | 'onChange' | 'fieldErrors' | 'allowSurvivorCreation'> & { hasCommissioner?: boolean }) {
  const { t, language } = useLanguage()
  const survivorAvailability = survivorAvailabilityForWizard(state.sport)
  const guillyTicks = guillotineWizardTicks(state.sport, state)
  const sgSeason = getEffectiveLeagueType(state) === 'survivor_guillotine' ? survivorGuillySeasonForWizard(state) : null
  // Odd keeper sizes are an AF Commissioner option: without the plan they leave the stepper and are
  // shown locked below instead (lib/league/oddTeamLeagues.ts).
  const kothSelected = isKingOfTheHillSelected(state)
  // A King of the Hill league offers its base's sizes within 4 to 20 (lib/king-of-the-hill/creation.ts).
  const sizesFor = (leagueType: LeagueTypeId) => {
    const sizes = getTeamCountOptions(state.sport, leagueType, state.soccerPipeline)
    return kothSelected ? kothTeamCountOptions(sizes) : sizes
  }
  const teamCountOptionsFor = (leagueType: LeagueTypeId) =>
    teamCountOptionsForPlan(sizesFor(leagueType), leagueType, hasCommissioner)
  const teamCountOptions = teamCountOptionsFor(getEffectiveLeagueType(state) ?? 'redraft')
  const lockedTeamCounts = lockedOddTeamCounts(sizesFor(getEffectiveLeagueType(state) ?? 'redraft'), getEffectiveLeagueType(state), hasCommissioner)
  const teamCountStep = teamCountOptions.length > 1 ? teamCountOptions[1] - teamCountOptions[0] : 1
  const catalog = getClientLeagueCreateOptionsCatalog()
  // Only the concepts the server accepts for this sport (the catalog's allowedSportsByConcept).
  const typeOptions = catalog.concepts.filter((concept) =>
    concept.id !== 'idp'
      // King of the Hill is a crown on Redraft or Keeper, so its tile is built below, like IDP's.
      && concept.id !== 'king_of_the_hill'
      && (allowSurvivorCreation !== false || (concept.id !== 'survivor' && concept.id !== 'survivor_guillotine'))
      && isSportAllowedForType(state.sport, concept.id as LeagueTypeId),
  )
  const showIdp = catalog.concepts.some((concept) => concept.id === 'idp') &&
    (state.sport === 'NFL' || state.sport === 'NCAAF')
  const kothConcept = catalog.concepts.find((concept) => concept.id === 'king_of_the_hill')
  const showKoth = Boolean(kothConcept) && (catalog.allowedSportsByConcept?.king_of_the_hill ?? []).includes(state.sport)
  const setTeamCount = (teamCount: number) => {
    const tribeOptions = getSurvivorTribeOptions(teamCount)
    // League median follows the size's parity until the commissioner sets it: an odd league leaves one
    // team without an opponent each week, and the median game is what still gives it a result.
    const medianFollowsSize = ODD_TEAM_MEDIAN_LEAGUE_TYPES.has(getEffectiveLeagueType(state) ?? 'redraft') &&
      isOddTeamCount(teamCount) !== isOddTeamCount(state.teamCount)
    onChange({ teamCount, ...(medianFollowsSize ? { medianGame: isOddTeamCount(teamCount) } : {}),
      ...(getEffectiveLeagueType(state) === 'survivor' && !tribeOptions.includes(state.survivorTribeCount)
      ? { survivorTribeCount: tribeOptions[0] ?? 2 } : {}),
      // Devy and C2C too: the Draft step blocks on these numbers and has no control to fix them.
      ...(isDynastyConcept(state.leagueType) ? { dynasty: fitDynastySetupToTeamCount(state.dynasty, teamCount) } : {}),
      ...(state.leagueType === 'best_ball' ? { bestBall: fitBestBallToTeamCount(state.bestBall, teamCount) } : {}) })
  }
  const canFewer = teamCountOptions.some((count) => count < state.teamCount)
  const canMore = teamCountOptions.some((count) => count > state.teamCount)
  /** Walks to the next allowed size, so a typed off-step value (7 in a 4, 6, 8 list) snaps back on. */
  const stepTeamCount = (direction: 1 | -1) => {
    const next = direction > 0
      ? teamCountOptions.find((count) => count > state.teamCount)
      : [...teamCountOptions].reverse().find((count) => count < state.teamCount)
    if (next != null) setTeamCount(next)
  }
  const nameTooShort = state.nameTouched === true && state.name.trim().length > 0 && state.name.trim().length < 3

  type FormatTile = { id: string; title: string; hint: string; selected: boolean; unavailable?: boolean; onSelect: () => void; media: (typeof LEAGUE_TYPE_MEDIA)[keyof typeof LEAGUE_TYPE_MEDIA] }
  const tiles: FormatTile[] = typeOptions.map((concept) => {
    const leagueType = concept.id as LeagueTypeId
    const unavailable = leagueType === 'survivor' ? survivorAvailability : null
    return {
      id: leagueType,
      title: getLeagueTypeLabel(t, leagueType, concept.title),
      hint: unavailable ? survivorAvailabilityMessage(state.sport, unavailable, language)
        : tx(t, `createLeague.g30.leagueType.${leagueType}.hint`, concept.subtitle),
      unavailable: Boolean(unavailable),
      selected: !state.idpSelected && !kothSelected && getEffectiveLeagueType(state) === leagueType,
      onSelect: () => onChange({ ...nextStateForLeagueType(state, leagueType), leagueTypeTouched: true }),
      media: LEAGUE_TYPE_MEDIA[leagueType],
    }
  })
  if (showIdp) {
    tiles.push({
      id: 'idp',
      title: 'IDP',
      hint: tx(t, 'createLeague.g30.leagueType.idp.hint', 'Draft individual defensive players'),
      selected: state.idpSelected,
      onSelect: () => onChange({ ...nextStateForIdp(state), leagueTypeTouched: true }),
      media: LEAGUE_TYPE_MEDIA.idp,
    })
  }
  if (showKoth) {
    tiles.push({
      id: 'king_of_the_hill',
      title: tx(t, 'createLeague.g30.leagueType.king_of_the_hill', kothConcept?.title ?? 'King of the Hill'),
      hint: tx(t, 'createLeague.g30.leagueType.king_of_the_hill.hint', kothConcept?.subtitle ?? 'One team wears the crown. Everyone plays to take it.'),
      selected: kothSelected,
      onSelect: () => onChange({ ...nextStateForKingOfTheHill(state), leagueTypeTouched: true }),
      media: LEAGUE_TYPE_MEDIA.king_of_the_hill,
    })
  }
  // Any format not named as a classic is a specialty, so a new catalog concept lands up front.
  const specialtyTiles = tiles
    .filter((tile) => !CLASSIC_FORMATS.includes(tile.id))
    .sort((x, y) => specialtyRank(x.id) - specialtyRank(y.id))
  const classicTiles = tiles
    .filter((tile) => CLASSIC_FORMATS.includes(tile.id))
    .sort((x, y) => CLASSIC_FORMATS.indexOf(x.id) - CLASSIC_FORMATS.indexOf(y.id))
  const renderFormatTile = (sizeClass: string) => function FormatTileRender(tile: FormatTile) { return (
    <CreateLeagueVideoTile
      key={tile.id}
      title={tile.title}
      hint={tile.hint}
      selected={tile.selected}
      media={tile.media}
      onSelect={tile.onSelect}
      disabled={tile.unavailable}
      className={sizeClass}
      testId={`g30-league-type-${tile.id}`}
    />
  ) }

  return (
    <section className="space-y-5" data-testid="g30-basics-step">
      <StepHeader title={t('createLeague.g30.basics.title')} body={t('createLeague.g30.basics.body')} />
      {classicTiles.length > 0 ? (
        <div className="space-y-2.5" data-testid="g30-classic-formats">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-[color:var(--text-tertiary)]">
            {tx(t, 'createLeague.g30.formats.classic', 'Classic formats')}
          </p>
          <div className={TILE_GRID_4}>
            {classicTiles.map(renderFormatTile('min-h-[4.75rem] sm:min-h-20'))}
          </div>
        </div>
      ) : null}
      {/* Always open (owner, 2026-12-20): collapsed behind a link, managers did not know these existed.
          Tournament follows as a link: it is made on its own screen, not by this form (format-links.ts). */}
      <div className="space-y-2.5" data-testid="g30-specialty-formats">
        <p tabIndex={-1} data-step-field="leagueType" className="text-xs font-black uppercase tracking-[0.16em] text-[color:var(--text-tertiary)] outline-none">
          {tx(t, 'createLeague.g30.formats.specialty', 'Specialty formats')}
        </p>
        <div className={TILE_GRID_4}>
          {specialtyTiles.map(renderFormatTile('min-h-[7.25rem] sm:min-h-36'))}
          {FORMAT_LINKS.map((link) => (
            <FormatLinkTile key={link.id} link={link} language={language} />
          ))}
        </div>
      </div>
      <FieldError message={survivorAvailability && getEffectiveLeagueType(state) === 'survivor'
        ? survivorAvailabilityMessage(state.sport, survivorAvailability, language)
        : fieldErrors?.leagueType} />
      {kothSelected
        ? <KingOfTheHillSetup state={state} onChange={onChange} fieldErrors={fieldErrors} />
        : <FormatExplainerCard leagueType={getEffectiveLeagueType(state)} />}

      {(getEffectiveLeagueType(state) === 'devy' || getEffectiveLeagueType(state) === 'c2c') ? (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-6">
          {tx(t, 'createLeague.g30.collegeNote', 'College formats are new. Check the roster, scoring and future-season rules before you invite managers.')}
        </p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
        <div className="space-y-2">
          <label htmlFor="g30-league-name-input" className="block text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
            {t('createLeague.g30.name.label')}
          </label>
          <input
            id="g30-league-name-input"
            value={state.name}
            onChange={(event) => onChange({ name: event.target.value, nameTouched: true })}
            className={fieldClass(Boolean(fieldErrors?.leagueName) || nameTooShort)}
            placeholder={t('createLeague.g30.name.placeholder')}
            maxLength={100}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            aria-invalid={Boolean(fieldErrors?.leagueName) || nameTooShort || undefined}
            aria-describedby="g30-league-name-hint"
            data-testid="g30-league-name"
          />
          <span id="g30-league-name-hint" className={cx('block text-xs', fieldErrors?.leagueName || nameTooShort ? 'text-rose-600 dark:text-rose-300' : 'text-[color:var(--text-secondary)]')}>
            {fieldErrors?.leagueName ?? (nameTooShort
              ? tx(t, 'createLeague.g30.name.tooShort', 'Use at least 3 characters.')
              : tx(t, 'createLeague.g30.name.hint', '3 to 100 characters'))}
          </span>
        </div>
        <div className="space-y-2">
          <label htmlFor="g30-team-count-input" className="block text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
            {t('createLeague.g30.teamCount.label')}
            <HelpTip label={t('createLeague.g30.teamCount.label')} testId="g30-help-teams">{help(t, 'teams')}</HelpTip>
          </label>
          {/*
            Typing a number on a phone keypad and getting it refused is the slow path, so the
            steppers walk the sizes this format actually allows (4, 6, 8… for dynasty). The input
            stays for typing and keeps its min / max / step for the server's rules.
          */}
          <div className="flex items-stretch gap-2">
            <button
              type="button"
              onClick={() => stepTeamCount(-1)}
              disabled={!canFewer}
              aria-label={tx(t, 'createLeague.g30.teamCount.fewer', 'Fewer teams')}
              className="grid min-h-12 w-12 shrink-0 touch-manipulation place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] text-[color:var(--text-primary)] transition hover:border-violet-400 disabled:opacity-40 sm:min-h-11 sm:w-11"
              data-testid="g30-team-count-decrease"
            >
              <Minus aria-hidden="true" className="h-4 w-4" />
            </button>
            <input
              id="g30-team-count-input"
              type="number"
              inputMode="numeric"
              min={teamCountOptions[0] ?? 2}
              max={teamCountOptions.at(-1) ?? 32}
              step={teamCountStep}
              aria-describedby="g30-team-count-options"
              value={state.teamCount}
              onChange={(event) => setTeamCount(Number(event.target.value))}
              className={cx(fieldClass(Boolean(fieldErrors?.teamCount)), 'text-center tabular-nums')}
              data-testid="g30-team-count"
            />
            <button
              type="button"
              onClick={() => stepTeamCount(1)}
              disabled={!canMore}
              aria-label={tx(t, 'createLeague.g30.teamCount.more', 'More teams')}
              className="grid min-h-12 w-12 shrink-0 touch-manipulation place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] text-[color:var(--text-primary)] transition hover:border-violet-400 disabled:opacity-40 sm:min-h-11 sm:w-11"
              data-testid="g30-team-count-increase"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <span id="g30-team-count-options" className="block text-xs text-[color:var(--text-secondary)]">
            {/* One allowed size (NFL Survivor is 12) reads as that size, not as a range "12 to 12". */}
            {teamCountOptions.length === 1
              ? tx(t, 'createLeague.g30.teamCount.fixed', `${teamCountOptions[0]} teams. This format plays at one size.`)
              : teamCountStep === 1
                ? `${teamCountOptions[0]} to ${teamCountOptions.at(-1)}`
                : teamCountOptions.length > 10
                  ? tx(t, 'createLeague.g30.teamCount.evenRange', `${teamCountOptions[0]} to ${teamCountOptions.at(-1)}, even sizes`)
                  : teamCountOptions.join(', ')}
          </span>
          <FieldError message={fieldErrors?.teamCount} />
          {lockedTeamCounts.length > 0 ? (
            <span className="block text-xs text-[color:var(--text-secondary)]" data-testid="g30-team-count-locked">
              <Lock aria-hidden="true" className="mr-1 inline h-3 w-3" />
              {lockedTeamCounts.includes(state.teamCount)
                ? tx(t, 'createLeague.g30.teamCount.oddLockedChosen', `A ${state.teamCount}-team ${oddTeamGateLeagueWord(getEffectiveLeagueType(state))}league is part of AF Commissioner. Choose an even size, or upgrade.`)
                : tx(t, 'createLeague.g30.teamCount.oddLocked', `Odd sizes (${lockedTeamCounts.length > 8 ? `${lockedTeamCounts.slice(0, 3).join(', ')}…` : lockedTeamCounts.join(', ')}) are part of AF Commissioner.`)}{' '}
              <CoreDepthLockCta
                href={upgradePathForPlan('af_commissioner')}
                source="lock_league_creation_team_count"
                requiredPlan="AF Commissioner"
                testId="g30-team-count-upgrade"
                className="font-bold text-violet-600 underline dark:text-violet-300"
              >
                {tx(t, 'createLeague.g30.teamCount.oddUpgrade', 'Upgrade')}
              </CoreDepthLockCta>
            </span>
          ) : null}
          {getEffectiveLeagueType(state) === 'guillotine' && guillotineNeedsDoubleElimination(state.teamCount) ? (
            <span className="block text-xs text-amber-300" data-testid="g30-guilly-double-elimination-note">
              {/* Creation plans these itself (createCanonicalLeagueInTransaction: planGuillotineChopSchedule); this used to tell the
                  commissioner to add them after creating, which they then could not do without AF Commissioner (2026-12-02). */}
              {tx(t, 'createLeague.g30.teamCount.guillyDoubleAuto', `Over ${GUILLOTINE_SINGLE_ELIMINATION_MAX_TEAMS} teams: AllFantasy adds double-chop weeks so the season still crowns a champion. You'll see them in league settings.`)}
            </span>
          ) : null}
        </div>
      </div>

      <FaabBudgetSetup state={state} onChange={onChange} fieldErrors={fieldErrors} />
      <PositionLimitsSetup state={state} onChange={onChange} fieldErrors={fieldErrors} />

      {getEffectiveLeagueType(state) === 'survivor' ? (
        <div className="space-y-4 rounded-2xl border border-violet-500/25 bg-violet-600/5 p-4" data-testid="g30-survivor-setup">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">Commissioner role</p>
            <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]">A playing commissioner takes one cast seat. Chimmy runs private votes and idols without revealing them to that commissioner.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {([
                { value: 'participating_player', label: 'Play as a manager', hint: 'Your team takes one of the cast seats.' },
                { value: 'non_participating_host', label: 'Host only', hint: 'All cast seats are available for invited managers.' },
              ] as const).map((option) => (
                <button key={option.value} type="button"
                  aria-pressed={state.survivorCommissionerParticipationMode === option.value}
                  onClick={() => onChange({ survivorCommissionerParticipationMode: option.value })}
                  className={cx('flex min-h-12 items-start gap-3 rounded-xl border p-3 text-left transition',
                    state.survivorCommissionerParticipationMode === option.value
                      ? 'border-violet-500 bg-violet-600/12' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]')}
                  data-testid={`g30-survivor-role-${option.value}`}>
                  <SelectionCheck selected={state.survivorCommissionerParticipationMode === option.value} className="mt-0.5" testId={`g30-survivor-role-${option.value}-check`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold">{option.label}</span>
                    <span className="block text-xs text-[color:var(--text-secondary)]">{option.hint}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">Starting tribes</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {getSurvivorTribeOptions(state.teamCount).map((count) => (
                <button key={count} type="button" aria-pressed={state.survivorTribeCount === count}
                  onClick={() => onChange({ survivorTribeCount: count })}
                  className={cx('inline-flex min-h-11 min-w-12 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-bold',
                    state.survivorTribeCount === count
                      ? 'border-violet-500 bg-violet-600/12' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]')}
                  data-testid={`g30-survivor-tribes-${count}`}>
                  <SelectionCheck selected={state.survivorTribeCount === count} size="sm" testId={`g30-survivor-tribes-${count}-check`} />
                  {count}
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs leading-5 text-[color:var(--text-secondary)]">Exile Island is on by default. Fill every cast seat with a unique manager before starting the draft.</p>
        </div>
      ) : null}

      {getEffectiveLeagueType(state) === 'zombie' ? (
        <ZombieCreationOptions state={state} onChange={onChange} />
      ) : null}

      {sgSeason ? (
        <div className="space-y-4 rounded-2xl border border-violet-500/25 bg-violet-600/5 p-4" data-testid="g30-sg-setup">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
              {tx(t, 'createLeague.g30.sg.run', 'Who runs the season?')}
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(['allfantasy', 'commissioner'] as const).map((runBy) => {
                const selected = sgSeason.handsOff === (runBy === 'allfantasy')
                const blocked = runBy === 'allfantasy' ? sgSeason.unavailable : null
                return (
                  <button key={runBy} type="button" aria-pressed={selected} disabled={blocked !== null}
                    onClick={() => onChange({ survivorGuillotineRunBy: runBy })}
                    className={cx('flex min-h-12 items-start gap-3 rounded-xl border p-3 text-left transition',
                      selected ? 'border-violet-500 bg-violet-600/12' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
                      blocked !== null && 'cursor-not-allowed border-dashed')}
                    data-testid={`g30-sg-run-${runBy}`}>
                    <SelectionCheck selected={selected} className="mt-0.5" testId={`g30-sg-run-${runBy}-check`} />
                    <span className="min-w-0">
                      <span className="block text-sm font-bold">{tx(t, `createLeague.g30.sg.run.${runBy}`, SG_RUN_COPY[runBy].label)}</span>
                      <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
                        {blocked !== null
                          ? tx(t, `createLeague.g30.sg.run.off.${blocked}`, SG_RUN_OFF_COPY[blocked])
                          : tx(t, `createLeague.g30.sg.run.${runBy}.hint`, SG_RUN_COPY[runBy].hint)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
              {tx(t, 'createLeague.g30.sg.tribes', 'Starting tribes')}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {sgSeason.tribeOptions.map((count) => {
                const selected = sgSeason.tribeCount === count
                return (
                  <button key={count} type="button" aria-pressed={selected}
                    onClick={() => onChange({ survivorGuillotineTribeCount: count })}
                    className={cx('inline-flex min-h-11 min-w-12 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-bold',
                      selected ? 'border-violet-500 bg-violet-600/12' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]')}
                    data-testid={`g30-sg-tribes-${count}`}>
                    <SelectionCheck selected={selected} size="sm" testId={`g30-sg-tribes-${count}-check`} />
                    {count}
                  </button>
                )
              })}
            </div>
          </div>
          <p className="text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-sg-note">
            {sgSeason.handsOff
              ? tx(t, 'createLeague.g30.sg.noteHandsOff', 'Until the tribes merge, the best-scoring tribe is safe each week and the lowest score outside it is chopped. Play starts in the first full week after your draft.')
              : tx(t, 'createLeague.g30.sg.note', `Tribes win immunity each week, and the lowest score is chopped. The elimination schedule is built for ${state.teamCount} managers so three finalists reach the championship; after creating, you'll fine-tune tribes, idols and the calendar on the Survivor Guilly setup page.`)}
          </p>
        </div>
      ) : null}

      <div className="space-y-2">
        <p className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
          {t('createLeague.g30.privacy.label')}
          <HelpTip label={t('createLeague.g30.privacy.label')} testId="g30-help-privacy">{help(t, 'privacy')}</HelpTip>
        </p>
        <div className="grid grid-cols-2 gap-2">
          {(['private', 'public'] as const).map((privacy) => (
            <button
              key={privacy}
              type="button"
              onClick={() => onChange({ privacy })}
              aria-pressed={state.privacy === privacy}
              className={cx(
                'flex min-h-12 touch-manipulation items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left text-sm font-bold transition',
                state.privacy === privacy
                  ? 'border-violet-500 bg-violet-600/12 text-violet-700 dark:text-violet-200'
                  : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] text-[color:var(--text-secondary)] [@media(hover:hover)]:hover:border-violet-400',
              )}
              data-testid={`g30-privacy-${privacy}`}
            >
              {t(`createLeague.g30.privacy.${privacy}`)}
              {state.privacy === privacy ? <Check aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={3} /> : null}
            </button>
          ))}
        </div>
      </div>

      {/* A guillotine week has no opponent — every team plays the chop line — so there is no
          head-to-head game for a median game to double. Survivor Guilly chops the same way. */}
      {/* A season-total or tournament Best Ball league has no head-to-head game either. */}
      {getEffectiveLeagueType(state) === 'guillotine' || getEffectiveLeagueType(state) === 'survivor_guillotine' ||
        (getEffectiveLeagueType(state) === 'best_ball' && bestBallCompetitionOf(resolveBestBallSetupForWizard(state)) !== 'h2h') ? null : (
      <label
        className={cx(
          'flex min-h-12 cursor-pointer touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition',
          state.medianGame === true
            ? 'border-violet-500 bg-violet-600/10'
            : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
        )}
        data-testid="g30-median-game"
      >
        <CheckBox
          className="mt-0.5"
          checked={state.medianGame === true}
          onChange={(checked) => onChange({ medianGame: checked })}
        />
        <span>
          <span className="block font-bold">
            {t('createLeague.g30.medianGame.label')}
            <HelpTip label={t('createLeague.g30.medianGame.label')} testId="g30-help-median-game">{help(t, 'medianGame')}</HelpTip>
          </span>
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
            {t('createLeague.g30.medianGame.body')}
          </span>
        </span>
      </label>
      )}

      {/* Guilly only: lineups set themselves (lib/guillotine/guillotineBestBall.ts). */}
      {getEffectiveLeagueType(state) === 'guillotine' ? (
      <label
        className={cx(
          'flex min-h-12 cursor-pointer touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition',
          state.guillotineBestBall === true
            ? 'border-violet-500 bg-violet-600/10'
            : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
        )}
        data-testid="g30-guillotine-best-ball"
      >
        <CheckBox
          className="mt-0.5"
          checked={state.guillotineBestBall === true}
          onChange={(checked) => onChange({ guillotineBestBall: checked })}
        />
        <span>
          <span className="block font-bold">{t('createLeague.g30.guillotineBestBall.label')}</span>
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
            {t('createLeague.g30.guillotineBestBall.body')}
          </span>
        </span>
      </label>
      ) : null}

      {/* Dynasty only: lineups set themselves (lib/dynasty/dynastyBestBall.ts). Still a dynasty league: rookie drafts, taxi, picks, trades. */}
      {getEffectiveLeagueType(state) === 'dynasty' ? (
      <label
        className={cx(
          'flex min-h-12 cursor-pointer touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition',
          state.dynastyBestBall === true
            ? 'border-violet-500 bg-violet-600/10'
            : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
        )}
        data-testid="g30-dynasty-best-ball"
      >
        <CheckBox
          className="mt-0.5"
          checked={state.dynastyBestBall === true}
          onChange={(checked) => onChange({ dynastyBestBall: checked })}
        />
        <span>
          <span className="block font-bold">{tx(t, 'createLeague.g30.dynastyBestBall.label', 'Best ball lineups')}</span>
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
            {tx(t, 'createLeague.g30.dynastyBestBall.body', 'Nobody sets a lineup. Each week every team is scored on its best possible lineup from its players’ points. Trades, rookie drafts and taxi work as in any dynasty league. You can change this until the draft starts.')}
          </span>
        </span>
      </label>
      ) : null}

      {/* League skin (lib/league/leagueCustomSkin.ts): AF Commissioner. Without the plan the skins stay
          visible and locked; Standard is always pickable. The server re-checks the plan on create. */}
      <fieldset className="grid gap-2" data-testid="g30-league-skin">
        <legend className="mb-1 flex w-full flex-wrap items-center justify-between gap-x-3 text-sm font-bold">
          <span>{tx(t, 'createLeague.g30.leagueSkin.label', 'League skin')}</span>
          {!hasCommissioner ? (
            <a
              href={upgradePathForPlan('af_commissioner', { feature: 'league_skins' })}
              className="inline-flex min-h-11 items-center text-xs font-bold text-violet-600 underline dark:text-violet-300"
              data-testid="g30-league-skin-upgrade"
            >
              {tx(t, 'createLeague.g30.leagueSkin.unlock', 'Unlock with AF Commissioner')}
            </a>
          ) : null}
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {([null, ...LEAGUE_CUSTOM_SKINS] as Array<LeagueCustomSkin | null>).map((skin) => {
            const on = (state.leagueSkin ?? null) === skin
            const locked = skin !== null && !hasCommissioner
            return (
              <label
                key={skin ?? 'standard'}
                className={cx(
                  'flex min-h-12 touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition',
                  locked ? 'cursor-not-allowed' : 'cursor-pointer',
                  on ? 'border-violet-500 bg-violet-600/10' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
                )}
                data-testid={`g30-league-skin-${skin ?? 'standard'}`}
              >
                <input
                  type="radio"
                  name="g30-league-skin"
                  className="mt-1 h-4 w-4 shrink-0 accent-violet-600"
                  checked={on}
                  disabled={locked}
                  onChange={() => onChange({ leagueSkin: skin })}
                />
                <span>
                  <span className="block font-bold">
                    {skin ? LEAGUE_CUSTOM_SKIN_COPY[skin].label : tx(t, 'createLeague.g30.leagueSkin.standard', 'Standard')}
                    {locked ? <span className="ml-2 text-xs font-semibold text-[color:var(--text-secondary)]">{tx(t, 'createLeague.g30.leagueSkin.locked', 'AF Commissioner')}</span> : null}
                  </span>
                  <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
                    {skin ? tx(t, `createLeague.g30.leagueSkin.tagline.${skin}`, LEAGUE_CUSTOM_SKIN_COPY[skin].tagline) : tx(t, 'createLeague.g30.leagueSkin.standardBody', 'The look your league type comes with.')}
                  </span>
                </span>
              </label>
            )
          })}
        </div>
        <span className="text-xs text-[color:var(--text-secondary)]">
          {tx(t, 'createLeague.g30.leagueSkin.hint', 'A skin changes the background, lettering and art finish. Your league type keeps its own colour and artwork. You can change it later in League settings.')}
        </span>
      </fieldset>

      {/* Guilly format (lib/guillotine/wipeout.ts): chop teams, or wipe the lowest teams' rosters and keep them in. */}
      {getEffectiveLeagueType(state) === 'guillotine' ? (
      <div
        className="space-y-2 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] px-4 py-3 text-sm"
        data-testid="g30-guillotine-mode"
      >
        <span className="block font-bold">{tx(t, 'createLeague.g30.guillotineMode.label', 'Format')}</span>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label={tx(t, 'createLeague.g30.guillotineMode.label', 'Format')}>
          {(['chop', 'wipeout'] as const).map((m) => {
            const selected = (state.guillotineMode ?? 'chop') === m
            return (
              <button
                key={m}
                type="button"
                aria-pressed={selected}
                data-testid={`g30-guillotine-mode-${m}`}
                onClick={() => onChange({ guillotineMode: m })}
                className={cx(
                  'min-h-11 rounded-lg border px-2 py-2 text-xs font-bold transition',
                  selected ? 'border-violet-500 bg-violet-600/10' : 'border-[color:var(--border-subtle)]',
                )}
              >
                {m === 'chop' ? tx(t, 'createLeague.g30.guillotineMode.chop', 'Chop') : tx(t, 'createLeague.g30.guillotineMode.wipeout', 'Wipeout')}
              </button>
            )
          })}
        </div>
        <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
          {(state.guillotineMode ?? 'chop') === 'wipeout'
            ? tx(t, 'createLeague.g30.guillotineMode.wipeoutBody', 'Nobody leaves. Each period the lowest teams lose every player to waivers and rebuild from the pool: one team the first period, two the next, and so on. Waivers run every day. Most points over the season wins.')
            : tx(t, 'createLeague.g30.guillotineMode.chopBody', 'The lowest team each period is out of the league, and its players go to waivers. Last team standing wins.')}
        </span>
      </div>
      ) : null}

      {/* Guilly, every sport: elimination periods of one to four weeks (lib/guillotine/eliminationPeriods.ts). MLB starts on two. */}
      {getEffectiveLeagueType(state) === 'guillotine' ? (
      <div
        className="space-y-2 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] px-4 py-3 text-sm"
        data-testid="g30-guillotine-two-week-periods"
      >
        <span className="block font-bold">{tx(t, 'createLeague.g30.guillotinePeriodWeeks.label', 'Elimination period')}</span>
        <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
          {tx(t, 'createLeague.g30.guillotinePeriodWeeks.body', "Every week's score in a period is added and the lowest total is chopped at the end of it, so longer periods spread the chops across more of the season. You can change this until the first chop.")}
        </span>
        <div className="grid grid-cols-2 gap-2 min-[320px]:grid-cols-4" role="group" aria-label={tx(t, 'createLeague.g30.guillotinePeriodWeeks.label', 'Elimination period')}>
          {([1, 2, 3, 4] as const).map((n) => {
            const selected = guillyTicks.periodWeeks === n
            return (
              <button
                key={n}
                type="button"
                aria-pressed={selected}
                data-testid={`g30-guillotine-period-${n}`}
                onClick={() => onChange({ guillotinePeriodWeeks: n, guillotineTwoWeekPeriods: n === 2 })}
                className={cx(
                  'min-h-11 rounded-lg border px-2 py-2 text-xs font-bold transition',
                  selected ? 'border-violet-500 bg-violet-600/10' : 'border-[color:var(--border-subtle)]',
                )}
              >
                {n === 1 ? tx(t, 'createLeague.g30.guillotinePeriodWeeks.one', '1 week') : `${n} ${tx(t, 'createLeague.g30.guillotinePeriodWeeks.weeks', 'weeks')}`}
              </button>
            )
          })}
        </div>
      </div>
      ) : null}

      {/* Guilly in NBA / MLB / NHL: roto chops (lib/guillotine/rotoChop.ts). MLB ticks it by default. */}
      {getEffectiveLeagueType(state) === 'guillotine' && guillyTicks.rotoOffered ? (
      <label
        className={cx(
          'flex min-h-12 cursor-pointer touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition',
          guillyTicks.rotoChops
            ? 'border-violet-500 bg-violet-600/10'
            : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
        )}
        data-testid="g30-guillotine-roto-chops"
      >
        <CheckBox
          className="mt-0.5"
          checked={guillyTicks.rotoChops}
          onChange={(checked) => onChange({ guillotineRotoChops: checked })}
        />
        <span>
          <span className="block font-bold">{tx(t, 'createLeague.g30.guillotineRotoChops.label', 'Roto chops')}</span>
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">
            {tx(t, 'createLeague.g30.guillotineRotoChops.body', 'Each chop ranks the teams still alive category by category, and the lowest roto total is chopped. Off: the lowest fantasy-point score is chopped. You can change this until the first chop.')}
          </span>
        </span>
      </label>
      ) : null}

      {/* Discoverability only: the Final N endgame and top-scorer immunity exist on the Guilly rules page. */}
      {getEffectiveLeagueType(state) === 'guillotine' ? (
        <p className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] px-4 py-3 text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-guillotine-twists">
          {tx(
            t,
            'createLeague.g30.guillotineTwists',
            'Twists to try after creating, on the Guilly rules page: a Final 3 or Final 4 (chops stop and the best three-week total wins), and top-scorer immunity (the week\'s best team cannot be chopped the next week).',
          )}
        </p>
      ) : null}

      <BestBallPoolNote state={state} t={t} />
      <PlayerSupplyNote state={state} t={t} />
    </section>
  )
}

/** Why a pro-sport league this size cannot be created, with the largest size that can (playerSupply.ts). */
function PlayerSupplyNote({ state, t }: { state: CreateLeagueV2State; t: (key: string) => string }) {
  const check = playerSupplyCheckForWizard(state)
  if (!check || check.ok || !check.message) return null
  return (
    <div role="alert" className="space-y-1 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs leading-5 text-rose-700 dark:text-rose-200" data-testid="g30-player-supply-refused">
      <p className="font-bold">{tx(t, 'createLeague.g30.playerSupply.refusedTitle', 'Too many teams for this sport')}</p>
      <p>{check.message}</p>
    </div>
  )
}

/**
 * Best ball only: whether this many teams can fill every starter seat from the sport's player pool
 * (lib/bestball/poolCapacity.ts). A refusal also blocks Create (form-completion.ts) and is refused by
 * the server; a warning is advice. The text is built from the numbers, so it has no translation key.
 */
function BestBallPoolNote({ state, t }: { state: CreateLeagueV2State; t: (key: string) => string }) {
  const check = bestBallPoolCheckForWizard(state)
  if (!check || (check.refusals.length === 0 && check.warnings.length === 0)) return null
  const refused = check.refusals.length > 0
  return (
    <div
      role={refused ? 'alert' : 'status'}
      className={cx(
        'space-y-1 rounded-xl border p-3 text-xs leading-5',
        refused
          ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
      )}
      data-testid={refused ? 'g30-best-ball-pool-refused' : 'g30-best-ball-pool-warning'}
    >
      <p className="font-bold">
        {refused
          ? tx(t, 'createLeague.g30.bestBallPool.refusedTitle', 'Too many teams for this player pool')
          : tx(t, 'createLeague.g30.bestBallPool.warningTitle', 'A tight player pool')}
      </p>
      {(refused ? check.refusals : check.warnings).map((issue) => (
        <p key={`${issue.code}:${issue.slots.join('+')}`}>{issue.message}</p>
      ))}
    </div>
  )
}

/**
 * Plain dynasty: one startup draft (default) or two, a veterans draft then a rookie draft (owner
 * 2026-11-30, lib/draft-defaults/startupRookieDraft.ts).
 */
function SplitStartupDraftPanel({ state, onChange }: Pick<WizardProps, 'state' | 'onChange'>) {
  const { language } = useLanguage()
  const copy = SPLIT_STARTUP_COPY[dynastyFormatLang(language)]
  const split = state.dynasty?.splitStartupDraft === true
  return (
    <div
      className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4"
      data-testid="g30-split-startup-panel"
    >
      <label className="flex min-h-12 cursor-pointer touch-manipulation items-center gap-3 text-sm font-bold">
        <CheckBox
          checked={split}
          onChange={(checked) => onChange({ dynasty: { ...state.dynasty, splitStartupDraft: checked } })}
          testId="g30-split-startup-toggle"
        />
        <span>{copy.toggle}</span>
      </label>
      <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-split-startup-body">
        {split ? copy.split(state.dynasty?.rookieDraftRounds ?? 4) : copy.combined}
      </p>
    </div>
  )
}

/**
 * Plain dynasty, one startup draft: count the taxi spots as startup rounds (owner 2026-12-01, off by default). The last
 * rounds are taxi-eligible only and their picks go to the taxi squad (lib/taxi/startupTaxiRounds.ts).
 */
function StartupTaxiRoundsPanel({ state, onChange }: Pick<WizardProps, 'state' | 'onChange'>) {
  const { language } = useLanguage()
  const copy = STARTUP_TAXI_ROUNDS_COPY[dynastyFormatLang(language)]
  const on = state.dynasty?.startupTaxiRounds === true
  const taxi = state.dynasty?.taxiSlotCount ?? 0
  if (taxi <= 0) return null
  return (
    <div
      className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4"
      data-testid="g30-startup-taxi-rounds-panel"
    >
      <label className="flex min-h-12 cursor-pointer touch-manipulation items-center gap-3 text-sm font-bold">
        <CheckBox
          checked={on}
          onChange={(checked) => onChange({ dynasty: { ...state.dynasty, startupTaxiRounds: checked } })}
          testId="g30-startup-taxi-rounds-toggle"
        />
        <span>{copy.toggle}</span>
      </label>
      <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-startup-taxi-rounds-body">
        {on ? copy.on(taxi) : copy.off}
      </p>
    </div>
  )
}

/**
 * NBA / NHL / MLB dynasty format presets. Choosing one writes the scoring preset and the bench / IR /
 * taxi depth the dynasty conceptSetup already sends; editing any of those afterwards shows "Custom".
 */
export function DynastySportPresetPicker({
  state,
  onChange,
}: Pick<WizardProps, 'state' | 'onChange'>) {
  const { language } = useLanguage()
  const lang = dynastyFormatLang(language)
  const presets = getDynastySportPresets(state.sport)
  if (getEffectiveLeagueType(state) !== 'dynasty' || state.idpSelected || presets.length === 0) return null
  const copy = DYNASTY_FORMAT_UI_COPY[lang]
  const selected = matchDynastySportPreset(state.sport, state.scoringPresetId, state.dynasty)
  return (
    <label className="block space-y-2 md:max-w-sm" data-testid="g30-dynasty-sport-preset-field">
      <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{copy.formatLabel}</span>
      <select
        value={selected?.id ?? ''}
        onChange={(event) => {
          const preset = findDynastySportPreset(event.target.value)
          if (!preset) return
          onChange({ scoringPresetId: preset.scoringPresetId, dynasty: applyDynastySportPresetToSetup(state.dynasty, preset) })
        }}
        className={fieldClass(false)}
        data-testid="g30-dynasty-sport-preset"
      >
        {selected ? null : <option value="">{copy.custom}</option>}
        {presets.map((preset) => (
          <option key={preset.id} value={preset.id}>
            {dynastySportPresetCopy(preset.id, lang).label}
          </option>
        ))}
      </select>
      <span className="block text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-dynasty-sport-preset-hint">
        {selected ? dynastySportPresetCopy(selected.id, lang).hint : copy.formatHelp}
      </span>
    </label>
  )
}

/** Rounds a snake draft can reverse at from the create form (owner 2026-12-03: 3RR–7RR). */
export const CREATE_REVERSAL_ROUND_OPTIONS = [3, 4, 5, 6, 7] as const

/**
 * Snake reversal at create: Off, or 3RR–7RR. Saved as the draft's `reversalRound`; the commissioner can still
 * change it in Draft settings until the draft starts.
 */
export function ReversalRoundPicker({ state, onChange }: Pick<WizardProps, 'state' | 'onChange'>) {
  const { t } = useLanguage()
  const current = state.reversalRound ?? (state.thirdRoundReversal ? 3 : null)
  const label = tx(t, 'createLeague.g30.reversal.label', 'Round reversal')
  const chip = (active: boolean) =>
    cx(
      'min-h-11 rounded-lg border px-2 text-sm font-bold transition touch-manipulation',
      active
        ? 'border-violet-500 bg-violet-600 text-white'
        : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] text-[color:var(--text-primary)] hover:border-violet-400',
    )
  const pick = (round: number | null) => onChange({ reversalRound: round, thirdRoundReversal: round != null })
  return (
    <div className="space-y-2" data-testid="g30-reversal-round">
      <span className="block text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{label}</span>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" role="group" aria-label={label}>
        <button type="button" aria-pressed={current == null} className={chip(current == null)} onClick={() => pick(null)} data-testid="g30-reversal-off">
          {tx(t, 'createLeague.g30.reversal.off', 'Off')}
        </button>
        {CREATE_REVERSAL_ROUND_OPTIONS.map((round) => (
          <button key={round} type="button" aria-pressed={current === round} className={chip(current === round)} onClick={() => pick(round)} data-testid={`g30-reversal-${round}`}>
            {round}RR
          </button>
        ))}
      </div>
      <p className="text-xs text-[color:var(--text-secondary)]" data-testid="g30-reversal-hint">
        {current == null
          ? tx(t, 'createLeague.g30.reversal.hintOff', 'Plain snake: the order flips every round.')
          : tx(t, 'createLeague.g30.reversal.hintOn', 'Round {n} repeats round {prev}\'s order, then the snake carries on. It evens out an early or late draft slot.')
              .replace('{n}', String(current))
              .replace('{prev}', String(current - 1))}
      </p>
    </div>
  )
}

function CreateOptionsDisclosure({
  label,
  summary,
  group,
  hasError,
  testId,
  children,
}: {
  label: string
  summary?: string
  group?: string
  hasError?: boolean
  testId: string
  children: ReactNode
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (hasError && detailsRef.current) detailsRef.current.open = true
  }, [hasError])

  return (
    <details
      ref={detailsRef}
      name={group}
      className="group rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]"
      data-testid={testId}
    >
      <summary className="flex min-h-12 cursor-pointer touch-manipulation list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block font-bold">{label}</span>
          {summary ? <span className="block break-words text-xs text-[color:var(--text-secondary)]">{summary}</span> : null}
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="space-y-4 border-t border-[color:var(--border-subtle)] p-4">{children}</div>
    </details>
  )
}

export function DraftStep({
  state,
  onChange,
  fieldErrors,
}: Pick<WizardProps, 'state' | 'onChange' | 'fieldErrors'>) {
  const { t, language } = useLanguage()
  const leagueType = getEffectiveLeagueType(state) ?? 'redraft'
  const draftTypes = state.idpSelected ? getIdpDraftTypeOptions() : getDraftTypeOptions(leagueType, state.sport)
  // Only presets the server accepts for this concept and sport. The unfiltered list offered
  // duplicate "Standard"/"Full PPR" rows, TE Premium/Superflex/2QB and NBA 9-cat/8-cat — every
  // one of them rejected at submit.
  const scoringPresets = getScoringPresetOptionsForSelection({
    leagueType,
    sport: state.sport,
    idpSelected: state.idpSelected,
    kothSelected: isKingOfTheHillSelected(state),
  })

  const dynasty = leagueType === 'dynasty'
  const copy = DYNASTY_CREATION_OPTIONS_COPY[dynastyFormatLang(language)]
  const selectedScoring = scoringPresets.find((preset) => preset.id === state.scoringPresetId)
  // Basketball, baseball and hockey: points, categories or roto first, then only that kind's presets.
  const scoringKinds = scoringKindsOf(scoringPresets)
  const scoringKind = scoringKindOf(selectedScoring?.id ?? scoringPresets[0]?.id)
  const presetsOfKind = scoringKinds.length > 1 ? scoringPresets.filter((preset) => scoringKindOf(preset.id) === scoringKind) : scoringPresets
  const lineups = lineupChoiceForWizard(state)
  const scoringSummary = [
    selectedScoring ? scoringPresetLabel(t, selectedScoring) : null,
    sportOffersTePremium(state.sport) && state.tePremium && state.tePremiumPoints != null
      ? `TEP +${state.tePremiumPoints}`
      : null,
    lineups ? `${t('lineupMode.title')}: ${lineupModeLabel(t, lineups.mode)}` : null,
  ].filter(Boolean).join(' · ')
  const reversalPicker = isThirdRoundReversalAvailable(state.draftType)
    ? <ReversalRoundPicker state={state} onChange={onChange} />
    : null
  const scoringOptions = (
    <>
        {scoringKinds.length > 1 ? (
          <ScoringKindPicker
            kinds={scoringKinds}
            value={scoringKind}
            onChange={(kind) => {
              const first = scoringPresets.find((preset) => scoringKindOf(preset.id) === kind)
              if (first) onChange({ scoringPresetId: first.id })
            }}
            t={t}
          />
        ) : null}
        <div className="grid gap-4 md:max-w-sm">
          {/* One preset of this kind (basketball and hockey roto): nothing to pick, the line below says what it is. */}
          {presetsOfKind.length > 1 || scoringKinds.length < 2 ? (
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
              {t('createLeague.g30.scoring.label')}
              <HelpTip label={t('createLeague.g30.scoring.label')} testId="g30-help-scoring">{help(t, 'scoring')}</HelpTip>
            </span>
            <select
              value={state.scoringPresetId}
              onChange={(event) => onChange({ scoringPresetId: event.target.value })}
              className={fieldClass(Boolean(fieldErrors?.scoringPreset))}
              aria-invalid={Boolean(fieldErrors?.scoringPreset) || undefined}
              data-testid="g30-scoring-preset"
            >
              {presetsOfKind.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {scoringPresetLabel(t, preset)}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors?.scoringPreset} />
          </label>
          ) : (
            <div>
              <p className="text-sm font-bold" data-testid="g30-scoring-preset-only">{presetsOfKind[0] ? scoringPresetLabel(t, presetsOfKind[0]) : null}</p>
              <FieldError message={fieldErrors?.scoringPreset} />
            </div>
          )}
          {/* What makes the chosen preset different from the others, in one line. */}
          {(() => {
            const chosen = scoringPresets.find((preset) => preset.id === state.scoringPresetId)
            return chosen?.hint ? (
              <p className="-mt-2 text-sm text-[color:var(--text-secondary)]" data-testid="g30-scoring-preset-hint">
                {tx(t, `createLeague.scoringPresetHint.${chosen.id}`, chosen.hint)}
              </p>
            ) : null
          })()}
          {/* The chosen option's label plate. TE premium is part of the label (Full PPR + 0.5 = TE+). */}
          <ScoringLabel
            id={scoringLabelIdForWizard({
              scoringPresetId: state.scoringPresetId,
              tePremiumPoints: state.sport === 'NFL' && state.tePremium === true && typeof state.tePremiumPoints === 'number' ? state.tePremiumPoints : null,
            })}
            size="md"
          />
        </div>

        {lineups ? <LineupModePicker choice={lineups} onChange={(mode) => onChange({ lineupMode: mode })} t={t} /> : null}

        <DynastySportPresetPicker state={state} onChange={onChange} />

        {/* Classic Best Ball: how the league competes (lib/create-league-v2/bestBallWizard.ts). */}
        {leagueType === 'best_ball' && !state.idpSelected ? <BestBallSetupPanel state={state} onChange={onChange} /> : null}

        {/* Football scoring add-ons (NFL, NCAAF). TE premium has to say its amount — the commissioner picks it. */}
        {sportOffersTePremium(state.sport) ? (
          <div
            className={cx(
              'space-y-3 rounded-xl border p-4 transition',
              state.tePremium === true ? 'border-violet-500 bg-violet-600/10' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
            )}
            data-testid="g30-te-premium"
          >
            <label className="flex min-h-11 cursor-pointer touch-manipulation items-center gap-3 text-sm font-bold">
              <CheckBox
                checked={state.tePremium === true}
                onChange={(checked) => onChange({ tePremium: checked, ...(checked ? {} : { tePremiumPoints: null }) })}
                testId="g30-te-premium-toggle"
              />
              <span>
                {tx(t, 'createLeague.g30.tePremium.label', 'TE premium (TEP)')}
                <HelpTip label={tx(t, 'createLeague.g30.tePremium.label', 'TE premium (TEP)')} testId="g30-help-te-premium">{help(t, 'tePremium')}</HelpTip>
              </span>
            </label>
            {state.tePremium === true ? (
              <TePremiumAmountPicker
                value={state.tePremiumPoints}
                onChange={(points) => onChange({ tePremiumPoints: points })}
                t={t}
              />
            ) : null}
            <FieldError message={fieldErrors?.tePremium} />
          </div>
        ) : null}
    </>
  )

  return (
    <section className="space-y-5" data-testid="g30-draft-step">
      <StepHeader title={t('createLeague.g30.draft.title')} body={t('createLeague.g30.draft.body')} />
      {/*
        The tiles are the one draft-type control. A dropdown below them used to offer the same
        list a second time; it is gone, and so is the "Draft type" eyebrow every tile repeated.
      */}
      <div className="space-y-2.5">
        <p id="g30-draft-type-label" className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
          {t('createLeague.g30.draftType.label')}
          <HelpTip label={t('createLeague.g30.draftType.label')} testId="g30-help-draft-type">{help(t, 'draftType')}</HelpTip>
        </p>
        <div className={TILE_GRID_3} role="group" aria-labelledby="g30-draft-type-label" data-testid="g30-draft-type-tiles">
          {draftTypes.map((option) => {
            const media = getDraftTypeMedia(option.id as DraftTypeId)
            const selected = state.draftType === option.id
            const video = media.selectionVideo || undefined
            return (
              <CreateLeagueVideoTile
                key={option.id}
                title={option.label}
                hint={option.hint}
                selected={selected}
                media={{
                  video,
                  poster: media.thumbnail,
                }}
                onSelect={() => onChange({ draftType: option.id as WizardDraftType })}
                className="sm:min-h-28"
                testId={`g31-draft-type-${option.id}`}
              />
            )
          })}
        </div>
        {leagueType === 'salary_cap' && (
          <fieldset className="grid min-w-0 gap-3 rounded-xl border border-[color:var(--border-subtle)] p-4 sm:grid-cols-2">
            <legend className="px-2 text-sm font-bold">Salary cap rules</legend>
            <label className="grid gap-1 text-sm font-medium">
              Team salary cap ($)
              <input type="number" min={1} max={10000} step={1}
                className="min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] px-3"
                value={state.salaryCap?.totalCap ?? ''} placeholder={String(DEFAULT_STARTUP_CAP_BY_SPORT[state.sport] ?? 250)}
                onChange={(event) => onChange({ salaryCap: { ...state.salaryCap, totalCap: event.target.value === '' ? undefined : Number(event.target.value) } })} />
              {fieldErrors?.['conceptSetup.totalCap'] && <span role="alert">{fieldErrors['conceptSetup.totalCap']}</span>}
            </label>
            {state.draftType === 'auction' && (
              <label className="grid gap-1 text-sm font-medium">
                Reserve for after the draft ($)
                <input type="number" min={0} step={1}
                  className="min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] px-3"
                  value={state.salaryCap?.auctionHoldback ?? ''} placeholder="50"
                  onChange={(event) => onChange({ salaryCap: { ...state.salaryCap, auctionHoldback: event.target.value === '' ? undefined : Number(event.target.value) } })} />
                {fieldErrors?.['conceptSetup.auctionHoldback'] && <span role="alert">{fieldErrors['conceptSetup.auctionHoldback']}</span>}
              </label>
            )}
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium sm:col-span-2">
              <input type="checkbox" checked={state.salaryCap?.franchiseTagEnabled ?? false}
                onChange={(event) => onChange({ salaryCap: { ...state.salaryCap, franchiseTagEnabled: event.target.checked } })} />
              Allow franchise tags
            </label>
            <a className="min-h-11 content-center text-sm underline underline-offset-4 sm:col-span-2" href="/league-types/salary-cap#faq" target="_blank" rel="noreferrer">Salary Cap FAQ (opens in a new tab)</a>
          </fieldset>
        )}
        {fieldErrors?.draftType ? (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-300">{fieldErrors.draftType}</p>
        ) : null}
      </div>
      {!dynasty ? <>{reversalPicker}{scoringOptions}</> : null}

      {(leagueType === 'devy' || leagueType === 'c2c') && supportsSeparateStartupDrafts(leagueType, state.sport) ? (
        <div
          className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4"
          data-testid="g30-startup-drafts-panel"
        >
          <p className="text-sm font-bold">{tx(t, 'createLeague.g30.startupDrafts.title', 'Startup drafts')}</p>
          <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-startup-drafts-body">
            {state.dynasty?.mergedCollegeDraft === true
              ? tx(t, 'createLeague.g30.startupDrafts.merged', 'One draft: pro and college players are drafted together.')
              : tx(t, 'createLeague.g30.startupDrafts.separate', 'Two drafts: the pro draft first, then the college draft. The season starts after both.')}
          </p>
          <label className="mt-2 flex min-h-12 cursor-pointer touch-manipulation items-center gap-3 text-sm font-bold">
            <CheckBox
              checked={state.dynasty?.mergedCollegeDraft === true}
              onChange={(checked) => onChange({ dynasty: { ...state.dynasty, mergedCollegeDraft: checked } })}
              testId="g30-merged-college-draft-toggle"
            />
            <span>{tx(t, 'createLeague.g30.startupDrafts.mergeToggle', 'Merge them into one draft')}</span>
          </label>
        </div>
      ) : null}

      <CollegeCompetitionOptions state={state} onChange={onChange} />

      {leagueType === 'pirate' ? (
        <label className="block space-y-2 text-sm font-semibold">
          Pirate format
          <select value={state.pirateBaseFormat ?? 'redraft'} className={fieldClass(false)}
            onChange={(event) => {
              const base = event.target.value
              if (isPirateNativeBaseFormat(base)) onChange({ ...state, pirateBaseFormat: base })
            }}>
            {PIRATE_NATIVE_BASE_FORMATS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      ) : null}
      {leagueType === 'keeper' || (leagueType === 'pirate' && state.pirateBaseFormat === 'keeper') ? (
        <div
          className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4"
          data-testid="g30-keeper-panel"
        >
          <p className="text-sm font-bold">{t('createLeague.g30.keeper.title')}</p>
          <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]">
            {t('createLeague.g30.keeper.body')}
          </p>
          <FieldError message={fieldErrors?.keeper} />
          <div className="mt-3 grid grid-cols-1 gap-4 min-[420px]:grid-cols-3">
            <label className="space-y-2">
              <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
                {t('createLeague.g30.keeper.maxKeepers')}
                <HelpTip label={t('createLeague.g30.keeper.maxKeepers')} testId="g30-help-keeper-max">{help(t, 'keeperMax')}</HelpTip>
              </span>
              <select
                value={state.keeper.keeperMaxKeepers}
                onChange={(event) =>
                  onChange({ keeper: { ...state.keeper, keeperMaxKeepers: Number(event.target.value) } })
                }
                className={fieldClass()}
                data-testid="g30-keeper-max-keepers"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-2">
              <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
                {t('createLeague.g30.keeper.roundPenalty')}
                <HelpTip label={t('createLeague.g30.keeper.roundPenalty')} testId="g30-help-keeper-cost">{help(t, 'keeperCost')}</HelpTip>
              </span>
              <select
                value={state.keeper.keeperRoundPenalty}
                onChange={(event) =>
                  onChange({ keeper: { ...state.keeper, keeperRoundPenalty: Number(event.target.value) } })
                }
                className={fieldClass()}
                data-testid="g30-keeper-round-penalty"
              >
                {/* The owner's three options (lib/keeper/keeperRules.ts): stored as rounds earlier, 1 / 0 / -1. */}
                <option value={0}>{t('createLeague.g30.keeper.costSame')}</option>
                <option value={1}>{t('createLeague.g30.keeper.costEarlier')}</option>
                <option value={-1}>{t('createLeague.g30.keeper.costLater')}</option>
                {[0, 1, -1].includes(state.keeper.keeperRoundPenalty) ? null : (
                  <option value={state.keeper.keeperRoundPenalty}>{state.keeper.keeperRoundPenalty}</option>
                )}
              </select>
            </label>
            <label className="space-y-2">
              <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
                {t('createLeague.g30.keeper.maxYears')}
                <HelpTip label={t('createLeague.g30.keeper.maxYears')} testId="g30-help-keeper-years">{help(t, 'keeperYears')}</HelpTip>
              </span>
              <select
                value={state.keeper.keeperMaxYears}
                onChange={(event) =>
                  onChange({ keeper: { ...state.keeper, keeperMaxYears: Number(event.target.value) } })
                }
                className={fieldClass()}
                data-testid="g30-keeper-max-years"
              >
                {/* 0 is "no limit" to the keeper eligibility engine (`maxY > 0 && …`). */}
                {[1, 2, 3, 4, 5, 0].map((years) => (
                  <option key={years} value={years}>
                    {years === 0 ? t('createLeague.g30.keeper.maxYearsUnlimited') : years}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {state.keeper.keeperRoundPenalty === 0 ? (
            <label className="mt-4 block space-y-2">
              <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
                {t('createLeague.g30.keeper.tie')}
              </span>
              <select
                value={state.keeper.keeperTieDirection ?? 'earlier'}
                onChange={(event) =>
                  onChange({ keeper: { ...state.keeper, keeperTieDirection: event.target.value === 'later' ? 'later' : 'earlier' } })
                }
                className={fieldClass()}
                data-testid="g30-keeper-tie-direction"
              >
                <option value="earlier">{t('createLeague.g30.keeper.tieEarlier')}</option>
                <option value="later">{t('createLeague.g30.keeper.tieLater')}</option>
              </select>
            </label>
          ) : null}
          <p className="mt-3 text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-keeper-cost-note">
            {t(state.keeper.keeperRoundPenalty === 0 ? 'createLeague.g30.keeper.noteSame' : state.keeper.keeperRoundPenalty < 0 ? 'createLeague.g30.keeper.noteLater' : 'createLeague.g30.keeper.noteEarlier')}
          </p>
        </div>
      ) : null}

      {/*
        Most managers creating a league do not know the draft night yet — they want to invite
        friends first. Requiring a date blocked them at the last step, so "Schedule later" is an
        answer of equal weight: the league is created without a draft date and the commissioner
        sets it in League → Commissioner settings → Draft.
      */}
      <div className="space-y-2">
        <p className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
          {tx(t, 'createLeague.g30.draftWhen.label', 'Draft date')}
          <HelpTip label={tx(t, 'createLeague.g30.draftWhen.label', 'Draft date')} testId="g30-help-draft-date">{help(t, 'draftDate')}</HelpTip>
        </p>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label={tx(t, 'createLeague.g30.draftWhen.label', 'Draft date')}>
          {([
            { later: false, testId: 'g30-draft-schedule-now', label: tx(t, 'createLeague.g30.draftWhen.now', 'Pick a date') },
            { later: true, testId: 'g30-draft-schedule-later', label: tx(t, 'createLeague.g30.draftWhen.later', 'Schedule later') },
          ] as const).map((option) => {
            const selected = (state.draftScheduleLater === true) === option.later
            return (
              <button
                key={option.testId}
                type="button"
                onClick={() => onChange({ draftScheduleLater: option.later })}
                aria-pressed={selected}
                className={cx(
                  'flex min-h-12 touch-manipulation items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left text-sm font-bold transition',
                  selected
                    ? 'border-violet-500 bg-violet-600/12 text-violet-700 dark:text-violet-200'
                    : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] text-[color:var(--text-secondary)] [@media(hover:hover)]:hover:border-violet-400',
                )}
                data-testid={option.testId}
              >
                {option.label}
                {selected ? <Check aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={3} /> : null}
              </button>
            )
          })}
        </div>
        {state.draftScheduleLater === true ? (
          <p className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-3 text-sm leading-6 text-[color:var(--text-secondary)]" data-testid="g30-draft-schedule-later-note">
            {tx(t, 'createLeague.g30.draftWhen.laterNote', 'Invite managers now and set the draft date once everyone agrees. You will find it in your league under Commissioner settings → Draft.')}
          </p>
        ) : null}
      </div>

      {/* Date and time share a row on a phone; the native pickers need about half the width each. */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
        {state.draftScheduleLater === true ? null : (
        <>
        <label className="min-w-0 space-y-2">
          <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
            {t('createLeague.g30.draftDate.label')}
          </span>
          <input
            type="date"
            value={state.draftDate}
            onChange={(event) => onChange({ draftDate: event.target.value })}
            className={fieldClass(Boolean(fieldErrors?.draftDate))}
            aria-invalid={Boolean(fieldErrors?.draftDate) || undefined}
            data-testid="g30-draft-date"
          />
          <FieldError message={fieldErrors?.draftDate} />
        </label>
        <label className="min-w-0 space-y-2">
          <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
            {t('createLeague.g30.draftTime.label')}
          </span>
          <input
            type="time"
            value={state.draftTime}
            onChange={(event) => onChange({ draftTime: event.target.value })}
            className={fieldClass(Boolean(fieldErrors?.draftTime))}
            aria-invalid={Boolean(fieldErrors?.draftTime) || undefined}
            data-testid="g30-draft-time"
          />
          <FieldError message={fieldErrors?.draftTime} />
        </label>
        </>
        )}
        <label className="col-span-2 min-w-0 space-y-2 md:col-span-1">
          <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
            {t('createLeague.g30.timezone.label')}
            <HelpTip label={t('createLeague.g30.timezone.label')} testId="g30-help-timezone">{help(t, 'timezone')}</HelpTip>
          </span>
          <select
            value={state.timezone}
            onChange={(event) => onChange({ timezone: event.target.value })}
            className={fieldClass(Boolean(fieldErrors?.timezone))}
            data-testid="g30-timezone"
          >
            {timezoneOptions(state.timezone).map((timezone) => (
              <option key={timezone} value={timezone}>
                {timezoneLabel(timezone)}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors?.timezone} />
        </label>
      </div>

      {dynasty ? (
        <div className="space-y-2" data-testid="g30-dynasty-draft-options">
          <CreateOptionsDisclosure
            label={getDynastySportPresets(state.sport).length ? copy.scoringAndRoster : t('createLeague.g30.scoring.label')}
            summary={scoringSummary}
            group="dynasty-draft-options"
            hasError={Boolean(fieldErrors?.scoringPreset || fieldErrors?.tePremium)}
            testId="g30-dynasty-scoring-options"
          >
            {scoringOptions}
          </CreateOptionsDisclosure>
          <CreateOptionsDisclosure
            label={copy.startupOptions}
            summary={state.dynasty?.devyRoundsEnabled ? copy.devyStartup : state.dynasty?.splitStartupDraft ? copy.splitStartup : copy.combinedStartup}
            group="dynasty-draft-options"
            testId="g30-dynasty-startup-options"
          >
            {reversalPicker}
            {state.dynasty && state.dynasty.devyRoundsEnabled !== true ? (
              <SplitStartupDraftPanel state={state} onChange={onChange} />
            ) : null}

            {state.dynasty && state.dynasty.devyRoundsEnabled !== true && state.dynasty.splitStartupDraft !== true ? (
              <StartupTaxiRoundsPanel state={state} onChange={onChange} />
            ) : null}

            {state.sport === 'NFL' && state.draftType !== 'auction' && state.dynasty?.splitStartupDraft !== true ? (
              <div
                className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4"
                data-testid="g30-devy-rounds-panel"
              >
                <label className="flex min-h-12 cursor-pointer touch-manipulation items-center gap-3 text-sm font-bold">
                  <CheckBox
                    checked={state.dynasty.devyRoundsEnabled === true}
                    onChange={(checked) => onChange({ dynasty: { ...state.dynasty, devyRoundsEnabled: checked } })}
                    testId="g30-devy-rounds-toggle"
                  />
                  <span>
                    {t('createLeague.g30.devyRounds.enable')}
                    <HelpTip label={t('createLeague.g30.devyRounds.enable')} testId="g30-help-devy">{help(t, 'devy')}</HelpTip>
                  </span>
                </label>
                <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]">
                  {t('createLeague.g30.devyRounds.body')}
                </p>
                {state.dynasty.devyRoundsEnabled === true ? (
                  <label className="mt-3 block max-w-[160px] space-y-2">
                    <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">
                      {t('createLeague.g30.devyRounds.count')}
                    </span>
                    <select
                      value={state.dynasty.devyRoundCount ?? 2}
                      onChange={(event) =>
                        onChange({ dynasty: { ...state.dynasty, devyRoundCount: Number(event.target.value) } })
                      }
                      className={fieldClass()}
                      data-testid="g30-devy-rounds-count"
                    >
                      {[1, 2, 3, 4].map((count) => (
                        <option key={count} value={count}>
                          {count}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}
          </CreateOptionsDisclosure>
        </div>
      ) : null}
    </section>
  )
}

export function ReviewCreateStep({
  state,
  completionIssues,
  submitError,
  onFixIssue,
  onScheduleLater,
  onEditStep,
  onChange,
  hasCommissioner,
  entitlementsLoading,
}: {
  state: CreateLeagueV2State
  completionIssues: WizardProps['completionIssues']
  submitError: string | null
  /** Jumps to the step that owns an issue. Without it the issues are listed as plain text. */
  onFixIssue?: (code: string) => void
  /** Resolves a missing draft date by choosing "Schedule later". */
  onScheduleLater?: () => void
  /** Opens the step that owns a setting, from its tile. Without it the tiles are read-only. */
  onEditStep?: (step: WizardStep) => void
  /** With these three the AF Commissioner panel renders here (it used to be its own step). */
  onChange?: WizardProps['onChange']
  hasCommissioner?: boolean
  entitlementsLoading?: boolean
}) {
  const { t } = useLanguage()
  const edit = (step: WizardStep) => (onEditStep ? () => onEditStep(step) : undefined)
  // The sports with a lineup choice say here how they are scored and how lineups work; both are set on the draft step.
  const lineups = lineupChoiceForWizard(state)
  const dailySportScoring = lineups
    ? getScoringPresetOptionsForSelection({ leagueType: getEffectiveLeagueType(state) ?? 'redraft', sport: state.sport, idpSelected: false })
        .find((preset) => preset.id === state.scoringPresetId)
    : undefined

  return (
    <section className="space-y-5" data-testid="g30-review-step">
      <StepHeader title={t('createLeague.g30.review.title')} body={t('createLeague.g30.review.body')} />
      <div className="rounded-2xl border border-violet-500/25 bg-violet-600/8 p-4">
        <h2 className="break-words text-lg font-black">{state.name || t('createLeague.g30.preview.unnamed')}</h2>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3" data-testid="g30-review-settings">
          <SummaryTile label={t('createLeague.summary.sport')} value={state.sport} onEdit={edit('sport')} testId="g30-review-edit-sport" />
          <SummaryTile label={t('createLeague.summary.concept')} value={conceptLabel(t, state)} onEdit={edit('basics')} testId="g30-review-edit-format" />
          <SummaryTile label={t('createLeague.summary.teams')} value={String(state.teamCount)} onEdit={edit('basics')} testId="g30-review-edit-teams" />
          {getEffectiveLeagueType(state) === 'survivor' ? (
            <SummaryTile label="Commissioner" value={state.survivorCommissionerParticipationMode === 'participating_player' ? 'Playing manager' : 'Host only'} onEdit={edit('basics')} testId="g30-review-edit-survivor-role" />
          ) : null}
          {getEffectiveLeagueType(state) === 'survivor' ? (
            <SummaryTile label="Starting tribes" value={String(state.survivorTribeCount)} onEdit={edit('basics')} testId="g30-review-edit-survivor-tribes" />
          ) : null}
          {getEffectiveLeagueType(state) === 'survivor_guillotine' ? <SurvivorGuillyReviewTiles state={state} onEdit={edit('basics')} /> : null}
          <KingOfTheHillReviewTiles state={state} onEdit={edit('basics')} />
          <FaabBudgetReviewTile state={state} onEdit={edit('basics')} />
          <PositionLimitsReviewTile state={state} onEdit={edit('basics')} />
          <SummaryTile label={t('createLeague.summary.draft')} value={draftWhenLabel(t, state)} onEdit={edit('draft')} testId="g30-review-edit-draft" />
          {dailySportScoring ? <SummaryTile label={t('createLeague.summary.scoring')} value={scoringPresetLabel(t, dailySportScoring)} onEdit={edit('draft')} testId="g30-review-edit-scoring" /> : null}
          {lineups ? <SummaryTile label={t('lineupMode.title')} value={lineupModeLabel(t, lineups.mode)} onEdit={edit('draft')} testId="g30-review-edit-lineups" /> : null}
          <DynastyReviewTiles state={state} />
        </div>
      </div>

      <CollegeCompetitionReview state={state} onEdit={edit('draft')} />
      <SurvivorSeasonPreview state={state} />
      {getEffectiveLeagueType(state) === 'best_ball' && !state.idpSelected ? <BestBallRulesSummary state={state} /> : null}
      {completionIssues.length > 0 ? (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4" data-testid="g30-review-issues">
          <p className="text-sm font-black text-amber-700 dark:text-amber-200">{t('createLeague.g30.review.needsAttention')}</p>
          <ul className="mt-2 space-y-2 text-sm text-[color:var(--text-secondary)]">
            {completionIssues.map((issue) => (
              <li key={`${issue.code}-${issue.message}`} className="flex items-start justify-between gap-3">
                <span className="min-w-0 leading-6">{issue.message}</span>
                <span className="flex shrink-0 flex-wrap justify-end gap-2">
                {onScheduleLater && (issue.code === 'draft_date_required' || issue.code === 'draft_time_required') ? (
                  <button
                    type="button"
                    onClick={onScheduleLater}
                    className="inline-flex min-h-9 shrink-0 touch-manipulation items-center rounded-lg border border-amber-500/40 px-3 text-xs font-black text-amber-800 transition hover:bg-amber-500/15 dark:text-amber-100"
                    data-testid={`g30-review-later-${issue.code}`}
                  >
                    {tx(t, 'createLeague.g30.draftWhen.later', 'Schedule later')}
                  </button>
                ) : null}
                {onFixIssue ? (
                  <button
                    type="button"
                    onClick={() => onFixIssue(issue.code)}
                    className="inline-flex min-h-9 shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-amber-500/40 px-3 text-xs font-black text-amber-800 transition hover:bg-amber-500/15 dark:text-amber-100"
                    data-testid={`g30-review-fix-${issue.code}`}
                  >
                    {tx(t, 'createLeague.g30.review.fix', 'Fix')}
                    <ChevronRight aria-hidden="true" className="-mr-1 h-3.5 w-3.5" />
                  </button>
                ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {onChange ? (
        <div className="border-t border-[color:var(--border-subtle)] pt-5">
          <LockedAdvancedSetupPanel
            state={state}
            onChange={onChange}
            hasCommissioner={hasCommissioner === true}
            entitlementsLoading={entitlementsLoading === true}
          />
        </div>
      ) : null}

      {submitError ? (
        <div role="alert" className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-200">
          {submitError}
        </div>
      ) : null}
    </section>
  )
}

export function LeaguePreviewCard({
  state,
  language,
  enabledPremiumCount,
}: {
  state: CreateLeagueV2State
  language: string
  enabledPremiumCount: number
}) {
  const { t } = useLanguage()
  // Collapsed below `lg`, where the card sits under the step rather than beside it: the one-line
  // summary is what a phone has room for, and every row is still in the DOM for the open state.
  const [expanded, setExpanded] = useState(false)
  const leagueType = getEffectiveLeagueType(state) ?? 'redraft'
  const scoring = getScoringPresetOptionsForSelection({
    leagueType,
    sport: state.sport,
    idpSelected: state.idpSelected,
    kothSelected: isKingOfTheHillSelected(state),
  }).find((option) => option.id === state.scoringPresetId)
  const lineups = lineupChoiceForWizard(state)

  return (
    <section
      className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] p-4 shadow-xl shadow-black/5 sm:p-5"
      data-testid="g30-league-preview"
    >
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        aria-controls="g30-league-preview-rows"
        className="flex w-full touch-manipulation items-start justify-between gap-3 text-left lg:pointer-events-none lg:cursor-default"
      >
        <span className="min-w-0">
          <span className="block text-[11px] font-bold uppercase tracking-[0.18em] text-violet-600 dark:text-violet-300 sm:text-xs">
            {t('createLeague.g30.preview.eyebrow')}
          </span>
          <span className="mt-1.5 block break-words text-xl font-black tracking-tight sm:text-2xl">{state.name || t('createLeague.g30.preview.unnamed')}</span>
          <span className="mt-1 block text-xs font-semibold text-[color:var(--text-secondary)] lg:hidden">
            {state.sport} · {conceptLabel(t, state)} · {state.teamCount} {t('createLeague.summary.teams')}
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={cx('mt-1 h-5 w-5 shrink-0 text-[color:var(--text-tertiary)] transition motion-reduce:transition-none lg:hidden', expanded && 'rotate-180')} />
      </button>
      <div id="g30-league-preview-rows" className={cx(expanded ? 'block' : 'hidden', 'lg:block')}>
        <p className="mt-2 text-sm leading-6 text-[color:var(--text-secondary)]">
          {t('createLeague.g30.preview.body')}
        </p>
        <div className="mt-4 space-y-3 text-sm sm:mt-5">
          <PreviewRow label={t('createLeague.summary.sport')} value={state.sport} />
          <PreviewRow label={t('createLeague.summary.concept')} value={conceptLabel(t, state)} />
          <PreviewRow label={t('createLeague.summary.teams')} value={String(state.teamCount)} />
          <PreviewRow label={t('createLeague.g30.privacy.label')} value={t(`createLeague.g30.privacy.${state.privacy}`)} />
          <PreviewRow label={t('createLeague.summary.draft')} value={draftWhenLabel(t, state)} />
          <PreviewRow label={t('createLeague.g30.timezone.label')} value={timezoneLabel(state.timezone)} />
          <PreviewRow label={t('createLeague.summary.scoring')} value={scoring ? scoringPresetLabel(t, scoring) : t('createLeague.g30.empty')} />
          {lineups ? <PreviewRow label={t('lineupMode.title')} value={lineupModeLabel(t, lineups.mode)} /> : null}
          <PreviewRow label={t('createLeague.g30.preview.language')} value={language.toUpperCase()} />
          <PreviewRow label={t('createLeague.g30.preview.advanced')} value={enabledPremiumCount > 0 ? String(enabledPremiumCount) : t('createLeague.g30.preview.advancedNone')} />
        </div>
      </div>
    </section>
  )
}

export function ImportLeagueModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage()
  const closeRef = useRef<HTMLButtonElement | null>(null)

  // A modal that cannot be dismissed with Escape, and that lets the page scroll underneath it on
  // iOS, reads as broken on every platform. Focus starts on Close so a keyboard or switch user
  // lands inside the dialog.
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-sm sm:items-center sm:justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('createLeague.g30.import.title')}
      data-testid="g30-import-modal"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {/* A bottom sheet on a phone — reachable with one thumb, clear of the home indicator. */}
      <div className="max-h-[88dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-t-3xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 shadow-2xl sm:rounded-2xl sm:p-5">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[color:var(--border-subtle)] sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-violet-600 dark:text-violet-300 sm:text-xs">
              {t('createLeague.g30.import.eyebrow')}
            </p>
            <h2 className="mt-1 text-xl font-black sm:text-2xl">{t('createLeague.g30.import.title')}</h2>
            <p className="mt-2 text-sm leading-6 text-[color:var(--text-secondary)]">
              {t('createLeague.g30.import.body')}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 touch-manipulation place-items-center rounded-full border border-[color:var(--border-subtle)] transition hover:border-violet-400"
            aria-label={t('createLeague.g30.import.close')}
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {IMPORT_LEAGUE_PROVIDERS.map((provider) => (
            <ImportProviderCard key={provider.id} provider={provider} />
          ))}
        </div>
      </div>
    </div>
  )
}

function ImportProviderCard({ provider }: { provider: ImportProviderOption }) {
  const { t } = useLanguage()
  const available = provider.state === 'available'
  return (
    <div
      className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4"
      data-testid={`g30-import-provider-${provider.id}`}
      /* A card whose only action is a disabled "Coming soon" is a placeholder — not in the iOS app (2.1). */
      data-hide-in-ios-app={available && provider.route ? undefined : ''}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-black">{provider.label}</h3>
          <p className="mt-1 text-xs font-bold uppercase tracking-wide text-[color:var(--text-tertiary)]">
            {t(`createLeague.g30.import.state.${provider.state}`)}
          </p>
        </div>
        <span className={cx('rounded-full px-2 py-1 text-[11px] font-black', available ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-200' : 'bg-amber-500/15 text-amber-700 dark:text-amber-200')}>
          {available ? t('createLeague.g30.import.ready') : t('createLeague.g30.import.beta')}
        </span>
      </div>
      <p className="mt-3 text-sm leading-6 text-[color:var(--text-secondary)]">
        {available ? t('createLeague.g30.import.safeRoute') : t('createLeague.g30.import.noBrokenAction')}
      </p>
      {available && provider.route ? (
        <a
          href={provider.route}
          className="mt-4 inline-flex min-h-11 w-full touch-manipulation items-center justify-center rounded-xl bg-violet-600 px-4 text-sm font-black text-[#ffffff] transition hover:bg-violet-500"
        >
          {t('createLeague.g30.import.start')}
        </a>
      ) : (
        <button
          type="button"
          disabled
          className="mt-4 min-h-11 w-full cursor-not-allowed rounded-xl bg-[color:var(--surface-card-soft)] px-4 text-sm font-black text-[color:var(--text-tertiary)]"
        >
          {t('createLeague.g30.import.comingSoon')}
        </button>
      )}
    </div>
  )
}

export function AFCommissionerUpsellCard() {
  const { t } = useLanguage()
  return (
    <div className="rounded-2xl border border-violet-500/30 bg-violet-600/10 p-4" data-testid="g30-commissioner-upsell" data-ios-purchase>
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-violet-600 dark:text-violet-300">
        {t('createLeague.g30.upsell.eyebrow')}
      </p>
      <h3 className="mt-2 text-lg font-black">{t('createLeague.g30.upsell.title')}</h3>
      <p className="mt-2 text-sm leading-6 text-[color:var(--text-secondary)]">{t('createLeague.g30.upsell.body')}</p>
      <CoreDepthLockCta
        href={upgradePathForPlan('af_commissioner')}
        source="lock_league_creation_advanced"
        requiredPlan="AF Commissioner"
        className="mt-4 inline-flex min-h-11 touch-manipulation items-center rounded-xl bg-violet-600 px-4 text-sm font-black text-[#ffffff]"
      >
        {t('createLeague.g30.upsell.cta')}
      </CoreDepthLockCta>
    </div>
  )
}

export function LockedAdvancedSetupPanel({
  state,
  onChange,
  hasCommissioner,
  entitlementsLoading,
}: Pick<WizardProps, 'state' | 'onChange'> & {
  hasCommissioner: boolean
  entitlementsLoading: boolean
}) {
  const { t } = useLanguage()

  return (
    <section className="space-y-4" data-testid="g30-advanced-panel">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-lg font-black">
            {t('createLeague.g30.advanced.title')}
            <HelpTip label={t('createLeague.g30.advanced.title')} testId="g30-help-advanced">{help(t, 'advanced')}</HelpTip>
          </h3>
          <p className="mt-1 text-sm leading-6 text-[color:var(--text-secondary)]">
            {hasCommissioner ? t('createLeague.g30.advanced.unlockedBody') : t('createLeague.g30.advanced.lockedBody')}
          </p>
        </div>
        <span className="self-start rounded-full border border-[color:var(--border-subtle)] px-3 py-1 text-xs font-black text-[color:var(--text-secondary)] sm:self-auto">
          {entitlementsLoading
            ? t('createLeague.g30.advanced.checking')
            : hasCommissioner
              ? t('createLeague.g30.advanced.unlocked')
              : t('createLeague.g30.advanced.locked')}
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {PREMIUM_ADVANCED_CREATE_KEYS.map((key) => {
          const checked = state.advancedSetup[key] === true
          return (
            <label
              key={key}
              className={cx(
                'flex min-h-12 touch-manipulation items-center gap-3 rounded-xl border px-3 text-sm font-bold transition',
                hasCommissioner ? 'cursor-pointer' : 'cursor-not-allowed text-[color:var(--text-tertiary)]',
                checked
                  ? 'border-violet-500 bg-violet-600/10'
                  : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
              )}
              data-testid={`g30-advanced-${key}`}
            >
              <CheckBox
                checked={checked}
                disabled={!hasCommissioner}
                onChange={(next) =>
                  onChange({
                    advancedSetup: {
                      ...state.advancedSetup,
                      [key]: next,
                    },
                  })
                }
              />
              <span>{getPremiumLabel(t, key)}</span>
            </label>
          )
        })}
      </div>

      {!hasCommissioner ? <AFCommissionerUpsellCard /> : null}
    </section>
  )
}

/** A plain-English validation message directly under the field it is about. */
function FieldError({ message }: { message?: string | null }) {
  if (!message) return null
  return (
    <span role="alert" data-field-error="" className="block text-xs font-semibold leading-5 text-rose-600 dark:text-rose-300">
      {message}
    </span>
  )
}

const FAAB_BUDGET_COPY = {
  en: {
    label: 'FAAB budget',
    help: 'FAAB is the money each team spends all season bidding on free agents. The highest bid wins the player.',
    hint: (min: string, max: string) => `What every team gets to bid with. Any whole number from ${min} to ${max}. You can change it later in League Settings.`,
    error: (min: string, max: string) => `Enter a whole number from ${min} to ${max}.`,
    perTeam: (amount: string) => `${amount} per team`,
  },
  es: {
    label: 'Presupuesto FAAB',
    help: 'FAAB es el dinero que cada equipo gasta durante la temporada para pujar por agentes libres. La puja más alta se queda con el jugador.',
    hint: (min: string, max: string) => `Lo que cada equipo tiene para pujar. Cualquier número entero de ${min} a ${max}. Puedes cambiarlo después en la configuración de la liga.`,
    error: (min: string, max: string) => `Escribe un número entero de ${min} a ${max}.`,
    perTeam: (amount: string) => `${amount} por equipo`,
  },
} as const

/**
 * The budget every team bids with, typed (owner, 2026-12-24: any number up to $1,000,000, in every league that uses
 * FAAB). Shown only when the league will start on FAAB (`createFaabBudget`), with the format's own default in it.
 */
export function FaabBudgetSetup({ state, onChange, fieldErrors }: Pick<WizardProps, 'state' | 'onChange' | 'fieldErrors'>) {
  const { language } = useLanguage()
  const copy = FAAB_BUDGET_COPY[language === 'es' ? 'es' : 'en']
  const [emptied, setEmptied] = useState(false)
  const reading = createFaabBudget(state)
  if (!reading) return null
  const typed = state.faabBudgetText ?? ''
  // Emptying the box shows it empty while someone retypes; leaving it empty goes back to the default.
  const text = typed.trim() || emptied ? typed : formatFaab(defaultCreateFaabBudget(state)).slice(1)
  const min = formatFaab(MIN_CREATE_FAAB_BUDGET)
  const max = formatFaab(MAX_FAAB_BUDGET)
  const message = reading.ok ? fieldErrors?.faabBudget : copy.error(min, max)
  return (
    <div className="space-y-2" data-testid="g30-faab-budget">
      <div className="flex items-center gap-2">
        <label htmlFor="g30-faab-budget-input" className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{copy.label}</label>
        <HelpTip label={copy.label} testId="g30-faab-budget-help">{copy.help}</HelpTip>
      </div>
      <div className="relative sm:max-w-xs">
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base font-semibold text-[color:var(--text-secondary)]">$</span>
        <input
          id="g30-faab-budget-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={20}
          value={text}
          aria-invalid={Boolean(message)}
          aria-describedby="g30-faab-budget-hint"
          className={cx(fieldClass(Boolean(message)), 'pl-7')}
          data-testid="g30-faab-budget-input"
          onChange={(event) => {
            setEmptied(event.target.value.trim() === '')
            onChange({ faabBudgetText: event.target.value })
          }}
          onBlur={() => {
            setEmptied(false)
            if (typed.trim() && reading.ok) onChange({ faabBudgetText: formatFaab(reading.value).slice(1) })
          }}
        />
      </div>
      <FieldError message={message} />
      <span id="g30-faab-budget-hint" className="block text-xs leading-5 text-[color:var(--text-secondary)]">{copy.hint(min, max)}</span>
    </div>
  )
}

/** The budget on Review. A dynasty league shows it in its own waivers tile. */
function FaabBudgetReviewTile({ state, onEdit }: { state: CreateLeagueV2State; onEdit?: () => void }) {
  const { language } = useLanguage()
  const reading = createFaabBudget(state)
  if (!reading?.ok || getEffectiveLeagueType(state) === 'dynasty') return null
  const copy = FAAB_BUDGET_COPY[language === 'es' ? 'es' : 'en']
  return <SummaryTile label={copy.label} value={copy.perTeam(formatFaab(reading.value))} onEdit={onEdit} testId="g30-review-faab-budget" />
}

/**
 * The most players a team may hold at a position (lib/league/positionLimits.ts), for any format. Optional and folded
 * away: one menu per position the new league's lineup uses, "No limit" until one is picked.
 */
export function PositionLimitsSetup({ state, onChange, fieldErrors }: Pick<WizardProps, 'state' | 'onChange' | 'fieldErrors'>) {
  const { language } = useLanguage()
  const reading = createPositionLimits(state)
  if (!reading?.choices.length) return null
  const m = messagesFor(positionLimitsMessages, language)
  const message = fieldErrors?.positionLimits
  const set = (position: string, value: string) => {
    const { [position]: _old, ...rest } = reading.limits
    onChange({ positionLimits: value === '' ? rest : { ...rest, [position]: Number(value) } })
  }
  return (
    <CreateOptionsDisclosure
      label={m.title}
      summary={positionLimitsSummary(language, reading.limits)}
      hasError={Boolean(message)}
      testId="g30-position-limits"
    >
      <p className="text-xs leading-5 text-[color:var(--text-secondary)]">{m.intro} {m.appliesTo(reading.drafts)} {m.changeLater}</p>
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {reading.choices.map((choice) => {
          const { position, starters } = choice
          const id = `g30-position-limit-${position}`
          const name = m.name(state.sport, position)
          const limit = reading.limits[position]
          return (
            <div key={position} className="flex items-center justify-between gap-3">
              <label htmlFor={id} className="flex min-w-0 items-center gap-2">
                <span className="w-8 shrink-0 text-xs font-black">{position}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold leading-tight">{name}</span>
                  {starters > 0 ? <span className="block text-xs text-[color:var(--text-secondary)]">{m.starts(starters)}</span> : null}
                </span>
              </label>
              <span className="relative w-32 shrink-0">
                <select
                  id={id}
                  aria-label={m.limitFor(name)}
                  value={limit == null ? '' : String(limit)}
                  onChange={(event) => set(position, event.target.value)}
                  className={cx(fieldClass(), 'appearance-none pr-8')}
                  data-testid={id}
                >
                  <option value="">{m.noLimit}</option>
                  {positionLimitOptions(choice, reading.spots, limit).map((n) => <option key={n} value={String(n)}>{n}</option>)}
                </select>
                <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-tertiary)]" />
              </span>
            </div>
          )
        })}
      </div>
      <FieldError message={message ? positionLimitText(language, message) : null} />
    </CreateOptionsDisclosure>
  )
}

/** The limits on Review, shown only when one is set. */
function PositionLimitsReviewTile({ state, onEdit }: { state: CreateLeagueV2State; onEdit?: () => void }) {
  const { language } = useLanguage()
  const limits = createPositionLimits(state)?.limits
  if (!limits || !hasPositionLimits(limits)) return null
  return <SummaryTile label={messagesFor(positionLimitsMessages, language).title} value={positionLimitsSummary(language, limits)} onEdit={onEdit} testId="g30-review-position-limits" />
}

const KOTH_PANEL_COPY = {
  en: {
    title: 'King of the Hill rules',
    body: 'The league runs as the Redraft or Keeper league you pick, with a crown on top. That choice is final. You can change the crown rules later in League Settings.',
    base: 'League type',
    mode: 'How the King keeps the crown',
    bonus: 'King’s weekly bonus (points)',
    bonusError: `Enter a bonus from ${KOTH_CROWN_BONUS_MIN} to ${KOTH_CROWN_BONUS_MAX} points.`,
    drops: 'Players a dethroned King loses',
    dropsNone: 'None',
    playoffDrops: 'A King dethroned in the playoffs also loses players',
    playoffBonus: 'The King’s bonus counts in playoff games',
    season: 'How the season plays',
    reviewMode: 'Crown rule',
    reviewBonus: 'King’s bonus',
    reviewDrops: 'Dethroned King loses',
    reviewPlayoffs: 'Playoffs',
    perWeek: (n: number) => `+${n} a week`,
    players: (n: number) => (n === 0 ? 'No players' : n === 1 ? '1 player' : `${n} players, one per position`),
    bestBall: 'Best ball lineups',
    bestBallBody: 'Nobody sets a lineup. Each week every team is scored on its best possible lineup from its players’ points. The crown, waivers and trades work the same. You can change this until the draft starts.',
    reviewLineups: 'Lineups',
    reviewBestBall: 'Best ball: they set themselves',
    playoffsOn: 'Crown moves, players are lost',
    playoffsOff: 'Crown moves, nobody loses players',
  },
  es: {
    title: 'Reglas de Rey de la colina',
    body: 'La liga funciona como la liga Redraft o Keeper que elijas, con una corona encima. Esa elección es definitiva. Puedes cambiar las reglas de la corona después en la configuración de la liga.',
    base: 'Tipo de liga',
    mode: 'Cómo conserva la corona el Rey',
    bonus: 'Bono semanal del Rey (puntos)',
    bonusError: `Escribe un bono de ${KOTH_CROWN_BONUS_MIN} a ${KOTH_CROWN_BONUS_MAX} puntos.`,
    drops: 'Jugadores que pierde un Rey destronado',
    dropsNone: 'Ninguno',
    playoffDrops: 'Un Rey destronado en los playoffs también pierde jugadores',
    playoffBonus: 'El bono del Rey cuenta en los partidos de playoffs',
    season: 'Cómo se juega la temporada',
    reviewMode: 'Regla de la corona',
    reviewBonus: 'Bono del Rey',
    reviewDrops: 'El Rey destronado pierde',
    reviewPlayoffs: 'Playoffs',
    perWeek: (n: number) => `+${n} por semana`,
    players: (n: number) => (n === 0 ? 'Ningún jugador' : n === 1 ? '1 jugador' : `${n} jugadores, uno por posición`),
    bestBall: 'Alineaciones best ball',
    bestBallBody: 'Nadie arma su alineación. Cada semana cada equipo suma su mejor alineación posible con los puntos de sus jugadores. La corona, los reclamos y los intercambios funcionan igual. Puedes cambiarlo hasta que empiece el draft.',
    reviewLineups: 'Alineaciones',
    reviewBestBall: 'Best ball: se arman solas',
    playoffsOn: 'La corona cambia y se pierden jugadores',
    playoffsOff: 'La corona cambia y nadie pierde jugadores',
  },
} as const

function kothCopy(language: string) {
  return KOTH_PANEL_COPY[language === 'es' ? 'es' : 'en']
}

/**
 * King of the Hill on the Basics step: the rules a commissioner chooses, and under them the whole season
 * in plain words, rewritten as the rules change (`kingOfTheHillRuleLines`, the same lines the league's
 * rules page shows). The league is created with exactly what is on screen here.
 */
export function KingOfTheHillSetup({ state, onChange, fieldErrors }: Pick<WizardProps, 'state' | 'onChange' | 'fieldErrors'>) {
  const { language, t } = useLanguage()
  const copy = kothCopy(language)
  const rules = kingOfTheHillRulesFor(state)
  const [bonusText, setBonusText] = useState(() => String(rules?.crownBonus ?? ''))
  if (!rules) return null
  const set = (patch: Partial<KothWizardRules>) => onChange({ kingOfTheHill: { ...defaultKothWizardRules(state.sport), ...state.kingOfTheHill, ...patch } })
  const bonusValue = bonusText.trim() === '' ? NaN : Number(bonusText)
  const bonusInvalid = !isKothCrownBonus(bonusValue)
  const error = (field: string) => fieldErrors?.[`conceptSetup.kingOfTheHill.${field}`]
  return (
    <section className="space-y-4 rounded-2xl border border-amber-400/35 bg-amber-500/8 p-4" aria-label={copy.title} data-testid="g30-koth-setup">
      <div>
        <p className="text-sm font-black">{copy.title}</p>
        <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]">{copy.body}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-2">
          <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{copy.base}</span>
          <select
            value={rules.baseFormat}
            className={fieldClass(Boolean(error('baseFormat')))}
            data-testid="g30-koth-base"
            onChange={(event) => {
              const base = KOTH_BASE_FORMATS.find(({ id }) => id === event.target.value)?.id
              if (base && base !== rules.baseFormat) onChange({ ...nextStateForKingOfTheHill(state, base), leagueTypeTouched: true })
            }}
          >
            {KOTH_BASE_FORMATS.map(({ id }) => <option key={id} value={id}>{kothBaseText(id, t).label}</option>)}
          </select>
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">{kothBaseText(rules.baseFormat, t).hint}</span>
          <FieldError message={error('baseFormat')} />
        </label>
        <label className="space-y-2">
          <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{copy.bonus}</span>
          <input
            type="number"
            inputMode="decimal"
            min={KOTH_CROWN_BONUS_MIN}
            max={KOTH_CROWN_BONUS_MAX}
            step="0.5"
            value={bonusText}
            aria-invalid={bonusInvalid}
            className={fieldClass(bonusInvalid || Boolean(error('crownBonus')))}
            data-testid="g30-koth-bonus"
            onChange={(event) => {
              setBonusText(event.target.value)
              const next = event.target.value.trim() === '' ? NaN : Number(event.target.value)
              if (isKothCrownBonus(next)) set({ crownBonus: next })
            }}
            onBlur={() => { if (bonusInvalid) setBonusText(String(rules.crownBonus)) }}
          />
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]" data-testid="g30-koth-bonus-hint">{kothBonusHint(state.sport, language)}</span>
          <FieldError message={bonusInvalid ? copy.bonusError : error('crownBonus')} />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{copy.mode}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {KOTH_CROWN_MODES.map((mode) => {
            const selected = rules.crownMode === mode.id
            const text = kothCrownModeText(mode.id, t)
            return (
              <button key={mode.id} type="button" aria-pressed={selected}
                onClick={() => set({ crownMode: mode.id })}
                className={cx('flex min-h-12 items-start gap-3 rounded-xl border p-3 text-left transition',
                  selected ? 'border-violet-500 bg-violet-600/12' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]')}
                data-testid={`g30-koth-mode-${mode.id}`}>
                <SelectionCheck selected={selected} className="mt-0.5" testId={`g30-koth-mode-${mode.id}-check`} />
                <span className="min-w-0">
                  <span className="block text-sm font-bold">{text.label}</span>
                  <span className="block text-xs text-[color:var(--text-secondary)]">{text.hint}</span>
                </span>
              </button>
            )
          })}
        </div>
        <FieldError message={error('crownMode')} />
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-2">
          <span className="text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]">{copy.drops}</span>
          <select
            value={rules.dropCount}
            className={fieldClass(Boolean(error('dropCount')))}
            data-testid="g30-koth-drops"
            onChange={(event) => set({ dropCount: Number(event.target.value) })}
          >
            {Array.from({ length: KOTH_DROP_COUNT_MAX - KOTH_DROP_COUNT_MIN + 1 }, (_, i) => KOTH_DROP_COUNT_MIN + i).map((count) => (
              <option key={count} value={count}>{count === 0 ? copy.dropsNone : count}</option>
            ))}
          </select>
          <FieldError message={error('dropCount')} />
        </label>
        <div className="space-y-1">
          <label className="flex min-h-11 cursor-pointer touch-manipulation items-center gap-3 text-sm font-semibold">
            <input type="checkbox" checked={rules.playoffDrops} disabled={rules.dropCount === 0}
              onChange={(event) => set({ playoffDrops: event.target.checked })} data-testid="g30-koth-playoff-drops" />
            <span>{copy.playoffDrops}</span>
          </label>
          <label className="flex min-h-11 cursor-pointer touch-manipulation items-center gap-3 text-sm font-semibold">
            <input type="checkbox" checked={rules.playoffBonus} disabled={rules.crownBonus === 0}
              onChange={(event) => set({ playoffBonus: event.target.checked })} data-testid="g30-koth-playoff-bonus" />
            <span>{copy.playoffBonus}</span>
          </label>
        </div>
      </div>
      {/* Lineups set themselves (lib/king-of-the-hill/bestBall.ts). Still King of the Hill: crown, waivers, trades. */}
      <label
        className={cx(
          'flex min-h-12 cursor-pointer touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition',
          rules.bestBall ? 'border-violet-500 bg-violet-600/12' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]',
        )}
        data-testid="g30-koth-best-ball"
      >
        <CheckBox className="mt-0.5" checked={rules.bestBall} onChange={(checked) => set({ bestBall: checked })} />
        <span className="min-w-0">
          <span className="block font-bold">{copy.bestBall}</span>
          <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">{copy.bestBallBody}</span>
          <FieldError message={error('bestBall')} />
        </span>
      </label>
      <div className="rounded-xl border border-violet-500/25 bg-violet-600/8 p-4" data-testid="g30-koth-season">
        <p className="text-sm font-black">{copy.season}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6 text-[color:var(--text-secondary)]">
          {kingOfTheHillRuleLines(rules, t).map((line) => <li key={line}>{line}</li>)}
        </ol>
      </div>
    </section>
  )
}

/** The crown rules on Review, beside the format they belong to. */
function KingOfTheHillReviewTiles({ state, onEdit }: { state: CreateLeagueV2State; onEdit?: () => void }) {
  const { language, t } = useLanguage()
  const rules = kingOfTheHillRulesFor(state)
  if (!rules) return null
  const copy = kothCopy(language)
  return (
    <>
      <SummaryTile label={copy.reviewMode} value={kothCrownModeText(rules.crownMode, t).label} onEdit={onEdit} testId="g30-review-koth-mode" />
      <SummaryTile label={copy.reviewBonus} value={copy.perWeek(rules.crownBonus)} onEdit={onEdit} testId="g30-review-koth-bonus" />
      <SummaryTile label={copy.reviewDrops} value={copy.players(rules.dropCount)} onEdit={onEdit} testId="g30-review-koth-drops" />
      <SummaryTile label={copy.reviewPlayoffs} value={rules.playoffDrops && rules.dropCount > 0 ? copy.playoffsOn : copy.playoffsOff} onEdit={onEdit} testId="g30-review-koth-playoffs" />
      {rules.bestBall ? <SummaryTile label={copy.reviewLineups} value={copy.reviewBestBall} onEdit={onEdit} testId="g30-review-koth-best-ball" /> : null}
    </>
  )
}

/** "How this format works" — under the format tiles, so the choice is an informed one. */
export function FormatExplainerCard({ leagueType }: { leagueType: string | null }) {
  const explainer = getFormatExplainer(leagueType)
  if (!explainer) return null
  return (
    <section
      className="rounded-xl border border-violet-500/25 bg-violet-600/8 p-4"
      aria-label="How this format works"
      data-testid="g30-format-explainer"
    >
      <p className="text-sm font-black">{explainer.summary}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-[color:var(--text-secondary)]">
        {explainer.howItWorks.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  )
}

function StepHeader({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h2 className="text-lg font-black tracking-tight sm:text-xl">{title}</h2>
      <p className="mt-1 text-sm leading-6 text-[color:var(--text-secondary)]">{body}</p>
    </div>
  )
}

/**
 * Dynasty only: the roster (with its taxi spots) and the waivers the league will be created with, so
 * the defaults the wizard sends without a control are visible before "Create League". Computed by the
 * same resolver the creation transaction uses, so the tile cannot disagree with the league it builds.
 */
function DynastyReviewTiles({ state }: { state: CreateLeagueV2State }) {
  const { language } = useLanguage()
  if (getEffectiveLeagueType(state) !== 'dynasty' || !state.dynasty) return null
  const copy = DYNASTY_REVIEW_COPY[dynastyFormatLang(language)]
  const d = state.dynasty
  const roster = resolveDynastyCreationRoster(state.sport as LeagueSport,
    { benchCount: d.benchCount, irCount: d.irCount, taxiSlots: d.taxiSlotCount }, state.scoringPresetId)
  const starters = Object.values(roster.starters).reduce((sum, n) => sum + n, 0)
  const faabBudget = createFaabBudget(state)
  return (
    <>
      <SummaryTile label={copy.roster} value={copy.rosterValue({ starters, bench: roster.benchSlots, ir: roster.irSlots, taxi: roster.taxiSlots })} testId="g30-review-dynasty-roster" />
      <SummaryTile label={copy.waivers} value={faabBudget?.ok ? copy.faab(faabBudget.value) : copy.priority} testId="g30-review-dynasty-waivers" />
    </>
  )
}

function SummaryTile({ label, value, onEdit, testId }: { label: string; value: string; onEdit?: () => void; testId?: string }) {
  const body = (
    <>
      <span className="block text-xs font-bold uppercase tracking-wide text-[color:var(--text-tertiary)]">{label}</span>
      <span className="mt-1 block break-words text-sm font-black">{value}</span>
    </>
  )
  if (!onEdit) {
    return <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-3" data-testid={testId}>{body}</div>
  }
  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label={`${label}: ${value}. Change`}
      className="group relative min-h-16 touch-manipulation rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-3 pr-9 text-left transition [@media(hover:hover)]:hover:border-violet-400"
      data-testid={testId}
    >
      {body}
      <ChevronRight aria-hidden="true" className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-tertiary)] transition group-hover:text-violet-500" />
    </button>
  )
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[color:var(--border-subtle)] pb-2 last:border-b-0 last:pb-0">
      <span className="shrink-0 text-[color:var(--text-tertiary)]">{label}</span>
      <span className="min-w-0 break-words text-right font-black">{value}</span>
    </div>
  )
}
