import type { UploadedCategory } from './importedCategoryUpload'

const slug = (str: string) => str.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
const number = (source: string | undefined) => {
  const value = source?.replace(/,/g, '').trim()
  if (!value || !/^-?\d+(?:\.\d+)?$/.test(value)) return null
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : null
}
const inningsAsOuts = (source: string | undefined) => {
  const match = /^(\d+)(?:\.(0|1|2))?$/.exec(source?.replace(/,/g, '').trim() ?? '')
  return match ? Number(match[1]) * 3 + Number(match[2] ?? 0) : null
}

function readTable(text: string) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim())
  const delimited = lines.some((line) => line.includes('\t'))
  return lines.map((line) => delimited ? line.split('\t').map((cell) => cell.trim()) :
    [...line.matchAll(/(?:^|,)(?:"([^"]*(?:""[^"]*)*)"|([^,]*))/g)]
      .map(([, quoted, plain]) => (quoted?.replace(/""/g, '"') ?? plain ?? '').trim()))
}

const aliases: Record<string, string[]> = {
  points_scored: ['pts', 'points'], rebound: ['reb', 'rebounds', 'total rebounds'], assist: ['ast', 'assists'],
  steal: ['st', 'stl', 'steals'], block: ['blk', 'blocks'], turnover: ['to', 'turnovers'],
  three_point_made: ['3ptm', '3pm', 'three pointers made'], three_point_attempted: ['3pa', '3pta', 'three pointers attempted'],
  field_goals_made: ['fgm'], field_goals_attempted: ['fga'], free_throws_made: ['ftm'], free_throws_attempted: ['fta'],
  double_doubles: ['dd', '2do', 'double doubles'], outs: ['pitching outs', 'outs recorded', 'ip', 'innings pitched'],
  so: ['k', 'strikeouts'], p_h: ['hits allowed', 'pitching hits'], p_bb: ['walks allowed', 'pitching walks'],
  er: ['earned runs'], ab: ['at bats'], h: ['hits'], r: ['runs'], hr: ['home runs'], rbi: ['runs batted in'],
  g_sv: ['sv', 'saves'], g_sa: ['sa', 'shots against'], g_ga: ['ga', 'goals against'], g_toi: ['goalie minutes'], g_start: ['goalie starts'],
}

type Team = { externalId: string; teamName: string }

export function parseRotoTotalsTable(text: string, teams: Team[], fields: string[]) {
  const rows = readTable(text)
  const headerIndex = rows.findIndex((row) => row.some((cell) => ['team', 'teamname', 'teamid'].includes(slug(cell))))
  if (headerIndex < 0) return null
  const headers = rows[headerIndex]!.map(slug)
  const teamIndex = headers.findIndex((label) => ['team', 'teamname', 'teamid'].includes(label))
  const columns = fields.map((field) => {
    const possible = [field, ...(aliases[field] ?? [])].map(slug)
    const candidates = headers.flatMap((header, index) => possible.includes(header) ? [index] : [])
    return candidates.length === 1 ? candidates[0]! : -1
  })
  if (columns.includes(-1) || new Set(columns).size !== columns.length) return null
  const result: NonNullable<UploadedCategory['totals']> = {}
  for (const row of rows.slice(headerIndex + 1)) {
    const label = row[teamIndex]?.trim()
    if (!label) continue
    const byId = teams.find(({ externalId }) => externalId === label)
    const byName = teams.filter(({ teamName }) => teamName.trim().toLowerCase() === label.toLowerCase())
    const found = byId ?? (byName.length === 1 ? byName[0] : null)
    if (!found || Object.hasOwn(result, found.externalId)) return null
    const stats: Record<string, number> = {}
    for (const [index, field] of fields.entries()) {
      const column = columns[index]!
      const amount = field === 'outs' && ['ip', 'inningspitched'].includes(headers[column]!)
        ? inningsAsOuts(row[column]) : number(row[column])
      if (amount == null) return null
      stats[field] = amount
    }
    result[found.externalId] = stats
  }
  return Object.keys(result).length === teams.length ? result : null
}

export function parseYahooUsageTable(text: string, slots: string[]) {
  const rows = readTable(text)
  const result: Record<string, { played: number; max: number }> = {}
  let indexes: { pos: number; played: number; max: number } | null = null
  for (const row of rows) {
    const headers = row.map(slug)
    if (headers.includes('pos') && headers.includes('played') && headers.includes('max')) {
      indexes = { pos: headers.indexOf('pos'), played: headers.indexOf('played'), max: headers.indexOf('max') }
      continue
    }
    if (!indexes) continue
    const label = row[indexes.pos]?.toUpperCase()
    const pitching = label === 'PITCHERS'
    const usedSlot = pitching ? 'pitchingOuts' : label
    if (!usedSlot || (!pitching && !slots.includes(usedSlot))) continue
    const toValue = pitching ? inningsAsOuts : number
    const played = toValue(row[indexes.played])
    const max = toValue(row[indexes.max])
    if (played == null || max == null || !Number.isInteger(played) || !Number.isInteger(max) ||
      played < 0 || max <= 0 || Object.hasOwn(result, usedSlot)) return null
    result[usedSlot] = { played, max }
  }
  return Object.keys(result).length ? result : null
}
