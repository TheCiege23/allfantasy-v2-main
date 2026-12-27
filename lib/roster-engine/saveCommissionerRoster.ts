/**
 * Saving a league's roster spots for its commissioner: who may, when, what is refused, and everything that follows the save.
 *
 * Moved out of the roster-settings route unchanged (2026-12-25) so the IDP settings page saves the same way. That page used to
 * store a preset that nothing copied to the lineup; a second writer beside this one would skip the season lock, the
 * mid-season confirmation, the draft length and the alerts to managers.
 */
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { getLeagueRosterConfig, getRosterEngineRegistry, updateLeagueRosterConfig } from '@/lib/roster-engine'
import { notifyCommissionerChange } from '@/lib/commissioner/CommissionerChangeNotifier'
import { normalizeRosterSlots } from '@/lib/league-rules-explainer/snapshot'
import { diffRuleSnapshots } from '@/lib/league-rules-explainer/changeKeys'
import { publishRuleChangesEvent } from '@/lib/league-rules-explainer/publishRuleChanges'
import { RULES_EXPLAINER_SPORTS } from '@/lib/league-rules-explainer/types'
import { invalidateLeagueDraftCaches } from '@/lib/league/invalidateLeagueDraftCaches'
import { syncLeagueIrSlotsColumn } from '@/lib/roster-engine/irSlotsColumn'
import { syncTaxiSize, taxiSeatCount } from '@/lib/taxi/taxiSlotsSync'
import { alertManagersToFixLineups, findLineupsNeedingFixes } from '@/lib/roster-legality/recheckLeagueLineups'
import { settingsLockedResponse } from '@/lib/league/settingsLockGuard'
import { decideSettingsEdit, recordMidSeasonSettingsChange } from '@/lib/league/settingsLifecycleGate'
import { applyRosterTemplateChange } from '@/lib/draft/syncDraftRoundsToRoster'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'
import { bestBallPoolRefusalBody, checkLeagueBestBallPool } from '@/lib/bestball/leaguePoolCheck'
import { rosterChangeRefusedByLimits } from '@/lib/league/positionLimitsFit'
import {
  PROSPECT_STASH_UNAVAILABLE_CODE,
  PROSPECT_STASH_UNAVAILABLE_MESSAGE,
  findAddedProspectStashSlots,
  isTaxiDevySlot,
  leagueSupportsTaxiDevy,
} from '@/lib/league-creation/prospectStashPolicy'

