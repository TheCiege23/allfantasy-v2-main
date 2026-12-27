import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'
import type { Prisma } from '@prisma/client'
import { normalizePickTimerRules } from '@/lib/draft-order/pickTimer'
import {
  readStartupCollegeDraft,
  STARTUP_COLLEGE_DRAFT_LABEL,
  STARTUP_COLLEGE_DRAFT_SETTINGS_KEY,
  STARTUP_PRO_DRAFT_LABEL,
  yearlyCollegeDraftSeason,
  roundListsAfterLengthChange,
  startupDraftChoice,
  switchStartupDraftMode,
  type StartupDraftChoice,
  type StartupDraftMode,
} from '@/lib/draft-defaults/startupCollegeDraft'
import { rookieAuctionStructureChangeError } from '@/lib/live-draft-engine/auction/rookieAuctionSettings'
/**
 * Unified Draft Variant Settings Hub.
 * Single source for all draft variants: live, mock, auction, slow, keeper, devy, C2C.
 * Settings enforcement is deterministic and centralized (League.settings + DraftSession when pre_draft).
 */

import { prisma } from '@/lib/prisma'
import { getDraftConfigForLeague } from './DraftRoomConfigResolver'
import type { DraftRoomConfig } from './DraftRoomConfigResolver'
import { getDraftUISettingsForLeague, updateDraftUISettings } from './DraftUISettingsResolver'
import type { DraftUISettings } from './DraftUISettingsResolver'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { CUSTOM_TIMER_MAX_SECONDS } from '@/lib/draft/draftSettingsPolicy'
import { loadStartupDraftSeats } from '@/lib/draft/computedDraftRounds'
import { sanitizeRoundList } from './draftRoundList'

/** Keeper rules (from session when present). */
export interface KeeperVariantSettings {
  maxKeepers: number
  /**
   * Retired (2026-12-03): the league has ONE keeper deadline, set in the keeper settings
   * (lib/keeper/keeperDeadline.ts `leagueKeeperDeadline`). Never read or written here any more;
   * kept optional so an older client's payload still type-checks.
   */
  deadline?: string | null
  maxKeepersPerPosition?: Record<string, number>
}

/** Devy rules (from session when present). */
export interface DevyVariantSettings {
  enabled: boolean
  /** The college-only rounds. A save that leaves it out stores no list: any player in any round (`draftRoundSide`). */
  devyRounds?: number[]
}

/** C2C rules (from session when present). */
export interface C2CVariantSettings {
  enabled: boolean
  collegeRounds: number[]
}

/** Auction rules (from session when present). */
export interface AuctionVariantSettings {
  budgetPerTeam: number
  minBid: number
  minBidIncrement: number
}

/** Slice 1 — typed draft session flags. 3RR reuses the existing column; soft timer is derived from draftUISettings.timerMode. */
export type OnClockTradeTimerBehavior = 'inherit_remaining' | 'reset_timer'
export interface DraftSessionFlags {
  thirdRoundReversal: boolean
  reversalRound?: number | null
  /** Derived: true when draftUISettings.timerMode === 'soft_pause'. */
  softTimerEnabled: boolean
  onClockTradeTimerBehavior: OnClockTradeTimerBehavior
  inDraftPlayerTradesEnabled: boolean
  customRankingsEnabled: boolean
}

/** Variant-specific settings stored on DraftSession (pre_draft only). */
export interface SessionVariantSettings {
  keeperConfig?: KeeperVariantSettings | null
  devyConfig?: DevyVariantSettings | null
  c2cConfig?: C2CVariantSettings | null
  auctionBudgetPerTeam?: number | null
  auctionMinBid?: number | null
  auctionMinIncrement?: number | null
  /**
   * Devy / C2C startup: two drafts (pro, then college) or one merged draft. Null for any other league,
   * and after the startup draft has begun (lib/draft-defaults/startupCollegeDraft.ts).
   */
  startupDraftMode?: StartupDraftMode | null
}

