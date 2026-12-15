import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { requireEntitlement } from '@/lib/subscription/requireEntitlement'
import { readAiSwapPreference } from '@/lib/lineup-automation/aiSwapPolicy'
import { assertLeagueMember } from '@/lib/league/league-access'
import { bestBallLineupSetsItself } from '@/lib/bestball/bestBallLeagueState'
import { parseAutoCoachUserPreferences } from '@/lib/autocoach/autoCoachPreferences'
import { listAutoCoachRosterPlayers } from '@/lib/autocoach/autoCoachRosterPlayers'

export const dynamic = 'force-dynamic'

/**
 * GET /api/user/autocoach — the global switch, preferences and per-league rows.
 * `?include=players` adds `players`: the user's rostered players in those leagues, for the Settings
 * exclusion picker. Opt-in, because the league Team tab polls this route and needs none of it.
 */
export async function GET(req: NextRequest) {
  try {
    const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const leagueId = req.nextUrl.searchParams.get('leagueId')
    let policy
    if (leagueId) {
      const gate = await assertLeagueMember(leagueId, userId)
      if (!gate.ok) return NextResponse.json({ error: 'League unavailable' }, { status: gate.status })
      const league = await prisma.league.findUnique({
        where: { id: leagueId },
        select: { autoCoachEnabled: true, leagueVariant: true, bestBallMode: true, leagueType: true, guillotineMode: true, settings: true },
      })
      if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
      policy = {
        leagueOn: league.autoCoachEnabled !== false,
        autoLineups: bestBallLineupSetsItself(league),
        aiSwapOn: (await readAiSwapPreference(userId)).on,
      }
    }
    const profile = await prisma.userProfile.findUnique({
      where: { userId },
      select: { autoCoachGlobalEnabled: true, autoCoachPreferences: true },
    })

    const settings = await prisma.autoCoachSetting.findMany({
      where: leagueId ? { userId, leagueId } : { userId },
      include: {
        league: {
          select: {
            id: true,
            name: true,
            autoCoachEnabled: true,
            leagueVariant: true,
            bestBallMode: true,
            sport: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    })

    const includePlayers = req.nextUrl.searchParams.get('include') === 'players'
    const players = includePlayers
      ? await listAutoCoachRosterPlayers(
          userId,
          settings.map((s) => ({ id: s.league.id, name: s.league.name, sport: String(s.league.sport) })),
        )
      : undefined

    return NextResponse.json({
      policy,
      globalEnabled: profile?.autoCoachGlobalEnabled ?? true,
      preferences: parseAutoCoachUserPreferences(profile?.autoCoachPreferences ?? null),
      settings: settings.map((s) => ({
        id: s.id,
        leagueId: s.leagueId,
        enabled: s.enabled,
        blockedByCommissioner: s.blockedByCommissioner,
        lastRunAt: s.lastRunAt?.toISOString() ?? null,
        lastSwapAt: s.lastSwapAt?.toISOString() ?? null,
        totalSwapsMade: s.totalSwapsMade,
        league: s.league,
      })),
      ...(players ? { players } : {}),
    })
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err))
    console.error('[autocoach GET]', e.message, e.stack)
    return NextResponse.json({ error: 'Failed to load AutoCoach settings' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const ent = await requireEntitlement('pro_autocoach')
  if (typeof ent !== 'string') return ent

  const userId = ent
  let body: { leagueId?: string; enabled?: boolean; preferences?: Record<string, unknown> }
  try {
    body = (await req.json()) as { leagueId?: string; enabled?: boolean; preferences?: Record<string, unknown> }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  let mergedPrefsReturn: ReturnType<typeof parseAutoCoachUserPreferences> | null = null
  if (body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)) {
    const existing = await prisma.userProfile.findUnique({
      where: { userId },
      select: { autoCoachPreferences: true },
    })
    const prev =
      existing?.autoCoachPreferences && typeof existing.autoCoachPreferences === 'object' && !Array.isArray(existing.autoCoachPreferences)
        ? (existing.autoCoachPreferences as Record<string, unknown>)
        : {}
    const merged = { ...prev, ...body.preferences }
    await prisma.userProfile.update({
      where: { userId },
      data: { autoCoachPreferences: toPrismaJsonInput(merged) },
    })
    mergedPrefsReturn = parseAutoCoachUserPreferences(merged)
  }

  const leagueId = typeof body.leagueId === 'string' ? body.leagueId.trim() : ''
  if (!leagueId) {
    if (mergedPrefsReturn) {
      return NextResponse.json({ ok: true, preferences: mergedPrefsReturn })
    }
    return NextResponse.json({ error: 'leagueId or preferences required' }, { status: 400 })
  }

  const enabled = body.enabled === true

  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) {
    return NextResponse.json({ error: gate.status === 404 ? 'League not found' : 'Forbidden' }, { status: gate.status })
  }

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { leagueVariant: true, bestBallMode: true, autoCoachEnabled: true, leagueType: true, guillotineMode: true, settings: true },
  })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })

  // Classic Best Ball or best ball Guilly: there is no lineup for AutoCoach to set (lib/bestball/bestBallLeagueState.ts).
  if (bestBallLineupSetsItself(league)) {
    return NextResponse.json(
      { error: 'AutoCoach is not available for Best Ball leagues.' },
      { status: 400 }
    )
  }

  if (league.autoCoachEnabled === false) {
    return NextResponse.json({ error: 'AutoCoach is disabled by the league commissioner.' }, { status: 403 })
  }

  const row = await prisma.autoCoachSetting.upsert({
    where: { userId_leagueId: { userId, leagueId } },
    create: {
      userId,
      leagueId,
      enabled,
      blockedByCommissioner: false,
    },
    update: { enabled },
  })

  return NextResponse.json({
    id: row.id,
    leagueId: row.leagueId,
    enabled: row.enabled,
    blockedByCommissioner: row.blockedByCommissioner,
    ...(mergedPrefsReturn ? { preferences: mergedPrefsReturn } : {}),
  })
}
