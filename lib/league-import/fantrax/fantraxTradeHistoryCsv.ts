/**
 * Reads Fantrax's "Transaction History → Trade" CSV export into trades.
 *
 * The export is one row per ASSET MOVED, not one row per trade:
 *
 *   "Player","Team","Position","From","To","# Obj","Date (EST)","Week"
 *   "Sample Player","NYG","QB","#4 Team A","#12 Team B","0","Sun Oct 4, 2026, 1:00PM","5"
 *   "2027 Draft Pick, Round 1 (#12 Team B)","","","#12 Team B","#4 Team A","0","Sun Oct 4, 2026, 1:00PM","5"
 *   "Budget Amount: $25.00","","","#12 Team B","#4 Team A","0","Sun Oct 4, 2026, 1:00PM","5"
 *
 * Rows share a minute and objection count, then form groups by their teams. A connected
 * set of reciprocal two-team deals can share that evidence; a commissioner must confirm those splits.
 *
 * ⚠ THE WEEK COLUMN IS NOT RELIABLE. In a real export two trades accepted the same afternoon carry weeks 10 and 11.
 * It is kept (the smallest in the trade) because LeagueTrade.week is required, but nothing should rank by it; the
 * trade's date is the fact.
 *
 * 🛑 TEAM LABELS ARE KEPT EXACTLY AS WRITTEN — "#4 Team A" stays "#4 Team A". This reader first stripped the "#N "
 * as a standings number, and on the first real league (2026-11-18) the number was PART OF THE TEAM NAME: the league
 * stores "#27 Harbor Owls", so every stripped label missed and an upload of five trades added none. Which reading
 * holds differs by league, so the reader does not choose; the planner matches the exact name first and the
 * prefix-stripped name only as a fallback (`fantraxTradeHistoryPlan.ts`).
 *
 * Nothing is dropped silently: a row that cannot be read is returned in `skipped` with the reason.
 *
 * Pure (no I/O).
 */
import { createHash } from 'node:crypto'

export type FantraxCsvAsset =
  | { kind: 'player'; name: string; proTeam: string | null; position: string | null }
  | { kind: 'pick'; season: number; round: number; originalOwner: string | null; pickInRound?: number }
  | { kind: 'budget'; amount: number }

export type FantraxCsvMove = { asset: FantraxCsvAsset; from: string; to: string }

export type FantraxCsvTrade = {
  /** Stable across re-uploads of the same export: the same trade always gets the same id. ≤ 64 chars. */
  transactionId: string
  /** The `Date (EST)` text exactly as exported. */
  dateText: string
  /** That time in UTC (US Eastern, daylight saving applied). */
  tradeDate: Date
  week: number | null
  /** Every team in the trade, in order of first appearance. */
  teams: string[]
  moves: FantraxCsvMove[]
  unreadable?: FantraxCsvSkip[]
}

export type FantraxCsvSkip = { line: number; reason: string }

export type FantraxCsvSplit = {
  id: string
  dateText: string
  deals: Array<{ teams: string[]; assets: number }>
}

export type FantraxCsvParseResult =
  | { ok: true; trades: FantraxCsvTrade[]; skipped: FantraxCsvSkip[]; splits: FantraxCsvSplit[] }
  | { ok: false; error: string }

const REQUIRED_HEADERS = ['Player', 'Team', 'Position', 'From', 'To', 'Date (EST)'] as const
export const WRONG_EXPORT_ERROR =
  'This looks like the Claims/Drops export, not Trades. On Fantrax, open Transactions → History, choose Trades and download that CSV.'
const PICK =/^(\d{4}) Draft Pick, Round (\d+) \((.+)\)$/
const NUMBERED_PICK = /^(\d{4}) Draft Pick, Round (\d+) Pick (\d+)$/
const BUDGET = /^Budget Amount: \$([\d,]+(?:\.\d+)?)$/
const DATE = /^(?:[A-Za-z]{3} )?([A-Za-z]{3}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d{2})\s*([AP]M)$/i
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** RFC 4180: quoted fields, "" as an escaped quote, commas and newlines inside quotes. Returns rows with their line. */
export function readCsvRows(text: string): Array<{ line: number; cells: string[] }> {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: Array<{ line: number; cells: string[] }> = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let rowLine = 1
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else { if (c === '\n') line++; cell += c }
      continue
    }
    if (c === '"') quoted = true
    else if (c === ',') { cells.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      cells.push(cell)
      if (cells.some((v) => v.trim() !== '')) rows.push({ line: rowLine, cells })
      cells = []; cell = ''
      line++; rowLine = line
    } else cell += c
  }
  cells.push(cell)
  if (cells.some((v) => v.trim() !== '')) rows.push({ line: rowLine, cells })
  return rows
}

