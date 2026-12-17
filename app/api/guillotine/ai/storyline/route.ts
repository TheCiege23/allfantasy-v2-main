import { NextRequest, NextResponse } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import {
  generateEliminationPage,
  generateFinalStagePreview,
  generateChopWeekWaiverRecap,
  generateWeeklyGuillotineRecap,
} from '@/lib/guillotine/ai/storylineGenerator'
import { requireAfSub } from '@/lib/redraft/ai/requireAfSub'
import { eliminationIsInSeason, guillotineSeasonLeagueForMember } from '@/lib/guillotine/ai/seasonAccess'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  void req
  return NextResponse.json({ ok: true, message: 'Guilly storyline cron tick.' })
}

export async function POST(req: NextRequest) {
  const gate = await requireAfSub()
  if (gate instanceof Response) return gate
  const userId = gate

  let body: {
    seasonId?: string
    type?: 'weekly_recap' | 'elimination_page' | 'waiver_war' | 'finals_preview'
    scoringPeriod?: number
    eliminationId?: string
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const seasonId = body.seasonId?.trim()
  if (!seasonId) return NextResponse.json({ error: 'seasonId required' }, { status: 400 })

  // 2026-12-15: this route reads real chops, scores and waiver bids, and used to check only the caller's plan.
  // Not found and not yours read the same, so an id cannot be probed (lib/guillotine/ai/seasonAccess.ts).
  if (!(await guillotineSeasonLeagueForMember(seasonId, userId))) {
    return NextResponse.json({ error: 'Season not found' }, { status: 404 })
  }

  switch (body.type) {
    case 'elimination_page':
      if (!body.eliminationId) return NextResponse.json({ error: 'eliminationId required' }, { status: 400 })
      // The chop must be one of THIS season's, or a member of one league could read another's by id.
      if (!(await eliminationIsInSeason(seasonId, body.eliminationId))) {
        return NextResponse.json({ error: 'Season not found' }, { status: 404 })
      }
      return NextResponse.json({ storyline: await generateEliminationPage(body.eliminationId) })
    case 'waiver_war':
      if (body.scoringPeriod == null) return NextResponse.json({ error: 'scoringPeriod required' }, { status: 400 })
      return NextResponse.json({ storyline: await generateChopWeekWaiverRecap(seasonId, body.scoringPeriod) })
    case 'finals_preview':
      return NextResponse.json({ storyline: await generateFinalStagePreview(seasonId) })
    default:
      if (body.scoringPeriod == null) return NextResponse.json({ error: 'scoringPeriod required' }, { status: 400 })
      return NextResponse.json({ storyline: await generateWeeklyGuillotineRecap(seasonId, body.scoringPeriod) })
  }
}
