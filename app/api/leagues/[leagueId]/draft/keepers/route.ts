/**
 * GET: Keeper config, selections, and locks for the league draft.
 *
 * The hand-entry writers that sat beside it (POST add here, `keepers/remove`, `keepers/config`) are gone
 * (2026-12-03): keepers are chosen on the league's Keepers tab and placed by `keepers/auto-place`, and the
 * draft room's panel only reads this. `deadline` and `deadlineLocked` are the league's ONE keeper deadline
 * (lib/keeper/keeperDeadline.ts), not a second one stored on the draft session.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft, getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { buildSessionSnapshot } from '@/lib/live-draft-engine/DraftSessionService'
import type { KeeperConfig } from '@/lib/live-draft-engine/keeper/types'
import { getCarryoverByRosterForLeague } from '@/lib/live-draft-engine/keeper/KeeperCarryover'
import { isKeeperDeadlinePassed, leagueKeeperDeadline } from '@/lib/keeper/keeperDeadline'
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const snapshot = await buildSessionSnapshot(leagueId)
  if (!snapshot) return NextResponse.json({ error: 'No draft session' }, { status: 404 })
  const draftSession = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { status: true },
  })

  const keeper = (snapshot as any).keeper
  const deadline = await leagueKeeperDeadline(leagueId).catch(() => null)
  const config = { ...((keeper?.config ?? { maxKeepers: 0 }) as KeeperConfig), deadline: deadline?.toISOString() ?? null }
  const deadlineLocked = isKeeperDeadlinePassed(deadline)
  const currentUserRosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  const mySelections = keeper?.selections?.filter((s: any) => s.rosterId === currentUserRosterId) ?? []
  const carryoverByRoster = await getCarryoverByRosterForLeague(leagueId)
  const myCarryover = currentUserRosterId ? carryoverByRoster[currentUserRosterId] ?? [] : []

  return NextResponse.json({
    config,
    deadlineLocked,
    sessionStatus: draftSession?.status ?? snapshot.status,
    selections: keeper?.selections ?? [],
    locks: keeper?.locks ?? [],
    mySelections,
    carryoverByRoster,
    myCarryover,
    currentUserRosterId: currentUserRosterId ?? undefined,
  })
}
