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

function isRecord(v: unknown): v is JsonRecord {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isFootball(sport: string): boolean {
  const s = String(sport ?? '').trim().toUpperCase()
  return s === 'NFL' || s === 'NCAAF' || s === 'NCAAFB'
}

export type LayoutCounts = { starters: Array<[string, number]>; bench: number; ir: number; taxi: number }

/** The editor's `{ slot: count }` map, split into starters (in display order) and reserve counts. */
export function layoutCountsFromSlots(sport: string, slots: Record<string, number>): LayoutCounts {
  const football = isFootball(sport)
  const starters = new Map<string, number>()
  let bench = 0
  let ir = 0
  let taxi = 0
  for (const [rawKey, rawCount] of Object.entries(slots)) {
    const count = Math.floor(Number(rawCount))
    if (!Number.isFinite(count) || count <= 0) continue
    const upper = String(rawKey).trim().toUpperCase()
    if (BENCH.has(upper)) bench += count
    else if (IR.has(upper)) ir += count
    else if (TAXI.has(upper)) taxi += count
    else {
      // Football tokens are canonicalised (FLEX → FLX, SUPER_FLEX → SF); other sports keep their own
      // names, where SF is a small forward and S is not a safety.
      const key = football ? String(normalizeRedraftRosterSlotKey(upper)) : upper
      starters.set(key, (starters.get(key) ?? 0) + count)
    }
  }
  const ordered = football
    ? [...FOOTBALL_ORDER.filter((k) => starters.has(k)), ...[...starters.keys()].filter((k) => !FOOTBALL_ORDER.includes(k))]
    : [...starters.keys()]
  return { starters: ordered.map((k) => [k, starters.get(k)!]), bench, ir, taxi }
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

/** Counts implied by an existing `rosterSettings` block, to move its totals by the change. */
function countsFromRosterSettings(rs: JsonRecord): { starters: number; bench: number; ir: number; taxi: number } {
  const map = isRecord(rs.starterSlots) ? rs.starterSlots : isRecord(rs.starter_slots) ? rs.starter_slots : {}
  const starters = Object.values(map).reduce<number>((sum, v) => sum + Math.max(0, num(v) ?? 0), 0)
  return { starters, bench: num(rs.benchSlots) ?? 0, ir: num(rs.irSlots) ?? 0, taxi: num(rs.taxiSlots) ?? 0 }
}

/**
 * `settings` with every existing copy of the roster layout rewritten from the editor's saved `slots`.
 * Returns a new object; keys the league does not carry are left absent.
 */
export function syncSavedLayoutCopies(sport: string, settings: JsonRecord, slots: Record<string, number>): JsonRecord {
  const c = layoutCountsFromSlots(sport, slots)
  const map = starterMap(c)
  const order = starterOrder(c)
  const withReserves = [...order, ...times('BN', c.bench), ...times('IR', c.ir)]
  const positions = [...order, ...(c.bench > 0 ? ['BN'] : []), ...(c.ir > 0 ? ['IR'] : [])]
  const compact = [...order, ...(c.bench > 0 ? ['BN'] : [])]
  const next: JsonRecord = { ...settings }

  if (isRecord(settings.starter_slots)) next.starter_slots = { ...map }
  if (Array.isArray(settings.starter_slot_order)) next.starter_slot_order = [...order]
  if (Array.isArray(settings.roster_slot_order)) next.roster_slot_order = [...withReserves]
  if (Array.isArray(settings.compact_roster_slot_order)) next.compact_roster_slot_order = [...compact]
  if (Array.isArray(settings.roster_positions)) next.roster_positions = [...positions]
  if (Array.isArray(settings.rosterPositions)) next.rosterPositions = [...positions]
  if (num(settings.bench_slots) != null) next.bench_slots = c.bench
  if (num(settings.ir_slots) != null) next.ir_slots = c.ir

  if (isRecord(settings.rosterTemplate)) {
    const rt: JsonRecord = { ...settings.rosterTemplate }
    if (isRecord(rt.starterSlots)) rt.starterSlots = { ...map }
    if (num(rt.benchSlots) != null) rt.benchSlots = c.bench
    if (num(rt.irSlots) != null) rt.irSlots = c.ir
    next.rosterTemplate = rt
  }

  if (isRecord(settings.rosterSettings)) {
    const before = countsFromRosterSettings(settings.rosterSettings)
    const rs: JsonRecord = { ...settings.rosterSettings }
    if (isRecord(rs.starterSlots) || !isRecord(rs.starter_slots)) rs.starterSlots = { ...map }
    if (isRecord(rs.starter_slots)) rs.starter_slots = { ...map }
    rs.benchSlots = c.bench
    rs.irSlots = c.ir
    if (num(rs.taxiSlots) != null) rs.taxiSlots = c.taxi
    const dStarters = starterTotal(c) - before.starters
    const dBench = c.bench - before.bench
    const dIr = c.ir - before.ir
    const dTaxi = num(settings.rosterSettings.taxiSlots) != null ? c.taxi - before.taxi : 0
    // Each total moves by the parts it plausibly counts: rosterSlots = starters; rosterSize = starters +
    // bench (+ IR where the league counted it); totalRosterSlots = everything. The delta keeps the convention.
    if (num(rs.rosterSlots) != null) rs.rosterSlots = Math.max(0, num(rs.rosterSlots)! + dStarters)
    if (num(rs.rosterSize) != null) {
      const counted = num(rs.rosterSize)! - (before.starters + before.bench)
      const includesIr = before.ir > 0 && counted >= before.ir
      rs.rosterSize = Math.max(0, num(rs.rosterSize)! + dStarters + dBench + (includesIr ? dIr : 0))
    }
    if (num(rs.totalRosterSlots) != null) rs.totalRosterSlots = Math.max(0, num(rs.totalRosterSlots)! + dStarters + dBench + dIr + dTaxi)
    if (Array.isArray(rs.starterSlotOrder)) rs.starterSlotOrder = [...order]
    if (Array.isArray(rs.rosterSlotOrder)) rs.rosterSlotOrder = [...withReserves]
    if (Array.isArray(rs.compactRosterSlotOrder)) rs.compactRosterSlotOrder = [...compact]
    if (Array.isArray(rs.rosterPositions)) rs.rosterPositions = [...positions]
    next.rosterSettings = rs
  }
  return next
}