/** Every refusal comes back as the response to send; nothing has been written when there is one. */
export async function saveCommissionerRoster(args: {
  leagueId: string
  userId: string
  /** The request body: it carries the commissioner's mid-season confirmation. */
  body: Record<string, unknown>
  templateKey: string
  slots: unknown
  /** The page this came from, for the league's own log. */
  source: string
}) {
  const { leagueId, userId, body, templateKey } = args
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      userId: true, sport: true, platform: true, leagueType: true, leagueVariant: true, isDynasty: true,
      // The best ball pool check below: is this a best ball league, and how many teams does it seat.
      settings: true, bestBallMode: true, guillotineMode: true, leagueSize: true,
    },
  })
  if (!league) return { refused: NextResponse.json({ error: 'Not found' }, { status: 404 }) }

  const registry = getRosterEngineRegistry()
  if (!registry.isSupported(league.sport)) {
    return { refused: NextResponse.json({ error: `Roster settings not yet available for ${league.sport}` }, { status: 400 }) }
  }

  const refused = await commissionerAccessResponse(leagueId, userId, 'rosters')
  if (refused) return { refused }
  const locked = await settingsLockedResponse(leagueId, 'rosters')
  if (locked) return { refused: locked }

  const slots = args.slots as Record<string, number> | undefined
  if (!slots || typeof slots !== 'object') return { refused: NextResponse.json({ error: 'slots required' }, { status: 400 }) }
  const lifecycle = await decideSettingsEdit(leagueId, userId, 'roster', body)
  if (!lifecycle.ok) return { refused: NextResponse.json(lifecycle.body, { status: lifecycle.status }) }

  const oldConfig = await getLeagueRosterConfig(leagueId)
  // NHL / MLB have no prospect pool: refuse adding or growing TAXI / PROSPECT / RIGHTS / MINORS.
  // Keeping or lowering what the league already has is allowed.
  const previousSlots = (await registry.getService(league.sport).getConfig(leagueId)).slots ?? {}
  if (!leagueSupportsTaxiDevy(league)) {
    const added = Object.keys(slots).filter(key => isTaxiDevySlot(key) && Number(slots[key] ?? 0) > Number(previousSlots[key] ?? 0))
    if (added.length) return { refused: NextResponse.json({ error: 'Taxi and devy slots are available only in Dynasty, Devy, Salary Cap, and C2C leagues.', code: 'TAXI_DEVY_NOT_AVAILABLE', slots: added }, { status: 400 }) }
  }
  const addedStash = findAddedProspectStashSlots(league.sport, slots, previousSlots)
  if (addedStash.length > 0) {
    return { refused: NextResponse.json(
      { error: PROSPECT_STASH_UNAVAILABLE_MESSAGE, code: PROSPECT_STASH_UNAVAILABLE_CODE, slots: addedStash },
      { status: 400 },
    ) }
  }
  /*
   * Best ball: every team's starter seats are filled from what it drafted, so the new seats must fit the
   * sport's player pool at this league size (lib/bestball/poolCapacity.ts). An impossible layout is
   * refused before anything is written; a tight one saves and comes back with a warning.
   */
  const poolCheck = league.leagueSize
    ? checkLeagueBestBallPool(league, { teamCount: league.leagueSize, rosterSlots: slots })
    : null
  if (poolCheck && poolCheck.refusals.length > 0) return { refused: NextResponse.json(bestBallPoolRefusalBody(poolCheck), { status: 400 }) }
  // A roster the league's own position limits could never fill is refused too (lib/league/positionLimitsFit.ts).
  const limitsRefusal = rosterChangeRefusedByLimits(league, slots)
  if (limitsRefusal) return { refused: NextResponse.json({ error: limitsRefusal, code: 'POSITION_LIMITS' }, { status: 400 }) }
  await updateLeagueRosterConfig(leagueId, { templateKey, slots }, userId)
  // `League.irSlots` is what trade context, league summaries and the AI read for IR; the slot map is what lineups
  // are checked against. Keep the column on the count just saved so the two never disagree (2026-11-15).
  await syncLeagueIrSlotsColumn(leagueId, slots)
  // And the copies of the taxi size, in a format that has a taxi squad (lib/taxi/taxiSlotsSync.ts).
  if (leagueSupportsTaxiDevy(league)) await syncTaxiSize(leagueId, taxiSeatCount(slots))
  invalidateLeagueDraftCaches(leagueId)
  // Rounds = draftable roster spots, so the draft follows the roster it was just given.
  const draftRounds = await applyRosterTemplateChange(leagueId, {
    keepManualOverride: await hasAfCommissionerPlan({ id: userId }),
    logTag: `${args.source} save`,
  })
  const config = await registry.getService(league.sport).getConfig(leagueId)
  const unifiedConfig = await getLeagueRosterConfig(leagueId)

  // Notify league chat of roster changes
  try {
    const changes: { field: string; oldValue: string; newValue: string }[] = []
    const oldTemplateKey = oldConfig?.rosterTemplateKey
    if (templateKey && templateKey !== oldTemplateKey) {
      changes.push({ field: 'Roster Template', oldValue: oldTemplateKey ?? 'default', newValue: templateKey })
    }
    const oldSlots =
      oldConfig?.rosterConfig?.sections?.reduce<Record<string, number>>((acc, section) => {
        for (const [slotKey, slotCount] of Object.entries(section.slots ?? {})) {
          acc[slotKey] = Number(slotCount)
        }
        return acc
      }, {}) ?? undefined
    if (oldSlots && slots) {
      for (const [key, val] of Object.entries(slots)) {
        if (oldSlots[key] !== val) {
          changes.push({ field: key.replace(/_/g, ' ').toUpperCase(), oldValue: String(oldSlots[key] ?? 0), newValue: String(val) })
        }
      }
    }
    if (changes.length > 0) {
      await notifyCommissionerChange(leagueId, userId, 'Roster Settings', changes)
    }
  } catch { /* non-fatal */ }

  // Before/after for the league home's "What changed" card (lib/league-rules-explainer, NFL/NBA/NHL).
  // Never throws.
  if ((RULES_EXPLAINER_SPORTS as readonly string[]).includes(String(league.sport))) {
    await publishRuleChangesEvent({
      leagueId,
      actorUserId: userId,
      section: 'roster',
      changes: diffRuleSnapshots(
        { rosterSlots: normalizeRosterSlots(previousSlots) },
        { rosterSlots: normalizeRosterSlots(config.slots) },
      ),
    })
  }

  await recordMidSeasonSettingsChange(lifecycle, { alwaysLog: true, leagueId: leagueId, userId: userId, section: 'roster', source: args.source, detail: { templateKey } })
  // Every saved lineup against the layout just saved: the commissioner sees how many need moves, those managers are
  // alerted (lib/roster-legality/recheckLeagueLineups.ts). Nothing is moved for anyone.
  const lineupsNeedingFixes = await findLineupsNeedingFixes(leagueId)
  if (lineupsNeedingFixes.length > 0) void alertManagersToFixLineups(leagueId, lineupsNeedingFixes)
  return {
    saved: {
      config, unifiedConfig, draftRounds,
      bestBallPoolWarnings: poolCheck?.warnings.map((w) => w.message) ?? [],
      lineupsNeedingFixes: lineupsNeedingFixes.length,
    },
  }
}
