import { footballSlotSpec, parseProviderRosterPositions } from '@/lib/league/importedLineupTemplate'
import { normalizePosition } from './positionNormalization'

/**
 * Which players can legally fill a given lineup slot, from the league's own
 * `roster_positions`.
 *
 * ⚠ THIS REPLACES A GUESS. The first version of the game-day replacement finder
 * widened every hole to RB/WR/TE and said so in a comment — which is wrong in
 * both directions: it offered a running back for a QB slot in a superflex league
 * (rejected by the platform) and it hid a quarterback who was legally eligible.
 * We hold `roster_positions` for 75 of 120 leagues, so for most leagues the real
 * answer is available and there is no reason to approximate it.
 *
 * ⚠ POSITIONAL INDEXING IS ONLY SAFE WHEN THE LENGTHS MATCH, AND OFTEN THEY DO
 * NOT. `Roster.playerData.starters` is positional against the non-bench slots —
 * starters[3] sits in the 4th starting slot — but measured on production, 27 of
 * 164 rosters store FEWER starters than the league has slots (one IDP league
 * stores 14 and 16 against 19 slots). When that happens every entry after the
 * gap is off by one, so a WR would be read as occupying the TE slot and the
 * replacement list would be confidently wrong. On a length mismatch this reports
 * the slot as unknown rather than shifting.
 */

/** Slots that are not part of the starting lineup. */
export const BENCH_SLOTS = new Set(['BN', 'IR', 'TAXI'])

/**
 * Slot -> the normalised positions it accepts.
 *
 * Keyed on Sleeper's vocabulary, which the importer preserves verbatim. An
 * unrecognised slot is handled by returning null rather than by falling through
 * to a permissive default — inventing eligibility for a slot we do not
 * understand is how the first version got it wrong.
 */
