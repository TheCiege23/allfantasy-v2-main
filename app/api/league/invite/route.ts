import { careerJoinRefusal, evaluateCareerJoinGate } from '@/lib/league-join/careerJoinGate'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { getServedOrigin } from '@/lib/http/served-origin'

import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getInviteClaimEligibility, resolveLinkedPlatformUserIds } from '@/lib/league-invite/claimIdentity'
import { getZombieJoinPreview } from '@/lib/zombie/zombieJoinPreview'

const createInviteSchema = z.object({
  leagueId: z.string().min(1),
})

function isInviteExpired(expiresAt: Date | null) {
  return Boolean(expiresAt && expiresAt.getTime() < Date.now())
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const json = await req.json().catch(() => null)
  const parsed = createInviteSchema.safeParse(json)

  if (!parsed.success) {
    return NextResponse.json({ error: 'leagueId is required' }, { status: 400 })
  }

  const { leagueId } = parsed.data

  const leagueTeam = await prisma.leagueTeam.findFirst({
    where: {
      leagueId,
      claimedByUserId: userId,
      role: { in: ['commissioner', 'co_commissioner'] },
    },
  })

  if (!leagueTeam) {
    return NextResponse.json({ error: 'Only commissioners can create invite links' }, { status: 403 })
  }

  const existingInvite = await prisma.leagueInvite.findFirst({
    where: {
      leagueId,
      isActive: true,
      createdBy: userId,
    },
    orderBy: { createdAt: 'desc' },
  })

  const baseUrl = process.env.NEXTAUTH_URL?.trim() || getServedOrigin(req)

  if (existingInvite && !isInviteExpired(existingInvite.expiresAt) && existingInvite.useCount < existingInvite.maxUses) {
    return NextResponse.json({
      token: existingInvite.token,
      inviteUrl: `${baseUrl}/join/${existingInvite.token}`,
    })
  }

  const invite = await prisma.leagueInvite.create({
    data: {
      leagueId,
      createdBy: userId,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  })

  return NextResponse.json({
    token: invite.token,
    inviteUrl: `${baseUrl}/join/${invite.token}`,
  })
}

/** The viewer's seat in the league, if they already have one; null when they do not or it cannot be read. */
async function viewerMembership(
  userId: string,
  leagueId: string,
  teams: ReadonlyArray<{ claimedByUserId: string | null; teamName: string | null }>,
): Promise<{ teamName: string | null } | null> {
  const own = teams.find((t) => t.claimedByUserId === userId)
  if (own) return { teamName: own.teamName?.trim() || null }
  try {
    const [claim, roster] = await Promise.all([
      prisma.leagueManagerClaim.findFirst({ where: { leagueId, afUserId: userId }, select: { id: true } }),
      prisma.roster.findFirst({ where: { leagueId, platformUserId: userId }, select: { id: true } }),
    ])
    return claim || roster ? { teamName: null } : null
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams?.get('token')?.trim()
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id ?? null

  if (!token) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 })
  }

  const invite = await prisma.leagueInvite.findFirst({
    where: { token, isActive: true },
    include: {
      league: {
        include: {
          teams: {
            orderBy: { externalId: 'asc' },
          },
        },
      },
    },
  })

  if (!invite || isInviteExpired(invite.expiresAt) || invite.useCount >= invite.maxUses) {
    return NextResponse.json({ error: 'Invite not found or expired' }, { status: 404 })
  }

  const [linkedPlatformUserIds, zombie, careerGate] = await Promise.all([
    userId
      ? resolveLinkedPlatformUserIds({ userId, platform: invite.league.platform })
      : Promise.resolve(new Set<string>()),
    // A Zombie league's invite shows its hero and how-it-works; a failure here must not break the join.
    getZombieJoinPreview(invite.leagueId).catch(() => null),
    userId ? evaluateCareerJoinGate(userId, invite.leagueId, invite.league) : null,
  ])

  /*
   * Who sent it, for "Mike invited you to join" (docs/simplify/PLAN.md, Phase 1). Read from the teams
   * already loaded — the creator's own team, else the commissioner's — so it costs no query and names
   * nobody this endpoint does not already list as a team owner.
   */
  const inviterTeam =
    invite.league.teams.find((t) => t.claimedByUserId != null && t.claimedByUserId === invite.createdBy) ??
    invite.league.teams.find((t) => t.role === 'commissioner')
  const inviterName = inviterTeam?.ownerName?.trim() || null

  /*
   * Already in this league? The claim POST refuses such a viewer with 409 "You already have a team in
   * this league" — by a claimed team, a manager claim, or a roster they hold — but this GET never said
   * so, and the page drops claimed teams (the viewer's own included), so a member opening a leaguemate's
   * link was told "League full". The same three checks the claim makes, so the two cannot disagree.
   * Best-effort: a failed lookup leaves the page as it was rather than breaking the invite.
   */
  const you = userId ? await viewerMembership(userId, invite.leagueId, invite.league.teams) : null

  return NextResponse.json({
    leagueId: invite.leagueId,
    leagueName: invite.league.name,
    sport: invite.league.sport,
    teamCount: invite.league.leagueSize,
    inviterName,
    you,
    zombie,
    careerBlocked: careerGate && !careerGate.canJoin ? careerJoinRefusal(careerGate, invite.leagueId) : null,
    teams: invite.league.teams.map((team) => ({
      id: team.id,
      externalId: team.externalId,
      teamName: team.teamName,
      ownerName: team.ownerName,
      avatarUrl: team.avatarUrl,
      role: team.role,
      isOrphan: team.isOrphan,
      isClaimed: !!team.claimedByUserId,
      claimEligibility: getInviteClaimEligibility({
        linkedPlatformUserIds,
        platformUserId: team.platformUserId,
        isClaimed: Boolean(team.claimedByUserId),
        isOrphan: team.isOrphan,
      }),
    })),
  })
}

