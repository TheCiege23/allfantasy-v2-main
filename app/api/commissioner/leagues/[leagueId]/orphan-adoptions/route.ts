import { openTeamRosterIds } from '@/lib/orphan-marketplace/openTeamListings'
import { createPlatformNotification } from '@/lib/platform/notification-service'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { getServerSession } from "next-auth"
import { NextRequest, NextResponse } from "next/server"
import { authOptions } from "@/lib/auth"
import { trackDiscoveryOrphanAdoption } from "@/lib/discovery-analytics/server"
import {
  getOrphanAdoptionRequests,
  withOrphanAdoptionRequests,
  type OrphanAdoptionRequest,
} from "@/lib/orphan-marketplace"
import { prisma } from "@/lib/prisma"
import { assignLeagueSeat } from "@/lib/league/leagueSeats"

type SessionWithUser = { user?: { id?: string } } | null

export async function GET(req: NextRequest, props: { params: Promise<{ leagueId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as any)) as SessionWithUser
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const refused = await commissionerAccessResponse(params.leagueId, userId, 'view')
  if (refused) return refused

  const statusFilter = req.nextUrl.searchParams?.get("status")?.trim().toLowerCase() || ""

  const league = await prisma.league.findUnique({
    where: { id: params.leagueId },
    select: { settings: true },
  })
  if (!league) return NextResponse.json({ error: "League not found" }, { status: 404 })

  const requests = getOrphanAdoptionRequests(league.settings)
    .filter((request) => {
      if (!statusFilter) return true
      return request.status === statusFilter
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  return NextResponse.json({ ok: true, requests })
}

export async function PATCH(req: NextRequest, props: { params: Promise<{ leagueId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as any)) as SessionWithUser
  const commissionerId = session?.user?.id
  if (!commissionerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const refused = await commissionerAccessResponse(params.leagueId, commissionerId, 'league')
  if (refused) return refused

  const body = await req.json().catch(() => ({}))
  const requestId = typeof body?.requestId === "string" ? body.requestId.trim() : ""
  const decisionRaw = typeof body?.decision === "string" ? body.decision.trim().toLowerCase() : ""
  const commissionerNote = typeof body?.commissionerNote === "string" ? body.commissionerNote.trim().slice(0, 400) : ""
  const decision = decisionRaw === "approve" ? "approved" : decisionRaw === "reject" ? "rejected" : null

  if (!requestId || !decision) {
    return NextResponse.json({ error: "requestId and decision (approve|reject) are required." }, { status: 400 })
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const league = await tx.league.findUnique({
        where: { id: params.leagueId },
        select: { id: true, settings: true, updatedAt: true },
      })
      if (!league) throw new Error("League not found")

      const requests = getOrphanAdoptionRequests(league.settings)
      const idx = requests.findIndex((request) => request.id === requestId)
      if (idx < 0) throw new Error("Adoption request not found")

      const request = requests[idx]!
      if (request.status !== "pending") {
        throw new Error(`Request is already ${request.status}.`)
      }

      let resolvedRequest: OrphanAdoptionRequest = {
        ...request,
        status: decision,
        resolvedAt: new Date().toISOString(),
        resolvedBy: commissionerId,
        commissionerNote: commissionerNote || null,
      }

      if (decision === "approved") {
        const listing = await tx.findLeagueListing.findUnique({
          where: { leagueId_rosterId: { leagueId: params.leagueId, rosterId: request.rosterId } },
          select: { isActive: true },
        })
        if (listing?.isActive === false || !(await openTeamRosterIds(params.leagueId, [request.rosterId], tx)).has(request.rosterId)) {
          throw new Error('Roster is no longer open.')
        }

        // The one seat-assignment path (lib/league/leagueSeats.ts): it moves the Roster, the
        // LeagueTeam AND, after the draft, RedraftRoster.ownerId. This route used to write only the
        // first two, so an adopted native redraft team stayed owned by the orphan key for the season.
        const seat = await assignLeagueSeat(tx, {
          leagueId: params.leagueId,
          rosterId: request.rosterId,
          userId: request.userId,
        })
        if (!seat.ok) {
          throw new Error(
            seat.code === "ALREADY_HOLDS_ROSTER" ? "Requester already manages a team in this league." : seat.message,
          )
        }

        await tx.findLeagueListing.updateMany({
          where: { leagueId: params.leagueId, rosterId: request.rosterId, isActive: true },
          data: { isActive: false },
        })

        // Auto-close other pending requests for the same roster.
        for (let i = 0; i < requests.length; i += 1) {
          const row = requests[i]
          if (!row || row.id === request.id) continue
          if (row.rosterId === request.rosterId && row.status === "pending") {
            requests[i] = {
              ...row,
              status: "rejected",
              resolvedAt: resolvedRequest.resolvedAt,
              resolvedBy: commissionerId,
              commissionerNote: "Another request for this roster was approved.",
            }
          }
        }
      }

      requests[idx] = resolvedRequest
      const saved = await tx.league.updateMany({
        where: { id: params.leagueId, updatedAt: league.updatedAt },
        data: { settings: withOrphanAdoptionRequests(league.settings, requests) as any },
      })

      if (!saved.count) throw new Error('The league changed. Try reviewing the request again.')
      return resolvedRequest
    })

    // The seat and listing have committed. A delivery outage must not prompt
    // the commissioner to repeat a successful adoption.
    const delivery = await Promise.allSettled([
      result.status === 'approved'
        ? trackDiscoveryOrphanAdoption(
            { leagueId: params.leagueId, rosterId: result.rosterId, userId: result.userId },
            { commissionerId, source: 'orphan_adoptions_route' }
          )
        : undefined,
      createPlatformNotification({
        userId: result.userId,
        leagueId: params.leagueId,
        type: 'orphan_team_request_resolved',
        title: result.status === 'approved' ? 'Your open team request was approved' : 'Your open team request was declined',
        sourceKey: 'orphan-team-resolved:' + result.id,
        meta: { actionHref: result.status === 'approved' ? '/league/' + encodeURIComponent(params.leagueId) : '/find-league?view=open-teams' },
      }),
    ])
    for (const [index, item] of delivery.entries()) {
      if (item.status === 'rejected') console.warn('[orphan-adoption] committed but follow-up failed', index === 0 ? 'analytics' : 'notification')
    }
    return NextResponse.json({ ok: true, request: result, notificationFailed: delivery[1].status === 'rejected' })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to review orphan adoption request."
    const status = /not found|no longer exists/i.test(message) ? 404 : /already|no longer open|already manages|league changed/i.test(message) ? 409 : 400
    return NextResponse.json({ error: message }, { status })
  }
}

