import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { seasonFormatPlanSchema } from '@/lib/tournament/seasonFormatPlanSchema'
import { activateSeasonFormatPlan, saveSeasonFormatPlan } from '@/lib/tournament/seasonFormatPlanStore'

const submission = z.object({
  config: seasonFormatPlanSchema,
  saved: z.object({ tournamentId: z.string().min(1).max(200), revision: z.string().datetime() }).strict().optional(),
  activate: z.literal(true).optional(),
}).strict().refine(input => !input.activate || !!input.saved)

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in to save a tournament plan.' }, { status: 401 })
  const parsed = submission.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the tournament settings.' }, { status: 400 })
  const { config, saved, activate } = parsed.data
  const tournamentId = activate && saved
    ? await activateSeasonFormatPlan(userId, config, saved)
    : await saveSeasonFormatPlan(userId, config, saved)
  if (!tournamentId) return NextResponse.json({ error: 'This plan changed or is unavailable. Reload before saving.' }, { status: 409 })
  return NextResponse.json({ tournamentId }, { status: parsed.data.saved ? 200 : 201 })
}