/** Full draft variant settings: config + UI + session variant (when session exists). */
export interface DraftVariantSettings {
  config: DraftRoomConfig | null
  draftUISettings: DraftUISettings
  leagueSize: number
  /** Present when draft session exists; variant-specific (keeper, devy, c2c, auction). */
  sessionVariant?: SessionVariantSettings | null
  /** True when session exists and status is pre_draft (variant fields editable). */
  sessionPreDraft?: boolean
  /** Slice 1 — typed flags from DraftSession (always present when session exists). */
  sessionFlags?: DraftSessionFlags | null
  /** Current draft session status when present (used by UI to lock 3RR + other pre-draft fields). */
  sessionStatus?: string | null
}

const DEFAULT_AUCTION_BUDGET = 200
const DEFAULT_AUCTION_MIN_BID = 1
const DEFAULT_AUCTION_MIN_INCREMENT = 1

function sanitizeKeeperPositionCaps(input: unknown): Record<string, number> | undefined {
  if (!input || typeof input !== 'object') return undefined
  const result: Record<string, number> = {}
  for (const [position, value] of Object.entries(input as Record<string, unknown>)) {
    const normalizedPosition = String(position || '').trim().toUpperCase()
    if (!normalizedPosition) continue
    const cap = Math.max(0, Math.min(50, Math.round(Number(value) || 0)))
    result[normalizedPosition] = cap
  }
  return Object.keys(result).length > 0 ? result : undefined
}

/**
 * Get full draft variant settings for the hub (config + UI + session variant).
 */
export async function getDraftVariantSettings(leagueId: string): Promise<DraftVariantSettings> {
  const [league, config, draftUISettings, session] = await Promise.all([
    prisma.league.findUnique({
      where: { id: leagueId },
      select: { leagueSize: true, settings: true },
    }),
    getDraftConfigForLeague(leagueId),
    getDraftUISettingsForLeague(leagueId),
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: {
        status: true,
        draftType: true,
        rounds: true,
        keeperConfig: true,
        devyConfig: true,
        c2cConfig: true,
        auctionBudgetPerTeam: true,
        draftModeLabel: true,
        thirdRoundReversal: true,
        reversalRound: true,
        onClockTradeTimerBehavior: true,
        inDraftPlayerTradesEnabled: true,
        customRankingsEnabled: true,
      },
    }),
  ])

  const leagueSize = league?.leagueSize ?? 12
  let sessionVariant: SessionVariantSettings | null = null
  let sessionPreDraft = false
  let sessionFlags: DraftSessionFlags | null = null
  let sessionStatus: string | null = null

  if (session) {
    sessionPreDraft = session.status === 'pre_draft'
    sessionStatus = session.status
    const onClockBehavior =
      session.onClockTradeTimerBehavior === 'reset_timer' ? 'reset_timer' : 'inherit_remaining'
    sessionFlags = {
      thirdRoundReversal: Boolean(session.thirdRoundReversal), reversalRound: session?.reversalRound ?? null,
      softTimerEnabled: draftUISettings.timerMode === 'soft_pause',
      onClockTradeTimerBehavior: onClockBehavior,
      inDraftPlayerTradesEnabled: session.inDraftPlayerTradesEnabled !== false,
      customRankingsEnabled: session.customRankingsEnabled !== false,
    }
    const rawKeeper = session.keeperConfig as { maxKeepers?: number; deadline?: string | null; maxKeepersPerPosition?: Record<string, number> } | null
    const rawDevy = session.devyConfig as { enabled?: boolean; devyRounds?: number[] } | null
    const rawC2c = session.c2cConfig as { enabled?: boolean; collegeRounds?: number[] } | null
    sessionVariant = {
      keeperConfig: {
        maxKeepers: Math.max(0, Math.min(50, Math.round(Number(rawKeeper?.maxKeepers ?? 0) || 0))),
        maxKeepersPerPosition: sanitizeKeeperPositionCaps(rawKeeper?.maxKeepersPerPosition),
      },
      devyConfig: {
        enabled: Boolean(rawDevy?.enabled),
        devyRounds: sanitizeRoundList(rawDevy?.devyRounds, session.rounds),
      },
      c2cConfig: {
        enabled: Boolean(rawC2c?.enabled),
        collegeRounds: sanitizeRoundList(rawC2c?.collegeRounds, session.rounds),
      },
      auctionBudgetPerTeam: session.draftType === 'auction' ? (session.auctionBudgetPerTeam ?? DEFAULT_AUCTION_BUDGET) : null,
      auctionMinBid: session.draftType === 'auction' ? DEFAULT_AUCTION_MIN_BID : null,
      auctionMinIncrement: session.draftType === 'auction' ? DEFAULT_AUCTION_MIN_INCREMENT : null,
      startupDraftMode: startupDraftModeFor(league?.settings, session),
    }
  }

  return {
    config: config ?? null,
    draftUISettings,
    leagueSize,
    sessionVariant: sessionVariant ?? undefined,
    sessionPreDraft,
    sessionFlags,
    sessionStatus,
  }
}

