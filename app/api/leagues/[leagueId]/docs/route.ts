/**
 * League docs and lore (2026-12-15): pages the commissioner writes for the league.
 *
 *   GET     any member                     → { docs, canEdit, remaining }
 *   POST    commissioner / co-commissioner → { kind?, title, body }      a new doc (201)
 *   PATCH   commissioner / co-commissioner → { id, kind?, title, body }  replace a doc's words
 *   DELETE  commissioner / co-commissioner → ?id=…                       delete a doc
 *
 * Signed out: 401. Not in the league: the membership check's own status, before anything is read.
 * A member who is not a commissioner can read and nothing else (403 on every write).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { LEAGUE_DOCS_MAX, parseLeagueDocInput, type LeagueDocsView } from '@/lib/league-docs/leagueDocs'
import { createLeagueDoc, deleteLeagueDoc, listLeagueDocs, updateLeagueDoc } from '@/lib/league-docs/leagueDocsService'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ leagueId: string }> }

type Gate = { ok: false; res: NextResponse } | { ok: true; leagueId: string; userId: string; canEdit: boolean }

async function gate(ctx: Ctx): Promise<Gate> {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return { ok: false, res: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { leagueId } = await ctx.params
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) {
    return { ok: false, res: NextResponse.json({ error: membership.status === 404 ? 'Not found' : 'Forbidden' }, { status: membership.status }) }
  }
  return { ok: true, leagueId, userId, canEdit: await canCommissionerAct(leagueId, userId, 'league') }
}

const forbidden = () => NextResponse.json({ error: 'Forbidden' }, { status: 403 })

export async function GET(_req: NextRequest, ctx: Ctx) {
  const g = await gate(ctx)
  if (!g.ok) return g.res
  const docs = await listLeagueDocs(g.leagueId)
  const view: LeagueDocsView = { docs, canEdit: g.canEdit, remaining: Math.max(0, LEAGUE_DOCS_MAX - docs.length) }
  return NextResponse.json(view)
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await gate(ctx)
  if (!g.ok) return g.res
  if (!g.canEdit) return forbidden()
  const parsed = parseLeagueDocInput(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const made = await createLeagueDoc(g.leagueId, g.userId, parsed.value)
  if (!made.ok) return NextResponse.json({ error: made.error }, { status: 409 })
  return NextResponse.json({ doc: made.doc }, { status: 201 })
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const g = await gate(ctx)
  if (!g.ok) return g.res
  if (!g.canEdit) return forbidden()
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 })
  const parsed = parseLeagueDocInput(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const saved = await updateLeagueDoc(g.leagueId, g.userId, id, parsed.value)
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 404 })
  return NextResponse.json({ doc: saved.doc })
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await gate(ctx)
  if (!g.ok) return g.res
  if (!g.canEdit) return forbidden()
  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 })
  const gone = await deleteLeagueDoc(g.leagueId, id)
  return gone ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'not_found' }, { status: 404 })
}