/** "#4 Team A" → "Team A". A label without the prefix is returned trimmed. */
export function stripFantraxStandingPrefix(label: string): string {
  return String(label ?? '').trim().replace(/^#\d+\s+/, '').trim()
}

/** Minutes east of UTC for US Eastern at an instant: -300 (EST) or -240 (EDT). */
function easternOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(at)
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'))
  return Math.round((asUtc - at.getTime()) / 60_000)
}

/** "Sun Oct 4, 2026, 1:00PM" (US Eastern wall clock) → the UTC instant, or null when it is not that shape. */
export function parseFantraxEasternDate(text: string): Date | null {
  const m = DATE.exec(String(text ?? '').trim())
  if (!m) return null
  const month = MONTHS.indexOf(m[1].toLowerCase())
  const day = Number(m[2])
  const year = Number(m[3])
  let hour = Number(m[4])
  const minute = Number(m[5])
  if (month < 0 || day < 1 || day > 31 || hour < 1 || hour > 12 || minute > 59) return null
  if (m[6].toUpperCase() === 'PM' && hour !== 12) hour += 12
  if (m[6].toUpperCase() === 'AM' && hour === 12) hour = 0
  const wall = Date.UTC(year, month, day, hour, minute)
  if (new Date(wall).getUTCDate() !== day) return null // Feb 30 and friends
  // Two passes settle the offset on either side of a daylight-saving change.
  let guess = wall - easternOffsetMinutes(new Date(wall)) * 60_000
  guess = wall - easternOffsetMinutes(new Date(guess)) * 60_000
  return new Date(guess)
}

function readAsset(player: string, proTeam: string, position: string): FantraxCsvAsset | string {
  const text = player.trim()
  if (!text) return 'The Player column is empty.'
  const pick = PICK.exec(text)
  if (pick) {
    const round = Number(pick[2])
    if (round < 1) return `"${text}" has no usable round.`
    return { kind: 'pick', season: Number(pick[1]), round, originalOwner: pick[3].trim() }
  }
  const numbered = NUMBERED_PICK.exec(text)
  if (numbered) {
    const [, year, round, slot] = numbered
    if (!(Number(round) > 0 && Number(slot) > 0)) return `"${text}" has no usable round or pick number.`
    return { kind: 'pick', season: Number(year), round: Number(round), originalOwner: null, pickInRound: Number(slot) }
  }
  const budget = BUDGET.exec(text)
  if (budget) {
    const amount = Number(budget[1].replace(/,/g, ''))
    if (!Number.isFinite(amount) || amount < 0) return `"${text}" is not a usable amount.`
    return { kind: 'budget', amount }
  }
  if (/draft pick/i.test(text) || /budget/i.test(text)) return `"${text}" looks like a pick or budget line in a shape this reader does not know.`
  return { kind: 'player', name: text, proTeam: proTeam.trim() || null, position: position.trim() || null }
}

function canonicalMove(m: FantraxCsvMove): string {
  const a = m.asset
  const what = a.kind === 'player' ? `p|${a.name}|${a.proTeam ?? ''}|${a.position ?? ''}` : a.kind === 'pick' ? `k|${a.season}|${a.round}|${a.originalOwner ?? 'slot:' + a.pickInRound}` : `b|${a.amount.toFixed(2)}`
  return `${what}|${m.from}|${m.to}`
}

