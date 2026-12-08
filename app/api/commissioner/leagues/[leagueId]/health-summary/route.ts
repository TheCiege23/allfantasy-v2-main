import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildLeagueHealthSummary, nudgeManagers, warnManager } from '@/lib/league-health/leagueHealthSummary'
import { readReturnPoll, startReturnPoll } from '@/lib/league-health/returnPoll'
import { prisma } from '@/lib/prisma'
import { readCommissionerHealthHistory } from '@/lib/core-app/commissioner/healthHistory'

export const dynamic = 'force-dynamic'

/**
 * GET — a league's health for its commissioner: the Settings hub's meter (hub/LeagueHealthCard) and the Decide tab's
 * redraft panel (components/decide/RedraftCommishHealth.tsx). Every league, AllFantasy or imported, every format.
 *
 * The score comes from lib/league-health/leagueHealthSummary.ts, the one function the
 * League Intelligence page uses too, so no two surfaces can disagree. Commissioners and co-commissioners.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params

  const refused = await commissionerAccessResponse(leagueId, userId, 'view')
  if (refused) return refused

  const body = await buildLeagueHealthSummary(leagueId, userId)
  if (!body) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  const measuredHistory = await readCommissionerHealthHistory(leagueId, body.score.available ? body.score.score : null).catch(() => [])
  const summary = measuredHistory.length ? { ...body, measuredHistory } : body
  // Between seasons, an AllFantasy league's "back next season?" poll (lib/league-health/returnPoll).
  // Not before the first season: nobody has played yet, so there is nobody to come back.
  if (body.phase === 'not_in_season' && body.source?.kind === 'native' && !body.firstSeason) {
    const row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }).catch(() => null)
    const returnPoll = row ? await readReturnPoll(leagueId, row.settings).catch(() => null) : null
    return NextResponse.json({ ...summary, returnPoll })
  }
  return NextResponse.json(summary)
}

/**
 * POST { rosterIds: string[] } — "Nudge" from the meter: tell those teams' managers their commissioner is checking in
 * (lib/league-health/leagueHealthSummary `nudgeManagers`). AllFantasy leagues only; once a day per manager. On this
 * path rather than a new route because the app sits at its route ceiling. Commissioners and co-commissioners with
 * the chat area (a nudge is a message to managers).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params

  const refused = await commissionerAccessResponse(leagueId, userId, 'chat')
  if (refused) return refused

  const body = (await req.json().catch(() => null)) as { rosterIds?: unknown; returnPoll?: unknown; warn?: unknown } | null
  // { returnPoll: 'start' } — ask the league who is back next season (2026-12-02). Same path, same chat-area gate:
  // it posts a poll to league chat. Reuses an open poll rather than posting a second.
  if (body?.returnPoll === 'start') {
    const started = await startReturnPoll(leagueId, userId)
    if (!started.ok) return NextResponse.json({ error: started.error }, { status: started.status })
    return NextResponse.json(started)
  }
  const rosterIds = Array.isArray(body?.rosterIds) ? body!.rosterIds.filter((v): v is string => typeof v === 'string') : []
  if (rosterIds.length === 0) return NextResponse.json({ error: 'Pick at least one team to nudge.' }, { status: 400 })

  // { rosterIds: [one], warn: '<message>' } — "Warn" (2026-12-05): the commissioner's own words to one manager,
  // once a week each. Same path and gate as a nudge, for the same reasons.
  if (typeof body?.warn === 'string') {
    if (rosterIds.length !== 1) return NextResponse.json({ error: 'Warn one manager at a time.' }, { status: 400 })
    const warned = await warnManager(leagueId, userId, rosterIds[0], body.warn)
    if (!warned) return NextResponse.json({ error: 'Warnings are for leagues AllFantasy runs.' }, { status: 400 })
    if ('error' in warned) return NextResponse.json({ error: warned.error }, { status: 400 })
    return NextResponse.json(warned)
  }

  const result = await nudgeManagers(leagueId, userId, rosterIds)
  if (!result) return NextResponse.json({ error: 'Nudges are for leagues AllFantasy runs.' }, { status: 400 })
  return NextResponse.json(result)
}
