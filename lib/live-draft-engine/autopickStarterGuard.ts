/**
 * ONE STARTER GUARD FOR EVERY WAY A PICK IS MADE FOR AN ABSENT MANAGER.
 *
 * 🛑 THE GUARD IN `autopickStarterNeeds.ts` PROTECTED ONLY THE LAST BRANCH. Autopick tries the
 * manager's queue first, then "draft as me", then need-based, and only then best available — and the
 * starter guard ran inside best available alone. The Chimmy / orphan drafter had none. So a team whose
 * remaining picks were exactly its open starting spots could still be handed a fourth wide receiver from
 * its queue, and finish the season with no quarterback, no goalie or no pitcher. In best ball, where the
 * draft is the whole season, that seat is empty every week.
 *
 * The rule is unchanged and deliberately narrow: it bites ONLY once this pick and every later one are
 * needed to fill the team's open starting spots (`mustFillStarter`). Until then the queue, the
 * manager's style and best available are untouched. A league with no readable template is not guarded,
 * exactly as before.
 */
import { getLeagueDraftTemplatePayload } from '@/lib/league/league-draft-template-payload'
import { loadDraftPositionRule } from '@/lib/live-draft-engine/draftPositionLimits'
import { c2cStartupDraftSide, isDevyCollegeDraft } from '@/lib/draft-defaults/startupCollegeDraft'
import {
  fitsOpenStarterSlot,
  mustFillStarter,
  openStarterSlots,
  starterSlotsFromTemplate,
  type StarterSlotNeed,
} from '@/lib/live-draft-engine/autopickStarterNeeds'

type StarterGuard = {
  /** True when this pick must fill an open starting spot. */
  mustFill: boolean
  open: StarterSlotNeed[]
  /** Whether a player at `position` may be taken for this pick: it fits a forced spot, and the league's position limits. */
  allows: (position: string | null | undefined) => boolean
  /** The position-limit half on its own (./draftPositionLimits.ts). Always true in a league with none. */
  withinLimits: (position: string | null | undefined) => boolean
}

const OPEN_GUARD: StarterGuard = { mustFill: false, open: [], allows: () => true, withinLimits: () => true }

/** A draft session, as far as the guard reads it. */
export type StarterGuardSession = { draftModeLabel?: string | null; devyConfig?: unknown; c2cConfig?: unknown }

/** A C2C league's campus (college) lineup slots: C2C_QB, C2C_G, C2C_UTIL… Its pro slots carry no prefix. */
const isCampusSlot = (slot: { slotName?: string | null }) => String(slot.slotName ?? '').toUpperCase().startsWith('C2C_')

/**
 * The template slots ONE draft fills.
 *
 * 🛑 A C2C LEAGUE HAS TWO LINEUPS IN ONE TEMPLATE, AND ITS TWO STARTUP DRAFTS FILL ONE EACH. Read whole, each
 * draft's picks were seated in the other lineup's spots: an NBA point guard fits C2C_G and C2C_UTIL, so the
 * pro draft allowed nine of them where the pro lineup takes four, and with eight campus spots always "open"
 * the last pick was never forced to be the missing starter. A college center, likewise, was seated at the
 * pro C before the campus one. Measured on the templates creation writes (2026-12-22). The pro draft now reads
 * the pro slots and the college draft the campus slots. Every other draft reads the template as it is.
 */
export function templateSlotsForDraft<T extends { slotName?: string | null }>(slots: readonly T[], session?: StarterGuardSession | null): readonly T[] {
  const side = c2cStartupDraftSide(session)
  if (!side) return slots
  return slots.filter((slot) => isCampusSlot(slot) === (side === 'college'))
}

/** Pure: the guard for a team, from the template's slots, its own picks so far and the draft's rounds. */
export function starterGuardFor(
  templateSlots: Parameters<typeof starterSlotsFromTemplate>[0] | null | undefined,
  ownPositions: readonly string[],
  rounds: number,
  withinLimits: StarterGuard['withinLimits'] = OPEN_GUARD.withinLimits,
): StarterGuard {
  if (!templateSlots || !Number.isFinite(rounds) || rounds <= 0) return { ...OPEN_GUARD, allows: withinLimits, withinLimits }
  const open = openStarterSlots(starterSlotsFromTemplate(templateSlots), ownPositions)
  const mustFill = mustFillStarter(open, rounds - ownPositions.length)
  if (!mustFill) return { mustFill: false, open, allows: withinLimits, withinLimits }
  return { mustFill: true, open, allows: (position) => fitsOpenStarterSlot(String(position ?? ''), open) && withinLimits(position), withinLimits }
}

/**
 * The guard for one league's on-clock team. Fails open (no guard) when the template cannot be read.
 *
 * 🛑 PASS THE DRAFT SESSION. A devy league's college draft fills DEVY seats, never a starting spot, and
 * the guard ran there anyway (2026-12-22): 5 college rounds against the NBA devy lineup's 7 starting
 * spots made it bite from the first pick, and a college "G" fits no G slot (PG/SG) and a college "F" no
 * F slot (SF/PF). Only centers were allowed, so auto-pick took every center by name and a manager's
 * queued guard was skipped. That draft gets no guard.
 */
export async function loadStarterGuard(
  leagueId: string,
  ownPositions: readonly string[],
  rounds: number,
  session?: StarterGuardSession | null,
): Promise<StarterGuard> {
  if (isDevyCollegeDraft(session)) return OPEN_GUARD
  const [payload, positionRule] = await Promise.all([
    getLeagueDraftTemplatePayload(leagueId).catch(() => null),
    loadDraftPositionRule(leagueId).catch(() => null),
  ])
  const template = payload?.template
  const withinLimits = positionRule ? (position: string | null | undefined) => positionRule.allows(ownPositions, position) : undefined
  return starterGuardFor(template?.slots ? templateSlotsForDraft(template.slots, session) : template?.slots, ownPositions, rounds, withinLimits)
}

/**
 * Keep only the candidates the guard allows. When none would remain, keep those inside the position limits,
 * and when that leaves nobody either, keep them all: a pick with no eligible player left must still be a pick,
 * never a stalled draft.
 */
export function guardCandidates<T>(guard: StarterGuard, candidates: readonly T[], positionOf: (c: T) => string | null | undefined): T[] {
  const allowed = candidates.filter((c) => guard.allows(positionOf(c)))
  if (allowed.length > 0) return allowed
  const withinLimits = candidates.filter((c) => guard.withinLimits(positionOf(c)))
  return withinLimits.length > 0 ? withinLimits : [...candidates]
}