const SLOT_ACCEPTS: Record<string, string[]> = {
  QB: ['QB'],
  RB: ['RB', 'FB'],
  WR: ['WR'],
  TE: ['TE'],
  K: ['K'],
  DEF: ['DEF', 'DST'],
  FLEX: ['RB', 'FB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'FB', 'WR'],
  WRRB_WRT: ['RB', 'FB', 'WR', 'TE'],
  REC_FLEX: ['WR', 'TE'],
  // Superflex is the one that matters most for the QB case above.
  SUPER_FLEX: ['QB', 'RB', 'FB', 'WR', 'TE'],
  SUPERFLEX: ['QB', 'RB', 'FB', 'WR', 'TE'],
  QB_FLEX: ['QB', 'RB', 'FB', 'WR', 'TE'],
  DL: ['DL', 'DE', 'DT', 'NT'],
  LB: ['LB', 'ILB', 'OLB', 'MLB'],
  DB: ['DB', 'CB', 'S', 'FS', 'SS'],
  // Fantrax and ESPN also start defenders by exact position.
  DE: ['DE'],
  DT: ['DT', 'NT'],
  OLB: ['OLB'],
  CB: ['CB'],
  S: ['S', 'FS', 'SS'],
  IDP_FLEX: ['DL', 'DE', 'DT', 'NT', 'LB', 'ILB', 'OLB', 'MLB', 'DB', 'CB', 'S', 'FS', 'SS'],
}

/** `roster_positions` wherever a league keeps it, or null when it stores none. */
function storedPositions(leagueSettings: unknown): unknown[] | null {
  const s = (leagueSettings ?? {}) as Record<string, unknown>
  const raw =
    (s.roster_positions as unknown) ??
    (s.rosterPositions as unknown) ??
    ((s.rosterSettings as Record<string, unknown> | undefined)?.roster_positions as unknown)
  return Array.isArray(raw) && raw.length > 0 ? raw : null
}

/**
 * The starting slots IN LINEUP ORDER, or null when the league stores no such list.
 *
 * ⚠ A `SLOT:COUNT` LEAGUE HAS NO ORDER TO GIVE. ESPN, Yahoo, MFL, Fantrax and Fleaflicker imports store
 * `["QB:1","RB:2",…,"BE:7"]`: which slots exist, not which starter sits in which. Read as an order, nine pairs
 * matched a nine-man ESPN lineup and named a starter's slot "BE:7". Ask `startingSeats` who could start.
 */
export function startingSlots(leagueSettings: unknown): string[] | null {
  const raw = storedPositions(leagueSettings)
  if (!raw || parseProviderRosterPositions(raw)?.pairs !== false) return null
  const slots = raw.map((x) => String(x).toUpperCase()).filter((x) => !BENCH_SLOTS.has(x))
  return slots.length > 0 ? slots : null
}

/** `importedLineupTemplate`'s football names that this file spells differently. */
const SLOT_NAME: Record<string, string> = { DST: 'DEF', SUPERFLEX: 'SUPER_FLEX', BENCH: 'BN' }

/** A league whose sport is not on file is read as football, as every reader here always has. */
export function isFootball(sport: string | null | undefined): boolean {
  return ['NFL', 'NCAAF'].includes(String(sport ?? '').trim().toUpperCase() || 'NFL')
}

/** Seats football does not have. Every baseball, basketball and hockey list on file names one; no football list does. */
const OTHER_SPORT_SEATS = new Set(['C', '1B', '2B', '3B', 'OF', 'SP', 'RP', 'PG', 'SG', 'PF', 'G', 'F', 'W', 'LW', 'RW', 'UT', 'UTIL'])

/**
 * ⚠ WITH NO SPORT AT HAND THE LIST ANSWERS. The defender and kicker counters are given slots and nothing else, and
 * hockey's `D:4` is four defensemen, not four IDP flexes.
 */
function isFootballList(entries: ReadonlyArray<{ token: string }>, sport?: string | null): boolean {
  return sport ? isFootball(sport) : !entries.some(({ token }) => OTHER_SPORT_SEATS.has(token))
}

/**
 * A stored slot list as one name per slot, bench included. `SLOT:COUNT` pairs are spelled out, and football's are
 * renamed to this file's slots (Yahoo's `Q/W/R/T:1` is one SUPER_FLEX). A name nobody knows is kept. A list that
 * already has one entry per slot is only upper-cased.
 */
export function slotNamesOf(raw: unknown, sport?: string | null): string[] {
  const parsed = parseProviderRosterPositions(raw)
  if (!parsed?.pairs) return asStored(raw)
  const football = isFootballList(parsed.entries, sport)
  return parsed.entries.flatMap(({ token, count }) => {
    const known = football ? footballSlotSpec(token)?.name : null
    return Array<string>(count).fill(known ? (SLOT_NAME[known] ?? known) : token)
  })
}

function asStored(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((s) => String(s ?? '').trim().toUpperCase()) : []
}

/**
 * `slotNamesOf` for code that reads FOOTBALL's slot names. Another sport's list comes back as it is stored: a
 * baseball `SS:1` is a shortstop, not a safety, and a basketball `SF:1` is not a superflex.
 */
export function footballSlotNames(raw: unknown, sport?: string | null): string[] {
  const parsed = parseProviderRosterPositions(raw)
  return parsed && isFootballList(parsed.entries, sport) ? slotNamesOf(raw, sport) : asStored(raw)
}

/** Slots that hold a player outside the active roster: a taxi, minors or devy squad, the injured list (`IL+`, `IL10`). */
const RESERVE = /^(TAXI|RES|RESERVE|NA|MINORS|DEVY|I[RL]([+\-_\d].*)?)$/

export function isReserveSlot(name: string): boolean {
  return RESERVE.test(name.trim().toUpperCase())
}

const BENCH_NAMES = new Set(['BN', 'BE', 'BENCH'])

/**
 * Every seat the league starts, one entry per seat, whichever shape its import stored — for asking WHO COULD
 * START HERE and for filling a best lineup.
 *
 * ⚠ NOT IN LINEUP ORDER for a `SLOT:COUNT` league, so never index it against `starters`. That is
 * `startingSlots`, which refuses those leagues.
 *
 * 🛑 THE WAIVER BOARDS USED TO READ THE PAIRS AS SLOT NAMES. No position fits a slot called "RB:2", so every
 * ESPN, Yahoo, Fantrax and Fleaflicker league was told nobody on the wire could help it (33 leagues on
 * production, 2026-12-24). A seat this file does not know keeps its own name, and accepts nobody.
 */
export function startingSeats(leagueSettings: unknown, sport?: string | null): string[] | null {
  const raw = storedPositions(leagueSettings)
  const parsed = parseProviderRosterPositions(raw)
  if (!parsed) return null
  if (!parsed.pairs) return startingSlots(leagueSettings)
  // `DL` is a defensive lineman in football and the old disabled list anywhere else.
  const football = isFootballList(parsed.entries, sport)
  const seats = slotNamesOf(raw, sport).filter((s) => !BENCH_NAMES.has(s) && !isReserveSlot(s) && (s !== 'DL' || football))
  return seats.length > 0 ? seats : null
}

/**
 * The slot a given starter occupies.
 *
 * Returns null when the roster stores a different number of starters than the
 * league has slots — see the header. Null means "we do not know which slot",
 * NOT "no slot".
 */
export function slotForStarterIndex(
  slots: string[] | null,
  startersLength: number,
  index: number
): string | null {
  if (!slots) return null
  if (slots.length !== startersLength) return null
  return slots[index] ?? null
}

/**
 * The league's starting seats in the optimizer's shape (`LineupSlotSpec` in
 * `lib/lineup-optimizer/optimalLineup.ts`): one entry per starting slot, with the
 * normalised positions it accepts — the SAME table `canFillSlot` answers from.
 *
 * ⚠ NULL WHEN ANY SLOT IS UNRECOGNISED, not a lineup with that seat dropped. An optimal
 * lineup computed against fewer seats than the league runs is a smaller number that looks
 * like a real one ("0.0 pts left on your bench"). Refusing is the honest answer.
 *
 * DEF accepts both `DEF` and `DST`, so a defence stored under either name seats.
 */
export function lineupSeatsFromSettings(
  leagueSettings: unknown,
): Array<{ slot: string; eligible: string[]; count: number }> | null {
  const slots = startingSeats(leagueSettings)
  if (!slots) return null
  const seats: Array<{ slot: string; eligible: string[]; count: number }> = []
  for (const slot of slots) {
    const accepts = SLOT_ACCEPTS[slot]
    if (!accepts) return null
    seats.push({ slot, eligible: [...accepts], count: 1 })
  }
  return seats
}

/** Can a player at this position fill this slot? */
export function canFillSlot(slot: string, position: string | null): boolean {
  const accepts = SLOT_ACCEPTS[slot.toUpperCase()]
  if (!accepts) return false
  const p = normalizePosition(position)
  if (!p) return false
  return accepts.includes(p)
}

/** Every position some fantasy slot accepts — QB through IDP. An offensive lineman is not in it. */
const STARTABLE_ANYWHERE = new Set(Object.values(SLOT_ACCEPTS).flat())

/**
 * Could this player start in this league at all?
 *
 * ⚠ WRITTEN FOR THE WAIVERS BOARD, WHICH NAMED AN OFFENSIVE TACKLE. It picked "the highest
 * league-scored projection nobody rosters" with no position check, and on 2026-09-29 Chimmy's
 * Tuesday waiver digest told the App Review account to "add Michael Tarquin (OT, Carolina
 * Panthers)" at +12.4 projected points. No league starts an OT, whatever a projection row says.
 *
 * With the league's slots known, the player must fit one of them (a K in a league with no K slot
 * is not an add either). Without them, he must at least be a position some fantasy slot accepts —
 * the table above, so a new slot type widens both answers at once.
 */
export function isStartableIn(slots: string[] | null, position: string | null): boolean {
  if (slots && slots.length > 0) return slots.some((slot) => canFillSlot(slot, position))
  const p = normalizePosition(position)
  return p != null && STARTABLE_ANYWHERE.has(p)
}

/**
 * Fallback when the exact slot is unknown: could ANY slot this league runs hold
 * BOTH of them?
 *
 * ⚠ THIS IS PRECISE, NOT A HEURISTIC, AND IT REPLACED ONE. The first fallback
 * grouped "skill positions" together, so an unconfirmed quarterback hole offered
 * running backs — noise in a normal league, and no better than the RB/WR/TE guess
 * it was meant to improve on. Asking whether some real slot accepts both players
 * gets the same answer for the right reason: in a superflex league a QB and an RB
 * share SUPER_FLEX and the swap is legal; in a league with no superflex they share
 * nothing and it is not.
 *
 * It is still weaker than knowing the exact slot — it says the swap is legal
 * SOMEWHERE in the lineup, not that it is legal in THIS hole — which is why the
 * caller reports `slotConfirmed: false` alongside it.
 */
export function shareAnySlot(
  slots: string[] | null,
  injuredPosition: string | null,
  candidatePosition: string | null
): boolean {
  const a = normalizePosition(injuredPosition)
  const b = normalizePosition(candidatePosition)
  if (!a || !b) return false
  if (!slots) {
    // No slot data at all for this league — same position is the only claim we
    // can defend, and it is never wrong.
    return a === b
  }
  return slots.some((s) => canFillSlot(s, injuredPosition) && canFillSlot(s, candidatePosition))
}

/**
 * Which FantasyCalc board this league should be priced against.
 *
 * ⚠ READ OFF THE SLOTS, NEVER THE LEAGUE NAME. Superflex changes quarterback prices
 * enormously, so pricing a superflex roster against the 1QB chart misranks every team with a
 * good quarterback — and it is silent, because every number still looks like a number.
 *
 * Lives here rather than beside either caller because two copies of this predicate is exactly
 * how a league starts being valued one way on one screen and another way on the next.
 */
export function detectQbFormat(starters: unknown, sport?: string | null): 'ONE_QB' | 'SUPERFLEX' {
  const slots = footballSlotNames(starters, sport)
  if (slots.some((s) => s.includes('SUPER_FLEX') || s === 'SUPERFLEX' || s === 'SF')) {
    return 'SUPERFLEX'
  }
  return slots.filter((s) => s === 'QB').length > 1 ? 'SUPERFLEX' : 'ONE_QB'
}

/**
 * Which positions can fill each starting slot, for deriving what a league actually requires.
 *
 * One table, covering offence and defence, because "what does this league make me start" is one
 * question. A slot with more than one eligible position is a flex and is counted separately —
 * it creates a requirement without naming a position to satisfy it.
 */
const SLOT_POSITIONS: Record<string, readonly string[]> = {
  QB: ['QB'],
  RB: ['RB'],
  WR: ['WR'],
  TE: ['TE'],
  K: ['K'],
  DEF: ['DEF'],
  DST: ['DEF'],
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  WRRB_WRT: ['RB', 'WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
  SUPERFLEX: ['QB', 'RB', 'WR', 'TE'],
  SF: ['QB', 'RB', 'WR', 'TE'],
  // Individual defenders. Specific slots collapse onto the group that fills them.
  LB: ['LB'],
  ILB: ['LB'],
  OLB: ['LB'],
  DL: ['DL'],
  DE: ['DL'],
  DT: ['DL'],
  DB: ['DB'],
  CB: ['DB'],
  S: ['DB'],
  SS: ['DB'],
  FS: ['DB'],
  IDP_FLEX: ['LB', 'DL', 'DB'],
}

export interface StarterNeeds {
  /** Positions this league forces a team to start, and how many of each. */
  needs: Record<string, number>
  /** Slots any of several positions can fill. A requirement without an address. */
  flex: number
  /** True when a quarterback can fill a flex, or a second dedicated QB slot exists. */
  superflex: boolean
}

/**
 * What a league actually requires, read from its own `roster_positions`.
 *
 * ⚠ THE HARDCODED ALTERNATIVE IS WRONG IN EXACTLY THE FORMATS WHERE NEED MATTERS MOST.
 * `trade-value/teamProfile` assumes `{ QB: 1, RB: 2, WR: 2, TE: 1 }` and
 * `engine/team-context-adjustment` assumes `{ QB: 1, RB: 2, WR: 3, TE: 1 }` — they do not even
 * agree with each other on wide receivers. Both are standard-redraft shapes, so a superflex
 * team holding one quarterback is never flagged weak at the position that decides that format,
 * and an IDP league's defensive requirements are invisible to both.
 *
 * Flex slots are counted, never distributed. Assigning a share of them to each position would
 * be inventing a number, and the honest statement is that the league requires two more starters
 * from a pool rather than two more of anything in particular.
 */
export function starterNeedsFromSlots(
  rosterSlots: readonly string[] | null | undefined,
): StarterNeeds {
  const needs: Record<string, number> = {}
  let flex = 0
  let superflex = false
  let dedicatedQb = 0

  for (const slot of footballSlotNames(rosterSlots)) {
    const eligible = SLOT_POSITIONS[slot]
    if (!eligible) continue
    if (eligible.length > 1) {
      flex++
      if (eligible.includes('QB')) superflex = true
      continue
    }
    needs[eligible[0]] = (needs[eligible[0]] ?? 0) + 1
    if (eligible[0] === 'QB') dedicatedQb++
  }

  // Two dedicated QB slots is a 2QB league, which prices quarterbacks like superflex does.
  if (dedicatedQb > 1) superflex = true

  return { needs, flex, superflex }
}
