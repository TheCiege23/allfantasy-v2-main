import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { BlueprintOperationError } from '@/lib/tournament/seasonBlueprintStore'
import { confirmSeasonOffseason } from '@/lib/tournament/seasonOffseason'

const receiptId = z.string().min(1).max(100)
const confirmation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enter_offseason'), decisionId: receiptId, reportId: receiptId, confirmed: z.literal(true) }).strict(),
  z.object({ action: z.literal('prepare_next_season'), archiveId: receiptId, confirmed: z.literal(true) }).strict(),
])

export async function POST(request: Request, { params }: { params: Promise<{ tournamentId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  const input = confirmation.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Review and confirm the tournament change.' }, { status: 400 })
  try {
    const { tournamentId } = await params
    return NextResponse.json(await confirmSeasonOffseason(tournamentId, session.user.id, input.data))
  } catch (error) {
    if (error instanceof BlueprintOperationError) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
}
