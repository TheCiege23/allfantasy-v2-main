/**
 * The SUPPLEMENTAL draft (owner's decisions 2026-11-30): an extra draft a commissioner can open at any time,
 * from players nobody holds — rookies and prospects by default (lib/dispersal-draft/supplementalPool.ts) —
 * run in the dispersal draft's engine and room: worst record first, a pick clock, each pick added to the
 * roster at once, a full roster naming its drop with the claim.
 *
 *   GET  ?positions=WR,RB   how many players the board would offer (the setup page's preview)
 *   POST                    create it: { rounds 1-10, orderMode, pickTimeSeconds, positions? }
 *
 * Same plan and same rules as creating a dispersal draft (AF Commissioner, commissioner or co-commissioner,
 * a dynasty-family league), one live draft of either kind at a time, and only a league AllFantasy runs:
 * an imported league's rosters belong to its host.
 */
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { requireEntitlement } from '@/lib/subscription/requireEntitlement'
import { isDispersalDraftDynastyEligible } from '@/lib/dispersal-draft/dynastyEligibility'
import { DispersalDraftEngine } from '@/lib/dispersal-draft/DispersalDraftEngine'
import { isNativeDispersalLeague } from '@/lib/dispersal-draft/nativeDispersal'
import { buildSupplementalPool } from '@/lib/dispersal-draft/supplementalPool'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { DISPERSAL_ORDER_MODES, type DispersalOrderMode } from '@/lib/dispersal-draft/types'

export const dynamic = 'force-dynamic'

type Gate = { ok: true; userId: string } | { ok: false; response: NextResponse }

async function commissionerGate(leagueId: string): Promise<Gate> {
  const ent = await requireEntitlement('commissioner_dispersal_draft')
  if (ent instanceof NextResponse) return { ok: false, response: ent }
  if (!(await canCommissionerAct(leagueId, ent, 'league'))) {
    return { ok: false, response: NextResponse.json({ error: 'Only the commissioner or co-commissioner can run a supplemental draft.' }, { status: 403 }) }
  }
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, isDynasty: true, leagueVariant: true, leagueType: true, settings: true },
  })
  if (!league) return { ok: false, response: NextResponse.json({ error: 'League not found' }, { status: 404 }) }
  if (!isDispersalDraftDynastyEligible(league)) {
    return { ok: false, response: NextResponse.json({ error: 'A supplemental draft is for dynasty leagues.' }, { status: 400 }) }
  }
  if (!(await isNativeDispersalLeague(prisma as never, leagueId))) {
    return { ok: false, response: NextResponse.json({ error: 'A supplemental draft runs in leagues AllFantasy hosts; an imported league’s rosters are managed by its host.' }, { status: 400 }) }
  }
  return { ok: true, userId: ent }
}

function readPositions(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : []
  const out = list.map((p) => String(p).trim().toUpperCase()).filter((p) => /^[A-Z0-9]{1,5}$/.test(p))
  return out.length ? out : null
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const gate = await commissionerGate(leagueId)
  if (!gate.ok) return gate.response
  const pool = await buildSupplementalPool(leagueId, { positions: readPositions(req.nextUrl.searchParams.get('positions')) })
  return NextResponse.json({
    count: pool.length,
    sample: pool.slice(0, 12).map((a) => ({ name: a.playerName, position: a.playerPosition, team: a.playerTeam ?? null })),
  })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const gate = await commissionerGate(leagueId)
  if (!gate.ok) return gate.response

  const body = (await req.json().catch(() => ({}))) as {
    rounds?: unknown
    orderMode?: unknown
    pickTimeSeconds?: unknown
    positions?: unknown
    manualOrder?: unknown
  }
  const rounds = Number(body.rounds ?? 2)
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) {
    return NextResponse.json({ error: 'Rounds must be a whole number from 1 to 10.' }, { status: 400 })
  }
  const orderMode: DispersalOrderMode = (DISPERSAL_ORDER_MODES as readonly string[]).includes(String(body.orderMode))
    ? (body.orderMode as DispersalOrderMode)
    : 'worst_first'
  const rawPick = typeof body.pickTimeSeconds === 'number' && Number.isFinite(body.pickTimeSeconds) ? body.pickTimeSeconds : 120
  const pickTimeSeconds = Math.max(0, Math.min(600, Math.floor(rawPick)))

  if (await DispersalDraftEngine.getActiveDraftForLeague(leagueId)) {
    return NextResponse.json({ error: 'A dispersal or supplemental draft is already running in this league.' }, { status: 409 })
  }
  const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } })
  const participantRosterIds = rosters.filter((r) => !isOrphanPlatformUserId(r.platformUserId)).map((r) => r.id)
  if (participantRosterIds.length < 2) {
    return NextResponse.json({ error: 'A supplemental draft needs at least two teams with managers.' }, { status: 400 })
  }

  const assets = await buildSupplementalPool(leagueId, { positions: readPositions(body.positions) })
  try {
    const draft = await DispersalDraftEngine.createDraft(
      {
        leagueId,
        scenario: 'supplemental',
        sourceRosterIds: [],
        participantRosterIds,
        orderMode,
        manualOrder: Array.isArray(body.manualOrder) ? body.manualOrder.map(String) : undefined,
        pickTimeSeconds,
        autoPickOnTimeout: true,
        draftType: 'linear',
        assets,
        rounds,
      },
      gate.userId,
    )
    return NextResponse.json({ draftId: draft.id, draft })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not create the supplemental draft' }, { status: 400 })
  }
}
