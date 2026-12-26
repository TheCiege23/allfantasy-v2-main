/**
 * [UPDATED] GET/PUT: Commissioner roster settings (multi-sport: NFL + NBA).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { rosterTemplateTypeOf } from '@/lib/idp/idpLineup'
import { resolveLeagueMembership } from '@/lib/league-access'
import { saveCommissionerRoster } from '@/lib/roster-engine/saveCommissionerRoster'
import {
  checkCommissionerPermission,
  getLeagueRosterConfig,
  getRosterEngineRegistry,
} from '@/lib/roster-engine'
import {
  filterRosterTemplatesForProspectPolicy,
  isProspectStashSlotKey,
  sportSupportsProspectStash,
  leagueSupportsTaxiDevy,
  isTaxiDevySlot,
  isLongTermOnlySlot,
} from '@/lib/league-creation/prospectStashPolicy'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params
  /*
   * 🛑 MEMBER GATE. This GET returned the league to ANY signed-in user. It
   * computed the commissioner flag and handed it back as a FIELD for the UI to
   * branch on, and never refused on it — so naming any leagueId returned that
   * league's settings and team list, owner names included.
   *
   * ⚠ MEMBER-LEVEL, NOT COMMISSIONER-LEVEL, AND THAT IS LOAD-BEARING.
   * `LeagueDuesTrackerPanel` and `RosterSettingsEditor` fetch this, read
   * `isCommissioner` off the response, and render READ-ONLY for ordinary
   * members. Gating at commissioner level would close the hole and break every
   * non-commissioner in the league. The write handlers keep their own stricter
   * check; this one only has to exclude non-members.
   *
   * ⚠ BEFORE THE READ, not after. `resolveLeagueMembership` is the four-path
   * canonical predicate (owner, RedraftLeagueMember, roster-backed, claimed
   * team) and returns 401/404/403 itself, so a missing league and a league that
   * is not yours stay indistinguishable to the caller.
   */
  const membership = await resolveLeagueMembership(leagueId, session.user.id)
  if (!membership.ok) {
    return NextResponse.json(
      { error: membership.status === 404 ? 'Not found' : 'Forbidden' },
      { status: membership.status },
    )
  }

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true, sport: true, leagueType: true, leagueVariant: true, isDynasty: true } })
  if (!league) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const registry = getRosterEngineRegistry()
  if (!registry.isSupported(league.sport)) {
    return NextResponse.json({ error: `Roster settings not yet available for ${league.sport}` }, { status: 400 })
  }

  const service = registry.getService(league.sport)
  const permission = await checkCommissionerPermission(session.user.id, leagueId)
  const defaultTemplate = service.resolveDefaultTemplate(rosterTemplateTypeOf(league))
  const [config, unifiedConfig] = await Promise.all([
    service.getConfig(leagueId),
    getLeagueRosterConfig(leagueId),
  ])

  // NHL / MLB: do not OFFER taxi / prospect slots. A slot this league already has stays listed, so an
  // existing league's editor still renders and can reduce it.
  const currentSlots = config.slots ?? {}
  const supportsTaxiDevy = leagueSupportsTaxiDevy(league)
  const slotDefs = service.getSlots().filter((def) => {
    const existing = Number(currentSlots[def.key] ?? 0) > 0
    if (!supportsTaxiDevy && isLongTermOnlySlot(def.key)) return existing
    if (!sportSupportsProspectStash(league.sport) && isProspectStashSlotKey(def.key)) return existing
    return true
  })

  return NextResponse.json({
    config,
    unifiedConfig,
    slotDefs,
    templates: filterRosterTemplatesForProspectPolicy(league.sport, service.getTemplates()).map(template => supportsTaxiDevy ? template : { ...template, slots: Object.fromEntries(Object.entries(template.slots).filter(([key]) => !isTaxiDevySlot(key))) }),
    defaultTemplateKey: defaultTemplate.key,
    isCommissioner: permission.isCommissioner,
    roleAwareReadOnlyMode: permission.readOnly,
    sport: league.sport,
    leagueType: league.leagueType,
    leagueVariant: league.leagueVariant,
  })
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const result = await saveCommissionerRoster({
    leagueId,
    userId: session.user.id,
    body,
    templateKey: (body.templateKey as string) ?? 'custom',
    slots: body.slots,
    source: 'roster-settings',
  })
  if ('refused' in result) return result.refused
  return NextResponse.json({ ok: true, ...result.saved })
}
