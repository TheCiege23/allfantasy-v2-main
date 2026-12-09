/**
 * /api/leagues/[leagueId]/commissioner-hub — the "Needs you" list on Settings › Commissioner Hub
 * (owner's page review #16, Phase C).
 *
 * GET ?lang=en|es   commissioner / co-commissioner — `{ tasks: { cards, overflow }, extras, snapshot, roto }`
 *
 * `extras` (2026-12-02): what the Commissioner Hub's League care card needs for the editors that lived only on the
 * old /core/commissioner?league=X screen — automation recipes, public standings, the format template and the
 * waiver budget — plus the commissioner depth that gates automations there. Already computed by the same
 * `getCommissionerHub` call; nothing new is read.
 *
 * The same queue /core's one-league Commissioner Hub shows (lib/core-app/commissioner/tasks.ts via
 * `getCommissionerHub`), so a league reads the same in both places. /core redirects an AllFantasy
 * league's commissioner to the league page (app/core/(shell)/[[...screen]]/page.tsx), so before this
 * route that queue was never shown for those leagues at all.
 *
 * `issues` is passed empty: the shell's outstanding-issue detectors are a draft with a known date
 * (the hub's own seven-day calendar already lists it) and stale sync (an AllFantasy league has
 * nothing to sync). The access gate and the commissioner-depth gate run inside `getCommissionerHub`.
 *
 * Postgres only; no provider or AI call.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { getCommissionerHub } from '@/lib/core-app/commissionerHub'
import { commissionerAgendaData, commissionerSnapshotData } from '@/lib/core-app/commissioner/snapshotData'
import { resolveCommissionerOsDepth } from '@/lib/commissioner-ui/commissionerOsDepth'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ leagueId: string }> | { leagueId: string } }

export async function GET(req: NextRequest, ctx: Ctx) {
  const { leagueId } = await ctx.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(await canCommissionerAct(leagueId, userId, 'view'))) return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })

  const language = req.nextUrl.searchParams.get('lang') === 'es' ? 'es' : 'en'
  const depth = await resolveCommissionerOsDepth().catch(() => null)
  const now = new Date()
  const hub = await getCommissionerHub({ leagueId, userId, issues: [], depth, language, now }).catch(() => null)
  if (!hub) return NextResponse.json({ error: 'Could not read the commissioner queue' }, { status: 500 })
  if (!hub.allowed) return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })

  const extras = {
    recipes: hub.recipes,
    publicStandings: hub.publicStandings,
    formatTemplate: hub.formatTemplate ?? null,
    waiverBudget: hub.league.waiverBudget ?? null,
    depth: hub.depth ?? null,
  }
  const snapshot = depth?.unlocked === false ? null : commissionerSnapshotData(hub, now)
  return NextResponse.json({ tasks: hub.tasks, extras, snapshot, agenda: commissionerAgendaData(hub), roto: Boolean(hub.roto) }, { headers: { 'Cache-Control': 'private, no-store' } })
}
