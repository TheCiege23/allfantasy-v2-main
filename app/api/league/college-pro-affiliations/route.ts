import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { readLeaguePair, teamsOf } from '@/lib/league/collegePro/leaguePair'
import { COLLEGE_PRO_AFFILIATIONS_KEY, readCollegeAffiliations } from '@/lib/league/collegePro/affiliations'
import { MAX_NATIVE_TEAMS } from '@/lib/league/teamCountLimits'

export const dynamic = 'force-dynamic'

export async function PATCH(request: Request) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null)
  const proId = typeof body?.leagueId === 'string' ? body.leagueId.trim() : ''
  const updates = readCollegeAffiliations(body?.affiliations)
  const entries = Object.entries(updates)
  if (!proId || !body?.affiliations || entries.length < 1 || entries.length > MAX_NATIVE_TEAMS ||
    entries.length !== Object.keys(body.affiliations).length) {
    return NextResponse.json({ error: 'Send at least one valid College team assignment.' }, { status: 400 })
  }
  if (!(await canCommissionerAct(proId, userId, 'league'))) {
    return NextResponse.json({ error: 'League commissioner access is required.' }, { status: 403 })
  }

  const outcome = await prisma.$transaction(async (tx) => {
    const select = { id: true, platform: true, platformLeagueId: true, settings: true }
    const initial = await tx.league.findUnique({ where: { id: proId }, select })
    const linked = readLeaguePair(initial?.settings)
    if (linked?.role !== 'pro') return { status: 409, error: 'Link the Pro and College leagues first.' }
    await tx.$queryRaw`SELECT id FROM leagues WHERE id IN (${proId}, ${linked.otherLeagueId}) ORDER BY id FOR UPDATE`
    const halves = await tx.league.findMany({ where: { id: { in: [proId, linked.otherLeagueId] } }, select })
    const pro = halves.find((half) => half.id === proId)
    const college = halves.find((half) => half.id === linked.otherLeagueId)
    const pair = readLeaguePair(pro?.settings)
    const reverse = readLeaguePair(college?.settings)
    if (!pro || !college || pair?.role !== 'pro' || pair.otherLeagueId !== college.id || reverse?.role !== 'college' ||
        reverse.otherLeagueId !== proId || reverse.linkedByUserId !== pair.linkedByUserId) {
      return { status: 409, error: 'This league pair changed. Reload and try again.' }
    }
    const [proTeams, collegeTeams] = await Promise.all([teamsOf(pro, tx), teamsOf(college, tx)])
    const proKeys = new Set(proTeams.keyed.map(({ key }) => key))
    const collegeKeys = new Set(collegeTeams.keyed.map(({ key }) => key))
    if (entries.some(([collegeKey, proKey]) => !collegeKeys.has(collegeKey) || (proKey !== null && !proKeys.has(proKey)))) {
      return { status: 409, error: 'A team is missing from the latest import. Refresh the imports and reload this page.' }
    }
    const settings = (pro.settings ?? {}) as Record<string, unknown>
    const affiliations = { ...readCollegeAffiliations(settings[COLLEGE_PRO_AFFILIATIONS_KEY]), ...updates }
    await tx.league.update({
      where: { id: proId }, data: { settings: { ...settings, [COLLEGE_PRO_AFFILIATIONS_KEY]: affiliations } as Prisma.InputJsonValue },
    })
    return { status: 200 }
  })
  return NextResponse.json(outcome.error ? { error: outcome.error } : { ok: true }, { status: outcome.status })
}
