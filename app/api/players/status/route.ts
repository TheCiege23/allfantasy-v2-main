import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { buildRateLimit429, consumeRateLimit, getClientIp } from '@/lib/rate-limit'
import { resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { toGuestPlayerStatus } from '@/lib/landing/guestPlayerStatus'

/**
 * GET /api/players/status?id=<SportsPlayer.id>
 *
 * The landing page's guest "Is he playing?" answer: the latest word on ONE player, for a visitor who
 * has not signed up. Pairs with the public `/api/players/search` (pick a name there, ask here).
 *
 * DB-FIRST: reads `SportsPlayer` and the shared injury port (`resolveInjuryFacts`, backed by
 * `sportsInjury`, refreshed by the injury cron). It never calls a provider, so a guest's request
 * cannot spend vendor quota or carry a credential.
 *
 * Unauthenticated, so rate-limited per IP exactly as `/api/players/search` is — `includeIpInKey`
 * is load-bearing there for the reason written beside it, and the same holds here.
 */
const querySchema = z.object({ id: z.string().trim().min(1).max(80) })

export async function GET(req: Request) {
  const rl = consumeRateLimit({
    scope: 'players',
    action: 'guest-status',
    ip: getClientIp(req),
    includeIpInKey: true,
    maxRequests: 20,
    windowMs: 60_000,
  })
  if (!rl.success) {
    return NextResponse.json(
      buildRateLimit429({ message: 'Too many checks. Try again in a minute.', rl }),
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid query' }, { status: 400 })

  const row = await prisma.sportsPlayer.findFirst({
    where: { id: parsed.data.id },
    select: { id: true, name: true, sport: true, position: true, team: true },
  })
  if (!row || !row.name || !row.sport) return NextResponse.json({ error: 'Player not found' }, { status: 404 })

  const sport = row.sport.toUpperCase()
  const resolution = await resolveInjuryFacts({
    sport,
    players: [{ name: row.name, position: row.position, team: row.team }],
  })

  const body = toGuestPlayerStatus({
    player: { id: row.id, name: row.name, sport, position: row.position ?? null, team: row.team ?? null },
    sourceAvailable: resolution.coverage.sourceAvailable,
    fact: resolution.byPlayer.get(normalizeMatchName(row.name)),
    // One lookup, so any refusal is this player's: several namesakes on the report, none provably him.
    ambiguous: resolution.ambiguous.length > 0,
  })

  // A status can change minutes before a game; never let a shared cache answer for a later visitor.
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
