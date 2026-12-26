import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import {
  checkCommissionerPermission,
  getLeagueRosterConfig,
  getRosterEngineRegistry,
  resetLeagueRosterToDefault,
} from '@/lib/roster-engine'
import { rosterTemplateTypeOf } from '@/lib/idp/idpLineup'
import { prisma } from '@/lib/prisma'
import { invalidateLeagueDraftCaches } from '@/lib/league/invalidateLeagueDraftCaches'
import { settingsLockedResponse } from '@/lib/league/settingsLockGuard'
import { decideSettingsEdit, recordMidSeasonSettingsChange } from '@/lib/league/settingsLifecycleGate'
import { applyRosterTemplateChange } from '@/lib/draft/syncDraftRoundsToRoster'
import { normalizeRosterSlots } from '@/lib/league-rules-explainer/snapshot'
import { diffRuleSnapshots } from '@/lib/league-rules-explainer/changeKeys'
import { publishRuleChangesEvent } from '@/lib/league-rules-explainer/publishRuleChanges'
import { bestBallPoolRefusalBody, checkLeagueBestBallPool } from '@/lib/bestball/leaguePoolCheck'
import { hasPositionLimits, leaguePositionLimits } from '@/lib/league/positionLimits'
import { rosterChangeRefusedByLimits } from '@/lib/league/positionLimitsFit'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { syncLeagueIrSlotsColumn } from '@/lib/roster-engine/irSlotsColumn'
import { alertManagersToFixLineups, findLineupsNeedingFixes } from '@/lib/roster-legality/recheckLeagueLineups'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await params
  const permission = await checkCommissionerPermission(session.user.id, leagueId)
  if (!permission.isCommissioner) return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      sport: true, platform: true,
      // The best ball pool check below, exactly as the roster-settings PUT reads it.
      leagueType: true, leagueVariant: true, settings: true, bestBallMode: true, guillotineMode: true, leagueSize: true,
    },
  })
  if (!league) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const registry = getRosterEngineRegistry()
  if (!registry.isSupported(league.sport)) {
    return NextResponse.json({ error: `Roster settings not yet available for ${league.sport}` }, { status: 400 })
  }
  const body = await req.json().catch(() => ({}))
  const lifecycle = await decideSettingsEdit(leagueId, session.user.id, 'roster', body)
  if (!lifecycle.ok) return NextResponse.json(lifecycle.body, { status: lifecycle.status })

  const locked = await settingsLockedResponse(leagueId, 'rosters')

  if (locked) return locked
  const service = registry.getService(league.sport)
  const previousSlots = (await service.getConfig(leagueId)).slots ?? {}
  /*
   * Best ball: the default template is a seat layout like any other, and it can be one this league is too
   * large for (a 32-team best ball league that dropped its K seat, then resets back to one). The same
   * pool check as the roster-settings PUT (lib/bestball/poolCapacity.ts), on the template
   * resetLeagueRosterToDefault is about to write: refused before anything is written, tight comes back as a
   * warning.
   */
  // Only a best ball league is checked, so a lineup league never resolves the template here.
  const poolCheck = league.leagueSize && lineupSetsItself(league)
    ? checkLeagueBestBallPool(league, {
        teamCount: league.leagueSize,
        rosterSlots: service.resolveDefaultTemplate(rosterTemplateTypeOf(league)).slots,
      })
    : null
  if (poolCheck && poolCheck.refusals.length > 0) return NextResponse.json(bestBallPoolRefusalBody(poolCheck), { status: 400 })
  const limitsRefusal = hasPositionLimits(leaguePositionLimits(league))
    ? rosterChangeRefusedByLimits(league, service.resolveDefaultTemplate(rosterTemplateTypeOf(league)).slots)
    : null
  if (limitsRefusal) return NextResponse.json({ error: limitsRefusal, code: 'POSITION_LIMITS' }, { status: 400 })
  await resetLeagueRosterToDefault(leagueId, session.user.id)
  invalidateLeagueDraftCaches(leagueId)
  // A reset to the sport default is a request for the default shape, rounds included.
  const draftRounds = await applyRosterTemplateChange(leagueId, { keepManualOverride: false, logTag: 'roster-settings reset-default' })
  const config = await registry.getService(league.sport).getConfig(leagueId)
  const unifiedConfig = await getLeagueRosterConfig(leagueId)

  await publishRuleChangesEvent({
    leagueId,
    actorUserId: session.user.id,
    section: 'roster',
    changes: diffRuleSnapshots(
      { rosterSlots: normalizeRosterSlots(previousSlots) },
      { rosterSlots: normalizeRosterSlots(config.slots) },
    ),
  })

  await recordMidSeasonSettingsChange(lifecycle, { alwaysLog: true, leagueId: leagueId, userId: session.user.id, section: 'roster', source: 'roster-settings/reset-default' })
  // The default's slots and IR count, like a save (lib/roster-engine/irSlotsColumn.ts,
  // lib/roster-legality/recheckLeagueLineups.ts).
  await syncLeagueIrSlotsColumn(leagueId, config.slots ?? {})
  const lineupsNeedingFixes = await findLineupsNeedingFixes(leagueId)
  if (lineupsNeedingFixes.length > 0) void alertManagersToFixLineups(leagueId, lineupsNeedingFixes)
  return NextResponse.json({
    ok: true, config, unifiedConfig, draftRounds,
    bestBallPoolWarnings: poolCheck?.warnings.map((w) => w.message) ?? [],
    lineupsNeedingFixes: lineupsNeedingFixes.length,
  })
}
