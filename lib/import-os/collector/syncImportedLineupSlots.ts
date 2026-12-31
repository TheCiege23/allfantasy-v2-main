import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { redraftSlotChanges } from '@/lib/league-runtime/redraftSlotType'

type Row = { id: string; playerId: string; position: string | null; slotType: string }

/**
 * Bring one imported league's season copy in line with the lineup its platform just sent: starter, bench,
 * injured reserve or taxi on each `RedraftRosterPlayer`. Returns how many players it moved.
 *
 * 🛑 THE GAP THIS CLOSES. The slot was written once, when a player was added, and nothing followed the manager's
 * lineup after that. Measured on production 2026-12-30: 91,107 of 428,836 live rows were in the wrong place, in
 * 1,022 of 1,217 imported leagues. 39,928 starters read as benched and 31,572 bench players as starting, to
 * Chimmy, the War Rooms, the Season Hub and the "still in your starting lineup" alert. Fantrax was at zero: it has
 * its own copy of this step (./syncFantraxRedraftLineups.ts).
 *
 * ⚠ THE SQL FINDS ROWS, THE RULE DECIDES. The query returns only rows the platform's lineup does not confirm (the
 * player is not on the list his stored slot names), so a league where nobody moved returns nothing: 0.6 ms for a
 * typical league on production, 3 ms for the largest. `redraftSlotChanges` then decides each one, with the same
 * `slotTypeFor` that names a slot when the row is created.
 *
 * ⚠ A LINEUP SAVED ON ALLFANTASY IS NEVER OVERWRITTEN. Left alone, and checked again in the write itself: a league
 * hosted here, a league made official here (so every switched team), and any row that is not the import's own
 * (`acquisitionType`), which is how an AllFantasy waiver, trade or draft marks what it adds.
 *
 * ⚠ NO STARTERS LISTED MEANS "WE NEVER LEARNED", NOT "EVERYONE IS BENCHED". An adapter whose lineup read came back
 * empty stores `starters: []` (Fleaflicker does). A team that really starts nobody keeps its "0" markers, one for
 * each empty slot, and is followed.
 *
 * `SKIP LOCKED`, and `slotType` must still be what was read: a row somebody else is writing is left for the next sync.
 */
export async function syncImportedLineupSlots(leagueId: string): Promise<number> {
  const native = [...NATIVE_PLATFORM_VALUES]
  const rosters = await prisma.$queryRaw<Array<{ sections: unknown; rows: Row[] }>>`
    WITH lineup AS MATERIALIZED (
      SELECT g."redraftRosterId" AS "rosterId", g."playerData"->'lineup_sections' AS sections
      FROM leagues l
      JOIN rosters g ON g."leagueId" = l.id
      WHERE l.id = ${leagueId}
        AND lower(btrim(l.platform)) <> ALL(${native}::text[])
        AND l.settings::jsonb #>> '{switching,official}' IS NULL
        AND g."redraftRosterId" IS NOT NULL
        AND jsonb_typeof(g."playerData"->'lineup_sections') = 'object'
        AND CASE WHEN jsonb_typeof(g."playerData"->'starters') = 'array'
                 THEN jsonb_array_length(g."playerData"->'starters') > 0 ELSE false END)
    SELECT lineup.sections, unconfirmed.rows
    FROM lineup
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
               'id', p.id, 'playerId', p."playerId", 'position', p.position, 'slotType', p."slotType")) AS rows
      FROM redraft_roster_players p
      WHERE p."rosterId" = lineup."rosterId"
        AND p."droppedAt" IS NULL
        AND p."acquisitionType" = 'imported'
        AND NOT coalesce(
          lineup.sections->(CASE
            WHEN lower(btrim(p."slotType")) IN ('bench', 'bn') THEN 'bench'
            WHEN lower(btrim(p."slotType")) IN ('ir', 'reserve', 'il', 'il_plus', 'na') THEN 'ir'
            WHEN lower(btrim(p."slotType")) IN ('taxi', 'prospect', 'rights', 'minors') THEN 'taxi'
            WHEN lower(btrim(p."slotType")) = 'devy' THEN 'devy'
            ELSE 'starters' END) @> to_jsonb(p."playerId"), false)
    ) unconfirmed
    WHERE unconfirmed.rows IS NOT NULL
  `

  const changes = rosters.flatMap((roster) => redraftSlotChanges({ lineup_sections: roster.sections }, roster.rows))
  if (changes.length === 0) return 0

  return prisma.$executeRaw`
    WITH due AS (
      SELECT p.id, c.slot
      FROM unnest(${changes.map((c) => c.id)}::text[], ${changes.map((c) => c.from)}::text[], ${changes.map((c) => c.to)}::text[])
        AS c(id, was, slot)
      JOIN redraft_roster_players p ON p.id = c.id
      JOIN rosters g ON g."redraftRosterId" = p."rosterId" AND g."leagueId" = ${leagueId}
      JOIN leagues l ON l.id = g."leagueId"
      WHERE p."slotType" = c.was
        AND p."droppedAt" IS NULL
        AND p."acquisitionType" = 'imported'
        AND lower(btrim(l.platform)) <> ALL(${native}::text[])
        AND l.settings::jsonb #>> '{switching,official}' IS NULL
      FOR UPDATE OF p SKIP LOCKED)
    UPDATE redraft_roster_players x SET "slotType" = due.slot FROM due WHERE x.id = due.id
  `
}
