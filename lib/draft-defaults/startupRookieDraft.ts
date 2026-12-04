/**
 * A plain dynasty league's SPLIT startup: a veterans draft, then a rookie draft.
 *
 * Owner's decision 2026-11-30: "A new league can draft rookies and veterans together, OR the commissioner
 * can split it into two drafts (one rookie, one veteran)" — veterans first, then rookies, with the rookie
 * draft opening when the veteran draft ends, in the reverse of the veteran draft's order.
 *
 *   combined (default)  one startup draft, every player, as before.
 *   split               the VETERANS draft runs first (`playerPool: 'veterans_only'`), with the league's
 *                       startup rounds minus the rookie rounds. When it completes, the ROOKIE draft opens
 *                       in the same season: `draftModeLabel: 'rookie'`, `playerPool: 'rookies_only'`, the
 *                       league's rookie-draft rounds, the veteran draft's order reversed. The season waits
 *                       for the rookie draft, not between the two.
 *
 * Mirrors the Devy / C2C two-draft startup (`startupCollegeDraft.ts`), which is untouched: this applies to
 * the plain `dynasty` format only.
 *
 * The plan lives on `League.settings.startupRookieDraft` from creation until the rookie draft opens.
 */
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'

/** The first of the two drafts. Not a follow-up: it builds the rosters like any startup draft. */
export const STARTUP_VETERAN_DRAFT_LABEL = 'startup_veteran'
/** The second: the rookie draft, a follow-up whose players are ADDED to the veteran draft's rosters. */
export const STARTUP_ROOKIE_DRAFT_LABEL = 'rookie'

export const STARTUP_ROOKIE_DRAFT_SETTINGS_KEY = 'startupRookieDraft'

export type StartupRookieDraftState = {
  mode: 'split'
  /** Rounds in the rookie draft. */
  rookieRounds: number
  /** pending → the rookie draft opens when the veteran draft completes; open → it has been created. */
  status: 'pending' | 'open'
}

const clampRounds = (n: unknown, fallback: number) => {
  const v = Math.round(Number(n))
  return Number.isFinite(v) && v >= 1 ? Math.min(v, 15) : fallback
}

export function readStartupRookieDraft(settings: unknown): StartupRookieDraftState | null {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[STARTUP_ROOKIE_DRAFT_SETTINGS_KEY] : null
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.mode !== 'split') return null
  return { mode: 'split', rookieRounds: clampRounds(r.rookieRounds, 4), status: r.status === 'open' ? 'open' : 'pending' }
}

/** True when a dynasty creation request asked for the split startup. */
export function wantsSplitStartup(conceptSetup: Record<string, unknown> | null | undefined): boolean {
  return conceptSetup?.splitStartupDraft === true || conceptSetup?.startupFormat === 'split'
}

/** The veteran draft's shape and the plan to store, for a league whose startup has `startupRounds`. */
export function planSplitStartup(input: { startupRounds: number; rookieRounds: unknown }): {
  state: StartupRookieDraftState
  veteranRounds: number
} {
  const rookieRounds = clampRounds(input.rookieRounds, 4)
  return {
    state: { mode: 'split', rookieRounds, status: 'pending' },
    veteranRounds: Math.max(1, Math.round(input.startupRounds) - rookieRounds),
  }
}

/** The veteran draft's order, reversed and renumbered: the last pick of round 1 picks first. */
export function reversedSlotOrder(order: unknown): SlotOrderEntry[] {
  const list = Array.isArray(order) ? ([...order] as SlotOrderEntry[]) : []
  list.sort((a, b) => Number(a?.slot ?? 0) - Number(b?.slot ?? 0))
  return list.reverse().map((entry, i) => ({ ...entry, slot: i + 1 }))
}

type SessionRow = {
  id: string
  draftModeLabel: string | null
  draftType: string
  teamCount: number
  slotOrder: unknown
  timerSeconds: number | null
  sportType: string | null
  cpuAutoPick: boolean
  aiAutoPick: boolean
}

type Tx = {
  league: {
    findUnique: (args: { where: { id: string }; select: { settings: true } }) => Promise<{ settings: unknown } | null>
    update: (args: { where: { id: string }; data: { settings: object } }) => Promise<unknown>
  }
  draftSession: {
    count: (args: { where: Record<string, unknown> }) => Promise<number>
    create: (args: { data: Record<string, unknown> }) => Promise<{ id: string }>
  }
}

/**
 * When a split league's VETERAN draft completes, open its ROOKIE draft. Inside the completion
 * transaction, so a crash cannot leave the league with neither the next draft nor a season.
 *
 * Returns the new session's id, or null when this is not that moment (any other draft, already opened).
 * The caller holds the season's lifecycle back while it returns an id.
 */
export async function openStartupRookieDraftInTransaction(tx: Tx, leagueId: string, completed: SessionRow): Promise<string | null> {
  if (String(completed.draftModeLabel ?? '').toLowerCase() !== STARTUP_VETERAN_DRAFT_LABEL) return null
  const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const state = readStartupRookieDraft(league?.settings)
  if (!state || state.status !== 'pending') return null
  const existing = await tx.draftSession.count({ where: { leagueId, draftModeLabel: STARTUP_ROOKIE_DRAFT_LABEL } })
  if (existing > 0) return null
  const created = await tx.draftSession.create({
    data: {
      leagueId,
      status: 'pre_draft',
      // A rookie draft runs one order every round; an auction veteran draft's rookies are drafted, not bid on.
      draftType: completed.draftType === 'auction' ? 'linear' : completed.draftType,
      rounds: state.rookieRounds,
      teamCount: completed.teamCount,
      timerSeconds: completed.timerSeconds,
      slotOrder: reversedSlotOrder(completed.slotOrder),
      sportType: completed.sportType,
      sessionKind: 'live',
      thirdRoundReversal: false,
      cpuAutoPick: completed.cpuAutoPick,
      aiAutoPick: completed.aiAutoPick,
      draftModeLabel: STARTUP_ROOKIE_DRAFT_LABEL,
      playerPool: 'rookies_only',
    },
  })
  const settings = league?.settings && typeof league.settings === 'object' ? (league.settings as Record<string, unknown>) : {}
  await tx.league.update({
    where: { id: leagueId },
    data: { settings: { ...settings, [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: { ...state, status: 'open' } } },
  })
  return created.id
}
