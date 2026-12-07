import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { constantTimeEqual } from '@/lib/http/machineCredential'
import { settleDueParities } from '@/lib/core-app/commissioner/parityWorkflowService'
import { isAutoPostSweepDisabled, runStorylineAutoPost } from '@/lib/storyline-studio/storylineService'

export const dynamic = 'force-dynamic'
export const maxDuration = 45

export async function POST(request: Request) {
  const secret = process.env.COMMISSIONER_STAGING_CRON_SECRET
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== 'staging' || !secret || secret.length < 32) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (!constantTimeEqual(request.headers.get('authorization') ?? '', 'Bearer ' + secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const allowed = [...new Set((process.env.COMMISSIONER_STAGING_CRON_LEAGUE_IDS ?? '').split(',').map((id) => id.trim()).filter(Boolean))]
  if (!allowed.length || allowed.length > 20 || allowed.some((id) => !/^stage-chqa-[a-z0-9-]{1,52}$/.test(id))) {
    return NextResponse.json({ error: 'Invalid staging league scope' }, { status: 503 })
  }
  const leagues = await prisma.league.findMany({
    where: { id: { in: allowed }, userId: { startsWith: 'stage-chqa-' } },
    select: { id: true, platform: true, settings: true },
  })
  if (leagues.length !== allowed.length) return NextResponse.json({ error: 'Staging league scope is incomplete' }, { status: 503 })
  const now = new Date()
  const parity = await settleDueParities(now, 8000, allowed)
  const story = isAutoPostSweepDisabled() ? null : await runStorylineAutoPost({ now, budgetMs: 15000, listLeagues: async () => leagues })
  const result = { leagues: leagues.length, parity, story }
  const failed = parity.failed > 0 || !!story?.errors.length || story?.budgetStopped
  return NextResponse.json(result, { status: failed ? 503 : 200 })
}
