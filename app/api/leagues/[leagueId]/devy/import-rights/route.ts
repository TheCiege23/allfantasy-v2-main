/**
 * POST /api/leagues/[leagueId]/devy/import-rights — load a league's devy rosters from its sheet.
 *
 * Body: `{ csv: string, commit?: boolean }`. Without `commit` it is a PREVIEW: every row comes back
 * matched or with the reason it cannot be, and nothing is written. With `commit: true` the rows the
 * preview marked ready are written as devy rights. See `lib/devy/importedDevyRights.ts` for the rules.
 *
 * Any league member may call it; the plan itself limits a non-commissioner to their own team.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { assertLeagueMember } from '@/lib/league/league-access'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { runDevyRightsImport } from '@/lib/devy/importedDevyRightsRun'

export const dynamic = 'force-dynamic'

/** ~600 rows of a wide sheet is well under this; anything bigger is not a devy roster. */
const MAX_CSV_BYTES = 200_000

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in to import devy rosters.' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing league.' }, { status: 400 })

  const member = await assertLeagueMember(leagueId, userId)
  if (!member.ok) {
    return NextResponse.json({ error: member.status === 404 ? 'League not found.' : 'You are not in this league.' }, { status: member.status })
  }

  const body = (await req.json().catch(() => null)) as { csv?: unknown; commit?: unknown } | null
  const csv = typeof body?.csv === 'string' ? body.csv : ''
  if (!csv.trim()) return NextResponse.json({ error: 'Paste your devy sheet or choose a CSV file first.' }, { status: 400 })
  if (csv.length > MAX_CSV_BYTES) return NextResponse.json({ error: 'That sheet is too large. Split it and import it in parts.' }, { status: 413 })

  const isCommissioner = await canCommissionerAct(leagueId, userId, 'league').catch(() => false)
  try {
    const result = await runDevyRightsImport({ leagueId, userId, isCommissioner, csv, commit: body?.commit === true })
    return NextResponse.json({ ...result, isCommissioner })
  } catch {
    return NextResponse.json({ error: 'The import could not run just now. Nothing was saved — try again.' }, { status: 500 })
  }
}