export function parseFantraxTradeHistoryCsv(text: string, confirmedSplits: ReadonlySet<string> = new Set()): FantraxCsvParseResult {
  const rows = readCsvRows(String(text ?? ''))
  if (!rows.length) return { ok: false, error: 'The file is empty.' }
  const header = rows[0].cells.map((h) => h.trim())
  const col: Record<string, number> = {}
  for (const name of [...REQUIRED_HEADERS, 'Week', 'Period', '# Obj']) col[name] = header.indexOf(name)
  const missing = REQUIRED_HEADERS.filter((h) => col[h] < 0)
  if (missing.length) {
    /*
     * Fantrax's Transactions page offers Trades and Claims/Drops side by side and downloads either
     * under a near-identical file name. The Claims/Drops file has every column but these two (seen
     * on production), and "missing columns: From, To" read as the upload being broken.
     */
    if (missing.length === 2 && missing.includes('From') && missing.includes('To')) {
      return { ok: false, error: WRONG_EXPORT_ERROR }
    }
    return { ok: false, error: `This is not a Fantrax trade history export — missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.` }
  }

  type Row = {
    dateText: string
    date: Date
    week: number | null
    objections: string
    from: string
    to: string
    move: FantraxCsvMove | null
    unreadable?: FantraxCsvSkip
  }
  const skipped: FantraxCsvSkip[] = []
  const byMinute = new Map<string, Row[]>()
  for (const { line, cells } of rows.slice(1)) {
    const get = (name: string) => String(cells[col[name]] ?? '').trim()
    const from = get('From')
    const to = get('To')
    if (!from || !to) { skipped.push({ line, reason: 'From or To is empty.' }); continue }
    if (from === to) { skipped.push({ line, reason: 'From and To are the same team.' }); continue }
    const dateText = get('Date (EST)')
    const date = parseFantraxEasternDate(dateText)
    if (!date) { skipped.push({ line, reason: `"${dateText}" is not a date this reader understands.` }); continue }
    const asset = readAsset(get('Player'), get('Team'), get('Position'))
    const unreadable = typeof asset === 'string' ? { line, reason: asset } : undefined
    if (unreadable) skipped.push(unreadable)
    const period = get('Week') || get('Period')
    const week = /^\d+$/.test(period) ? Number(period) : null
    const row: Row = { from, to, dateText, date, week, objections: get('# Obj'),
      move: typeof asset === 'string' ? null : { asset, from, to }, unreadable }
    const list = byMinute.get(dateText) ?? []
    list.push(row)
    byMinute.set(dateText, list)
  }

  function groupsBy(input: Row[], key: (row: Row) => string) {
    const groups = new Map<string, Row[]>()
    for (const row of input) {
      const groupKey = key(row)
      const list = groups.get(groupKey) ?? []
      list.push(row)
      groups.set(groupKey, list)
    }
    return [...groups.values()]
  }

  function tradeOf(group: Row[]): FantraxCsvTrade {
    const teams = [...new Set(group.flatMap(row => [row.from, row.to]))]
    const weeks = group.flatMap(row => row.week == null ? [] : [row.week])
    const moves = group.flatMap(row => row.move ? [row.move] : [])
    const unreadable = group.flatMap(row => row.unreadable ? [row.unreadable] : [])
    const { dateText, date: tradeDate } = group[0]!
    const canon = moves.map(canonicalMove).sort().join('\n')
    const hash = createHash('sha256').update(`${dateText}\n${canon}`).digest('hex').slice(0, 24)
    return { transactionId: `fantrax-csv:${hash}`, dateText, tradeDate, teams, moves,
      week: weeks.length ? Math.min(...weeks) : null, ...(unreadable.length ? { unreadable } : {}) }
  }

  const trades: FantraxCsvTrade[] = []
  const splits: FantraxCsvSplit[] = []
  for (const minute of byMinute.values()) {
    // The count belongs to a transaction. A missing count cannot safely divide the bucket.
    const buckets = minute.every(row => /^\d+$/.test(row.objections)) ? groupsBy(minute, row => row.objections) : [minute]
    for (const list of buckets) {
      const parent = new Map<string, string>()
      const find = (team: string): string => {
        let root = parent.get(team) ?? team
        while (root !== (parent.get(root) ?? root)) root = parent.get(root) ?? root
        parent.set(team, root)
        return root
      }
      for (const row of list) {
        const a = find(row.from)
        const b = find(row.to)
        if (a !== b) parent.set(a, b)
      }

      for (const group of groupsBy(list, row => find(row.from))) {
        const trade = tradeOf(group)
        const pairs = groupsBy(group, row => JSON.stringify([row.from, row.to].sort()))
        // A real three-team trade stays intact. Only suggest a split when each proposed pair
        // exchanged assets both ways, and bind the confirmation to the exact file content.
        if (pairs.length > 1 && !trade.unreadable?.length && pairs.every(pair => new Set(pair.map(row => row.from)).size === 2)) {
          const deals = pairs.map(tradeOf)
          if (confirmedSplits.has(trade.transactionId)) { trades.push(...deals); continue }
          splits.push({ id: trade.transactionId, dateText: trade.dateText, deals: deals.map(({ teams, moves }) => ({ teams, assets: moves.length })) })
        }
        trades.push(trade)
      }
    }
  }
  trades.sort((a, b) => b.tradeDate.getTime() - a.tradeDate.getTime() || a.transactionId.localeCompare(b.transactionId))
  return { ok: true, trades, skipped, splits }
}

/** One team's side of a trade: what it received and what it gave. */
export function fantraxCsvTradeSide(trade: FantraxCsvTrade, team: string): { received: FantraxCsvAsset[]; gave: FantraxCsvAsset[] } {
  return {
    received: trade.moves.filter((m) => m.to === team).map((m) => m.asset),
    gave: trade.moves.filter((m) => m.from === team).map((m) => m.asset),
  }
}
