/**
 * lib/draft/computedDraftRounds.ts
 *
 * Server side of "rounds = draftable roster spots". Reads the league's EFFECTIVE roster template
 * (the same one the draft pool and pick validation use) and applies the pure rule in
 * `draftSettingsPolicy.computeDraftRoundsFromSlots`.
 */

import { prisma } from '@/lib/prisma'
import { getLeagueDraftTemplatePayload } from '@/lib/league/league-draft-template-payload'
import {
  computeDraftRoundsFromSlots,
  formatCountsTaxiAndDevy,
  startupDraftSeats,
  startupTaxiSlotCount,
  type DraftRoundsBreakdown,
  type RosterSlotCounts,
  type StartupDraftSeats,
} from '@/lib/draft/draftSettingsPolicy'
import { startupTaxiExtraRounds } from '@/lib/taxi/startupTaxiRounds'
import { readStartupCollegeDraft, supportsSeparateStartupDrafts } from '@/lib/draft-defaults/startupCollegeDraft'

export type ComputedDraftRounds = DraftRoundsBreakdown & {
  countsTaxiAndDevy: boolean
  /** The roster spots this draft fills. `rosterSpots` also counts what it does not: taxi, and the other draft's side of a two-draft startup. */
  draftedSpots: number
  /** Whether the roster's taxi spots are among `draftedSpots`. Null when it has none. */
  taxi: 'drafted' | 'not_drafted' | null
}

/** The pro and college seats a startup draft fills, from the league's saved roster. Null when it cannot be read. */
export async function loadStartupDraftSeats(leagueId: string): Promise<StartupDraftSeats | null> {
  const payload = await getLeagueDraftTemplatePayload(leagueId).catch(() => null)
  const seats = startupDraftSeats(payload?.template?.slots ?? [])
  return seats.pro > 0 ? seats : null
}

/**
 * How many players the league's startup draft hands a team.
 *
 * Two drafts (Devy, C2C): the pro draft fills the pro spots, and the college draft that opens after it the college ones.
 *
 * A Devy league in a COLLEGE sport runs one draft, and it fills the active roster only. Its board holds this season's
 * college players; the DEVY seats are for future prospects, who come from the yearly devy draft
 * (`ncaaf_future_college_prospects`, lib/league-concepts/devyDefaults.ts).
 */
function startupCapacity(league: { leagueType: string | null; settings: unknown }, sport: string, slots: ReadonlyArray<RosterSlotCounts>): number {
  const seats = startupDraftSeats(slots)
  const plan = readStartupCollegeDraft(league.settings)
  if (plan?.mode === 'separate') return plan.status === 'pending' ? seats.pro : seats.college
  if (String(league.leagueType ?? '').toLowerCase() === 'devy' && !supportsSeparateStartupDrafts('devy', sport)) return seats.pro
  return seats.pro + seats.college
}

/** Null when the league has no usable roster template (then the saved rounds stand). */
export async function getComputedDraftRounds(leagueId: string): Promise<ComputedDraftRounds | null> {
  const [payload, league] = await Promise.all([
    getLeagueDraftTemplatePayload(leagueId).catch(() => null),
    prisma.league.findUnique({
      where: { id: leagueId },
      select: { isDynasty: true, leagueVariant: true, leagueType: true, settings: true },
    }),
  ])
  if (!payload?.template?.slots?.length || !league) return null
  const s = (league.settings ?? {}) as Record<string, unknown>
  const countsTaxiAndDevy = formatCountsTaxiAndDevy(
    [
      league.leagueVariant,
      league.leagueType,
      payload.formatType,
      typeof s.league_type === 'string' ? s.league_type : null,
      typeof s.leagueType === 'string' ? s.leagueType : null,
      typeof s.league_variant === 'string' ? s.league_variant : null,
    ],
    league.isDynasty,
  )
  const breakdown = computeDraftRoundsFromSlots(payload.template.slots, countsTaxiAndDevy)
  if (breakdown.rosterSpots <= 0) return null
  /*
   * 🛑 A DYNASTY STARTUP DRAFT FILLS THE ACTIVE ROSTER, NOT TAXI AND IR. League creation already caps it
   * (`computeStartupDraftCapacity`, `executeCanonicalLeagueCreation`): a draft that also fills taxi
   * hands every team more players than its active limit, and from then on every trade that adds a
   * player is refused for exceeding it. This helper is what a commissioner's roster edit re-runs, and it
   * counted taxi — so adding ONE bench spot before the draft took a 12-team startup from 24 rounds to 35
   * (dynasty simulation, 2026-11-08). Same cap here, so both paths agree.
   */
  // Plus one round per taxi spot when the commissioner counts taxi spots as startup rounds (lib/taxi/startupTaxiRounds.ts).
  const taxiSlots = startupTaxiSlotCount(payload.template.slots)
  const taxiRounds = countsTaxiAndDevy
    ? startupTaxiExtraRounds({ settings: league.settings, leagueType: league.leagueType, isDynasty: league.isDynasty, taxiSlots })
    : 0
  const capacity = startupCapacity(league, String(payload.sport ?? ''), payload.template.slots)
  const rounds = countsTaxiAndDevy
    ? Math.max(1, Math.min(breakdown.rounds, capacity + taxiRounds))
    : breakdown.rounds
  return {
    ...breakdown,
    rounds,
    countsTaxiAndDevy,
    draftedSpots: countsTaxiAndDevy ? Math.min(breakdown.rosterSpots, capacity + taxiRounds) : breakdown.rosterSpots,
    taxi: taxiSlots < 1 ? null : taxiRounds > 0 ? 'drafted' : 'not_drafted',
  }
}
