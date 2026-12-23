import { NextResponse } from "next/server"
import { resolvePlatformUser } from "@/lib/platform/current-user"
import { closePollMessage, closeThreadMetadataPoll } from "@/lib/platform/chat-service"
import { getLeagueIdFromVirtualRoom, isLeagueVirtualRoom } from "@/lib/chat-core"
import { resolveLeagueAccess } from "@/lib/league-access"
import { prisma } from "@/lib/prisma"
import { takeMessageTurn } from "@/lib/chat-core/messageTurn"
import { PARITY_POLL_SUBTYPE } from "@/lib/core-app/commissioner/parityWorkflow"

/**
 * POST: close (resolve) a poll so no more votes can be cast.
 *
 * ⚠ THIS HAD THE SAME GAP AS THE VOTE ROUTE BESIDE IT: no league branch, so
 * `closePollMessage` looked for a `PlatformChatMessage` that a league poll is
 * not. Production holds 15 platform chat threads and all 15 are 'ai', so no
 * poll anybody posted could be closed early.
 *
 * ⚠ CLOSING IS NARROWER THAN VOTING. Reading gets you a vote; ending everyone
 * else's says otherwise. Only the person who asked the question, or a
 * commissioner, may close it.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export async function POST(
  _req: Request,
  props: { params: Promise<{ threadId: string; messageId: string }> }
) {
  const params = await props.params
  const user = await resolvePlatformUser()
  if (!user.appUserId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const threadId = decodeURIComponent(params.threadId)
  const messageId = decodeURIComponent(params.messageId)

  if (isLeagueVirtualRoom(threadId)) {
    const leagueId = getLeagueIdFromVirtualRoom(threadId)
    if (!leagueId) return NextResponse.json({ error: "Invalid league room" }, { status: 400 })

    const access = await resolveLeagueAccess(leagueId, user.appUserId)
    if (!access) return NextResponse.json({ error: "Not a member" }, { status: 403 })

    const row = await (prisma as any).leagueChatMessage.findUnique({
      where: { id: messageId },
      /*
       * ⚠ `userId`, NOT `senderUserId`. `LeagueChatMessage` has no `senderUserId` column (that is the
       * platform message's field name), and selecting it made Prisma reject the query — so closing
       * a league poll by hand answered 500 for everyone, author and commissioner alike.
       */
      select: { id: true, leagueId: true, userId: true, messageSubtype: true },
    })
    if (!row || row.leagueId !== leagueId) {
      return NextResponse.json({ error: "Message not found in this league" }, { status: 404 })
    }

    if (row.messageSubtype === PARITY_POLL_SUBTYPE) {
      return NextResponse.json({ error: 'Binding rule votes close at their published deadline.' }, { status: 409 })
    }

    const isAuthor = Boolean(row.userId) && row.userId === user.appUserId
    if (!isAuthor && !access.isCommissioner) {
      return NextResponse.json({ error: "Only the author or a commissioner can close this" }, { status: 403 })
    }

    /*
     * Idempotent: closing an already-closed poll is a no-op rather than an
     * error. Two commissioners tapping at once is not a failure worth surfacing.
     *
     * Read again inside the turn, so closing keeps the votes that were landing at that moment.
     */
    const closed = await takeMessageTurn("league", messageId, async (tx) => {
      const current = await tx.leagueChatMessage.findUnique({ where: { id: messageId }, select: { metadata: true } })
      const metadata = isRecord(current?.metadata) ? current.metadata : {}
      if (!isRecord(metadata.poll)) return false
      await tx.leagueChatMessage.update({
        where: { id: messageId },
        data: { metadata: { ...metadata, poll: { ...metadata.poll, closed: true } } },
      })
      return true
    })
    if (!closed) return NextResponse.json({ error: "That message is not a poll" }, { status: 400 })

    return NextResponse.json({ status: "ok" })
  }

  /*
   * A poll the composer posted into a DM or huddle lives in `metadata.poll` (2026-12-23). The older
   * kind below is JSON in the message body; "not a poll" here means "try that one".
   */
  const result = await closeThreadMetadataPoll(user.appUserId, threadId, messageId)
  if (result === "ok") return NextResponse.json({ status: "ok" })
  if (result === "forbidden") {
    return NextResponse.json({ error: "Only the person who posted this poll can close it" }, { status: 403 })
  }
  if (result === "not_member") return NextResponse.json({ error: "Not a member of this conversation" }, { status: 403 })
  if (result === "not_found") return NextResponse.json({ error: "Message not found in this conversation" }, { status: 404 })
  if (result === "failed") return NextResponse.json({ error: "Could not close poll" }, { status: 500 })

  const ok = await closePollMessage(user.appUserId, threadId, messageId)
  if (!ok) return NextResponse.json({ error: "Could not close poll" }, { status: 400 })

  return NextResponse.json({ status: "ok" })
}
