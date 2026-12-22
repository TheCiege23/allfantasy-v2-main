import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { assertLeagueMember } from '@/lib/league/league-access'
import { createLeagueTradeGrader, gradeDeal } from '@/lib/decision-os/trade/leagueTradeGrader'
import { gradeMultiTeamDeal, MAX_TRADE_TEAMS, multiTeamSides, TOO_MANY_TEAMS_REASON } from '@/lib/decision-os/trade/multiTeamTradeGrade'
import { resolveViewerLeagueRoster } from '@/lib/trade-intel/viewerLeagueRoster'
import {
  composerGradeInputs,
  suggestionGradeFrom,
  type ComposerAsset,
} from '@/lib/league-trade-engine/proposalPackageGrades'

export const dynamic = 'force-dynamic'

/**
 * POST — THE grade for the deal a manager is composing in "Propose a Trade" (2026-09-28), before it is
 * sent. The composer had none: a manager could send an offer every other screen would grade a D
 * without ever seeing a letter.
 *
 * A PREVIEW: `gradeDeal` on the league's own grader, from the viewer's side (they are the one sending
 * `give`), exactly as a pending offer or a partner suggestion is graded — no receipt is written per
 * checkbox. The proposal itself is still graded and receipted by the trade engine when it is sent.
 *
 * Membership is checked here (`assertLeagueMember`), which is what `createLeagueTradeGrader` requires
 * of its caller.
 *
 * TWO TEAMS: `{ give, get, partnerRosterId }` from the viewer's side, answered as `{ grade }`. The partner gives the other
 * team its own letter even when you ask only for picks, which name nobody.
 * THREE TO FIVE TEAMS (2026-12-02): `{ teams: [rosterId…], moves: [{ from, to, asset }] }`, answered as
 * `{ multi: { teams: [{ rosterId, grade }], fairness } }`: every team graded on what it sends against what it
 * gets, by the same grader (`multiTeamTradeGrade.ts`). More than five teams is refused in plain words.
 */

const MAX_ASSETS_PER_SIDE = 12
const MAX_MOVES = MAX_ASSETS_PER_SIDE * MAX_TRADE_TEAMS

function readAsset(item: unknown): ComposerAsset | null {
  if (!item || typeof item !== 'object') return null
  const a = item as Record<string, unknown>
  if (a.kind === 'player' && typeof a.id === 'string' && a.id.trim() && typeof a.name === 'string') {
    return { kind: 'player', id: a.id.trim(), name: a.name.trim() }
  }
  if (a.kind === 'pick' && typeof a.label === 'string') {
    const n = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)
    const id = typeof a.id === 'string' && a.id.trim() && a.id.length <= 200 ? a.id.trim() : null
    return { kind: 'pick', season: n(a.season), round: n(a.round), label: a.label.trim() || 'a draft pick', ...(id ? { id } : {}) }
  }
  if (a.kind === 'faab' && typeof a.amount === 'number' && Number.isFinite(a.amount) && a.amount >= 0) {
    return { kind: 'faab', amount: Math.floor(a.amount) }
  }
  return null
}

function readAssets(raw: unknown): ComposerAsset[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ASSETS_PER_SIDE) return null
  const out = raw.map(readAsset)
  return out.every((a): a is ComposerAsset => a != null) ? out : null
}

type Move = { fromRosterId: string; toRosterId: string; asset: ComposerAsset }

/** The 3 to 5 team request, or null when the body is not one. `tooMany` carries the plain refusal. */
function readMultiTeam(body: { teams?: unknown; moves?: unknown } | null): { teams: string[]; moves: Move[] } | { tooMany: true } | { invalid: true } | null {
  if (!body || !Array.isArray(body.teams)) return null
  const teams = [...new Set(body.teams.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim()))]
  if (teams.length > MAX_TRADE_TEAMS) return { tooMany: true }
  if (teams.length < 3 || teams.length !== body.teams.length) return { invalid: true }
  if (!Array.isArray(body.moves) || body.moves.length > MAX_MOVES) return { invalid: true }
  const moves: Move[] = []
  for (const raw of body.moves) {
    const m = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
    const asset = readAsset(m?.asset)
    if (!m || !asset || typeof m.from !== 'string' || typeof m.to !== 'string') return { invalid: true }
    moves.push({ fromRosterId: m.from, toRosterId: m.to, asset })
  }
  return { teams, moves }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })

  const body = (await req.json().catch(() => null)) as { give?: unknown; get?: unknown; partnerRosterId?: unknown; teams?: unknown; moves?: unknown } | null
  const multi = readMultiTeam(body)
  if (multi) {
    if ('tooMany' in multi) return NextResponse.json({ multi: { teams: [], fairness: null, reason: TOO_MANY_TEAMS_REASON } })
    if ('invalid' in multi) return NextResponse.json({ error: 'Invalid assets' }, { status: 400 })
    try {
      const [grader, viewer] = await Promise.all([
        createLeagueTradeGrader({ leagueId, userId }).catch(() => null),
        resolveViewerLeagueRoster(leagueId, userId).catch(() => null),
      ])
      const viewerRosterId = viewer?.ok ? viewer.roster.id : null
      const graded = await gradeMultiTeamDeal({
        sides: multiTeamSides(multi.teams, multi.moves, (moves) => composerGradeInputs(moves.map((m) => m.asset))),
        grade: (side) => gradeDeal(grader, { give: side.give, get: side.get, viewerSide: side.rosterId === viewerRosterId }),
      })
      return NextResponse.json({
        multi: {
          teams: graded.teams.map((t) => ({ rosterId: t.rosterId, grade: suggestionGradeFrom(t.grade) })),
          fairness: graded.fairness.kind === 'incomplete' ? null : { kind: graded.fairness.kind, label: graded.fairness.label },
        },
      })
    } catch {
      return NextResponse.json({ multi: { teams: [], fairness: null, reason: 'This trade could not be graded just now.' } })
    }
  }
  const give = readAssets(body?.give)
  const get = readAssets(body?.get)
  if (!give || !get) return NextResponse.json({ error: 'Invalid assets' }, { status: 400 })
  if (give.length === 0 || get.length === 0) {
    return NextResponse.json({ grade: { graded: false, reason: 'Add something to both sides to see the grade.' } })
  }

  try {
    const grader = await createLeagueTradeGrader({ leagueId, userId }).catch(() => null)
    // Matched against this league's own rosters; an id from anywhere else names no team.
    const partner = typeof body?.partnerRosterId === 'string' ? body.partnerRosterId : null
    const g = await gradeDeal(grader, { give: composerGradeInputs(give), get: composerGradeInputs(get), viewerSide: true, partner })
    return NextResponse.json({ grade: suggestionGradeFrom(g) })
  } catch {
    return NextResponse.json({ grade: { graded: false, reason: 'This trade could not be graded just now.' } })
  }
}
