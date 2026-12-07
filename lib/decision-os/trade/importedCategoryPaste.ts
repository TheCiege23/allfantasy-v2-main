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
  skater_toi: ['skater minutes played'], skater_gp: ['skater games played'],
}

const combinedCounts: Record<string, [string, string]> = {
  hab: ['h', 'ab'], hitsatbats: ['h', 'ab'],
  fgmfga: ['field_goals_made', 'field_goals_attempted'], fgma: ['field_goals_made', 'field_goals_attempted'],
  ftmfta: ['free_throws_made', 'free_throws_attempted'], ftma: ['free_throws_made', 'free_throws_attempted'],
  svsa: ['g_sv', 'g_sa'],
}
const obpRaw = ['h', 'ab', 'bb', 'hbp', 'sf']
const obpDerived = ['obp_times_on_base', 'obp_opportunities']

type Team = { externalId: string; teamName: string }

export function parseRotoTotalsTable(text: string, teams: Team[], fields: string[]) {
  const rows = readTable(text)
  const headerIndex = rows.findIndex((row) => row.some((cell) => ['team', 'teamname', 'teamid'].includes(slug(cell))))
  if (headerIndex < 0) return null
  const headers = rows[headerIndex]!.map(slug)
  const teamIndex = headers.findIndex((label) => ['team', 'teamname', 'teamid'].includes(label))
  const wantsObp = fields.some((field) => obpDerived.includes(field))
  const wanted = new Set([...fields, ...(wantsObp ? obpRaw : [])])
  const columns = headers.flatMap((header, index) => {
    const pair = combinedCounts[header]
    if (pair?.some((field) => wanted.has(field))) return [{ index, fields: pair, paired: true }]
    const candidates = [...wanted].filter((field) => [field, ...(aliases[field] ?? [])].some((alias) => slug(alias) === header))
    return candidates.length ? [{ index, fields: candidates, paired: false }] : []
  })
  if (columns.some((column) => !column.paired && column.fields.length !== 1)) return null
  const result: NonNullable<UploadedCategory['totals']> = {}
  for (const row of rows.slice(headerIndex + 1)) {
    const label = row[teamIndex]?.trim()
    if (!label) continue
    const byId = teams.find(({ externalId }) => externalId === label)
    const byName = teams.filter(({ teamName }) => teamName.trim().toLowerCase() === label.toLowerCase())
    const found = byId ?? (byName.length === 1 ? byName[0] : null)
    if (!found || Object.hasOwn(result, found.externalId)) return null
    const stats: Record<string, number> = {}
    for (const column of columns) {
      const cell = row[column.index]
      const pair = column.paired ? /^(\d[\d,]*)\s*\/\s*(\d[\d,]*)$/.exec(cell ?? '') : null
      if (column.paired && !pair) return null
      const amounts = column.fields.map((field, index) => {
        if (pair) return number(pair[index + 1])
        return field === 'outs' && ['ip', 'inningspitched'].includes(headers[column.index]!) ? inningsAsOuts(cell) : number(cell)
      })
      if (pair && (amounts[0] == null || amounts[1] == null || !amounts.every(Number.isSafeInteger) || amounts[0] > amounts[1])) return null
      for (const [index, field] of column.fields.entries()) {
        const amount = amounts[index]
        if (amount == null || (Object.hasOwn(stats, field) && stats[field] !== amount)) return null
        stats[field] = amount
      }
    }
    if (wantsObp && obpRaw.every((field) => Number.isSafeInteger(stats[field]) && stats[field]! >= 0)) {
      if (stats.h! > stats.ab!) return null
      const timesOnBase = stats.h! + stats.bb! + stats.hbp!
      const opportunities = stats.ab! + stats.bb! + stats.hbp! + stats.sf!
      if ((stats.obp_times_on_base != null && stats.obp_times_on_base !== timesOnBase) ||
        (stats.obp_opportunities != null && stats.obp_opportunities !== opportunities)) return null
      stats.obp_times_on_base = timesOnBase
      stats.obp_opportunities = opportunities
    }
    if (fields.some((field) => !Object.hasOwn(stats, field))) return null
    result[found.externalId] = Object.fromEntries(fields.map((field) => [field, stats[field]!]))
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
