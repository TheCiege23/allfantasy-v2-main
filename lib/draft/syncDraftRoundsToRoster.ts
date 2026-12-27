/**
 * lib/draft/syncDraftRoundsToRoster.ts
 *
 * Keeps "rounds = draftable roster spots" true after the ROSTER changes. The draft settings PATCH
 * applies the rule only when the Draft tab is saved, so a commissioner who changed roster positions
 * (e.g. 4 UTIL + 1 SU + 3 BN) and never re-saved the Draft tab kept the old round count in the draft
 * room. The roster-settings routes call this right after saving.
 *
 * Only before the draft starts: an in-progress or finished draft's board is never resized. An AF
 * Commissioner's deliberate override is kept, and "deliberate" means the Draft tab saved it and set
 * `settings.draft_rounds_manual` (see markDraftRoundsManual). Inferring an override from "saved
 * rounds differed from the computed count" was wrong: creation seeds the SPORT default (NBA = 13)
 * while the NBA guillotine template has 11 spots, so every paying commissioner's league looked
 * overridden from birth and the roster change never reached the draft.
 */

import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { getDraftConfigForLeague } from '@/lib/draft-defaults/DraftRoomConfigResolver'
import { updateDraftVariantSettings } from '@/lib/draft-defaults/DraftVariantSettingsHub'
import { getComputedDraftRounds, loadStartupDraftSeats } from '@/lib/draft/computedDraftRounds'
import {
  collegeDraftRoundConfig,
  fitStartupDraftToSeats,
  readStartupCollegeDraft,
  STARTUP_COLLEGE_DRAFT_LABEL,
  STARTUP_COLLEGE_DRAFT_SETTINGS_KEY,
  STARTUP_PRO_DRAFT_LABEL,
  yearlyCollegeDraftSeason,
  type StartupCollegeDraftState,
} from '@/lib/draft-defaults/startupCollegeDraft'

export type DraftRoundsSyncResult =
  | { synced: true; rounds: number; previousRounds: number | null }
  | { synced: false; reason: 'draft_started' | 'no_template' | 'unchanged' | 'manual_override' | 'not_startup_draft' }

export const DRAFT_ROUNDS_MANUAL_KEY = 'draft_rounds_manual'

/** Called by the Draft tab save: true when the commissioner picked a count other than the roster's. */
export async function markDraftRoundsManual(leagueId: string, manual: boolean): Promise<void> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  if (!league) return
  const settings = (league.settings as Record<string, unknown> | null) ?? {}
  if (Boolean(settings[DRAFT_ROUNDS_MANUAL_KEY]) === manual) return
  await prisma.league.update({
    where: { id: leagueId },
    data: { settings: { ...settings, [DRAFT_ROUNDS_MANUAL_KEY]: manual } as object },
  })
}

type PreDraftSession = {
  id: string
  draftModeLabel: string | null
  rounds: number
  devyConfig: unknown
  c2cConfig: unknown
}

/**
 * A Devy or C2C startup follows a roster edit on BOTH sides: the pro spots set the pro draft, the college seats set the
 * college draft that waits for it (or, merged, the last rounds of the one draft). Null when the draft that is next is
 * not one of these: a yearly devy or college draft's rounds are a setting of their own, not the roster's.
 *
 * 🛑 THE COLLEGE SIDE MOVES EVEN WHEN THE PRO ROUNDS DO NOT. Adding a devy seat leaves the pro draft alone, and its length
 * used to be the only thing compared, so the college draft opened at its old length and the new seat stayed empty.
 */
async function syncStartupDrafts(
  leagueId: string,
  session: PreDraftSession,
  settings: Record<string, unknown>,
  opts: { keepManualOverride: boolean },
): Promise<DraftRoundsSyncResult | null> {
  const state = readStartupCollegeDraft(settings)
  const label = String(session.draftModeLabel ?? '').trim().toLowerCase()
  const isNext = state != null && label === (state.mode === 'merged' ? '' : state.status === 'pending' ? STARTUP_PRO_DRAFT_LABEL : STARTUP_COLLEGE_DRAFT_LABEL)
  if (!state || !isNext || yearlyCollegeDraftSeason(session) !== null) return null

  const seats = await loadStartupDraftSeats(leagueId)
  if (!seats) return { synced: false, reason: 'no_template' }
  const config = (value: unknown) => (value as Record<string, unknown> | null) ?? null
  const nextState: StartupCollegeDraftState = { ...state, collegeRounds: seats.college }
  // An AF Commissioner's own length stands; the college draft that has not opened yet still follows the roster.
  const manual = opts.keepManualOverride && settings[DRAFT_ROUNDS_MANUAL_KEY] === true
  const draft = { rounds: session.rounds, devyConfig: config(session.devyConfig), c2cConfig: config(session.c2cConfig) }
  const next = manual
    ? draft
    : label !== STARTUP_COLLEGE_DRAFT_LABEL
      ? fitStartupDraftToSeats(nextState, draft, seats).first
      // A draft has at least one round, so an open college draft whose seats were all removed keeps its length.
      : seats.college < 1
        ? draft
        : { rounds: seats.college, ...collegeDraftRoundConfig(state.format, seats.college, state.format === 'devy' ? draft.devyConfig : draft.c2cConfig) }

  const list = (c: Record<string, unknown> | null) => JSON.stringify(c?.devyRounds ?? c?.collegeRounds ?? null)
  const sameDraft = next.rounds === session.rounds && list(next.devyConfig) === list(draft.devyConfig) && list(next.c2cConfig) === list(draft.c2cConfig)
  const sameState = nextState.collegeRounds === state.collegeRounds
  const savedRounds = typeof settings.draft_rounds === 'number' ? settings.draft_rounds : null
  if (sameDraft && sameState && savedRounds === next.rounds) return { synced: false, reason: manual ? 'manual_override' : 'unchanged' }

  await prisma.$transaction([
    ...(sameDraft ? [] : [prisma.draftSession.update({
      where: { id: session.id },
      data: {
        rounds: next.rounds,
        ...(next.devyConfig ? { devyConfig: next.devyConfig as never } : {}),
        ...(next.c2cConfig ? { c2cConfig: next.c2cConfig as never } : {}),
        version: { increment: 1 },
      },
    })]),
    prisma.league.update({
      where: { id: leagueId },
      data: { settings: { ...settings, draft_rounds: next.rounds, [STARTUP_COLLEGE_DRAFT_SETTINGS_KEY]: nextState } as object },
    }),
    prisma.leagueSettings.updateMany({ where: { leagueId }, data: { rounds: next.rounds } }),
  ])
  return manual ? { synced: false, reason: 'manual_override' } : { synced: true, rounds: next.rounds, previousRounds: savedRounds }
}

