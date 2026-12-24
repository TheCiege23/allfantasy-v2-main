import { readAllowMultiTeamManagers } from '@/lib/league/multiTeamManagers'
import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { getServerSession } from 'next-auth'
import { z } from 'zod'

import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getInviteClaimEligibility, resolveLinkedPlatformUserIds } from '@/lib/league-invite/claimIdentity'
import { fantasyInviteLinksEnabled } from '@/lib/league-invite/InviteValidationResolver'
import { assignLeagueSeat } from '@/lib/league/leagueSeats'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { draftHasStarted } from '@/lib/league-join/postDraftJoinLock'
import { assertPaidJoinAllowed, linkDuesToRoster } from '@/lib/league-finance/joinGate'
import { findExistingLeagueClaim } from '@/lib/identity/linkedAccounts'
import { notifyCommissionerOfInviteRankGap } from '@/lib/league-join/notifyCommissionerOfJoin'

const claimSchema = z.object({
  token: z.string().min(1),
  teamExternalId: z.string().min(1),
})

class InviteUsedUpError extends Error {}

/**
 * Takes one use of the invite inside the claim's transaction; throws, undoing the whole claim, when none is left.
 *
 * 🛑 THE LIMIT WAS CHECKED ON A ROW READ BEFORE THE TRANSACTION, so two people claiming the last use at once both
 * passed. The limit is in the `where`: the second claim waits for the first, then is judged on the count it left.
 * `isActive` is only ever turned off here. Writing it from the old read could switch a revoked invite back on.
 */
async function takeInviteUse(tx: Prisma.TransactionClient, invite: { id: string; maxUses: number }) {
  const taken = await tx.leagueInvite.updateMany({
    where: { id: invite.id, isActive: true, useCount: { lt: invite.maxUses } },
    data: { useCount: { increment: 1 } },
  })
  if (taken.count !== 1) throw new InviteUsedUpError()
  await tx.leagueInvite.updateMany({
    where: { id: invite.id, useCount: { gte: invite.maxUses } },
    data: { isActive: false },
  })
}

