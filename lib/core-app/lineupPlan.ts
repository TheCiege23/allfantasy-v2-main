import type { LineupCheck, LineupCheckItem } from './lineupCheck'
import type { LineupPlayer, LineupSlot } from './myTeam'
import { canStartIn } from './seatEligibility'
import { canStillPlay, lineupPoints, type LineupOptimization, type LineupOptimizerChange, type OptimizerPlayer, type OptimizerSeat } from '@/lib/decision-os/lineup/bestLineup'

/**
 * ONE list of what to change, for the whole of My team (2026-12-15).
 *
 * WHY. The page gave lineup advice from four places — the headline's count, the "What to do" card, the
 * "Best lineup this week" card and a bench check under single rows — and drew the suggested lineup right
 * above the current one. The owner read it as two different rosters. Everything on the page now reads this
 * plan: the headline counts it, the card lists it, and the roster rows are tagged with it.
 *
 * A STEP is something you do: one player starts, and the player who leaves the lineup for him sits. The
 * optimizer reports a change per SEAT, so one start can appear as three rows when it goes through FLEX; a
 * step follows that chain and keeps the in-between players as seat `moves`.
 *
 * The chain is also SHORTENED. The optimizer may send a running back through RB, its running back to FLEX and
 * the FLEX receiver through two WR seats, when starting him at FLEX and moving one receiver gives the same
 * lineup. Every seat in a chain is open and ends up filled by the same set of players, so each player takes the
 * furthest seat he is eligible for and whoever is skipped stays put.
 *
 * Pure and client-safe.
 */
type PlanPlayer = { id: string | null; name: string; projected: number | null }

export type LineupStep = {
  key: string
  start: PlanPlayer
  /** The seat he takes. */
  slotLabel: string
  slotIndex: number
  /** Who leaves the lineup for him; null when a seat was empty. */
  sit: (PlanPlayer & { why: 'out' | 'bye' | null }) | null
  /** Starters who stay in the lineup but change seats to make it work. */
  moves: Array<{ id: string | null; name: string; fromSlot: string; toSlot: string }>
  /** The empty seat this step ends up filling, and by whom; null when the step swaps one player for another. */
  fills: { slotIndex: number; name: string } | null
  gain: number | null
}

export type LineupPlan = {
  steps: LineupStep[]
  /**
   * Out, on bye or empty, with no step that fills it. `bench` names who could, when somebody can but we cannot say he
   * is the best answer: he has no projection, or another starter's missing one leaves the whole lineup unsolved.
   */
  holes: Array<LineupCheckItem & { bench?: Array<{ name: string; projected: number | null }> }>
  /** Listed questionable and still starting in the plan: have a backup ready. */
  watch: LineupCheckItem[]
  /** True when every step sits inside the projections' margin and nobody is certain to score zero. */
  close: boolean
  /** Whether the bench was compared. Without it, a hole means "not checked", never "nobody can cover it". */
  compared: boolean
}

const round1 = (n: number) => Math.round(n * 10) / 10
const idOf = (id: string | null | undefined, name: string) => id ?? name

export function stepsFromChanges(
  changes: readonly LineupOptimizerChange[],
  starters: readonly OptimizerSeat[],
  bench: readonly OptimizerPlayer[],
  sport: string | null | undefined,
): LineupStep[] {
  const incoming = new Map(changes.map((c) => [idOf(c.inId, c.inName), c]))
  const leaving = new Set(changes.flatMap((c) => (c.outName ? [idOf(c.outId, c.outName)] : [])))
  const everyone = [...starters.flatMap((s) => (s.player ? [s.player] : [])), ...bench]
  const playerOf = (id: string | null | undefined, name: string) =>
    everyone.find((p) => (id ? p.sleeperId === id : p.name === name))
  return changes
    .filter((c) => !leaving.has(idOf(c.inId, c.inName)))
    .map((first) => {
      // Follow the player pushed out of each seat to the seat he takes, until someone leaves the lineup.
      const chain = [first]
      for (let at = first; at.outName; ) {
        const next = incoming.get(idOf(at.outId, at.outName))
        if (!next || chain.includes(next)) break
        chain.push(next)
        at = next
      }
      const last = chain[chain.length - 1]
      const furthest = (from: number, id: string | null | undefined, name: string) => {
        const player = playerOf(id, name)
        for (let i = chain.length - 1; player && i > from; i -= 1) if (canStartIn(chain[i].slotLabel, player, sport)) return i
        return from
      }
      let seat = furthest(0, first.inId, first.inName)
      const taken = chain[seat]
      const moves: LineupStep['moves'] = []
      let fills = { slotIndex: taken.slotIndex, name: first.inName }
      while (seat < chain.length - 1) {
        const mover = chain[seat]
        const to = furthest(seat + 1, mover.outId, mover.outName!)
        moves.push({ id: mover.outId ?? null, name: mover.outName!, fromSlot: mover.slotLabel, toSlot: chain[to].slotLabel })
        fills = { slotIndex: chain[to].slotIndex, name: mover.outName! }
        seat = to
      }
      const out = last.outName ? starters[last.slotIndex]?.player : null
      return {
        key: `${first.slotIndex}-${idOf(first.inId, first.inName)}`,
        start: { id: first.inId ?? null, name: first.inName, projected: first.inProjected },
        slotLabel: taken.slotLabel,
        slotIndex: taken.slotIndex,
        sit: last.outName
          ? { id: last.outId ?? null, name: last.outName, projected: last.outProjected, why: out?.ruledOut || out?.noTeam ? ('out' as const) : out?.onBye ? ('bye' as const) : null }
          : null,
        // Between two seats with the same name there is nothing to do.
        moves: moves.filter((mv) => mv.fromSlot !== mv.toSlot),
        fills: last.outName ? null : fills,
        gain: first.inProjected == null ? null : round1(first.inProjected - (last.outProjected ?? 0)),
      }
    })
}

