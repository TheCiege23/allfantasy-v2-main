/**
 * Keep every saved copy of a league's roster layout equal to the one the commissioner just saved.
 *
 * 🛑 A SETTINGS ROSTER EDIT NEVER REACHED THE TEAM SCREEN IN AN NFL / NCAAF REDRAFT LEAGUE (2026-11-29).
 * The roster editor (`writeRosterConfig`) writes `settings.roster.config.sections` and the sport's
 * `<sport>_roster_config`. But a league also carries older copies of the same layout, written at
 * creation — `starter_slots`, `starter_slot_order`, `rosterTemplate`, `rosterSettings`, the slot-order
 * arrays — and `readSavedRosterLayout` (the Team screen, one lineup-save path, Chimmy and the
 * lineup automations) reads the starters from THOSE first. So the commissioner's edit was saved,
 * shown in Settings, enforced by the other lineup-save path, and ignored by the Team screen. Measured in
 * production the same day: five of eight AllFantasy leagues carried two layouts that disagree.
 *
 * The rule stands (owner, 2026-10-20): a league that saved a layout keeps exactly that layout. The
 * commissioner's latest save IS that layout, so this rewrites the copies the league already has to
 * match it. It adds no key the league did not have, and touches no flex eligibility (`flexDefinitions`).
 *
 * Roster-size totals are moved by the change rather than recomputed, because leagues disagree on
 * whether a total counts IR and taxi; the delta keeps each league's own convention.
 *
 * Pure: no database access.
 */
import { normalizeRedraftRosterSlotKey } from '@/lib/league-concepts/redraftDefaults'

type JsonRecord = Record<string, unknown>

const BENCH = new Set(['BN', 'BENCH', 'BE'])
const IR = new Set(['IR', 'IL', 'IL_PLUS', 'RESERVE', 'NA'])
const TAXI = new Set(['TAXI', 'DEVY', 'PROSPECT', 'RIGHTS', 'MINORS'])
/** Football display order (the redraft contract's), then IDP. */
const FOOTBALL_ORDER = ['QB', 'RB', 'WR', 'TE', 'FLX', 'K', 'SF', 'DEF', 'DL', 'LB', 'DB', 'IDP']
/**
 * Every other sport's display order. Without one the order was the editor map's key order, which Postgres
 * jsonb sorts by key length then alphabet — an MLB lineup came out C, 1B, 2B, 3B, OF, RP, SP, SS.
 */
const SPORT_ORDER: Record<string, string[]> = {
  NBA: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'SUPER_UTIL'],
  NCAAB: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'SUPER_UTIL'],
  MLB: ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'IF', 'LF', 'CF', 'RF', 'OF', 'DH', 'UTIL', 'SP', 'RP', 'P'],
  NHL: ['C', 'LW', 'RW', 'W', 'F', 'D', 'UTIL', 'G'],
  SOCCER: ['GK', 'GKP', 'DEF', 'D', 'MID', 'M', 'FWD', 'F', 'UTIL'],
}

