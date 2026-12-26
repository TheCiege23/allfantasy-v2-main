import { prisma } from '@/lib/prisma'

/**
 * Does Sleeper say this person runs the league?
 *
 * `is_owner` on `GET /league/{id}/users` is the ONLY answer Sleeper gives. The league object has no
 * `commissioner_id` and its metadata no `co_commissioners` (two multi-commissioner leagues read
 * 2026-12-24), so a check on those is always false. Every commissioner gets the same `true`, whether
 * they made the league or were added later: Sleeper does not say who is head and who is co.
 *
 * `undefined` means Sleeper did not say (no id, an unreadable list, or a person not in it). A caller
 * must then leave what is stored alone, never write `false`.
 */
export function sleeperSaysCommissioner(
  users: unknown,
  sleeperUserId: string | null | undefined,
): boolean | undefined {
  if (!sleeperUserId || !Array.isArray(users)) return undefined
  const me = users.find((u) => u != null && String((u as { user_id?: unknown }).user_id ?? '') === sleeperUserId)
  return me ? (me as { is_owner?: unknown }).is_owner === true : undefined
}

/**
 * Drop `League.isCommissioner` when a refresh shows the league's owner is no longer a commissioner.
 * That column is what a public listing's "Commissioner verified by Sleeper" reads.
 *
 * 🛑 ONLY EVER CLEARS. An import sets the flag; a refresh never does, so this cannot quietly fill in
 * leagues imported before the flag was saved. Those are `scripts/backfill-league-commissioner-flag.ts`.
 *
 * ⚠ A list with no commissioner on any team clears nothing. A failed `/users` read maps every team to
 * `false`, and a team's own flag heals on the next refresh where this one would not.
 */
export async function clearLapsedSleeperCommissioner(args: {
  leagueId: string
  rosters: ReadonlyArray<{ source_manager_id: string; is_commissioner?: boolean }>
  /** Sleeper manager id → AllFantasy account. */
  managerUserIds: ReadonlyMap<string, string>
}): Promise<void> {
  if (!args.rosters.some((r) => r.is_commissioner === true)) return
  const notCommissioners = args.rosters
    .filter((r) => r.is_commissioner === false)
    .map((r) => args.managerUserIds.get(r.source_manager_id))
    .filter((id): id is string => Boolean(id))
  if (notCommissioners.length === 0) return
  await prisma.league.updateMany({
    where: { id: args.leagueId, isCommissioner: true, userId: { in: notCommissioners } },
    data: { isCommissioner: false },
  })
}
