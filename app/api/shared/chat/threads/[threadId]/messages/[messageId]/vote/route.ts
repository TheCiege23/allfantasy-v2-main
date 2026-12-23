import { NextRequest, NextResponse } from "next/server"
import { resolvePlatformUser } from "@/lib/platform/current-user"
import { votePollMessage, voteThreadMetadataPoll } from "@/lib/platform/chat-service"
import { applyPollVote } from "@/lib/chat-core/messagePolls"
import { getLeagueIdFromVirtualRoom, isLeagueVirtualRoom } from "@/lib/chat-core"
import { resolveLeagueAccess } from "@/lib/league-access"
import { prisma } from "@/lib/prisma"
import { takeMessageTurn } from "@/lib/chat-core/messageTurn"
import { readPrediction } from "@/lib/league-chat/predictionPolls"
import { PARITY_POLL_SUBTYPE } from "@/lib/core-app/commissioner/parityWorkflow"

/**
 * POST: record a poll vote for the given option.
 * Body: { optionId: string } for a poll the composer posted (league chat, a DM, a huddle), or
 * { optionIndex: number } for the older poll kept as JSON in a platform message's body.
 *
 * 🛑 A DM OR HUDDLE POLL IS VOTED ON BY `optionId` TOO (2026-12-23). The composer writes the same
 * `metadata.poll` there as in a league, and the drawer sends `{ optionId }` for it. This route
 * demanded `optionIndex` for anything that was not a league room, so every vote in a DM or huddle
 * answered 400 and the drawer said "Could not record vote" (owner: "neither are the polls").
 *
 * ⚠ THIS ROUTE HAD NO LEAGUE BRANCH, SO NO POLL A PERSON POSTED COULD BE VOTED
 * ON. Every other route beside it — reactions, pin, unpin — resolves a
 * `league:<id>` virtual room against `LeagueChatMessage`. This one went straight
 * to `votePollMessage`, which needs a `PlatformChatThreadMember` row and a
 * `PlatformChatMessage` of type 'poll'. Production holds 15 platform chat
 * threads and all 15 are 'ai', so this endpoint answered 400 for every real
 * poll and had no caller to notice.
 *
 * ⚠ THE TWO POLL SHAPES ARE NOT THE SAME. A platform poll is
 * `{ options: string[], votes: Record<index, ids> }` and is addressed by index.
 * A league poll is `{ options: [{ id, text, votes: string[] }] }` and is
 * addressed by option id, because its options carry their own ids and an index
 * into an array that another writer may reorder is not a stable handle on a
 * choice somebody made.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ threadId: string; messageId: string }> }
) {
  const params = await props.params
  const user = await resolvePlatformUser()
  if (!user.appUserId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const threadId = decodeURIComponent(params.threadId)
  const messageId = decodeURIComponent(params.messageId)
  const body = await req.json().catch(() => ({}))

  if (isLeagueVirtualRoom(threadId)) {
    const leagueId = getLeagueIdFromVirtualRoom(threadId)
    if (!leagueId) return NextResponse.json({ error: "Invalid league room" }, { status: 400 })

    /*
     * The same predicate that let this reader see the message. Voting in a poll
     * you can already read is not a wider permission than reading it.
     */
    const access = await resolveLeagueAccess(leagueId, user.appUserId)
    if (!access) return NextResponse.json({ error: "Not a member" }, { status: 403 })

    const optionId = typeof body?.optionId === "string" ? body.optionId.trim() : ""
    if (!optionId) {
      return NextResponse.json({ error: "optionId required for a league poll" }, { status: 400 })
    }

    const row = await (prisma as any).leagueChatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, leagueId: true, metadata: true, messageSubtype: true },
    })
    if (!row || row.leagueId !== leagueId) {
      return NextResponse.json({ error: "Message not found in this league" }, { status: 404 })
    }

    if (row.messageSubtype === PARITY_POLL_SUBTYPE) {
      const { voteBindingRulePoll } = await import('@/lib/core-app/commissioner/parityWorkflowService')
      const status = await voteBindingRulePoll(leagueId, messageId, user.appUserId, optionId)
      if (status !== 200) {
        return NextResponse.json({ error: status === 403 ? 'Only eligible league managers can vote.' : 'This rule vote is closed or unavailable.' }, { status })
      }
      return NextResponse.json({ status: 'ok' })
    }

    /*
     * A prediction poll also closes at its matchup's kickoff. `closeAt` carries the slate's first
     * kickoff when it was known at posting time; the matchup's own status is the backstop, so a
     * schedule that moved — or was never known — cannot leave a pick open once scoring starts.
     * Which matchup a poll is about never changes, so it is safe to look up before the turn below.
     */
    const prediction = readPrediction(row.metadata)
    let kickedOff = false
    if (prediction) {
      const matchup = await (prisma as any).redraftMatchup.findUnique({
        where: { id: prediction.matchupId },
        select: { leagueId: true, status: true },
      })
      kickedOff = !matchup || matchup.leagueId !== leagueId || matchup.status !== "scheduled"
    }

    /*
     * ⚠ THE DEADLINE IS ENFORCED HERE, NOT ONLY IN THE UI. The composer has
     * stored `closeAt` on every poll it has ever posted and nothing read it
     * back, so every poll ran forever. A device with a slow clock — or anything
     * that is not the drawer — must not be able to vote late, so the server
     * decides with its own clock and the UI's disabled state is a courtesy.
     *
     * `applyPollVote` is the whole voting rule (one vote per person, a tap on another option moves
     * it, a tap on your own withdraws it, `allowMultiple` touches only the option tapped). It is
     * shared with the DM and huddle branch below, so the two cannot drift apart.
     *
     * The poll is read again inside the turn: `row` above may already be missing somebody's vote.
     */
    const userId = user.appUserId
    const refusal = await takeMessageTurn("league", messageId, async (tx) => {
      const current = await tx.leagueChatMessage.findUnique({ where: { id: messageId }, select: { metadata: true } })
      const metadata = isRecord(current?.metadata) ? current.metadata : {}
      const voted = applyPollVote(metadata.poll, optionId, userId)
      if (!voted.ok && voted.reason === "not_a_poll") return { error: "That message is not a poll", status: 400 }
      if (!voted.ok && voted.reason === "closed") return { error: "This poll is closed", status: 409 }
      if (kickedOff) return { error: "This matchup has kicked off — predictions are closed", status: 409 }
      if (!voted.ok) return { error: "No such option", status: 400 }
      await tx.leagueChatMessage.update({
        where: { id: messageId },
        data: { metadata: { ...metadata, poll: voted.poll } },
      })
      return null
    })
    if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status })

    return NextResponse.json({ status: "ok" })
  }

  /* A poll the composer posted into a DM or huddle: `metadata.poll`, addressed by option id. */
  const threadOptionId = typeof body?.optionId === "string" ? body.optionId.trim() : ""
  if (threadOptionId) {
    const result = await voteThreadMetadataPoll(user.appUserId, threadId, messageId, threadOptionId)
    if (result === "ok") return NextResponse.json({ status: "ok" })
    if (result === "closed") return NextResponse.json({ error: "This poll is closed" }, { status: 409 })
    if (result === "not_member") return NextResponse.json({ error: "Not a member of this conversation" }, { status: 403 })
    if (result === "not_found") return NextResponse.json({ error: "Message not found in this conversation" }, { status: 404 })
    if (result === "no_such_option") return NextResponse.json({ error: "No such option" }, { status: 400 })
    if (result === "not_a_poll") return NextResponse.json({ error: "That message is not a poll" }, { status: 400 })
    return NextResponse.json({ error: "Could not record vote" }, { status: 500 })
  }

  const optionIndex = Number(body?.optionIndex)
  if (!Number.isInteger(optionIndex) || optionIndex < 0) {
    return NextResponse.json({ error: "optionIndex required (non-negative integer)" }, { status: 400 })
  }

  const ok = await votePollMessage(user.appUserId, threadId, messageId, optionIndex)
  if (!ok) return NextResponse.json({ error: "Could not record vote" }, { status: 400 })

  return NextResponse.json({ status: "ok" })
}
