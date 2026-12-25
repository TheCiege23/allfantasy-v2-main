/**
 * A college basketball prospect's NBA player, by id.
 *
 * ESPN keeps ONE athlete id from college to the NBA. Two stored sources that do not know about each other carry it:
 *
 *   - `DevyPlayer.id` is `espn:ncaab:<id>` (ESPN's college rosters, and CBBD's draft picks link to the same id);
 *   - `PlayerIdentityMap.espnId` on an NBA row is written from ESPN's NBA team rosters
 *     (lib/espn/proEspnHeadshotIngest.ts), matched there to our Rolling Insights player.
 *
 * Measured on production 2026-12-23: 51 of the 54 college players in the 2026 NBA draft have the same id on both
 * sides, each on exactly one NBA row, and each with the same name but for one "Jr.". The other 3 are on no NBA
 * roster ESPN lists.
 *
 * The answer is his ROLLING INSIGHTS id, because that is the id a native NBA league's rosters, pool and scoring use.
 *
 * 🛑 THE NAME ONLY EVER REFUSES. A name never finds a player here; it can only stop an id match that does not look
 * like the same person. Two NBA rows with one ESPN id, or a row with no Rolling Insights id, are refused too.
 */
import type { PrismaClient } from '@prisma/client'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import { C2C_LIFECYCLE_STATE } from '@/lib/merged-devy-c2c/types'
import { DEVY_LIFECYCLE_STATE, NBA_SIGNED_STATUS } from './types'

export const NCAAB_PROSPECT_ID_PREFIX = 'espn:ncaab:'
/** A college prospect the NBA has taken: drafted, or signed after going undrafted. */
export const TURNED_PRO_NBA = { sport: 'NCAAB', draftStatus: { in: ['drafted', NBA_SIGNED_STATUS] as string[] }, devyEligible: false }
const PROSPECT_ID = /^espn:ncaab:(\d+)$/

export type NbaLinkRefusal =
  /** ESPN lists him on no NBA roster we have read. He may simply not have signed yet: asked again next time. */
  | 'no_nba_player'
  /** An NBA row carries his id, but not the id our rosters use. */
  | 'no_roster_id'
  | 'more_than_one'
  | 'name_differs'

export type NbaProLinks = { proIdByProspect: Map<string, string>; refused: Map<string, NbaLinkRefusal> }

export async function resolveNbaProLinks(
  db: Pick<PrismaClient, 'playerIdentityMap'>,
  prospects: ReadonlyArray<{ id: string; name: string | null }>,
): Promise<NbaProLinks> {
  const out: NbaProLinks = { proIdByProspect: new Map(), refused: new Map() }
  const espnIdOf = new Map<string, string>()
  for (const p of prospects) {
    const id = PROSPECT_ID.exec(p.id)?.[1]
    if (id) espnIdOf.set(p.id, id)
  }
  if (!espnIdOf.size) return out

  const rows = await db.playerIdentityMap.findMany({
    where: { sport: 'NBA', espnId: { in: [...new Set(espnIdOf.values())] } },
    select: { espnId: true, rollingInsightsId: true, canonicalName: true },
  })
  for (const p of prospects) {
    const espnId = espnIdOf.get(p.id)
    if (!espnId) continue
    const mine = rows.filter((r) => r.espnId === espnId)
    const row = mine[0]
    if (!row) out.refused.set(p.id, 'no_nba_player')
    else if (mine.length > 1) out.refused.set(p.id, 'more_than_one')
    else if (!playerNamesAgree(p.name, row.canonicalName)) out.refused.set(p.id, 'name_differs')
    else if (!row.rollingInsightsId) out.refused.set(p.id, 'no_roster_id')
    else out.proIdByProspect.set(p.id, row.rollingInsightsId)
  }
  return out
}

/** Rights a team still holds over a player who is not on its pro roster yet. */
const HELD_STATES: string[] = [
  C2C_LIFECYCLE_STATE.COLLEGE_ACTIVE,
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_ACTIVE,
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_TAXI,
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_LOCKED,
  DEVY_LIFECYCLE_STATE.DECLARED,
  DEVY_LIFECYCLE_STATE.DRAFTED_RIGHTS_HELD,
  DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE,
]

type HeldNbaRookie = { rosterId: string; name: string }
type HeldRookieDb = Pick<PrismaClient, 'playerIdentityMap' | 'devyPlayer' | 'devyRights'>

/**
 * NBA rookies this league's teams already hold the rights to, keyed by NBA player id. He is somebody's player, so a
 * rookie draft must not offer him and nobody may claim him while his manager decides.
 *
 * Drafted, or signed after going undrafted. A prospect neither has happened to yet has no path to a pro roster through
 * his rights, so holding him back would lock him away from everyone.
 */
export async function heldNbaRookies(db: HeldRookieDb, leagueId: string): Promise<Map<string, HeldNbaRookie>> {
  const held = new Map<string, HeldNbaRookie>()
  const rights = await db.devyRights.findMany({
    where: { leagueId, state: { in: HELD_STATES }, devyPlayerId: { startsWith: NCAAB_PROSPECT_ID_PREFIX } },
    select: { rosterId: true, devyPlayerId: true, promotedProPlayerId: true },
  })
  if (!rights.length) return held
  const pros = await db.devyPlayer.findMany({
    where: { id: { in: [...new Set(rights.map((r) => r.devyPlayerId))] }, ...TURNED_PRO_NBA },
    select: { id: true, name: true },
  })
  if (!pros.length) return held
  const links = await resolveNbaProLinks(db, pros)
  const nameOf = new Map(pros.map((p) => [p.id, p.name]))
  for (const r of rights) {
    const name = nameOf.get(r.devyPlayerId)
    if (!name) continue
    for (const proId of [r.promotedProPlayerId, links.proIdByProspect.get(r.devyPlayerId)]) {
      if (proId) held.set(proId, { rosterId: r.rosterId, name })
    }
  }
  return held
}

/** Waivers and free agency: refuse a rookie whose rights a team in this league holds. NBA leagues only. */
export async function assertNotHeldNbaRookie(
  db: HeldRookieDb,
  input: { leagueId: string; sport: string | null | undefined; rosterId: string; playerId: string },
): Promise<void> {
  if (String(input.sport ?? '').toUpperCase() !== 'NBA') return
  const holder = (await heldNbaRookies(db, input.leagueId)).get(input.playerId)
  if (!holder) return
  throw new Error(
    holder.rosterId === input.rosterId
      ? `You already hold the rights to ${holder.name}. Promote him from your devy players instead.`
      : `Another team holds the devy rights to ${holder.name}.`,
  )
}