/**
 * Slice 1 — Update typed DraftSession flag columns (3 new + reuses existing 3RR).
 * 3RR change is rejected when status !== 'pre_draft' (the lock window).
 * Caller is responsible for commissioner authz.
 */
export async function updateDraftSessionFlags(
  leagueId: string,
  patch: Partial<DraftSessionFlags>,
): Promise<{ ok: true } | { ok: false; code: 'NO_SESSION' | 'THIRD_ROUND_REVERSAL_LOCKED'; error: string }> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true },
  })
  if (!session) return { ok: false, code: 'NO_SESSION', error: 'No draft session for league' }

  const data: Record<string, unknown> = {}

  if (patch.thirdRoundReversal !== undefined) {
    if (session.status !== 'pre_draft') {
      return {
        ok: false,
        code: 'THIRD_ROUND_REVERSAL_LOCKED',
        error: 'Third Round Reversal can only be changed before the draft starts.',
      }
    }
    data.thirdRoundReversal = Boolean(patch.thirdRoundReversal)
  }

  // Reversal at any round (step 4b): the same pre-draft-only lock as 3RR — picks already made keep their slots.
  if (patch.reversalRound !== undefined) {
    if (session.status !== 'pre_draft') {
      return {
        ok: false,
        code: 'THIRD_ROUND_REVERSAL_LOCKED',
        error: 'The reversal round can only be changed before the draft starts.',
      }
    }
    const n = Number(patch.reversalRound)
    data.reversalRound = patch.reversalRound == null ? null : Number.isInteger(n) && n >= 2 ? n : null
  }

  if (patch.onClockTradeTimerBehavior !== undefined) {
    const behavior =
      patch.onClockTradeTimerBehavior === 'reset_timer' ? 'reset_timer' : 'inherit_remaining'
    data.onClockTradeTimerBehavior = behavior
  }

  if (patch.inDraftPlayerTradesEnabled !== undefined) {
    data.inDraftPlayerTradesEnabled = Boolean(patch.inDraftPlayerTradesEnabled)
  }

  if (patch.customRankingsEnabled !== undefined) {
    data.customRankingsEnabled = Boolean(patch.customRankingsEnabled)
  }

  if (Object.keys(data).length === 0) return { ok: true }

  data.version = { increment: 1 }
  data.updatedAt = new Date()

  await prisma.draftSession.update({
    where: { id: session.id },
    data: data as any,
  })
  return { ok: true }
}

/**
 * Update draft config (League.settings draft_* keys). Deterministic; commissioner-only elsewhere.
 */
