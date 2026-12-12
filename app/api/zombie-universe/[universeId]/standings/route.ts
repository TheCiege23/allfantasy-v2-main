/**
 * GET: Zombie universe standings (all leagues, status, points, winnings, movement). PROMPT 353.
 *
 * Restored. From 2026-04-09 (7840b87f7) until this change the file held a copy of
 * /api/zombie/whisperer, so the universe standings page received Whisperer-route responses.
 *
 * Readable by the universe owner and by members of any league in the universe. Each league's
 * Whisperer is disguised for a viewer who may not know it.
 */

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getUniverseStandings } from '@/lib/zombie/ZombieUniverseStandingsService'
import { getMovementProjections } from '@/lib/zombie/ZombieMovementEngine'
import { resolveZombieUniverseAccess } from '@/lib/zombie/zombieUniverseAccess'
import { redactUniverseRowsForViewer } from '@/lib/zombie/zombieUniverseWhisperer'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  ctx: { params: Promise<{ universeId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { universeId } = await ctx.params
  if (!universeId) return NextResponse.json({ error: 'Missing universeId' }, { status: 400 })

  const access = await resolveZombieUniverseAccess(universeId, userId)
  if (!access.exists) return NextResponse.json({ error: 'Universe not found' }, { status: 404 })
  if (!access.isMember) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const seasonParam = new URL(req.url).searchParams.get('season')
  const parsedSeason = seasonParam ? Number.parseInt(seasonParam, 10) : Number.NaN
  const season = Number.isFinite(parsedSeason) ? parsedSeason : undefined

  const [standings, movement] = await Promise.all([
    getUniverseStandings(universeId, season),
    getMovementProjections(universeId, season),
  ])

  const rows = await redactUniverseRowsForViewer(standings, { userId, isOwner: access.isOwner })
  // The owner edits a team's status from the sheet (Zombie audit P1 item 7) through the guarded
  // `override_status` action, which names the team by its manager. Members never get the ids.
  let ownerRows: Array<(typeof rows)[number] & { ownerUserId: string | null }> | null = null
  if (access.isOwner && rows.length) {
    const owners = await prisma.roster.findMany({
      where: { id: { in: [...new Set(rows.map(r => r.rosterId))] } },
      select: { id: true, platformUserId: true },
    })
    const byRoster = new Map(owners.map(o => [o.id, o.platformUserId]))
    ownerRows = rows.map(r => ({ ...r, ownerUserId: byRoster.get(r.rosterId) ?? null }))
  }

  return NextResponse.json({
    universeId,
    season: season ?? new Date().getFullYear(),
    canEdit: access.isOwner,
    standings: ownerRows ?? rows,
    movementProjections: movement,
  })
}