function isRecord(v: unknown): v is JsonRecord {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isFootball(sport: string): boolean {
  const s = String(sport ?? '').trim().toUpperCase()
  return s === 'NFL' || s === 'NCAAF' || s === 'NCAAFB'
}

export type LayoutCounts = {
  starters: Array<[string, number]>
  bench: number
  ir: number
  taxi: number
  /** The sport's own name for its injured slot (NBA and MLB say IL, others IR). */
  irKey: string
  /**
   * Each injured-list slot type with its count, in the editor's own names (owner, 2026-11-30: "keep IL+
   * separate"). MLB's 10-day IL, 60-day IL+ and minor-league NA are different slots; `ir` is their total,
   * which is what every reader that counts reserve room reads.
   */
  reserves: Array<[string, number]>
}

/** Reserve slot display order: the plain injured list first, then IL+, then minors. */
const RESERVE_ORDER = ['IR', 'IL', 'IR_PLUS', 'IL_PLUS', 'RESERVE', 'NA']

/** The editor's `{ slot: count }` map, split into starters (in display order) and reserve counts. */
export function layoutCountsFromSlots(sport: string, slots: Record<string, number>): LayoutCounts {
  const football = isFootball(sport)
  const starters = new Map<string, number>()
  let bench = 0
  let ir = 0
  let taxi = 0
  let irKey = 'IR'
  const reserves = new Map<string, number>()
  for (const [rawKey, rawCount] of Object.entries(slots)) {
    const count = Math.floor(Number(rawCount))
    if (!Number.isFinite(count) || count <= 0) continue
    const upper = String(rawKey).trim().toUpperCase()
    if (BENCH.has(upper)) bench += count
    else if (IR.has(upper)) {
      if (ir === 0) irKey = upper === 'IL_PLUS' || upper === 'NA' ? 'IL' : upper
      ir += count
      reserves.set(upper, (reserves.get(upper) ?? 0) + count)
    }
    else if (TAXI.has(upper)) taxi += count
    else {
      // Football tokens are canonicalised (FLEX → FLX, SUPER_FLEX → SF); other sports keep their own
      // names, where SF is a small forward and S is not a safety.
      const key = football ? String(normalizeRedraftRosterSlotKey(upper)) : upper
      starters.set(key, (starters.get(key) ?? 0) + count)
    }
  }
  const known = football ? FOOTBALL_ORDER : SPORT_ORDER[String(sport ?? '').trim().toUpperCase()] ?? []
  const ordered = [...known.filter((k) => starters.has(k)), ...[...starters.keys()].filter((k) => !known.includes(k))]
  const reserveList: Array<[string, number]> = [
    ...RESERVE_ORDER.filter((k) => reserves.has(k)),
    ...[...reserves.keys()].filter((k) => !RESERVE_ORDER.includes(k)),
  ].map((k) => [k, reserves.get(k)!])
  return { starters: ordered.map((k) => [k, starters.get(k)!]), bench, ir, taxi, irKey, reserves: reserveList }
}

function starterMap(c: LayoutCounts): Record<string, number> {
  return Object.fromEntries(c.starters)
}

function starterOrder(c: LayoutCounts): string[] {
  return c.starters.flatMap(([k, n]) => Array.from({ length: n }, () => k))
}

function times(token: string, n: number): string[] {
  return Array.from({ length: n }, () => token)
}

function starterTotal(c: LayoutCounts): number {
  return c.starters.reduce((sum, [, n]) => sum + n, 0)
}

function num(v: unknown): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Canonical starter key → the spelling a `flexDefinitions` list uses for it (football only). */
function flexSpellings(sport: string, defs: unknown): Map<string, string> {
  const out = new Map<string, string>()
  if (!isFootball(sport) || !Array.isArray(defs)) return out
  for (const d of defs) {
    const name = isRecord(d) ? String(d.slotName ?? '').trim() : ''
    if (name) out.set(String(normalizeRedraftRosterSlotKey(name)), name)
  }
  return out
}

/** Counts implied by an existing `rosterSettings` block, to move its totals by the change. */
function countsFromRosterSettings(rs: JsonRecord): { starters: number; bench: number; ir: number; taxi: number } {
  const map = isRecord(rs.starterSlots) ? rs.starterSlots : isRecord(rs.starter_slots) ? rs.starter_slots : {}
  const starters = Object.values(map).reduce<number>((sum, v) => sum + Math.max(0, num(v) ?? 0), 0)
  return { starters, bench: num(rs.benchSlots) ?? 0, ir: num(rs.irSlots) ?? 0, taxi: num(rs.taxiSlots) ?? 0 }
}

/** One token per reserve slot, each in its own name (IL, IL, IL_PLUS, IL_PLUS). */
function reserveTokens(c: LayoutCounts): string[] {
  return reserveEntries(c).flatMap(([k, n]) => times(k, n))
}
function reserveKeys(c: LayoutCounts): string[] {
  return reserveEntries(c).map(([k]) => k)
}
/** The reserve slots by type; a hand-built count with no breakdown is all `irKey`. */
function reserveEntries(c: LayoutCounts): Array<[string, number]> {
  const listed = c.reserves ?? []
  return listed.length ? listed : c.ir > 0 ? [[c.irKey, c.ir]] : []
}

function orders(c: LayoutCounts) {
  const order = starterOrder(c)
  return {
    order,
    withReserves: [...order, ...times('BN', c.bench), ...reserveTokens(c)],
    positions: [...order, ...(c.bench > 0 ? ['BN'] : []), ...reserveKeys(c)],
    compact: [...order, ...(c.bench > 0 ? ['BN'] : [])],
  }
}

/**
 * One `rosterSettings` / `rosterTemplate` block (the same shape) rewritten whole: its starter map, counts,
 * slot orders, slot map, reserve map and totals all describe the saved layout. A field the block does not
 * carry stays absent; flex eligibility (`flexDefinitions`) is untouched.
 */
function syncBlock(sport: string, block: JsonRecord, c: LayoutCounts): JsonRecord {
  const before = countsFromRosterSettings(block)
  const b: JsonRecord = { ...block }
  const { order, withReserves, positions, compact } = orders(c)
  // The block's own flex definitions name their slots (`FLEX` in one league, `FLX` in another), and a
  // reader matches eligibility by that name — so a starter key is written in the spelling they use.
  const spelling = flexSpellings(sport, b.flexDefinitions)
  const map = Object.fromEntries(c.starters.map(([k, n]) => [spelling.get(k) ?? k, n]))
  const spelled = (keys: string[]) => keys.map((k) => spelling.get(k) ?? k)
  if (isRecord(b.starterSlots) || !isRecord(b.starter_slots)) b.starterSlots = { ...map }
  if (isRecord(b.starter_slots)) b.starter_slots = { ...map }
  b.benchSlots = c.bench
  b.irSlots = c.ir
  if (num(b.taxiSlots) != null) b.taxiSlots = c.taxi
  const dStarters = starterTotal(c) - before.starters
  const dBench = c.bench - before.bench
  const dIr = c.ir - before.ir
  const dTaxi = num(block.taxiSlots) != null ? c.taxi - before.taxi : 0
  // Each total moves by the parts it plausibly counts: rosterSlots = starters; draftable = starters + bench;
  // rosterSize = starters + bench (+ IR where the league counted it); totalRosterSlots = everything.
  // Moving by the change keeps each league's own convention.
  if (num(b.rosterSlots) != null) b.rosterSlots = Math.max(0, num(b.rosterSlots)! + dStarters)
  if (num(b.draftableRosterSlots) != null) b.draftableRosterSlots = Math.max(0, num(b.draftableRosterSlots)! + dStarters + dBench)
  if (num(b.rosterSize) != null) {
    const counted = num(b.rosterSize)! - (before.starters + before.bench)
    const includesIr = before.ir > 0 && counted >= before.ir
    b.rosterSize = Math.max(0, num(b.rosterSize)! + dStarters + dBench + (includesIr ? dIr : 0))
  }
  if (num(b.totalRosterSlots) != null) b.totalRosterSlots = Math.max(0, num(b.totalRosterSlots)! + dStarters + dBench + dIr + dTaxi)
  if (Array.isArray(b.starterSlotOrder)) b.starterSlotOrder = spelled(order)
  if (Array.isArray(b.rosterSlotOrder)) b.rosterSlotOrder = spelled(withReserves)
  if (Array.isArray(b.compactRosterSlotOrder)) b.compactRosterSlotOrder = spelled(compact)
  if (Array.isArray(b.rosterPositions)) b.rosterPositions = spelled(positions)
  if (isRecord(b.rosterSlotMap)) {
    b.rosterSlotMap = { ...map, ...(c.bench > 0 ? { BN: c.bench } : {}), ...Object.fromEntries(reserveEntries(c)), ...(c.taxi > 0 ? { TAXI: c.taxi } : {}) }
  }
  if (isRecord(b.reserveSlots)) b.reserveSlots = Object.fromEntries(reserveEntries(c))
  return b
}

/**
 * The provider-shaped `settings.roster_positions`, rewritten in the shape it was stored in: `SLOT:COUNT`
 * pairs (ESPN, Yahoo, MFL, Fantrax) stay pairs, and a Sleeper list stays one entry per seat.
 *
 * 🛑 IT USED TO BE WRITTEN AS ONE ENTRY PER SLOT KIND (`…, 'BN', 'IR'`), so a five-spot bench read back as
 * one (lib/league/importedLineupTemplate.ts reads this list seat by seat). Found 2026-12-02 when the
 * in-place switch saved a Sleeper league's layout and could not read it back.
 */
function providerPositions(raw: unknown[], c: LayoutCounts): string[] {
  const pairs = raw.some((v) => /^.+:\d+$/.test(String(v ?? '').trim()))
  if (pairs) {
    return [
      ...c.starters.map(([k, n]) => `${k}:${n}`),
      `BN:${c.bench}`,
      ...reserveEntries(c).map(([k, n]) => `${k}:${n}`),
      ...(c.taxi > 0 ? [`TAXI:${c.taxi}`] : []),
    ]
  }
  return [...starterOrder(c), ...times('BN', c.bench), ...reserveTokens(c), ...times('TAXI', c.taxi)]
}

/**
 * `settings` with every existing copy of the roster layout rewritten from the editor's saved `slots`.
 * Returns a new object; keys the league does not carry are left absent.
 */
export function syncSavedLayoutCopies(sport: string, settings: JsonRecord, slots: Record<string, number>): JsonRecord {
  const c = layoutCountsFromSlots(sport, slots)
  const map = starterMap(c)
  const order = starterOrder(c)
  const { withReserves, positions, compact } = orders(c)
  const next: JsonRecord = { ...settings }

  if (isRecord(settings.starter_slots)) next.starter_slots = { ...map }
  if (Array.isArray(settings.starter_slot_order)) next.starter_slot_order = [...order]
  if (Array.isArray(settings.roster_slot_order)) next.roster_slot_order = [...withReserves]
  if (Array.isArray(settings.compact_roster_slot_order)) next.compact_roster_slot_order = [...compact]
  if (Array.isArray(settings.roster_positions)) next.roster_positions = providerPositions(settings.roster_positions, c)
  if (Array.isArray(settings.rosterPositions)) next.rosterPositions = [...positions]
  if (num(settings.bench_slots) != null) next.bench_slots = c.bench
  if (num(settings.ir_slots) != null) next.ir_slots = c.ir

  if (isRecord(settings.rosterTemplate)) next.rosterTemplate = syncBlock(sport, settings.rosterTemplate, c)
  if (isRecord(settings.rosterSettings)) next.rosterSettings = syncBlock(sport, settings.rosterSettings, c)
  return next
}
