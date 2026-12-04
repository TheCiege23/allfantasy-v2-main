import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { ensureLeagueSettingsRow } from '@/lib/draft-defaults/ensureLeagueSettingsRow'
import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
/**
 * GET / PATCH /api/leagues/[leagueId]/settings/draft
 *
 * Post-create draft-settings surface for commissioners. Exposes the
 * broader menu that the create-league form intentionally hides:
 *   - draftType  (snake, linear, auction — format-specific variants honored)
 *   - executionMode (live | auto | offline)
 *   - thirdRoundReversal flag (snake-only)
 *   - rookiePickOrderMethod (linear | weighted_lottery | …)
 *
 * Commissioner-only. Validates against format-level allowlist, then
 * persists to League + LeagueSettings + Dynasty rookie-order config.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'
import {
  draftFormatKeyForLeague,
  getSettingsTabDraftTypesForFormat,
  getSettingsTabExecutionModes,
  getRookiePickOrderMethods,
  isDraftTypeAllowedOnSettingsTab,
  isAutoAuction,
  isRookiePickOrderMethod,
  mapCanonicalDraftTypeToEngineCore,
  type DraftExecutionMode,
  type RookiePickOrderMethod,
} from '@/lib/draft-types/draftTypeRegistry'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { publishRuleChangesEvent } from '@/lib/league-rules-explainer/publishRuleChanges'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'

export const dynamic = 'force-dynamic'

function isExecutionMode(x: unknown): x is DraftExecutionMode {
  return typeof x === 'string' && (['live', 'auto', 'offline'] as const).includes(x as DraftExecutionMode)
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> },
) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params

  /*
   * 🛑 THIS GET RETURNED THE LEAGUE TO ANY SIGNED-IN USER. It computed
   * `isCommissioner: league.userId === userId` and returned it as a FIELD for
   * the UI to branch on; the refusal on that comparison lives in the PATCH
   * below, not here. Naming any leagueId returned its draft settings.
   *
   * ⚠ MEMBER-LEVEL, NOT COMMISSIONER-LEVEL. The response carries
   * `isCommissioner` precisely so ordinary members can load this read-only,
   * so gating at commissioner level would close the hole and break them. The
   * PATCH keeps its own stricter check.
   */
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) {
    return NextResponse.json(
      { error: membership.status === 404 ? 'Not found' : 'Forbidden' },
      { status: membership.status },
    )
  }


  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true,
      userId: true,
      leagueType: true,
      leagueVariant: true,
      isDynasty: true,
      settings: true,
    },
  })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })

  const [leagueSettings, draftSession, dynastyConfig] = await Promise.all([
    prisma.leagueSettings.findUnique({
      where: { leagueId },
      select: { draftType: true, cpuAutoPick: true, aiAutoPick: true },
    }),
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { thirdRoundReversal: true, reversalRound: true, status: true, draftType: true },
    }),
    league.isDynasty
      ? prisma.dynastyLeagueConfig.findUnique({
          where: { leagueId },
          select: { rookiePickOrderMethod: true },
        })
      : Promise.resolve(null),
  ])

  const rookieMethodRaw = dynastyConfig?.rookiePickOrderMethod
  const rookieMethod: RookiePickOrderMethod = isRookiePickOrderMethod(rookieMethodRaw)
    ? rookieMethodRaw
    : 'linear'
  // The draft room's own reading (draft_execution_mode, then the create-time flags). This used to be
  // rebuilt from aiAutoPick / draft_execution_offline, which a league created as offline never set.
  const executionMode: DraftExecutionMode = (await getDraftUISettingsForLeague(leagueId)).executionMode

  return NextResponse.json({
    leagueId,
    leagueType: league.leagueType,
    isCommissioner: (await canCommissionerAct(leagueId, userId, 'league')),
    current: {
      draftType: leagueSettings?.draftType ?? 'snake',
      executionMode,
      thirdRoundReversal: Boolean(draftSession?.thirdRoundReversal), reversalRound: draftSession?.reversalRound ?? null,
      rookiePickOrderMethod: rookieMethod,
    },
    options: {
      draftTypes: getSettingsTabDraftTypesForFormat(draftFormatKeyForLeague(league)),
      executionModes: getSettingsTabExecutionModes(),
      rookiePickOrderMethods: getRookiePickOrderMethods(),
    },
  })
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> },
) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, userId: true, leagueType: true, leagueVariant: true, isDynasty: true, settings: true },
  })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  if (!(await canCommissionerAct(leagueId, userId, 'league'))) {
    return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })
  }

  if (await isSeasonTournamentDraft(leagueId)) return NextResponse.json({ error: SEASON_DRAFT_MUTATION_BLOCKED, code: 'TOURNAMENT_RULES_FROZEN' }, { status: 409 })

  const body = (await req.json().catch(() => null)) as {
    draftType?: string
    executionMode?: string
    thirdRoundReversal?: boolean
    reversalRound?: number | null
    rookiePickOrderMethod?: string
  } | null
  if (!body) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const draftUpdates: Record<string, unknown> = {}
  const sessionUpdates: Record<string, unknown> = {}
  const settingsPatch: Record<string, unknown> = {}

  if (typeof body.draftType === 'string' && body.draftType.trim().length > 0) {
    const next = body.draftType.trim().toLowerCase()
    if (!isDraftTypeAllowedOnSettingsTab(draftFormatKeyForLeague(league), next)) {
      return NextResponse.json(
        {
          error: `Draft type "${next}" is not available for ${league.leagueType} leagues.`,
          allowed: getSettingsTabDraftTypesForFormat(draftFormatKeyForLeague(league)),
        },
        { status: 400 },
      )
    }
    draftUpdates.draftType = mapCanonicalDraftTypeToEngineCore(next)
    settingsPatch.requested_draft_type = next
  }

  if (body.executionMode !== undefined) {
    if (!isExecutionMode(body.executionMode)) {
      return NextResponse.json({ error: 'Invalid executionMode' }, { status: 400 })
    }
    draftUpdates.cpuAutoPick = body.executionMode === 'auto'
    draftUpdates.aiAutoPick = body.executionMode === 'auto'
    settingsPatch.draft_execution_offline = body.executionMode === 'offline'
    settingsPatch.draft_execution_mode = body.executionMode
  }

  // 🛑 Never save an auto auction: it never drafts (best ball audit 2026-12-03, item E; see `isAutoAuction`).
  if (draftUpdates.draftType !== undefined || body.executionMode !== undefined) {
    const lsNow = await prisma.leagueSettings.findUnique({ where: { leagueId }, select: { draftType: true } })
    const typeAfter = String(draftUpdates.draftType ?? lsNow?.draftType ?? 'snake')
    const modeAfter = body.executionMode ?? (await getDraftUISettingsForLeague(leagueId)).executionMode
    if (isAutoAuction(typeAfter, modeAfter)) {
      return NextResponse.json(
        { error: "An auction can't run on Auto: the CPU picks, and nobody bids. Choose Live or Offline, or a snake or linear draft.", code: 'AUTO_AUCTION_UNSUPPORTED' },
        { status: 400 },
      )
    }
  }

  if (typeof body.thirdRoundReversal === 'boolean') {
    // 3RR is a DraftSession-level flag (engine reads from the session at
    // pick time). Only allow toggling while the session is pre-draft.
    sessionUpdates.thirdRoundReversal = body.thirdRoundReversal
  }

  let rookieMethodToPersist: RookiePickOrderMethod | null = null
  if (body.rookiePickOrderMethod !== undefined) {
    if (!isRookiePickOrderMethod(body.rookiePickOrderMethod)) {
      return NextResponse.json({ error: 'Invalid rookiePickOrderMethod' }, { status: 400 })
    }
    if (!league.isDynasty) {
      return NextResponse.json(
        { error: 'Rookie pick-order method applies to dynasty leagues only.' },
        { status: 400 },
      )
    }
    rookieMethodToPersist = body.rookiePickOrderMethod
  }

  if (
    Object.keys(draftUpdates).length === 0 &&
    Object.keys(sessionUpdates).length === 0 &&
    Object.keys(settingsPatch).length === 0 &&
    !rookieMethodToPersist
  ) {
    return NextResponse.json({ error: 'No updatable fields in body' }, { status: 400 })
  }

  // The draft rules as members read them, before the writes — for the "What changed" card. Loaded
  // lazily and best-effort (lib/league-rules-explainer/loadDraftRules.ts): it never fails the save.
  const draftRules = await import('@/lib/league-rules-explainer/loadDraftRules').catch(() => null)
  const draftRulesBefore = draftRules ? await draftRules.loadDraftRulesSafe(leagueId) : null

  if (Object.keys(draftUpdates).length > 0) {
    // A league built outside the create form (a tournament's own leagues were) can have no
    // settings row yet. The update then failed the whole save with a server error, so that one
    // case (P2025, record not found) creates the row instead.
    try {
      await prisma.leagueSettings.update({
        where: { leagueId },
        data: draftUpdates,
      })
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== 'P2025') throw error
      await ensureLeagueSettingsRow(leagueId, draftUpdates)
    }
    // Mirror a draftType change onto an existing pre-draft DraftSession so
    // the engine picks it up without requiring a session reset.
    if ('draftType' in draftUpdates) {
      const existing = await prisma.draftSession.findFirst({
        where: { leagueId },
        orderBy: CURRENT_DRAFT_SESSION_ORDER,
        select: { id: true, status: true },
      })
      if (existing && existing.status === 'pre_draft') {
        await prisma.draftSession.update({
          where: { id: existing.id },
          data: { draftType: draftUpdates.draftType as string },
        })
      }
    }
  }

  if (rookieMethodToPersist) {
    // Dynasty rookie pick-order lives on DynastyLeagueConfig; the draft
    // engine reads from there (resolve-draft-context.ts). Upsert so
    // leagues created before the config existed still flip cleanly.
    await prisma.dynastyLeagueConfig.upsert({
      where: { leagueId },
      create: {
        leagueId,
        rookiePickOrderMethod: rookieMethodToPersist,
      },
      update: {
        rookiePickOrderMethod: rookieMethodToPersist,
      },
    })
  }

  if (Object.keys(sessionUpdates).length > 0) {
    const session = await prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { id: true, status: true },
    })
    if (!session) {
      return NextResponse.json(
        { error: 'No draft session to update. Session must exist before toggling 3RR.' },
        { status: 400 },
      )
    }
    // 3RR can be toggled at any session status. The engine reads
    // `thirdRoundReversal` per-pick via DraftOrderService, so a flip only
    // affects upcoming picks — picks already made keep their recorded
    // slot assignments. Commissioner is on the hook for explaining a
    // mid-draft flip to the league.
    await prisma.draftSession.update({
      where: { id: session.id },
      data: { ...sessionUpdates, version: { increment: 1 }, updatedAt: new Date() },
    })
  }

  if (Object.keys(settingsPatch).length > 0) {
    const merged = {
      ...((league.settings as Record<string, unknown> | null) ?? {}),
      ...settingsPatch,
    }
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: merged as never },
    })
  }

  // Silent (no push / email): the league home's "What changed" card is how members hear about it.
  await publishRuleChangesEvent({
    leagueId,
    actorUserId: userId,
    section: 'draft',
    changes: draftRules ? draftRules.draftRuleChanges(draftRulesBefore, await draftRules.loadDraftRulesSafe(leagueId)) : [],
  })

  return NextResponse.json({ ok: true })
}
