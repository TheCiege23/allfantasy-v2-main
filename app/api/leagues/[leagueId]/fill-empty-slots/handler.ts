import { assertCommissionerAccess } from '@/lib/league/commissionerAccess'
import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { randomUUID } from 'crypto'
import type { Prisma } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { handOpenSeatsToChimmy } from '@/lib/inactive-manager/handOpenSeatsToChimmy'
import { updateDraftUISettings } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { getRandomStrategy } from '@/lib/draft-strategies/strategyDefinitions'
import { createStrategyLog, initializeDraftStrategyTracking } from '@/lib/draft-strategies/strategyTracker'
import { getOrCreateDraftSession } from '@/lib/live-draft-engine/DraftSessionService'
import { transitionLeagueState } from '@/server/services/leagueLifecycleService'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { updateDraftConfigForLeague } from '@/lib/draft-defaults/DraftVariantSettingsHub'
import { FILL_WITH_CI_PICK_TIMER_SECONDS } from '@/lib/draft/draftSettingsPolicy'

/**
 * Fill turns the draft into a fast CPU-assisted draft. The pick clock it sets is written to ALL
 * three stores that carry one — the draft session, `LeagueSettings.pickTimerPreset`, and
 * `League.settings.draft_timer_seconds` (what the commissioner Draft tab reads). Writing only the
 * first two left the tab showing the old clock, and its Save then wrote the stale value back.
 */
const FILL_PICK_TIMER_SECONDS = FILL_WITH_CI_PICK_TIMER_SECONDS

export const dynamic = 'force-dynamic'

