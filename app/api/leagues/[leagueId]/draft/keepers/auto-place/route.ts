/**
 * GET:  placement status for the commissioner. Placing locked keepers on the board is free for every
 *       keeper league (owner, 2026-12-02), so `enabled` and `entitled` are always true.
 * POST: place the locked keepers on the pre-draft board now (lib/keeper/keeperAutoBoard.ts).
 *       Commissioner only.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { assertCommissionerAccess } from '@/lib/league/commissionerAccess'
import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
import { buildSessionSnapshot } from '@/lib/live-draft-engine/DraftSessionService'
import { placeLockedKeepersOnDraftBoard } from '@/lib/keeper/keeperAutoBoard'

export const dynamic = 'force-dynamic'

async function commissionerOnly(ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { leagueId } = await ctx.params
  if (!leagueId) return { error: NextResponse.json({ error: 'Missing leagueId' }, { status: 400 }) }
  try {
    await assertCommissionerAccess(leagueId, userId, 'rosters')
  } catch {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { leagueId, userId }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const who = await commissionerOnly(ctx)
  if ('error' in who) return who.error
  const league = await prisma.league.findUnique({ where: { id: who.leagueId }, select: { id: true } })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  return NextResponse.json({ enabled: true, entitled: true })
}

export async function POST(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const who = await commissionerOnly(ctx)
  if ('error' in who) return who.error
  if (await isSeasonTournamentDraft(who.leagueId)) {
    return NextResponse.json({ error: SEASON_DRAFT_MUTATION_BLOCKED, code: 'TOURNAMENT_RULES_FROZEN' }, { status: 409 })
  }

  const outcome = await placeLockedKeepersOnDraftBoard(who.leagueId)
  if (!outcome.ok) {
    const status = outcome.code === 'LEAGUE_NOT_FOUND' ? 404 : 409
    return NextResponse.json({ error: outcome.message, code: outcome.code }, { status })
  }
  const snapshot = await buildSessionSnapshot(who.leagueId)
  return NextResponse.json({ ok: true, summary: outcome.summary, keeper: (snapshot as { keeper?: unknown } | null)?.keeper ?? null })
}
