import { parse } from 'csv-parse/browser/esm/sync'
import { buildNameIndex, resolveVerifiedMatch, type NameMatchCandidate } from '@/lib/player-match/verifiedNameMatch'

export type ImportedRank = NameMatchCandidate & { rank: number; positionRank: string | null }

const headerKey = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
const NAME = new Set(['player', 'playername', 'name'])

export function parseRankingCsv(csv: string): ImportedRank[] {
  const [header = [], ...body]: string[][] = parse(csv, { bom: true, trim: true, skip_empty_lines: true, relax_column_count: true })
  const columns = header.map(headerKey)
  const nameIndex = columns.findIndex((key) => NAME.has(key))
  const rankIndex = ['overallrank', 'overall', 'rank', 'rk', 'ecr'].map((key) => columns.indexOf(key)).find((index) => index >= 0)
  if (nameIndex < 0 || rankIndex == null) throw new Error('Include Player and Rank columns in your CSV.')
  const positionIndex = columns.findIndex((key) => key === 'position' || key === 'pos')
  const positionRankIndex = columns.findIndex((key) => key === 'positionrank' || key === 'posrank')
  const teamIndex = columns.indexOf('team')
  const ranks: ImportedRank[] = []
  for (const row of body) {
    const name = row[nameIndex]?.trim()
    const rank = Number(row[rankIndex]?.trim().replace(/^#/, ''))
    if (!name || !Number.isSafeInteger(rank) || rank < 1) continue
    const pos = row[positionIndex]?.trim() || ''
    const positionRank = row[positionRankIndex]?.trim() || (/^[A-Z]+\d+$/i.test(pos) ? pos : null)
    const position = (pos || positionRank || '').replace(/\d+$/, '') || null
    ranks.push({ name, rank, positionRank, position, team: row[teamIndex]?.trim() || null })
  }
  if (!ranks.length) throw new Error('The CSV has no players with a valid overall rank.')
  return ranks
}

export function matchImportedRanks(rows: ImportedRank[], players: NameMatchCandidate[]) {
  const index = buildNameIndex(rows)
  const compared = buildNameIndex(players)
  return players.map((player) => {
    const { match } = resolveVerifiedMatch(index, player, { refuseContradictedSingle: true })
    if (!match) return null
    // A single CSV row labeled only by name must not be credited to both compared namesakes.
    return resolveVerifiedMatch(compared, match, { refuseContradictedSingle: true }).match === player ? match : null
  })
}
