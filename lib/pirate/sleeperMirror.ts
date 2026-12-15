import type { LeagueScoreboard } from '@/lib/core-app/leagueScoreboard'

export type MirrorPlayer = { name: string; position: string | null; points: number | null }
export type MirrorSide = {
  id: string; name: string; avatar: string | null; mine: boolean; points: number | null
  record: string | null; seasonPoints: number | null; rank: number | null; starters: MirrorPlayer[]
}
export type PirateMirror = {
  week: number; season: number; current: number | null; weeks: number[]
  games: [string, string][]; teams: MirrorSide[]; syncedAt: string | null
}

type Seat = {
  externalId: string; teamName: string; wins: number; losses: number; ties: number
  pointsFor: number; currentRank: number | null; avatarUrl?: string | null
}

// Sleeper keys both matchups and weekly scoring by roster number. A claimed
// team's AllFantasy user id, display name and array position are not stable keys.
export function buildPirateMirror(input: {
  board: LeagueScoreboard; seats: Seat[]; mine: string | null; current: number | null
  weeks: number[]; starters: Map<string, MirrorPlayer[]>; syncedAt: string | null
}): PirateMirror {
  const { board, seats, mine, current, starters, syncedAt } = input
  const games = board.games.map(game => game.teams)
  const sides = new Map([...games.flat(), ...board.unpaired].map(side => [side.rosterId, side]))
  const hasRecords = seats.some(t => t.wins + t.losses + t.ties > 0)
  const future = current != null && board.week > current
  const teams = seats.map((seat): MirrorSide => {
    const id = seat.externalId
    const side = sides.get(id)
    return {
      id, name: seat.teamName || side?.teamName || side?.managerName || 'Team ' + id,
      mine: id === mine, avatar: side?.avatarUrl ?? seat.avatarUrl ?? null,
      record: hasRecords ? [seat.wins, seat.losses, ...(seat.ties ? [seat.ties] : [])].join('–') : null,
      seasonPoints: hasRecords ? seat.pointsFor : null, rank: hasRecords ? seat.currentRank : null,
      points: future || board.allUnplayed ? null : side?.points ?? null,
      starters: future || board.allUnplayed ? [] : starters.get(id) ?? [],
    }
  })
  const byId = new Map(teams.map(team => [team.id, team]))
  const pairs: [string, string][] = []
  for (const game of games) {
    if (game.length !== 2) continue
    const a = byId.get(game[0]!.rosterId)
    const b = byId.get(game[1]!.rosterId)
    if (!a || !b || a.id === b.id) continue
    pairs.push(b.mine ? [b.id, a.id] : [a.id, b.id])
  }
  return {
    week: board.week, season: board.seasonYear, current, syncedAt, teams, games: pairs,
    weeks: [...new Set([...input.weeks, board.week, ...(current == null ? [] : [current])])].sort((a,b) => a - b),
  }
}