/** No whole-lineup answer: the single-row bench checks are the only comparison there is. */
function stepsFromCheck(check: LineupCheck, starters: readonly LineupSlot[]): LineupStep[] {
  return check.items.flatMap((item) => {
    if (!item.replacement) return []
    const slotIndex = starters.findIndex((s) => s.player?.sleeperId === item.playerId)
    const slot = starters[slotIndex]
    if (!slot?.benchCheck) return []
    return [{
      key: `${slotIndex}-${item.replacement.name}`,
      start: { id: slot.benchCheck.benchId ?? null, name: item.replacement.name, projected: item.replacement.projected },
      slotLabel: item.slotLabel,
      slotIndex,
      sit: { id: item.playerId, name: item.name ?? '', projected: slot.benchCheck.starterProjected, why: item.kind === 'out' || item.kind === 'bye' ? item.kind : null },
      moves: [],
      fills: null,
      gain: item.replacement.gain,
    }]
  })
}

export function lineupPlan(
  starters: readonly LineupSlot[],
  check: LineupCheck | null,
  result: LineupOptimization | null,
  bench: readonly LineupPlayer[] = [],
  sport?: string | null,
  now: number = Date.now(),
): LineupPlan {
  const steps = result?.state === 'improve'
    ? stepsFromChanges(result.changes, starters, bench, sport)
    : result || !check ? [] : stepsFromCheck(check, starters)
  // The biggest gain first: it is the change that matters most if you only make one.
  steps.sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0))
  const sitting = new Set(steps.flatMap((s) => (s.sit ? [idOf(s.sit.id, s.sit.name)] : [])))
  const filled = new Set(steps.flatMap((s) => (s.fills ? [s.fills.slotIndex] : [])))
  const items = check?.items ?? []
  const leaves = (item: LineupCheckItem) => item.name != null && sitting.has(idOf(item.playerId, item.name))
  const holes = items.filter((item) => {
    if (item.kind === 'empty') return !filled.has(Number(/^lineup-slot-(\d+)$/.exec(item.anchor)?.[1] ?? -1))
    return (item.kind === 'out' || item.kind === 'bye') && !leaves(item)
  }).map((item) => {
    const starting = new Set(steps.map((s) => s.start.id))
    const could = bench
      .filter((p) => canStillPlay(p, now) && !starting.has(p.sleeperId) && canStartIn(item.slotLabel, p, sport))
      .map((p) => ({ name: p.name, projected: lineupPoints(p) }))
      .sort((a, b) => (b.projected ?? 0) - (a.projected ?? 0))
    return could.length ? { ...item, bench: could.slice(0, 2) } : item
  })
  const certain = holes.length > 0 || steps.some((s) => !s.sit || s.sit.why)
  return {
    steps,
    holes,
    watch: items.filter((item) => item.kind === 'questionable' && !leaves(item)),
    close: steps.length > 0 && !certain && result?.state === 'improve' && result.verdict === 'close',
    compared: result != null,
  }
}

/** The changes worth asking for: every step and hole, or none when the steps are inside the margin. */
export function planCount(plan: LineupPlan): number {
  return plan.close ? 0 : plan.steps.length + plan.holes.length
}

export type PlanTag =
  | { kind: 'sit' }
  | { kind: 'start'; slot: string }
  | { kind: 'move'; slot: string }

/** What the plan says about each player, for the tag on his roster row. Empty when there is nothing worth doing. */
export function planTags(plan: LineupPlan): Map<string, PlanTag> {
  const tags = new Map<string, PlanTag>()
  if (plan.close) return tags
  for (const s of plan.steps) {
    tags.set(idOf(s.start.id, s.start.name), { kind: 'start', slot: s.slotLabel })
    if (s.sit) tags.set(idOf(s.sit.id, s.sit.name), { kind: 'sit' })
    for (const m of s.moves) tags.set(idOf(m.id, m.name), { kind: 'move', slot: m.toSlot })
  }
  return tags
}
