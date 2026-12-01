/**
 * DEVY ROSTERS FOR IMPORTED LEAGUES — the pure half (support ticket gqog8u, 2026-12-01: "If I
 * uploaded the Devy players already drafted from college but are still in college, would that
 * work?"). The answer was no, for three reasons this module and `importedDevyRightsRun.ts` remove:
 *
 *   1. Sleeper, ESPN and the rest do not track college players, so an imported devy league arrives
 *      with no record of who owns which prospect. Leagues keep that in a spreadsheet.
 *   2. The existing import wizard (`/devy/[leagueId]/import`) writes `DevyDevySlot` /
 *      `DevyPlayerState` against a NATIVE `RedraftRoster` — which an imported league does not have —
 *      while the Devy tab, the trade grade and the promotion lifecycle all read `DevyRights`.
 *   3. Only the commissioner could run it.
 *
 * So: paste or upload the sheet, and each row becomes a `DevyRights` row on the league's OWN team
 * (`Roster`) through the one rights writer the live draft uses (`rightsWriter.ts`), in the same
 * state (NCAA_DEVY_ACTIVE). From there the prospect shows in the Devy tab and is priced in trades,
 * exactly like a prospect drafted here. When he is drafted into the NFL (`graduatedToNFL`) the Devy
 * tab stops listing him as held; his NFL roster spot is the platform's, which the league sync reads.
 * The commissioner-run lifecycle (`/api/leagues/[id]/devy/admin/automation`) can step the right
 * through DECLARED → PROMOTION_ELIGIBLE as for any devy league — it is not scheduled on its own.
 *
 * ── NOTHING GUESSED ───────────────────────────────────────────────────────────────────────────────
 * A row is written only when it names ONE college prospect and ONE team without doubt. Two players
 * with that name, a name we do not have, an owner we cannot place, a prospect another team already
 * holds — each comes back as a line to fix, never as a best guess. A wrong devy right is worse than
 * a missing one: it shows a manager owning a player he does not, and the trade grade prices it.
 *
 * ── WHO MAY IMPORT WHAT ───────────────────────────────────────────────────────────────────────────
 * The commissioner may load every team. Any other manager may load their OWN team only — which is
 * what the ticket asked for — so a league whose commissioner never opens AllFantasy is not stuck.
 */

/** Max rows per import — a 14-team league with 10 devy slots is 140; this is generous headroom. */
export const MAX_IMPORT_ROWS = 600

export type DevyRightsCsvRow = {
  /** 1-based line in the pasted text, so a manager can find the row to fix. */
  line: number
  player: string
  position: string | null
  school: string | null
  owner: string | null
}

export type ParsedDevyRightsCsv = { rows: DevyRightsCsvRow[]; errors: string[] }

/* ── Parsing ─────────────────────────────────────────────────────────────────────────────────────── */

/**
 * One line into cells. Handles quoted cells ("Smith, Jr.") and doubled quotes, which the old CSV
 * reader (`importEngine.ts`, a plain `split(',')`) did not — a name with a suffix moved every column.
 */
function splitLine(line: string, delimiter: string): string[] {
  const out: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell.trim() === '') {
      quoted = true
      cell = ''
    } else if (ch === delimiter) {
      out.push(cell.trim())
      cell = ''
    } else cell += ch
  }
  out.push(cell.trim())
  return out
}

const headerKey = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')

const PLAYER_HEADERS = new Set(['player', 'name', 'playername', 'prospect', 'devyplayer', 'devy'])
const POSITION_HEADERS = new Set(['pos', 'position'])
const SCHOOL_HEADERS = new Set(['school', 'college', 'cfbteam', 'collegeteam', 'ncaateam', 'university'])
const OWNER_HEADERS = new Set(['owner', 'manager', 'username', 'user', 'teamowner', 'fantasyteam', 'sleeperusername', 'sleeper'])

/**
 * The sheet a league keeps: a header row naming the columns, then one prospect per line. Comma or
 * tab separated — a range copied out of Google Sheets or Excel pastes as tabs.
 *
 * ⚠ "TEAM" IS READ AS THE FANTASY TEAM ONLY WHEN NOTHING ELSE NAMES ONE. In a devy sheet "Team" is
 * usually the manager's team; a college column is usually "School" or "College". When the sheet has
 * an Owner/Manager column too, "Team" is ignored rather than guessed at.
 */
