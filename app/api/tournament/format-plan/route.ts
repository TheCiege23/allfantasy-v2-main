import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { seasonFormatPlanSchema } from '@/lib/tournament/seasonFormatPlanSchema'
import { saveSeasonFormatPlan } from '@/lib/tournament/seasonFormatPlanStore'

const submission = z.object({
  config: seasonFormatPlanSchema,
  saved: z.object({ tournamentId: z.string().min(1).max(200), revision: z.string().datetime() }).strict().optional(),
}).strict()

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in to save a tournament plan.' }, { status: 401 })
  const parsed = submission.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the tournament settings.' }, { status: 400 })
  const tournamentId = await saveSeasonFormatPlan(userId, parsed.data.config, parsed.data.saved)
  if (!tournamentId) return NextResponse.json({ error: 'This plan changed or is unavailable. Reload before saving.' }, { status: 409 })
  return NextResponse.json({ tournamentId }, { status: parsed.data.saved ? 200 : 201 })
}
