/**
 * GET /api/leagues/[leagueId]/guillotine/imported — the Guilly tab for an IMPORTED league, read from the
 * provider's own weekly scores (lib/guillotine/importedGuillyView.ts). A native Guilly league uses
 * ../summary instead; this answers 404 for it, and for a league that is not Guilly.
 *
 * GET is member-gated the same way ../summary is. For a commissioner it also carries `likelyChops`: teams whose
 * roster the provider cleared but never reported as chopped (lib/guillotine/importedLikelyChops.ts), for the tab's
 * "Mark as chopped?" card.
 *
 * POST `{ action: 'confirm_chop' | 'dismiss_chop', sourceTeamId, week }` — the commissioner's answer to that card
 * (lib/guillotine/importedLikelyChopsLoad.ts). Commissioner only (`canCommissionerAct … 'league'`, as the other
 * Guilly commissioner decisions in ../summary). It lives on this existing path, not its own route file, because
 * the app sits at the route-count ceiling (see ../summary and app/api/leagues/join/route.ts). Answers
 * `{ likelyChops }` as they stand after the write.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { loadImportedGuillyTab } from '@/lib/guillotine/importedGuillyHealthLoad'
import { prisma } from '@/lib/prisma'
import { loadImportedSurvivalOutlook } from '@/lib/guillotine/survivalOutlookLoad'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { confirmImportedChop, dismissImportedChop, loadImportedLikelyChops } from '@/lib/guillotine/importedLikelyChopsLoad'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  if (!(await canAccessLeagueDraft(leagueId, userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  try {
    const data = await loadImportedGuillyTab(leagueId)
    if (!data) return NextResponse.json({ error: 'Not an imported Guilly league' }, { status: 404 })
    // The viewer's own team, in the provider's roster ids the view is keyed by, so the survival board
    // (lib/guillotine/survivalBoardModel.ts) can say "you". Null for a member with no claimed team.
    const mine = await Promise.resolve()
      .then(() => prisma.leagueTeam.findFirst({ where: { leagueId, claimedByUserId: userId }, select: { externalId: true } }))
      .catch(() => null)
    // `?outlook=1` (the Matchup tab's survival board only): players and games left and the projection for
    // them, per team (lib/guillotine/survivalOutlookLoad.ts). Never fails the response.
    const outlook = req.nextUrl.searchParams?.get('outlook') === '1'
      ? { outlook: await loadImportedSurvivalOutlook(leagueId, data.view.week, data.view.standings.map((s) => s.rosterId), new Date(), { current: new Map(data.view.standings.map((s) => [s.rosterId, s.points])) }).catch(() => null) }
      : {}
    // Commissioners only: a member never sees "this team looks chopped" about a league-mate.
    const chops = (await canCommissionerAct(leagueId, userId, 'league').catch(() => false))
      ? { canConfirmChops: true, likelyChops: (await loadImportedLikelyChops(leagueId).catch(() => null)) ?? [] }
      : {}
    return NextResponse.json({ ...data, myRosterId: mine?.externalId != null ? String(mine.externalId) : null, ...outlook, ...chops })
  } catch (e) {
    console.error('[guillotine/imported GET]', e instanceof Error ? e.message : 'unknown error')
    return NextResponse.json({ error: 'Could not load the Guilly standings' }, { status: 500 })
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  if (!(await canCommissionerAct(leagueId, userId, 'league'))) {
    return NextResponse.json({ error: 'Only the commissioner can do this.' }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const action = body?.action
  const sourceTeamId = typeof body?.sourceTeamId === 'string' ? body.sourceTeamId.trim() : ''
  const week = body?.week
  if ((action !== 'confirm_chop' && action !== 'dismiss_chop') || !sourceTeamId || sourceTeamId.length > 64 ||
      typeof week !== 'number' || !Number.isInteger(week) || week < 1 || week > 30) {
    return NextResponse.json({ error: 'Send action (confirm_chop or dismiss_chop), sourceTeamId and week.' }, { status: 400 })
  }

  try {
    const input = { leagueId, userId, sourceTeamId, week }
    const result = action === 'confirm_chop' ? await confirmImportedChop(input) : await dismissImportedChop(input)
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json({ ok: true, likelyChops: result.likelyChops })
  } catch (e) {
    console.error('[guillotine/imported POST]', e instanceof Error ? e.message : 'unknown error')
    return NextResponse.json({ error: 'Could not save that. Try again.' }, { status: 500 })
  }
}
