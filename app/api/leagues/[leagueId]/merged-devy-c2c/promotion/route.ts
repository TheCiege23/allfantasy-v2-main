/**
 * Campus to Canton promotions: a college player who reached the pros moves to his manager's pro roster.
 *
 * GET    the drafted players this viewer may promote, each with the pro player he was matched to. A commissioner sees
 *        every team's. `?search=` finds pro players by name, for a commissioner choosing a match.
 * POST   promote one (rightsId + promotedProPlayerId). The id must be the match stored on the rights, whoever sends it.
 * PATCH  commissioner only: choose or change the match (rightsId + proPlayerId).
 *
 * Until 2026-12-24 the panel asked for a typed player id and POST used it as sent, so a manager holding any eligible
 * prospect could have put any NBA or NFL player on their roster.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { proPlayersById, searchProPlayers, type ProSport } from '@/lib/devy/proPlayerLookup'
import { setProMatch } from '@/lib/devy/promotion/DevyPromotionService'
import { DEVY_LIFECYCLE_STATE } from '@/lib/devy/types'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isRosterManagedBy } from '@/lib/league/rosterManager'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isC2CLeague } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import {
  checkC2CPromotionEligibility,
  executeC2CPromotion,
} from '@/lib/merged-devy-c2c/promotion/C2CPromotionService'
import { prisma } from '@/lib/prisma'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ leagueId: string }> }
type Viewer = { leagueId: string; userId: string; commissioner: boolean; sport: ProSport }

const { PROMOTION_ELIGIBLE, DRAFTED_RIGHTS_HELD } = DEVY_LIFECYCLE_STATE

function getSeasonYear(): number {
  const d = new Date()
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
}

const refuse = (error: string, status: number, code?: string) => NextResponse.json({ error, ...(code ? { code } : {}) }, { status })

async function viewerOf(ctx: Ctx): Promise<Viewer | NextResponse> {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return refuse('Unauthorized', 401)
  const { leagueId } = await ctx.params
  if (!leagueId) return refuse('Missing leagueId', 400)
  if (!(await canAccessLeagueDraft(leagueId, userId))) return refuse('Forbidden', 403)
  if (!(await isC2CLeague(leagueId))) return refuse('Not a C2C league', 404)
  const [league, commissioner] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } }),
    canCommissionerAct(leagueId, userId, 'league'),
  ])
  return { leagueId, userId, commissioner, sport: String(league?.sport).toUpperCase() === 'NBA' ? 'NBA' : 'NFL' }
}

/** The teams this user runs: as manager, accepted co-owner, or the claimed owner of the team on that roster. */
async function rostersRunBy({ leagueId, userId }: Viewer, rosters: Array<{ id: string; platformUserId: string; managerUserId: string | null }>) {
  const [coOwned, claimed] = await Promise.all([
    acceptedCoOwnerRosterId(leagueId, userId),
    prisma.leagueTeam.findMany({ where: { leagueId, claimedByUserId: userId }, select: { externalId: true } }),
  ])
  const claimedIds = new Set(claimed.map((t) => t.externalId))
  return new Set(rosters.filter((r) => isRosterManagedBy(r, userId) || r.id === coOwned || claimedIds.has(r.id)).map((r) => r.id))
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const viewer = await viewerOf(ctx)
  if (viewer instanceof NextResponse) return viewer
  const { leagueId, commissioner, sport } = viewer

  const search = req.nextUrl.searchParams.get('search')
  if (search !== null) {
    if (!commissioner) return refuse('Only the commissioner can choose the match', 403)
    return NextResponse.json({ players: await searchProPlayers(prisma, sport, search.slice(0, 60)) })
  }

  const rights = await prisma.devyRights.findMany({
    where: { leagueId, state: { in: [PROMOTION_ELIGIBLE, DRAFTED_RIGHTS_HELD] } },
    select: {
      id: true, rosterId: true, devyPlayerId: true, state: true, promotedProPlayerId: true,
      roster: { select: { id: true, platformUserId: true, managerUserId: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const mine = await rostersRunBy(viewer, rights.map((r) => r.roster))
  const visible = commissioner ? rights : rights.filter((r) => mine.has(r.rosterId))

  const [college, pros, teams] = await Promise.all([
    prisma.devyPlayer.findMany({
      where: { id: { in: [...new Set(visible.map((r) => r.devyPlayerId))] } },
      select: { id: true, name: true, position: true, school: true },
    }),
    proPlayersById(prisma, sport, visible.map((r) => r.promotedProPlayerId)),
    prisma.leagueTeam.findMany({
      where: { leagueId, externalId: { in: [...new Set(visible.map((r) => r.rosterId))] } },
      select: { externalId: true, teamName: true },
    }),
  ])
  const collegeById = new Map(college.map((p) => [p.id, p]))
  const teamNames = new Map(teams.map((t) => [t.externalId, t.teamName]))

  const seasonYear = getSeasonYear()
  const eligible = await Promise.all(visible.map(async (r) => {
    const matched = r.state === PROMOTION_ELIGIBLE && r.promotedProPlayerId ? r.promotedProPlayerId : null
    const check = matched ? await checkC2CPromotionEligibility({ leagueId, rosterId: r.rosterId, rightsId: r.id, seasonYear }) : null
    const prospect = collegeById.get(r.devyPlayerId)
    return {
      rightsId: r.id,
      rosterId: r.rosterId,
      teamName: teamNames.get(r.rosterId) ?? null,
      mine: mine.has(r.rosterId),
      college: prospect ? { name: prospect.name, position: prospect.position, school: prospect.school } : null,
      // A match we cannot name is still the match: its id is what a promotion must send back.
      pro: matched ? pros.get(matched) ?? { id: matched, name: prospect?.name ?? '', position: null, team: null } : null,
      blocked: !check || check.canPromote ? null : !check.rosterLegal ? 'full' : 'limit',
    }
  }))
  return NextResponse.json({ sport, commissioner, eligible })
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const viewer = await viewerOf(ctx)
  if (viewer instanceof NextResponse) return viewer
  const { leagueId, commissioner } = viewer

  const { rightsId, promotedProPlayerId } = await req.json().catch(() => ({}))
  if (!rightsId || !promotedProPlayerId) return refuse('rightsId and promotedProPlayerId required', 400)

  const right = await prisma.devyRights.findUnique({
    where: { id: String(rightsId) },
    include: { roster: { select: { id: true, platformUserId: true, managerUserId: true } } },
  })
  if (!right || right.leagueId !== leagueId) return refuse('Rights not found', 404)
  if (!commissioner && !(await rostersRunBy(viewer, [right.roster])).has(right.rosterId)) {
    return refuse('Only the rights holder or commissioner can promote', 403)
  }
  // The id comes from the browser: it confirms the stored match, it never picks a player.
  if (String(promotedProPlayerId) !== right.promotedProPlayerId) {
    return refuse('That is not the pro player matched to your prospect. Your commissioner can change the match.', 403, 'not_matched')
  }

  const eligibility = await checkC2CPromotionEligibility({ leagueId, rosterId: right.rosterId, rightsId: right.id, seasonYear: getSeasonYear() })
  if (!eligibility.canPromote) {
    return refuse(eligibility.reason ?? 'Cannot promote', 400, !eligibility.rosterLegal ? 'full' : !eligibility.underPromotionCap ? 'limit' : undefined)
  }
  // Always onto the roster: a promotion that moved only the rights would lose the player.
  const result = await executeC2CPromotion({ rightsId: right.id, promotedProPlayerId: right.promotedProPlayerId, addToRoster: true })
  if (!result.ok) return refuse(result.error ?? 'Cannot promote', 400)
  return NextResponse.json({ ok: true })
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const viewer = await viewerOf(ctx)
  if (viewer instanceof NextResponse) return viewer
  if (!viewer.commissioner) return refuse('Only the commissioner can choose the match', 403)

  const { rightsId, proPlayerId } = await req.json().catch(() => ({}))
  if (!rightsId || !proPlayerId) return refuse('rightsId and proPlayerId required', 400)
  const pro = (await proPlayersById(prisma, viewer.sport, [String(proPlayerId)])).get(String(proPlayerId))
  if (!pro) return refuse(`That is not an ${viewer.sport} player we know`, 400)

  const result = await setProMatch({ leagueId: viewer.leagueId, rightsId: String(rightsId), proPlayerId: pro.id })
  if (!result.ok) return refuse(result.error ?? 'The match was not saved', 400)
  return NextResponse.json({ ok: true, pro })
}