export async function updateDraftConfigForLeague(
  leagueId: string,
  patch: Partial<Pick<DraftRoomConfig, 'draft_type' | 'rounds' | 'timer_seconds' | 'slow_timer_seconds' | 'pick_order_rules' | 'snake_or_linear' | 'third_round_reversal' | 'reversal_round' | 'timer_rules' | 'autopick_behavior' | 'queue_size_limit' | 'pre_draft_ranking_source' | 'roster_fill_order' | 'position_filter_behavior'>>
): Promise<void> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true },
  })
  if (!league) throw new Error('League not found')

  const settings = (league.settings as Record<string, unknown>) ?? {}
  const next = { ...settings }

  if (patch.draft_type !== undefined) next.draft_type = patch.draft_type
  if (patch.rounds !== undefined) next.draft_rounds = Math.max(1, Math.min(50, Math.round(patch.rounds)))
  if (patch.timer_seconds !== undefined) next.draft_timer_seconds = patch.timer_seconds == null ? null : Math.max(0, Math.min(CUSTOM_TIMER_MAX_SECONDS, Math.round(patch.timer_seconds)))
  if (patch.slow_timer_seconds !== undefined) next.draft_slow_timer_seconds = patch.slow_timer_seconds == null ? null : Math.max(300, Math.min(604800, Math.round(patch.slow_timer_seconds)))
  if (patch.pick_order_rules !== undefined) next.draft_pick_order_rules = patch.pick_order_rules
  if (patch.snake_or_linear !== undefined) next.draft_snake_or_linear = patch.snake_or_linear
  if (patch.third_round_reversal !== undefined) next.draft_third_round_reversal = patch.third_round_reversal
  if (patch.reversal_round !== undefined) next.draft_reversal_round = patch.reversal_round ?? null
  if (patch.timer_rules !== undefined) next.draft_timer_rules = normalizePickTimerRules(patch.timer_rules)
  if (patch.autopick_behavior !== undefined) next.draft_autopick_behavior = patch.autopick_behavior
  if (patch.queue_size_limit !== undefined) next.draft_queue_size_limit = patch.queue_size_limit
  if (patch.pre_draft_ranking_source !== undefined) next.draft_pre_draft_ranking_source = patch.pre_draft_ranking_source
  if (patch.roster_fill_order !== undefined) next.draft_roster_fill_order = patch.roster_fill_order
  if (patch.position_filter_behavior !== undefined) next.draft_position_filter_behavior = patch.position_filter_behavior

  await prisma.league.update({
    where: { id: leagueId },
    data: { settings: next as any, updatedAt: new Date() },
  })
}

/** The startup draft mode the commissioner may still change, or null when there is none to change. */
function startupDraftModeFor(settings: unknown, session: { status: string; draftModeLabel?: string | null }): StartupDraftMode | null {
  const state = readStartupCollegeDraft(settings)
  if (!state || session.status !== 'pre_draft') return null
  const label = String(session.draftModeLabel ?? '').toLowerCase()
  // The college draft itself, once open, is not the startup draft being configured.
  if (label === STARTUP_COLLEGE_DRAFT_LABEL) return null
  if (state.mode === 'separate' && label !== STARTUP_PRO_DRAFT_LABEL) return null
  return state.mode
}

/**
 * The startup draft as the switch between two drafts and one merged draft finds it, or null when there is nothing to
 * switch: only while it is pre_draft with no pick on its board. The lengths come from the saved roster, unless the
 * commissioner set one by hand (`draft_rounds_manual`, lib/draft/syncDraftRoundsToRoster.ts): then `seats` is null.
 */
async function loadStartupDraftSwitch(leagueId: string, sessionId: string) {
  const [league, session, picks] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    prisma.draftSession.findUnique({
      where: { id: sessionId },
      select: { status: true, rounds: true, devyConfig: true, c2cConfig: true, draftModeLabel: true },
    }),
    prisma.draftPick.count({ where: { sessionId } }),
  ])
  if (!league || !session || picks > 0) return null
  const state = readStartupCollegeDraft(league.settings)
  if (!state || startupDraftModeFor(league.settings, session) == null) return null
  const settings = league.settings && typeof league.settings === 'object' ? (league.settings as Record<string, unknown>) : {}
  return {
    settings,
    state,
    draft: {
      rounds: session.rounds,
      devyConfig: (session.devyConfig as Record<string, unknown> | null) ?? null,
      c2cConfig: (session.c2cConfig as Record<string, unknown> | null) ?? null,
    },
    seats: settings.draft_rounds_manual === true ? null : await loadStartupDraftSeats(leagueId),
  }
}

/** The league's startup draft mode and how long each choice is, or null when the commissioner has no choice to make. */
export async function loadStartupDraftChoice(leagueId: string): Promise<StartupDraftChoice | null> {
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { id: true } })
  const now = session ? await loadStartupDraftSwitch(leagueId, session.id) : null
  return now ? startupDraftChoice(now.state, now.draft, now.seats) : null
}