export function parseDevyRightsCsv(text: string): ParsedDevyRightsCsv {
  const lines = String(text ?? '')
    .replace(/^﻿/, '')
    .split(/\r?\n/)
  const firstIdx = lines.findIndex((l) => l.trim() !== '')
  if (firstIdx < 0) return { rows: [], errors: ['The sheet is empty.'] }

  const headerLine = lines[firstIdx]!
  const delimiter = headerLine.includes('\t') ? '\t' : headerLine.includes(';') && !headerLine.includes(',') ? ';' : ','
  const header = splitLine(headerLine, delimiter).map(headerKey)

  const find = (set: Set<string>) => header.findIndex((h) => set.has(h))
  const playerCol = find(PLAYER_HEADERS)
  const posCol = find(POSITION_HEADERS)
  const schoolCol = find(SCHOOL_HEADERS)
  let ownerCol = find(OWNER_HEADERS)
  if (ownerCol < 0) ownerCol = header.findIndex((h) => h === 'team' || h === 'teamname')

  if (playerCol < 0) {
    return {
      rows: [],
      errors: ['The first row needs a "Player" column (and ideally "Position", "School" and "Owner"). Add a header row and try again.'],
    }
  }

  const rows: DevyRightsCsvRow[] = []
  const errors: string[] = []
  for (let i = firstIdx + 1; i < lines.length; i++) {
    const raw = lines[i]!
    if (raw.trim() === '') continue
    const cells = splitLine(raw, delimiter)
    const cell = (c: number) => (c >= 0 ? (cells[c] ?? '').trim() : '')
    const player = cell(playerCol)
    if (!player) continue
    if (rows.length >= MAX_IMPORT_ROWS) {
      errors.push(`Only the first ${MAX_IMPORT_ROWS} rows are read; split the sheet and import the rest separately.`)
      break
    }
    rows.push({
      line: i + 1,
      player,
      position: cell(posCol) || null,
      school: cell(schoolCol) || null,
      owner: cell(ownerCol) || null,
    })
  }
  if (rows.length === 0 && errors.length === 0) errors.push('No player rows were found under the header.')
  return { rows, errors }
}

/* ── Matching ────────────────────────────────────────────────────────────────────────────────────── */

/** Mirrors `normalizeDevyName` (devyPlayerReads.ts) — the key `DevyPlayer.normalizedName` is stored under. */
export function devyNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '')
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const STOP = /\b(university|univ|of|the|college|at)\b/g
function schoolKey(s: string): string {
  return s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z ]/g, ' ').replace(STOP, ' ').replace(/\s+/g, ' ').trim()
}
function sameSchool(a: string, b: string): boolean {
  const x = schoolKey(a)
  const y = schoolKey(b)
  if (!x || !y) return false
  return x === y || (x.length >= 4 && y.startsWith(x)) || (y.length >= 4 && x.startsWith(y))
}

const POS_ALIASES: Record<string, string> = { HB: 'RB', FB: 'RB', TB: 'RB', PK: 'K' }
function positionKey(p: string | null | undefined): string | null {
  const k = String(p ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '')
  return k ? (POS_ALIASES[k] ?? k) : null
}

