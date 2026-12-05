import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { BlueprintOperationError } from '@/lib/tournament/seasonBlueprintStore'
import { assignSeasonRoomStaff, retrySeasonRoomUpdate } from '@/lib/tournament/seasonRoomOperations'

const key = z.string().regex(/^stage-[123]-league-[1-9][0-9]*$/)
const assignment = z.discriminatedUnion('action', [
  z.object({ action: z.literal('assign'), key, username: z.string().trim().min(1).max(80).nullable() }).strict(),
  z.object({ action: z.literal('retry_report'), key }).strict(),
])

export async function POST(request: Request, context: { params: Promise<{ tournamentId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  const { tournamentId } = await context.params
  const parsed = assignment.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Choose a room and a username.' }, { status: 400 })
  try {
    if (parsed.data.action === 'retry_report') {
      return NextResponse.json({ message: await retrySeasonRoomUpdate(tournamentId, session.user.id, parsed.data.key) })
    }
    await assignSeasonRoomStaff(tournamentId, session.user.id, parsed.data.key, parsed.data.username)
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof BlueprintOperationError) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
}