/** Switch a Devy / C2C startup between two drafts and one merged draft. */
async function applyStartupDraftMode(leagueId: string, sessionId: string, to: StartupDraftMode): Promise<void> {
  const now = await loadStartupDraftSwitch(leagueId, sessionId)
  const next = now && switchStartupDraftMode(now.state, now.draft, to, now.seats)
  if (!now || !next) return
  const { first } = next
  await prisma.$transaction([
    prisma.draftSession.update({
      where: { id: sessionId },
      data: {
        rounds: first.rounds,
        draftModeLabel: first.draftModeLabel,
        devyConfig: (first.devyConfig ?? undefined) as never,
        c2cConfig: (first.c2cConfig ?? undefined) as never,
        version: { increment: 1 },
      },
    }),
    prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...now.settings,
          [STARTUP_COLLEGE_DRAFT_SETTINGS_KEY]: next.state,
          // The draft changes length with the switch, and the Draft tab reads its length from here.
          draft_rounds: first.rounds,
        } as never,
      },
    }),
    prisma.leagueSettings.updateMany({ where: { leagueId }, data: { rounds: first.rounds } }),
  ])
}

/**
 * Update session variant (keeper, devy, c2c, auction). Only when session exists and status is pre_draft.
 */
export async function updateSessionVariant(
  leagueId: string,
  patch: Partial<SessionVariantSettings>
): Promise<void> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, rounds: true, keeperConfig: true, devyConfig: true, c2cConfig: true, auctionBudgetPerTeam: true, draftType: true, draftModeLabel: true },
  })
  if (!session || session.status !== 'pre_draft') return
  // What makes a college draft the yearly one (yearlyCollegeDraftSeason). A save rebuilds the rest of this config.
  const annualSeason = yearlyCollegeDraftSeason(session)
  const yearly = annualSeason !== null ? { annualSeason } : {}

  const updatePayload: Record<string, unknown> = {
    version: { increment: 1 },
    updatedAt: new Date(),
  }

  if (patch.keeperConfig !== undefined) {
    const maxKeepers = Math.max(0, Math.min(50, Math.round(Number(patch.keeperConfig?.maxKeepers ?? 0) || 0)))
    /*
     * The draft session's own keeper deadline is retired: the league has one keeper deadline
     * (lib/keeper/keeperDeadline.ts). A save drops any stored one and keeps everything else on the
     * config (the locked keepers' auction prices, the automatic placement record), which a save used
     * to wipe by writing only the three fields this screen edits.
     */
    const { deadline: _retiredDeadline, ...storedKeeper } =
      session.keeperConfig && typeof session.keeperConfig === 'object' && !Array.isArray(session.keeperConfig)
        ? (session.keeperConfig as Record<string, unknown>)
        : ({} as Record<string, unknown>)
    void _retiredDeadline
    updatePayload.keeperConfig = patch.keeperConfig && typeof patch.keeperConfig === 'object'
      ? {
          ...storedKeeper,
          maxKeepers,
          maxKeepersPerPosition: sanitizeKeeperPositionCaps(patch.keeperConfig.maxKeepersPerPosition),
        }
      : { maxKeepers: 0 }
  }
  if (patch.devyConfig !== undefined) {
    const enabled = Boolean(patch.devyConfig?.enabled)
    const devyRounds = enabled ? sanitizeRoundList(patch.devyConfig?.devyRounds, session.rounds) : []
    // A Devy draft with NO round list takes any player in any round; an EMPTY list makes every round
    // pro-only. The settings screen reads the first as the second, so saving any draft setting used to
    // turn a merged Devy draft pro-only. No list is stored when the save leaves it out (the route does, where
    // a draft may have none), and an empty one keeps the stored shape.
    const { devyRounds: storedList, ...stored } = (session.devyConfig as Record<string, unknown> | null) ?? {}
    const noList = (patch.devyConfig != null && patch.devyConfig.devyRounds === undefined)
      || (enabled && devyRounds.length === 0 && !Array.isArray(storedList))
    updatePayload.devyConfig = noList ? { ...stored, enabled } : { enabled, devyRounds, ...yearly }
  }
  if (patch.c2cConfig !== undefined && session.draftModeLabel !== ANNUAL_C2C_DRAFT) {
    updatePayload.c2cConfig = patch.c2cConfig && patch.c2cConfig.enabled
      ? { enabled: true, collegeRounds: sanitizeRoundList(patch.c2cConfig.collegeRounds, session.rounds), ...yearly }
      : { enabled: false, collegeRounds: [] }
  }
  if (patch.auctionBudgetPerTeam !== undefined && session.draftType === 'auction') {
    updatePayload.auctionBudgetPerTeam = Math.max(1, Math.min(10000, Math.round(Number(patch.auctionBudgetPerTeam) || 0)))
  }

  await prisma.draftSession.update({
    where: { id: session.id },
    data: updatePayload as any,
  })
  // Last, so it rewrites the rounds and round lists from what the edits above left.
  if (patch.startupDraftMode === 'separate' || patch.startupDraftMode === 'merged') {
    await applyStartupDraftMode(leagueId, session.id, patch.startupDraftMode)
  }
}

