import { NextResponse, type NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { assertLeagueCommissioner } from '@/lib/league/league-access'
import { formatRulesLockedResponse, logFormatRulesChange } from '@/lib/league/formatRulesGuard'
import { prisma } from '@/lib/prisma'
import { kothBestBallSwitch } from '@/lib/king-of-the-hill/bestBall'
import { kothBonusHint } from '@/lib/king-of-the-hill/creation'
import { isKingOfTheHillLeague, kingOfTheHillRuleLines, readKingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { planKothRulesPatch, withKothRulesEdits } from '@/lib/king-of-the-hill/rulesPatch'
import { readKingOfTheHillHome } from '@/lib/king-of-the-hill/service'

export const dynamic = 'force-dynamic'

/**
 * The crown, for the league's own screens.
 *
 *   GET    any member: who the King is, the King's next game (`next`), where the member stands (`viewer`), the
 *          season's crown history, past champions, and the rules in force, with the season in plain words
 *          (`lines`), the same lines the create screen showed.
 *   PATCH  commissioner: the crown rule, the King's weekly bonus, how many players a dethroned King loses,
 *          and the two playoff switches. Best ball lineups too, but only before the draft (`bestBallSwitch`
 *          in the GET says whether). The base (Redraft or Keeper) is fixed at creation.
 *
 * A change is played from the next crown decision on: the bonus already riding on this week's matchup was
 * written when the King was last decided, and it stays as it was announced.
 */

async function userId() {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  return session?.user?.id ?? null
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const actor = await userId()
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const access = await resolveLeagueMembership(leagueId, actor)
  if (!access.ok) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  try {
    const status = await readKingOfTheHillHome(leagueId, actor)
    if (!status) return NextResponse.json({ error: 'This is not a King of the Hill league.' }, { status: 404 })
    const gate = await assertLeagueCommissioner(leagueId, actor, 'league')
    return NextResponse.json({ ...status, lines: kingOfTheHillRuleLines(status.rules), canEdit: gate.ok, ...(gate.ok ? { bonusHint: kothBonusHint(gate.league.sport), bestBallSwitch: kothBestBallSwitch(gate.league) } : {}) })
  } catch (error) {
    console.error('[king-of-the-hill] status failed', { leagueId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'King of the Hill is unavailable right now. Try again in a moment.' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const actor = await userId()
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const gate = await assertLeagueCommissioner(leagueId, actor, 'league')
  if (!gate.ok) return NextResponse.json({ error: gate.status === 404 ? 'League not found' : 'Only the commissioner can change the King of the Hill rules.' }, { status: gate.status })
  if (!isKingOfTheHillLeague(gate.league)) return NextResponse.json({ error: 'This is not a King of the Hill league.' }, { status: 400 })
  const locked = await formatRulesLockedResponse(leagueId)
  if (locked) return locked

  const body = await req.json().catch(() => null)
  const current = readKingOfTheHillRules(gate.league.settings)
  const plan = planKothRulesPatch(current, body, kothBestBallSwitch(gate.league))
  if (!plan.ok) return NextResponse.json({ error: plan.error, field: plan.field }, { status: 400 })
  if (plan.changed.length === 0) {
    return NextResponse.json({ rules: current, lines: kingOfTheHillRuleLines(current), changed: [] })
  }

  const revised = withKothRulesEdits(gate.league.settings, plan.edits)
  await prisma.league.update({ where: { id: leagueId }, data: { settings: revised as Prisma.InputJsonValue } })
  await logFormatRulesChange({ leagueId, userId: actor, format: 'king_of_the_hill', fields: plan.changed })

  const rules = readKingOfTheHillRules(revised)
  return NextResponse.json({ rules, lines: kingOfTheHillRuleLines(rules), changed: plan.changed })
}
