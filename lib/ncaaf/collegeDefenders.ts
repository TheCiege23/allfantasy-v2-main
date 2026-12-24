import { prisma } from '@/lib/prisma'
import { DEFENSE_POSITIONS } from '@/lib/player-match/verifiedNameMatch'
import { normalizePlayerName } from '@/lib/team-abbrev'

/**
 * Which record a college defender's CFBD id belongs to.
 *
 * The scheduled bridge (`lib/sports-data/cfbdIdentityBridge.ts`) links from STAT LINES and wants the
 * exact position. Defenders fall through both: a backup has no stat line, and CFBD says "DL" where
 * Rolling Insights says "DE". Measured on production 2026-12-24, 5,329 of 7,504 active Rolling
 * Insights defenders carried no CFBD id, so nothing keyed on it (their ESPN photo first) reached them.
 *
 * Here the evidence is the current FBS roster: same name, same school, both defenders. That is safe
 * only because it is unique, so anything claimed twice, from either side, is left alone. On the same
 * day no two active defenders shared a name and a school.
 */

export type CollegeDefenderIdentity = {
  id: string
  canonicalName: string
  currentTeam: string | null
  position: string | null
  cfbdId: string | null
  rollingInsightsId: string | null
}

/** `riTeam`: the Rolling Insights name of his CFBD school, or null when the school has no match. */
export type RosterDefender = { cfbdId: string; name: string; riTeam: string | null }
export type CollegeDefenderLink = { id: string; cfbdId: string }

const LINK_BATCH = 1000

export async function loadCollegeDefenderIdentities(): Promise<CollegeDefenderIdentity[]> {
  return prisma.playerIdentityMap.findMany({
    where: { sport: 'NCAAF', position: { in: [...DEFENSE_POSITIONS] } },
    select: { id: true, canonicalName: true, currentTeam: true, position: true, cfbdId: true, rollingInsightsId: true },
  })
}

/** CFBD ids an identity already points at with no Rolling Insights row behind it. */
export function cfbdIdsWithoutRow(identities: readonly CollegeDefenderIdentity[]): Set<string> {
  return new Set(identities.flatMap((row) => (row.cfbdId && !row.rollingInsightsId ? [row.cfbdId] : [])))
}

/** Unlinked Rolling Insights identities, each with the one roster athlete he is. */
export function planCollegeDefenderLinks(
  roster: readonly RosterDefender[],
  identities: readonly CollegeDefenderIdentity[],
): CollegeDefenderLink[] {
  const keyOf = (name: string, team: string | null) => {
    const n = normalizePlayerName(name)
    const t = String(team ?? '').trim().toUpperCase()
    return n && t ? `${n}|${t}` : null
  }

  const owned = new Set(identities.flatMap((row) => (row.cfbdId ? [row.cfbdId] : [])))
  // null marks a key that two identities, or two athletes, share.
  const identityByKey = new Map<string, string | null>()
  for (const row of identities) {
    if (row.cfbdId || !row.rollingInsightsId) continue
    const key = keyOf(row.canonicalName, row.currentTeam)
    if (key) identityByKey.set(key, identityByKey.has(key) ? null : row.id)
  }

  const athleteByKey = new Map<string, string | null>()
  for (const athlete of roster) {
    const key = keyOf(athlete.name, athlete.riTeam)
    if (!key) continue
    const seen = athleteByKey.get(key)
    athleteByKey.set(key, seen === undefined || seen === athlete.cfbdId ? athlete.cfbdId : null)
  }

  const links: CollegeDefenderLink[] = []
  for (const [key, cfbdId] of athleteByKey) {
    const id = identityByKey.get(key)
    if (cfbdId && id && !owned.has(cfbdId)) links.push({ id, cfbdId })
  }
  return links
}

/** Fills an EMPTY `cfbdId` only, and never one another college identity already holds. */
export async function linkCollegeDefenders(links: readonly CollegeDefenderLink[]): Promise<number> {
  let linked = 0
  for (let i = 0; i < links.length; i += LINK_BATCH) {
    linked += await prisma.$executeRaw`
      WITH links AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(links.slice(i, i + LINK_BATCH))}::jsonb) AS l(id text, "cfbdId" text))
      UPDATE "PlayerIdentityMap" p SET "cfbdId"=l."cfbdId", "updatedAt"=NOW()
      FROM links l WHERE p.id=l.id AND p.sport='NCAAF' AND p."cfbdId" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "PlayerIdentityMap" other WHERE other.sport IN ('NCAAF','NCAAFB') AND other."cfbdId"=l."cfbdId")
    `
  }
  return linked
}