/** The claim's transaction; null when the invite ran out while it was being claimed. */
async function claimInTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T | null> {
  try {
    return await prisma.$transaction(run)
  } catch (err) {
    if (err instanceof InviteUsedUpError) return null
    throw err
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const json = await req.json().catch(() => null)
  const parsed = claimSchema.safeParse(json)

  if (!parsed.success) {
    return NextResponse.json({ error: 'token and teamExternalId are required' }, { status: 400 })
  }

  const { token, teamExternalId } = parsed.data

  const invite = await prisma.leagueInvite.findFirst({
    where: { token, isActive: true },
    include: {
      league: {
        select: {
          id: true,
          platform: true,
          disableInviteLinks: true,
          settings: true,
        },
      },
    },
  })

  if (!invite) {
    return NextResponse.json({ error: 'Invite not found' }, { status: 404 })
  }

  if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
    return NextResponse.json({ error: 'Invite expired' }, { status: 410 })
  }

  if (invite.useCount >= invite.maxUses) {
    return NextResponse.json({ error: 'Invite expired' }, { status: 410 })
  }

  const team = await prisma.leagueTeam.findFirst({
    where: {
      leagueId: invite.leagueId,
      externalId: teamExternalId,
    },
  })

  if (!team) {
    return NextResponse.json({ error: 'Team not found' }, { status: 404 })
  }

  if (team.claimedByUserId) {
    return NextResponse.json({ error: 'Team already claimed' }, { status: 409 })
  }

  const linkedPlatformUserIds = await resolveLinkedPlatformUserIds({
    userId,
    platform: invite.league.platform,
  })
  const eligibility = getInviteClaimEligibility({
    linkedPlatformUserIds,
    platformUserId: team.platformUserId,
    isClaimed: Boolean(team.claimedByUserId),
    isOrphan: team.isOrphan,
  })
  if (eligibility === 'locked') {
    return NextResponse.json(
      { error: 'This imported team belongs to a different linked manager account.' },
      { status: 403 }
    )
  }

  const existingClaim = await prisma.leagueManagerClaim.findFirst({
    where: {
      leagueId: invite.leagueId,
      afUserId: userId,
    },
  })

  if (existingClaim) {
    return NextResponse.json({ error: 'You already have a team in this league' }, { status: 409 })
  }

  const heldRoster = await prisma.roster.findFirst({
    where: { leagueId: invite.leagueId, platformUserId: userId },
    select: { id: true },
  })
  if (heldRoster) {
    return NextResponse.json({ error: 'You already have a team in this league' }, { status: 409 })
  }

  /*
   * A link the commissioner turned off is off here too. Joining by code already refused it
   * (validateFantasyInviteCode); this route, which the same code reaches, did not, so "Disable league invite
   * links" still left a way in. Asked after the two checks above, so a manager already in the league who taps
   * an old link is told they have a team rather than that the link is off.
   */
  if (!fantasyInviteLinksEnabled(invite.league)) {
    return NextResponse.json(
      { error: 'Invite links are turned off for this league. Ask the commissioner to turn them back on.', code: 'INVITE_DISABLED' },
      { status: 403 },
    )
  }

  /*
   * 🛑 THE SAME SEAT GATES AS POST /api/leagues/join — this route used to apply neither.
   *
   * It is not only a personal-invite path. Canonical create and the commissioner invite route store
   * the league's PUBLIC join code as a `LeagueInvite.token`, so anyone holding `/join?code=` (posted
   * on discovery cards and by /api/discover/orphans) can present it here. Before 2026-10-01 that took
   * a seat in a paid league without dues, and gave a second seat to a person through another of their
   * accounts — the two refusals POST /api/leagues/join makes. Same functions, not copies.
   */
  const priorClaim = await findExistingLeagueClaim({ userId, leagueId: invite.leagueId })
  const multiTeamLeague = priorClaim?.viaOtherAccount
    ? await prisma.league.findUnique({ where: { id: invite.leagueId }, select: { settings: true } })
    : null
  // The commissioner can allow one person to run several teams, each under its own account.
  if (priorClaim?.viaOtherAccount && !readAllowMultiTeamManagers(multiTeamLeague?.settings)) {
    return NextResponse.json(
      {
        error:
          'One of your other AllFantasy accounts already has a team in this league. Sign in with that account to manage it — a league can only be joined once per person.',
        code: 'DUPLICATE_LEAGUE_CLAIM',
      },
      { status: 409 },
    )
  }
  const refusePayment = (gate: { code: string; message: string }) =>
    NextResponse.json(
      { error: gate.message, code: gate.code },
      { status: gate.code === 'LEAGUE_NOT_FOUND' ? 404 : 402 },
    )

  const refuseUsedUp = () => NextResponse.json({ error: 'Invite expired' }, { status: 410 })

  /**
   * A team in a league created on AllFantasy is keyed by its roster id (`LeagueTeam.externalId`),
   * not by an imported `sourceTeamId`, so the import match below never found it: the claim set
   * `claimedByUserId` and left the roster owned by its `open-slot-` placeholder — the manager
   * could see the draft and never pick. The seat writer takes every table together.
   */
  if (isNativePlatform(invite.league.platform)) {
    const result = await claimInTransaction(async (tx) => {
      // Inside the seat transaction, as the join route checks it.
      const paid = await assertPaidJoinAllowed({ leagueId: invite.leagueId, userId, tx })
      if (!paid.ok) return { ok: false as const, code: paid.code, message: paid.message, payment: true as const }
      const seat = await assignLeagueSeat(tx, { leagueId: invite.leagueId, rosterId: teamExternalId, userId })
      if (!seat.ok) return seat
      await linkDuesToRoster({ leagueId: invite.leagueId, userId, rosterId: seat.rosterId, tx })
      await tx.leagueManagerClaim.create({
        data: {
          leagueId: invite.leagueId,
          afUserId: userId,
          teamExternalId,
          platformUserId: userId,
          isConfirmed: true,
        },
      })
      await takeInviteUse(tx, invite)
      const draft = await tx.draftSession.findFirst({
        where: { leagueId: invite.leagueId },
        orderBy: CURRENT_DRAFT_SESSION_ORDER,
        select: { status: true },
      })
      return { ...seat, preDraft: !draftHasStarted(draft?.status) }
    })
    if (!result) return refuseUsedUp()
    if (!result.ok) {
      if ('payment' in result) return refusePayment(result)
      const status = result.code === 'ROSTER_NOT_FOUND' ? 404 : 409
      return NextResponse.json({ error: result.message }, { status })
    }
    notifyCommissionerOfInviteRankGap(invite.leagueId, userId)
    return NextResponse.json({ ok: true, leagueId: invite.leagueId, preDraft: result.preDraft })
  }

  const paid = await assertPaidJoinAllowed({ leagueId: invite.leagueId, userId })
  if (!paid.ok) return refusePayment(paid)

  const rosters = await prisma.roster.findMany({
    where: { leagueId: invite.leagueId },
    select: { id: true, platformUserId: true, playerData: true },
  })
  const rosterToClaim = rosters.find((roster) => {
    const playerData = roster.playerData as Record<string, unknown> | null
    const importData =
      playerData && typeof playerData.import === 'object' && playerData.import
        ? (playerData.import as Record<string, unknown>)
        : null
    const sourceTeamId = typeof importData?.sourceTeamId === 'string' ? importData.sourceTeamId.trim() : ''
    return sourceTeamId === teamExternalId
  })

  const claimed = await claimInTransaction(async (tx) => {
    await tx.leagueTeam.update({
      where: { id: team.id },
      data: {
        claimedByUserId: userId,
        isOrphan: false,
      },
    })
    if (rosterToClaim) {
      await tx.roster.update({
        where: { id: rosterToClaim.id },
        data: {
          platformUserId: userId,
          playerData: {
            ...((rosterToClaim.playerData as Record<string, unknown> | null) ?? {}),
            import: {
              ...((((rosterToClaim.playerData as Record<string, unknown> | null)?.import as Record<string, unknown> | null) ?? {})),
              afUserId: userId,
              claimedAt: new Date().toISOString(),
            },
          },
        },
      })
    }
    await tx.leagueManagerClaim.create({
      data: {
        leagueId: invite.leagueId,
        afUserId: userId,
        teamExternalId,
        platformUserId: team.platformUserId,
        isConfirmed: true,
      },
    })
    await tx.redraftLeagueMember.upsert({
      where: { leagueId_userId: { leagueId: invite.leagueId, userId } },
      create: { leagueId: invite.leagueId, userId, role: 'MEMBER' },
      update: {},
    })
    await takeInviteUse(tx, invite)
    return true
  })
  if (!claimed) return refuseUsedUp()
  if (rosterToClaim) await linkDuesToRoster({ leagueId: invite.leagueId, userId, rosterId: rosterToClaim.id })
  notifyCommissionerOfInviteRankGap(invite.leagueId, userId)

  return NextResponse.json({ ok: true, leagueId: invite.leagueId })
}
