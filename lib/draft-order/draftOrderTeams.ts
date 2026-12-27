import { prisma } from '@/lib/prisma'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { buildRosterIdResolver } from '@/lib/league/league-settings-draft-sync'
import { draftOrderCanChange, readSeats } from '@/lib/draft-order/manualDraftOrder'

export type DraftOrderTeamSlot = {
  position: number
  teamId: string | null
  teamName: string | null
  ownerName: string | null
  avatarUrl: string | null
  isEmpty: boolean
}

type TeamRow = {
  id: string
  externalId: string
  claimedByUserId: string | null
  platformUserId: string | null
  teamName: string | null
  ownerName: string | null
  avatarUrl: string | null
}

const emptySeat = (position: number): DraftOrderTeamSlot => ({ position, teamId: null, teamName: null, ownerName: null, avatarUrl: null, isEmpty: true })
const teamSeat = (team: TeamRow, position: number): DraftOrderTeamSlot => ({
  position, teamId: team.id, teamName: team.teamName ?? null, ownerName: team.ownerName ?? null, avatarUrl: team.avatarUrl ?? null, isEmpty: false,
})

/**
 * The draft order as the Draft settings screen lists it.
 *
 * 🛑 THE SCREEN AND THE BOARD COULD LIST TWO DIFFERENT ORDERS (2026-12-27). With no saved order the screen fell back to
 * the teams sorted by an internal id, while the board seats them by seat number; and after a league changed size the
 * saved order named rosters, which the screen could not read. The board's own order comes first now, so what a
 * commissioner sees, and starts from when setting the order by hand, is what the draft will use.
 *
 * Then the saved `LeagueSettings.draftOrderSlots`, then the current teams, then empty seats up to the league size.
 */
export async function loadDraftOrderTeams(
  leagueId: string,
  savedSlots: unknown,
  leagueSize: number | null,
  board: { slotOrder: unknown; status: string } | null = null,
): Promise<DraftOrderTeamSlot[]> {
  const teams: TeamRow[] = await prisma.leagueTeam.findMany({
    where: { leagueId, ...CURRENT_TEAMS },
    select: { id: true, externalId: true, claimedByUserId: true, platformUserId: true, teamName: true, ownerName: true, avatarUrl: true },
    orderBy: { externalId: 'asc' },
  })
  const out: DraftOrderTeamSlot[] = []
  const used = new Set<string>()
  const add = (team: TeamRow | undefined) => {
    if (!team || used.has(team.id)) return false
    used.add(team.id)
    out.push(teamSeat(team, out.length + 1))
    return true
  }

  const seats = readSeats(board?.slotOrder)
  if (seats.length > 0) {
    let byRoster = new Map(teams.map((t) => [t.externalId, t]))
    // A native team's externalId IS its roster id. Only an imported league needs the rosters read to match them.
    if (seats.some((s) => !byRoster.has(s.rosterId) && !s.rosterId.startsWith('placeholder-'))) {
      const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } })
      const rosterOf = buildRosterIdResolver(rosters, teams)
      byRoster = new Map(teams.flatMap((t) => { const id = rosterOf(t.id); return id ? [[id, t] as const] : [] }))
    }
    if (seats.some((s) => byRoster.has(s.rosterId))) {
      const unseated = teams.filter((t) => !seats.some((s) => byRoster.get(s.rosterId)?.id === t.id))
      const open = draftOrderCanChange(board?.status)
      for (const seat of seats) {
        if (add(byRoster.get(seat.rosterId))) continue
        // A team that joined since the board was last built takes the first open seat, as the board will seat it.
        if (seat.rosterId.startsWith('placeholder-') && add(unseated.shift())) continue
        // Every other seat keeps its number while the order can still change; a finished draft lists only its teams.
        if (open) out.push(emptySeat(out.length + 1))
      }
    }
  }

  if (used.size === 0 && Array.isArray(savedSlots)) {
    // `ownerId` is a team id, or a roster id when a resize wrote it (lib/league/resizeNativeLeague.ts).
    const byId = new Map(teams.flatMap((t) => [[t.id, t] as const, [t.externalId, t] as const]))
    const sorted = [...savedSlots]
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .sort((a, b) => Number(a.slot ?? 0) - Number(b.slot ?? 0))
    for (const row of sorted) add(typeof row.ownerId === 'string' ? byId.get(row.ownerId) : undefined)
  }
  for (const team of teams) add(team)

  const size = typeof leagueSize === 'number' && leagueSize > 0 ? leagueSize : out.length
  while (out.length < size) out.push(emptySeat(out.length + 1))
  return out
}
