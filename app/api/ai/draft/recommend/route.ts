import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runDraftWarRoomRecommendation, type DraftWarRoomInput, type WarRoomPlayer } from '@/lib/ai/aiDraftHelper'
import { assertLeagueAccess } from '@/lib/ai/league-settings-ai/access'
import { getDraftEligiblePositionsFromPayload, getLeagueDraftTemplatePayload } from '@/lib/league/league-draft-template-payload'
import { getDraftAdvisorContext } from '@/lib/sports-reporting/DraftAdvisorContextService'
import { requireFeatureEntitlement } from '@/lib/subscription/entitlement-middleware'
import { sharedDraftPickForUser } from '@/lib/shared-services/draft/pickDecision'
import { chimmyHelperOffResponse } from '@/lib/league/chimmyHelperSwitches'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  // AF Pro (`pro_draft_ai`, the key the AI cost gate's draft help already uses), before any league read or model call.
  const plan = await requireFeatureEntitlement({ userId: session.user.id, userEmail: (session?.user as { email?: string | null } | undefined)?.email ?? null, featureId: 'pro_draft_ai' })
  if (!plan.ok) return plan.response

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 })
  }

  const leagueId = typeof body.leagueId === 'string' ? body.leagueId.trim() : ''
  let draftEligibleFromLeague: Set<string> | undefined
  let authoritativeSport: string | undefined
  let authoritativeSeason: number | undefined
  let authoritativeScoring: string | null | undefined
  let starterSlots: import('@/lib/sports-reporting/draftAdvisorRosterNeeds').DraftAdvisorStarterSlot[] | undefined
  if (leagueId) {
    const league = await assertLeagueAccess(leagueId, session.user.id)
    if (!league) {
      return NextResponse.json({ ok: false, error: 'League not found or forbidden' }, { status: 403 })
    }
    const helperOff = await chimmyHelperOffResponse(leagueId, 'draft')
    if (helperOff) return helperOff
    const payload = await getLeagueDraftTemplatePayload(leagueId).catch(() => null)
    authoritativeSport = league.sport
    authoritativeSeason = league.season
    authoritativeScoring = league.scoring
    if (payload) {
      draftEligibleFromLeague = getDraftEligiblePositionsFromPayload(payload)
      starterSlots = payload.template.slots.map(slot => ({slotName:slot.slotName,starterCount:slot.starterCount,allowedPositions:slot.allowedPositions}))
    }
  }

  const available = Array.isArray(body.availablePlayers) ? body.availablePlayers : body.available
  if (!Array.isArray(available) || available.length === 0) {
    return NextResponse.json({ ok: false, error: 'availablePlayers required' }, { status: 400 })
  }

  const userRoster = Array.isArray(body.userRoster) ? body.userRoster : []
  const recentPicks = Array.isArray(body.recentPicks) ? body.recentPicks : []
  const rosterSlots = Array.isArray(body.rosterSlots) ? body.rosterSlots : []

  const input: DraftWarRoomInput = {
    leagueSettings: body.leagueSettings && typeof body.leagueSettings === 'object' ? (body.leagueSettings as Record<string, unknown>) : undefined,
    currentPick:
      body.currentPick && typeof body.currentPick === 'object'
        ? (body.currentPick as DraftWarRoomInput['currentPick'])
        : undefined,
    draftType: String(body.draftType ?? 'snake'),
    scoringSettings:
      body.scoringSettings && typeof body.scoringSettings === 'object'
        ? (body.scoringSettings as Record<string, unknown>)
        : undefined,
    userRoster: userRoster as DraftWarRoomInput['userRoster'],
    availablePlayers: (available as WarRoomPlayer[]).map((p: WarRoomPlayer) => ({
      name: String((p as WarRoomPlayer).name ?? ''),
      position: String((p as WarRoomPlayer).position ?? ''),
      team: (p as WarRoomPlayer).team ?? null,
      adp: (p as WarRoomPlayer).adp ?? null,
    })),
    recentPicks: recentPicks as DraftWarRoomInput['recentPicks'],
    nextTeams: Array.isArray(body.nextTeams) ? (body.nextTeams as string[]) : undefined,
    round: Math.max(1, Number(body.round) || 1),
    pickInRound: Math.max(1, Number(body.pick ?? body.pickInRound) || 1),
    totalTeams: Math.max(2, Math.min(32, Number(body.totalTeams) || 12)),
    sport: authoritativeSport ?? String(body.sport ?? 'NFL'),
    isDynasty: Boolean(body.isDynasty),
    isSuperflex: Boolean(body.isSuperflex ?? body.isSF),
    rosterSlots: rosterSlots.map(String),
    aiAdpByKey: body.aiAdpByKey && typeof body.aiAdpByKey === 'object' ? (body.aiAdpByKey as Record<string, number>) : undefined,
    mode: body.mode === 'bpa' ? 'bpa' : 'needs',
    ...(draftEligibleFromLeague ? { draftEligiblePositions: draftEligibleFromLeague } : {}),
  }

  // Assemble grounded context (injury, bye weeks, scarcity, roster needs) from DB.
  // Enriches the top 40 available candidates; degrades gracefully if DB unavailable.
  // We only enrich the top 40 by incoming order (caller already sorts by ADP) to
  // keep response latency acceptable while covering the real decision window.
  const scoringFormat = authoritativeScoring || (
    typeof input.scoringSettings?.scoringFormat === 'string'
      ? input.scoringSettings.scoringFormat
      : typeof input.scoringSettings?.type === 'string'
        ? input.scoringSettings.type
        : ['NFL','NCAAF'].includes(input.sport.toUpperCase()) ? 'ppr' : 'points')

  const groundedContext = await getDraftAdvisorContext({
    sport: input.sport,
    season: authoritativeSeason,
    candidates: input.availablePlayers.slice(0, 40).map((p) => ({
      playerName: p.name,
      position: p.position,
      team: p.team ?? null,
      adp: p.adp ?? null,
    })),
    currentRoster: input.userRoster,
    starterSlots,
    leagueFormat: input.isDynasty ? 'dynasty' : 'redraft',
    scoringFormat,
    draftPosition: input.currentPick?.slot ?? null,
    totalTeams: input.totalTeams,
    round: input.round,
  }).catch(() => undefined)

  /*
   * ONE ENGINE IN THE ROOM (build item 8): in a league draft the War Room's pick is the draft card's own
   * (pickDecision.ts), so the board's "AI pick" badge and the card cannot point at different players. Only in the
   * card's mode (`needs`); otherwise, or when there is no decision to share, the posted pool as before.
   */
  const shared =
    leagueId && input.mode === 'needs' ? await sharedDraftPickForUser({ leagueId, userId: session.user.id }) : null

  try {
    const result = await runDraftWarRoomRecommendation({ ...input, groundedContext, precomputed: shared?.result ?? null })
    return NextResponse.json({
      ok: true,
      ...result,
      engineSource: shared ? 'draft_decision' : 'posted_pool',
      plannedFor: shared?.plannedFor ?? null,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'War room failed'
    console.error('[api/ai/draft/recommend]', e)
    return NextResponse.json({ ok: false, error: msg }, { status: 500 })
  }
}
