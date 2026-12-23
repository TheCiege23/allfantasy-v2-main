import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { takeMessageTurn } from "@/lib/chat-core/messageTurn"

export async function POST(req: NextRequest, props: { params: Promise<{ leagueId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const member = await prisma.bracketLeagueMember.findUnique({
    where: { leagueId_userId: { leagueId: params.leagueId, userId } },
  })
  if (!member) return NextResponse.json({ error: "Not a member" }, { status: 403 })

  const { messageId, optionIndex } = await req.json()
  if (!messageId || optionIndex === undefined || typeof optionIndex !== "number") {
    return NextResponse.json({ error: "messageId and optionIndex required" }, { status: 400 })
  }

  /* Read and written in one turn, or two people voting together keep only one of the votes. */
  const { error, votes } = await takeMessageTurn<{ error?: string; votes?: Record<string, string[]> }>("bracket", messageId, async (tx) => {
    const msg = await tx.bracketLeagueMessage.findUnique({
      where: { id: messageId },
    })
    if (!msg || msg.type !== "poll" || !msg.metadata || msg.leagueId !== params.leagueId) {
      return { error: "Not a valid poll in this league" }
    }

    const meta = msg.metadata as any
    const options = meta.options || []
    if (optionIndex < 0 || optionIndex >= options.length) return { error: "Invalid option index" }

    const next = meta.votes || {}
    for (const key of Object.keys(next)) {
      next[key] = (next[key] || []).filter((id: string) => id !== userId)
    }
    const optKey = String(optionIndex)
    if (!next[optKey]) next[optKey] = []
    next[optKey].push(userId)

    await tx.bracketLeagueMessage.update({
      where: { id: messageId },
      data: { metadata: { ...meta, votes: next } },
    })
    return { votes: next }
  })
  if (error) return NextResponse.json({ error }, { status: 400 })

  return NextResponse.json({ ok: true, votes })
}