/**
 * POST: Create AI rosters for all empty draft slots in a league.
 * Automatically fills any missing team slots with AI-managed rosters.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await params

  try {
    await assertCommissionerAccess(leagueId, userId, 'rosters')
  } catch {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  if (await isSeasonTournamentDraft(leagueId)) return NextResponse.json({ error: SEASON_DRAFT_MUTATION_BLOCKED, code: 'TOURNAMENT_RULES_FROZEN' }, { status: 409 })

  try {
    const [league, existingTeams] = await Promise.all([
      prisma.league.findUnique({
        where: { id: leagueId },
        select: { leagueSize: true },
      }),
      /*
       * ⚠ AN ARCHIVED FRANCHISE NO LONGER OCCUPIES A SEAT, AND COUNTING IT HERE WOULD KEEP THE
       * SEAT LOCKED. `emptySlotCount` is `leagueSize - existingTeams.length`, so a departed team
       * left in this count hides a slot that is genuinely vacant and the commissioner cannot fill
       * it. Freeing the seat while keeping the history is the entire point of archiving.
       */
      prisma.leagueTeam.findMany({
        where: { leagueId, ...CURRENT_TEAMS },
        select: { id: true },
      }),
    ])

    if (!league) {
      return NextResponse.json({ error: 'League not found' }, { status: 404 })
    }

    const teamCount = league.leagueSize ?? 12
    const emptySlotCount = teamCount - existingTeams.length

    if (emptySlotCount <= 0) {
      // Every seat has a team. The empty ones (no account behind them) go to Chimmy: see
      // lib/inactive-manager/handOpenSeatsToChimmy.ts for why this used to answer "already filled".
      const chimmy = await handOpenSeatsToChimmy(leagueId, userId)
      if (chimmy.openSeats === 0) {
        return NextResponse.json({ ok: true, message: 'All slots are already filled', teamsCreated: 0 })
      }
      if (chimmy.handed.length === 0 && chimmy.stoppedBy) {
        return NextResponse.json({ error: chimmy.stoppedBy.error, openSeats: chimmy.openSeats, chimmyTeams: chimmy.alreadyChimmy }, { status: chimmy.stoppedBy.status })
      }
      if (chimmy.handed.length > 0) {
        // Chimmy drafts the seats it runs (the switch the draft room's own Chimmy setting flips).
        await updateDraftUISettings(leagueId, { orphanTeamAiManagerEnabled: true, orphanDrafterMode: 'ai' })
      }
      const running = chimmy.handed.length + chimmy.alreadyChimmy
      const left = chimmy.openSeats - running
      return NextResponse.json({
        ok: true,
        teamsCreated: 0,
        chimmyTeamsAdded: chimmy.handed.length,
        chimmyTeams: running,
        openSeatsLeft: left,
        message: chimmy.handed.length === 0
          ? `Chimmy already runs the ${running} empty team${running === 1 ? '' : 's'} in this league`
          : `Chimmy now runs ${running} empty team${running === 1 ? '' : 's'}` + (left > 0 && chimmy.stoppedBy ? `. ${left} still empty: ${chimmy.stoppedBy.error}` : ''),
      })
    }

    // Create rosters and teams for empty slots with assigned strategies
    const teamsCreated: Array<{ rosterId: string; strategy: ReturnType<typeof getRandomStrategy> }> = []
    const strategyAssignments: Array<{
      teamId: string
      rosterId: string
      displayName: string
      strategy: ReturnType<typeof getRandomStrategy>
    }> = []

    for (let i = 0; i < emptySlotCount; i++) {
      const slotNum = existingTeams.length + i + 1
      const aiName = `CI Team ${slotNum}`
      const orphanId = `orphan-ai-${randomUUID()}`

      // Assign a random strategy to this AI team
      const strategy = getRandomStrategy()

      // Create roster
      const roster = await prisma.roster.create({
        data: {
          leagueId,
          platformUserId: orphanId,
          playerData: { draftPicks: [] },
          settings: {
            draftStrategy: strategy.id,
            strategyName: strategy.name,
            strategicArchetype: strategy.archetypeId,
            strategyAssignedAt: new Date().toISOString(),
          } as unknown as Prisma.InputJsonValue,
        },
      })

      // Create league team linked to roster with strategy metadata
      const leagueTeam = await prisma.leagueTeam.create({
        data: {
          leagueId,
          externalId: roster.id,
          ownerName: aiName,
          teamName: aiName,
          platformUserId: orphanId,
          isCommissioner: false,
          role: 'member',
        },
      })

      teamsCreated.push({ rosterId: roster.id, strategy })
      strategyAssignments.push({
        teamId: leagueTeam.id,
        rosterId: roster.id,
        displayName: aiName,
        strategy,
      })
    }

    // Initialize strategy tracking for this draft
    initializeDraftStrategyTracking(leagueId)

    // Create strategy logs for each AI team (hidden from UI, used for post-draft analysis)
    for (const assignment of strategyAssignments) {
      createStrategyLog(
        leagueId,
        assignment.teamId,
        assignment.rosterId,
        assignment.displayName,
        assignment.strategy
      )
    }

    // Get all teams for randomization
    // A departed franchise is not dealt a draft slot.
    const allTeams = await prisma.leagueTeam.findMany({
      where: { leagueId, ...CURRENT_TEAMS },
      select: { externalId: true, teamName: true, ownerName: true, id: true, avatarUrl: true },
    })

    // Shuffle and create draft order slots. An order the commissioner set by hand is kept: the new teams go after it.
    const byHand = await prisma.leagueSettings.findUnique({ where: { leagueId }, select: { draftOrderMethod: true, draftOrderSlots: true } })
    const handSlotOf = new Map(
      byHand?.draftOrderMethod === 'manual' && Array.isArray(byHand.draftOrderSlots)
        ? (byHand.draftOrderSlots as Array<{ slot?: unknown; ownerId?: unknown } | null>).map((s) => [String(s?.ownerId ?? ''), Number(s?.slot)] as const)
        : [],
    )
    const handSlot = (id: string) => handSlotOf.get(id) ?? Number.MAX_SAFE_INTEGER
    const shuffled = [...allTeams].sort(() => Math.random() - 0.5).sort((a, b) => handSlot(a.id) - handSlot(b.id))
    const draftOrderSlots = shuffled.map((team, index) => ({
      slot: index + 1,
      ownerId: team.id,
      ownerName: team.ownerName || team.teamName || `Team ${index + 1}`,
      avatarUrl: team.avatarUrl || null,
    }))

    // Create slotOrder for draft session
    const slotOrder = shuffled.map((team, index) => ({
      slot: index + 1,
      rosterId: team.externalId,
      displayName: team.ownerName || team.teamName || `Team ${index + 1}`,
    }))

    // Create draft session if it doesn't exist
    const { session: draftSession } = await getOrCreateDraftSession(leagueId)

    // Update draft session
    await prisma.draftSession.update({
      where: { id: draftSession.id },
      data: {
        slotOrder: slotOrder as unknown as Prisma.InputJsonValue,
        cpuAutoPick: true,
        timerSeconds: FILL_PICK_TIMER_SECONDS,
      },
    })

    // Keep the settings-tab clock in step with the session (see FILL_PICK_TIMER_SECONDS).
    await updateDraftConfigForLeague(leagueId, { timer_seconds: FILL_PICK_TIMER_SECONDS })

    // Update league settings with draft order AND enable CPU auto-pick with shorter timer
    await prisma.leagueSettings.upsert({
      where: { leagueId },
      create: {
        leagueId,
        cpuAutoPick: true,
        pickTimerPreset: `${FILL_PICK_TIMER_SECONDS}s`,
        draftOrderSlots: draftOrderSlots as unknown as Prisma.InputJsonValue,
      },
      update: {
        cpuAutoPick: true,
        pickTimerPreset: `${FILL_PICK_TIMER_SECONDS}s`,
        draftOrderSlots: draftOrderSlots as unknown as Prisma.InputJsonValue,
      },
    })

    // Transition league to pre_draft state (don't start draft - let commissioner do that)
    try {
      await transitionLeagueState(leagueId, 'pre_draft', userId)
    } catch (e) {
      console.error('[fill-empty-slots] Failed to transition to pre_draft:', e)
      // Continue anyway - the draft may still be usable
    }

    return NextResponse.json({
      ok: true,
      teamsCreated: teamsCreated.length,
      totalTeams: allTeams.length + teamsCreated.length,
      message: `Created ${teamsCreated.length} Chimmy Intelligence teams and populated draft order`,
      pickTimerSeconds: FILL_PICK_TIMER_SECONDS,
      cpuAutoPick: true,
      draftOrderSlots,
      strategiesAssigned: strategyAssignments.map((a) => ({
        teamId: a.teamId,
        displayName: a.displayName,
        strategy: { id: a.strategy.id, name: a.strategy.name },
      })),
    })
  } catch (e) {
    console.error('[fill-empty-slots]', e)
    return NextResponse.json(
      { error: (e as Error).message ?? 'Failed to fill empty slots' },
      { status: 500 }
    )
  }
}