export async function syncDraftRoundsToRoster(
  leagueId: string,
  opts: { keepManualOverride: boolean },
): Promise<DraftRoundsSyncResult> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, draftModeLabel: true, rounds: true, devyConfig: true, c2cConfig: true },
  })
  if (session && session.status !== 'pre_draft') return { synced: false, reason: 'draft_started' }
  if (session) {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const startup = await syncStartupDrafts(leagueId, session, (league?.settings as Record<string, unknown> | null) ?? {}, opts)
    if (startup) return startup
  }
  // A rookie (or other next-season) draft's rounds are its own setting; the roster size never set them.
  const mode = String(session?.draftModeLabel ?? '').trim().toLowerCase()
  if (mode && mode !== 'startup') return { synced: false, reason: 'not_startup_draft' }

  const after = await getComputedDraftRounds(leagueId)
  if (!after) return { synced: false, reason: 'no_template' }

  const saved = (await getDraftConfigForLeague(leagueId).catch(() => null))?.rounds ?? null
  /*
   * "Unchanged" means the SESSION already has these rounds. The config's value can be the sport
   * default rather than anything stored — a dynasty startup the creation step sized to 24 read
   * "saved 25" (the default) against a computed 25 and was never resized (dynasty simulation,
   * 2026-11-08). The session is what the draft board runs.
   */
  if (saved === after.rounds && (session?.rounds == null || session.rounds === after.rounds)) return { synced: false, reason: 'unchanged' }
  if (opts.keepManualOverride && saved != null) {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const settings = (league?.settings as Record<string, unknown> | null) ?? {}
    if (settings[DRAFT_ROUNDS_MANUAL_KEY] === true) return { synced: false, reason: 'manual_override' }
  }

  await updateDraftVariantSettings(leagueId, { config: { rounds: after.rounds } })
  await prisma.leagueSettings.updateMany({ where: { leagueId }, data: { rounds: after.rounds } })
  return { synced: true, rounds: after.rounds, previousRounds: saved }
}

/**
 * `League.rosterSize` is what the waiver and trade roster-limit checks read
 * (lib/waiver-wire/transaction-eligibility.ts, lib/league-trade-engine/tradeValidationService.ts),
 * and the roster editor writes only the slot template. Keep the column equal to every slot the
 * template holds (starters + bench + IR + taxi/devy) — those checks count every rostered player,
 * IR included — so a roster change reaches waivers and trades as well as the draft.
 */
export async function syncLeagueRosterSizeToTemplate(leagueId: string): Promise<number | null> {
  const computed = await getComputedDraftRounds(leagueId)
  if (!computed) return null
  const total = computed.rosterSpots + computed.irExcluded + computed.taxiDevyExcluded
  if (total <= 0) return null
  await prisma.league.update({ where: { id: leagueId }, data: { rosterSize: total } })
  return total
}

/**
 * How many college players a team may hold after a trade reads these columns (lib/decision-os/trade/tradeOfferRules.ts),
 * so they follow the seats the roster has. An NBA C2C league drafts 24 college players: left at the old default of 20,
 * every team would leave the draft over that limit and every trade for a college player would be refused.
 */
export async function syncCollegeSeatLimit(leagueId: string): Promise<void> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const state = readStartupCollegeDraft(league?.settings)
  if (!state) return
  const seats = await loadStartupDraftSeats(leagueId)
  if (!seats) return
  if (state.format === 'devy') await prisma.devyLeagueConfig.updateMany({ where: { leagueId }, data: { devySlotCount: seats.college } })
  else await prisma.c2CLeagueConfig.updateMany({ where: { leagueId }, data: { collegeRosterSize: seats.college } })
}

/** Everything that must follow a roster-template save. Never throws: the roster save already landed. */
export async function applyRosterTemplateChange(
  leagueId: string,
  opts: { keepManualOverride: boolean; logTag: string },
): Promise<DraftRoundsSyncResult | null> {
  await syncLeagueRosterSizeToTemplate(leagueId).catch((e) => {
    console.warn(`[${opts.logTag}] roster size sync`, e instanceof Error ? e.message : 'unknown error')
  })
  await syncCollegeSeatLimit(leagueId).catch((e) => {
    console.warn(`[${opts.logTag}] college seat limit sync`, e instanceof Error ? e.message : 'unknown error')
  })
  return syncDraftRoundsToRoster(leagueId, { keepManualOverride: opts.keepManualOverride }).catch((e) => {
    console.warn(`[${opts.logTag}] draft rounds sync`, e instanceof Error ? e.message : 'unknown error')
    return null
  })
}
