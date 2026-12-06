import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canCreateSurvivorInRelease, isSurvivorReleaseConcept, isSurvivorReleaseRestricted } from '@/lib/survivor/reservedRelease'
import { NextResponse } from 'next/server'
import { getLeagueCreateOptionsCatalog } from '@/lib/league-creation/options-catalog'

export const dynamic = 'force-dynamic'

export async function GET() {
  const catalog = await getLeagueCreateOptionsCatalog()
  const session = isSurvivorReleaseRestricted()
    ? (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    : null
  const removeReserved = <T,>(map: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(map).filter(([concept]) => !isSurvivorReleaseConcept(concept)))
  const visibleCatalog = canCreateSurvivorInRelease(session?.user?.id) ? catalog : {
    ...catalog,
    concepts: catalog.concepts.filter(concept => !isSurvivorReleaseConcept(concept.id)),
    allowedSportsByConcept: removeReserved(catalog.allowedSportsByConcept),
    allowedDraftTypesByConcept: removeReserved(catalog.allowedDraftTypesByConcept),
    allowedScoringPresetsByConceptSport: removeReserved(catalog.allowedScoringPresetsByConceptSport),
    teamCountOptionsByConceptSport: removeReserved(catalog.teamCountOptionsByConceptSport),
  }
  return NextResponse.json({ success: true, catalog: visibleCatalog }, {
    headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  })
}