/**
 * Sync config (draft_type, rounds, timer, third_round_reversal) to existing pre_draft session so draft room reflects hub.
 */
async function syncConfigToSession(leagueId: string, config: Partial<DraftRoomConfig>): Promise<void> {
  const [session, uiSettings] = await Promise.all([
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { id: true, status: true, draftModeLabel: true, rounds: true, devyConfig: true, c2cConfig: true },
    }),
    getDraftUISettingsForLeague(leagueId),
  ])
  // The clock by round (step 4b) may change mid-draft: it only shapes picks not yet made, like the base timer
  // `setTimerSeconds` already changes live. A finished draft keeps the record it was drafted under.
  if (session && config.timer_rules !== undefined && (session.status === 'pre_draft' || session.status === 'in_progress' || session.status === 'paused')) {
    await prisma.draftSession.update({
      where: { id: session.id },
      data: { timerRules: normalizePickTimerRules(config.timer_rules, session.rounds) as unknown as Prisma.InputJsonValue, updatedAt: new Date() },
    })
  }
  if (!session || session.status !== 'pre_draft') return

  const data: Record<string, unknown> = { updatedAt: new Date() }
  const combined = session.draftModeLabel === ANNUAL_C2C_DRAFT
  // A yearly college draft runs in the rookie draft's order: snake or linear, never an auction.
  const numberedOnly = yearlyCollegeDraftSeason(session) !== null && config.draft_type === 'auction'
  if (!combined && !numberedOnly && config.draft_type !== undefined) data.draftType = config.draft_type
  if (!combined && config.rounds !== undefined) {
    const rounds = Math.max(1, Math.min(50, Math.round(config.rounds)))
    data.rounds = rounds
    Object.assign(data, roundListsAfterLengthChange(session, rounds))
  }
  const prefersSlowTimer = uiSettings.timerMode === 'soft_pause' || uiSettings.timerMode === 'overnight_pause'
  if (config.timer_seconds !== undefined || config.slow_timer_seconds !== undefined) {
    const preferredTimerSeconds = prefersSlowTimer
      ? (config.slow_timer_seconds ?? config.timer_seconds)
      : config.timer_seconds
    if (preferredTimerSeconds !== undefined) {
      data.timerSeconds = preferredTimerSeconds == null ? null : Math.max(0, Math.min(CUSTOM_TIMER_MAX_SECONDS, Math.round(preferredTimerSeconds)))
    }
  }
  if (!combined && config.third_round_reversal !== undefined) data.thirdRoundReversal = config.third_round_reversal
  if (!combined && config.reversal_round !== undefined) data.reversalRound = config.reversal_round ?? null
  if (Object.keys(data).length <= 1) return

  await prisma.draftSession.update({
    where: { id: session.id },
    data: data as any,
  })
}

/**
 * The Draft tab posts every setting back, so a save that only changes the length carries the college rounds of the OLD
 * length. `syncConfigToSession` moves those rounds with the length; writing the old list over them left the last rounds
 * of a merged draft pro-only. A list the commissioner retyped is kept.
 */
