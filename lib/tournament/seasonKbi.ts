import { composeBubble } from './bubbleComposition'
import { TOURNAMENT_LEAGUE_SIZE, TOURNAMENT_SPORT_FORMATS, seededQualifierLeagueCount, type TournamentPreviewSport } from './seasonFormatPreview'
import type { computeSeasonTournamentStandings, previewSeasonTournamentCut } from './seasonTournamentStandings'

export const KBI_FIELD_SIZES = seededRoomFieldSizes('NFL')
export const KBI_FORMAT = 'kbi_12' as const

export function seededRoomFieldSizes(sport: TournamentPreviewSport) {
  return Array.from({ length: TOURNAMENT_SPORT_FORMATS[sport].maxOpeningLeagues }, (_, index) => (index + 1) * TOURNAMENT_LEAGUE_SIZE)
}

export function isFullKingBuffaloField(sport: string, participants: number) {
  return sport === 'NFL' && participants === 240
}

export function kbiFieldShape(participants: number) {
  const opening = participants / 12
  const qualifier = seededQualifierLeagueCount(opening)
  return { counts: [participants, qualifier * 12, 12] as const, leagueCounts: [opening, qualifier, 1] as const, bracketWeeks: 0 }
}

type Board = ReturnType<typeof computeSeasonTournamentStandings>
type Cut = ReturnType<typeof previewSeasonTournamentCut>

export function kbiQualifierCut(
  board: Board,
  stage: number,
  advance: number,
  divisionByLeague: ReadonlyMap<string, string | null>,
  fullField: boolean,
  divisionByEntrant?: ReadonlyMap<string, string | null>,
) {
  if (!board.scoresFinal) return { cut: { ok: false, reason: 'Finalize every required score before cutting the field.' } as Cut, bubble: new Map<string, string>() }
  const groups = new Map<string, Board['rows']>()
  for (const row of board.rows) {
    const division = fullField ? divisionByEntrant?.get(row.id) ?? divisionByLeague.get(row.leagueId) : 'Field'
    if (!division) return { cut: { ok: false, reason: 'A qualifying league has no published division.' } as Cut, bubble: new Map<string, string>() }
    const group = groups.get(division) ?? []
    group.push(row)
    groups.set(division, group)
  }
  if (fullField && groups.size !== 2) return { cut: { ok: false, reason: 'The full field needs two divisions.' } as Cut, bubble: new Map<string, string>() }
  const seats = advance / groups.size
  const selected = new Set<string>()
  const localRanks = new Map<string, number>()
  const leagueCounts = new Map<string, number>()
  for (const row of board.rows) {
    const rank = (leagueCounts.get(row.leagueId) ?? 0) + 1
    leagueCounts.set(row.leagueId, rank)
    localRanks.set(row.id, rank)
  }
  const bubble = new Map<string, string>()
  for (const rows of groups.values()) {
    if (seats === rows.length) {
      for (const row of rows) selected.add(row.id)
      continue
    }
    if (!Number.isInteger(seats) || seats >= rows.length) return { cut: { ok: false, reason: 'The published division cut does not fit the field.' } as Cut, bubble }
    const bubbleSize = stage === 1 && fullField ? 6 : 2
    const { safe, atRisk, challengers } = composeBubble(rows, { cut: seats, bubbleSize, enabled: true, pointsOf: row => row.pointsFor ?? 0 })
    for (const row of atRisk) bubble.set(row.id, 'Inside the cut · defending a spot')
    for (const row of challengers) bubble.set(row.id, 'Outside the cut · can advance')
    const places = stage === 1 && fullField
      ? [...atRisk, ...challengers].sort((a, b) => (b.pointsFor ?? 0) - (a.pointsFor ?? 0) || a.rank - b.rank).slice(0, atRisk.length)
      : atRisk
    for (const row of [...safe, ...places]) selected.add(row.id)
  }
  const seeded = board.rows.filter(row => selected.has(row.id)).sort((a, b) => localRanks.get(a.id)! - localRanks.get(b.id)! || a.rank - b.rank)
  const cut: Cut = {
    ok: true,
    advancing: seeded.map((row, index) => ({ entrantId: row.id, seed: index + 1 })),
    eliminated: board.rows.filter(row => !selected.has(row.id)).map(row => row.id),
  }
  return { cut, bubble }
}
