/**
 * POST /api/mock-draft/simulate-v2
 * Platform-wide AI mock draft using MockDraftEngine, DraftAIManager, MetaDraftPredictor.
 * Body: leagueId?, sport, numTeams, rounds, draftType, userSlot?, userPicks?, isSuperflex?, isTEP?
 * When leagueId provided and sport is NFL, uses getLiveADP for pool; otherwise pass playerPool in body.
 */
import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { loadSportAwareDraftPlayerPool } from '@/lib/mock-draft/sport-player-pool'
import { prisma } from '@/lib/prisma'
import { getLiveADP } from '@/lib/adp-data'
import { runDraft, uniqueDraftPlayers } from '@/lib/mock-draft-simulator/MockDraftEngine'
import { assertLeagueMember } from '@/lib/league/league-access'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { DraftPlayer, MockDraftConfig } from '@/lib/mock-draft-simulator/types'
import { isMockDraftsEnabled } from '@/lib/feature-toggle'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { MAX_LEAGUE_MOCK_TEAMS, normalizeMockDraftTeamCount, resolveLeagueMockTeamCount } from '@/lib/mock-draft/mockTeamCount'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    if (!(await isMockDraftsEnabled())) {
      return NextResponse.json(
        { error: 'Mock drafts are temporarily disabled by platform configuration.' },
        { status: 503 }
      )
    }

    const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))
    const leagueId = typeof body.leagueId === 'string' ? body.leagueId.trim() || null : null
    let sport = normalizeToSupportedSport(body.sport ?? 'NFL')
    // Any size a league of this sport and type accepts (lib/mock-draft/mockTeamCount.ts).
    let numTeams = normalizeMockDraftTeamCount(body.numTeams, sport, body.leagueType)
    const rounds = Math.min(Math.max(Math.floor(Number(body.rounds) || 15), leagueId ? 1 : 10), 25)
    const draftType = body.draftType === 'linear' ? 'linear' : 'snake'
    const userPicks = Array.isArray(body.userPicks) ? body.userPicks : []
    const isSuperflex = !!body.isSuperflex
    const isTEP = !!body.isTEP
    const useMeta = body.useMeta !== false

    let teamNames: string[] = []
    if (leagueId) {
      const access = await assertLeagueMember(leagueId, session.user.id)
      if (!access.ok) return NextResponse.json({ error: 'League not found' }, { status: 404 })
      const league = await prisma.league.findUnique({
        where: { id: leagueId },
        select: {
          leagueSize: true,
          sport: true,
          teams: {
            select: { teamName: true, ownerName: true },
            take: MAX_LEAGUE_MOCK_TEAMS,
          },
        },
      })
      if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
      sport = normalizeToSupportedSport(league.sport ?? sport)
      numTeams = resolveLeagueMockTeamCount(league.leagueSize, league.teams.length)
      if (numTeams > MAX_LEAGUE_MOCK_TEAMS) return NextResponse.json({ error: 'This league exceeds the supported draft size.' }, { status: 400 })
      teamNames = league.teams.map((t) => t.teamName || t.ownerName || 'Team').slice(0, numTeams)
    }
    if (teamNames.length < numTeams) {
      teamNames = [...teamNames, ...Array.from({ length: numTeams - teamNames.length }, (_, i) => `Team ${teamNames.length + i + 1}`)]
    }

    const requestedSlot = Number(body.userSlot)
    const userSlot = body.userSlot != null && Number.isInteger(requestedSlot) ? Math.max(0, Math.min(numTeams - 1, requestedSlot)) : null

    let playerPool: DraftPlayer[] = []
    if (body.playerPool && Array.isArray(body.playerPool)) {
      playerPool = body.playerPool.slice(0, numTeams * rounds + 200).filter((p: unknown) => p && typeof p === 'object').map((p: any) => ({
        name: p.name ?? p.playerName ?? '',
        position: p.position ?? 'WR',
        team: p.team ?? null,
        adp: typeof p.adp === 'number' && Number.isFinite(p.adp) ? p.adp : null,
        value: typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : null,
        playerId: p.playerId ?? null,
      })).filter((p: DraftPlayer) => typeof p.name === 'string' && typeof p.position === 'string')
    }
    if (playerPool.length === 0) {
      if (sport === 'NFL') {
        const adpType = body.isDynasty ? 'dynasty' : 'redraft'
        const adpEntries = await getLiveADP(adpType as 'dynasty' | 'redraft', numTeams * rounds + 50)
        playerPool = adpEntries.map((p) => ({
          name: p.name,
          position: p.position,
          team: p.team ?? null,
          adp: p.adp ?? null,
          value: p.value ?? null,
          playerId: null,
        }))
      } else {
        playerPool = await loadSportAwareDraftPlayerPool({
          leagueId,
          sport,
          limit: numTeams * rounds + 50,
        })
      }
    }

    playerPool = uniqueDraftPlayers(playerPool)
    if (leagueId && playerPool.length < numTeams * rounds) {
      return NextResponse.json(
        { error: `This ${numTeams}-team draft needs ${numTeams * rounds} distinct players. The current pool has ${playerPool.length}. Use fewer rounds or load another eligible pool.` },
        { status: 400 }
      )
    }

    const config: MockDraftConfig = {
      sport,
      numTeams,
      rounds,
      draftType,
      teamNames,
      userSlot,
      userPicks,
      isSuperflex,
      isTEP,
      useMeta,
    }

    const result = await runDraft({ config, playerPool })
    let draftId: string | null = null

    if (leagueId) {
      try {
        const saved = await prisma.mockDraft.create({
          data: {
            leagueId,
            userId: session.user.id,
            rounds,
            results: toPrismaJsonInput(result.picks),
            metadata: toPrismaJsonInput({
              sport,
              draftType,
              numTeams,
              aiEnabled: true,
              simulatorV2: true,
              metaEnabled: useMeta,
            }),
          },
        })
        draftId = saved.id
      } catch (e) {
        console.warn('[mock-draft simulate-v2] Save failed:', e)
      }
    }

    return NextResponse.json({
      draftResults: result.picks,
      picks: result.picks,
      draftId,
      proposals: [],
      config: { sport, numTeams, rounds, draftType, teamNames },
      sport,
    })
  } catch (e) {
    console.error('[mock-draft simulate-v2]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Draft simulation failed' },
      { status: 500 }
    )
  }
}