function withoutMovedRoundLists(
  patch: Partial<SessionVariantSettings>,
  session: { draftModeLabel: string | null; rounds: number; devyConfig: unknown; c2cConfig: unknown },
  rounds: number,
): Partial<SessionVariantSettings> {
  const moved = roundListsAfterLengthChange(session, rounds)
  const next = { ...patch }
  const same = (posted: unknown, stored: unknown) => JSON.stringify(sanitizeRoundList(posted, rounds)) === JSON.stringify(sanitizeRoundList(stored, rounds))
  if (moved.devyConfig && patch.devyConfig?.enabled && same(patch.devyConfig.devyRounds, (session.devyConfig as { devyRounds?: unknown } | null)?.devyRounds)) delete next.devyConfig
  if (moved.c2cConfig && patch.c2cConfig?.enabled && same(patch.c2cConfig.collegeRounds, (session.c2cConfig as { collegeRounds?: unknown } | null)?.collegeRounds)) delete next.c2cConfig
  return next
}

/**
 * Update full draft variant settings (config + UI + session variant + Slice 1 typed flags).
 * Commissioner-only enforced by caller.
 *
 * Slice 1 lock: when status !== 'pre_draft', any 3RR change is rejected with code
 * THIRD_ROUND_REVERSAL_LOCKED. The other typed flags are editable mid-draft.
 */
export async function updateDraftVariantSettings(
  leagueId: string,
  patch: {
    config?: Partial<DraftRoomConfig>
    draftUISettings?: Partial<DraftUISettings>
    sessionVariant?: Partial<SessionVariantSettings>
    sessionFlags?: Partial<DraftSessionFlags>
  }
 ): Promise<DraftVariantSettings> {
  let sessionVariant = patch.sessionVariant
  if (patch.config?.draft_type !== undefined || patch.config?.rounds !== undefined || patch.sessionVariant?.auctionBudgetPerTeam !== undefined) {
    const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { draftModeLabel: true, draftType: true, rounds: true, auctionBudgetPerTeam: true, devyConfig: true, c2cConfig: true } })
    if (session && sessionVariant && patch.config?.rounds !== undefined) sessionVariant = withoutMovedRoundLists(sessionVariant, session, patch.config.rounds)
    const problem = rookieAuctionStructureChangeError(session, { draftType: patch.config?.draft_type, rounds: patch.config?.rounds, auctionBudgetPerTeam: patch.sessionVariant?.auctionBudgetPerTeam })
    if (problem) throw Object.assign(new Error(problem), { code: 'ROOKIE_AUCTION_STRUCTURE_LOCKED' })
  }
  if (patch.sessionFlags && Object.keys(patch.sessionFlags).length > 0) {
    const result = await updateDraftSessionFlags(leagueId, patch.sessionFlags)
    if (!result.ok) {
      const err = new Error(result.error) as Error & { code?: string }
      err.code = result.code
      throw err
    }
  }
  // Honor the 3RR pre-draft-only lock when 3RR is being patched via config.third_round_reversal too.
  if (
    patch.config &&
    (Object.prototype.hasOwnProperty.call(patch.config, 'third_round_reversal') ||
      Object.prototype.hasOwnProperty.call(patch.config, 'reversal_round'))
  ) {
    const session = await prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { status: true },
    })
    if (session && session.status !== 'pre_draft') {
      const err = new Error('Third Round Reversal can only be changed before the draft starts.') as Error & { code?: string }
      err.code = 'THIRD_ROUND_REVERSAL_LOCKED'
      throw err
    }
  }
  if (patch.config && Object.keys(patch.config).length > 0) {
    await updateDraftConfigForLeague(leagueId, patch.config)
    await syncConfigToSession(leagueId, patch.config)
  }
  if (patch.draftUISettings && Object.keys(patch.draftUISettings).length > 0) {
    await updateDraftUISettings(leagueId, patch.draftUISettings)
  }
  if (sessionVariant && Object.keys(sessionVariant).length > 0) {
    await updateSessionVariant(leagueId, sessionVariant)
  }
  return getDraftVariantSettings(leagueId)
}