/** An owner as a sheet writes it: "@BostonTeaParty", "Boston Tea Party", "bostonteaparty". */
export function ownerKey(s: string | null | undefined): string {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

export type DevyCandidate = {
  id: string
  name: string
  normalizedName: string
  position: string | null
  school: string | null
  graduatedToNFL: boolean
}

export type ImportTeam = {
  rosterId: string
  ownerName: string | null
  teamName: string | null
}

export type ImportRowStatus =
  | 'ready'
  | 'already_yours'
  | 'held_by_other_team'
  | 'player_not_found'
  | 'player_ambiguous'
  | 'already_in_nfl'
  | 'owner_not_found'
  | 'owner_missing'
  | 'not_your_team'
  | 'duplicate_in_sheet'

export type ImportRowResult = {
  line: number
  player: string
  status: ImportRowStatus
  /** Plain-English reason, ready for the screen. */
  message: string
  devyPlayerId?: string
  /** The matched prospect as we hold him: name · position · school. */
  matched?: string
  rosterId?: string
  teamLabel?: string
  /** When ambiguous: the prospects it could be, to put in the School column. */
  options?: string[]
}

export type ImportPlan = {
  rows: ImportRowResult[]
  counts: Record<ImportRowStatus, number>
}

const describe = (c: DevyCandidate) => [c.name, c.position, c.school].filter(Boolean).join(' · ')
const teamLabel = (t: ImportTeam) => t.teamName?.trim() || t.ownerName?.trim() || 'a team'

/**
 * Which prospect a row means. Name first; school and position only NARROW — a row that names a
 * school we spell differently is not thrown away when the name alone is unique (a transfer, or
 * "Ohio St." for "Ohio State"), but two players sharing a name are never told apart by a guess.
 */
export function matchProspect(
  row: Pick<DevyRightsCsvRow, 'player' | 'position' | 'school'>,
  byName: ReadonlyMap<string, readonly DevyCandidate[]>,
): { kind: 'one'; player: DevyCandidate } | { kind: 'none' } | { kind: 'many'; options: DevyCandidate[] } {
  const all = byName.get(devyNameKey(row.player)) ?? []
  if (all.length === 0) return { kind: 'none' }
  let pool = [...all]
  const pos = positionKey(row.position)
  if (pos) {
    const byPos = pool.filter((c) => positionKey(c.position) === pos)
    if (byPos.length > 0) pool = byPos
  }
  if (row.school) {
    const bySchool = pool.filter((c) => c.school && sameSchool(row.school!, c.school))
    if (bySchool.length > 0) pool = bySchool
  }
  // Still several, and some are in college while others went pro: the college one is the devy prospect.
  if (pool.length > 1) {
    const inCollege = pool.filter((c) => !c.graduatedToNFL)
    if (inCollege.length === 1) pool = inCollege
  }
  return pool.length === 1 ? { kind: 'one', player: pool[0]! } : { kind: 'many', options: pool }
}

/** Which team a row's owner names. Matched on the manager's handle or the team's name, exactly. */
export function matchTeam(owner: string, teams: readonly ImportTeam[]): ImportTeam | 'none' | 'many' {
  const key = ownerKey(owner)
  if (!key) return 'none'
  const hits = teams.filter((t) => ownerKey(t.ownerName) === key || ownerKey(t.teamName) === key)
  const unique = [...new Map(hits.map((t) => [t.rosterId, t])).values()]
  return unique.length === 1 ? unique[0]! : unique.length === 0 ? 'none' : 'many'
}

export function planDevyRightsImport(args: {
  rows: readonly DevyRightsCsvRow[]
  candidates: readonly DevyCandidate[]
  teams: readonly ImportTeam[]
  /** Prospects already held in this league: devyPlayerId → rosterId. */
  heldBy: ReadonlyMap<string, string>
  isCommissioner: boolean
  /** The viewer's own team(s) in this league. */
  viewerRosterIds: readonly string[]
}): ImportPlan {
  const byName = new Map<string, DevyCandidate[]>()
  for (const c of args.candidates) {
    const key = devyNameKey(c.normalizedName || c.name)
    const list = byName.get(key) ?? []
    if (!list.some((x) => x.id === c.id)) list.push(c)
    byName.set(key, list)
  }
  const teamById = new Map(args.teams.map((t) => [t.rosterId, t]))
  const mine = new Set(args.viewerRosterIds)
  const ownOnly = mine.size === 1 ? teamById.get([...mine][0]!) ?? null : null
  const seen = new Set<string>()

  const rows = args.rows.map((row): ImportRowResult => {
    const base = { line: row.line, player: row.player }

    // ── Which prospect ──
    const m = matchProspect(row, byName)
    if (m.kind === 'none') {
      return { ...base, status: 'player_not_found', message: `We don't have a college player named "${row.player}". Check the spelling.` }
    }
    if (m.kind === 'many') {
      return {
        ...base,
        status: 'player_ambiguous',
        message: `More than one college player is named "${row.player}". Add his school (and position) to pick the right one.`,
        options: m.options.slice(0, 6).map(describe),
      }
    }
    const p = m.player
    const matched = describe(p)
    if (p.graduatedToNFL) {
      return { ...base, status: 'already_in_nfl', matched, devyPlayerId: p.id, message: `${p.name} is already in the NFL, so he belongs on the team's NFL roster, not as a devy prospect.` }
    }

    // ── Which team ──
    let team: ImportTeam | null = null
    if (row.owner) {
      const t = matchTeam(row.owner, args.teams)
      if (t === 'none') {
        return { ...base, status: 'owner_not_found', matched, devyPlayerId: p.id, message: `No team in this league matches the owner "${row.owner}". Use the manager's username or the team name.` }
      }
      if (t === 'many') {
        return { ...base, status: 'owner_not_found', matched, devyPlayerId: p.id, message: `"${row.owner}" matches more than one team here. Use the team name instead.` }
      }
      team = t
    } else if (!args.isCommissioner && ownOnly) {
      team = ownOnly
    } else {
      return { ...base, status: 'owner_missing', matched, devyPlayerId: p.id, message: 'This row has no owner. Add the manager or team it belongs to.' }
    }
    const label = teamLabel(team)
    const placed = { matched, devyPlayerId: p.id, rosterId: team.rosterId, teamLabel: label }

    if (!args.isCommissioner && !mine.has(team.rosterId)) {
      return { ...base, ...placed, status: 'not_your_team', message: `Only the commissioner can load another team's devy players (${label}).` }
    }

    // ── Who has him already ──
    const holder = args.heldBy.get(p.id)
    if (holder === team.rosterId) {
      return { ...base, ...placed, status: 'already_yours', message: `${p.name} is already on ${label}.` }
    }
    if (holder) {
      const other = teamById.get(holder)
      return {
        ...base,
        ...placed,
        status: 'held_by_other_team',
        message: `${p.name} is already held by ${other ? teamLabel(other) : 'another team'} here. Fix it with the commissioner before re-importing.`,
      }
    }
    if (seen.has(p.id)) {
      return { ...base, ...placed, status: 'duplicate_in_sheet', message: `${p.name} appears more than once in this sheet. Only the first row counts.` }
    }
    seen.add(p.id)
    return { ...base, ...placed, status: 'ready', message: `${matched} → ${label}` }
  })

  const counts = Object.fromEntries(
    (['ready', 'already_yours', 'held_by_other_team', 'player_not_found', 'player_ambiguous', 'already_in_nfl', 'owner_not_found', 'owner_missing', 'not_your_team', 'duplicate_in_sheet'] as const).map((k) => [k, 0]),
  ) as Record<ImportRowStatus, number>
  for (const r of rows) counts[r.status] += 1
  return { rows, counts }
}
