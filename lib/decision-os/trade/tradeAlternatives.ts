import { z } from 'zod'
import { fillLineup, type ImpactPlayer, type SlotEligibility } from './rosterImpact'

export const tradeGoalSchema = z.enum(['win-now', 'balanced', 'rebuild'])
export type TradeGoal = z.infer<typeof tradeGoalSchema>

const playerSchema = z.object({ id: z.string(), name: z.string(), position: z.string() })
export const tradeOptionsSchema = z.object({
  goal: tradeGoalSchema,
  unit: z.string(),
  period: z.string(),
  note: z.string().nullable(),
  injuries: z.array(playerSchema.extend({ status: z.string() })),
  alternatives: z.array(z.object({
    team: z.string(), teamId: z.string(), give: playerSchema, get: playerSchema,
    lineupGain: z.number(), partnerGain: z.number(), openingFilled: z.boolean(), leagueValuePct: z.number(),
    giveValue: z.number(), getValue: z.number(),
    /** Each team's own letter for this deal, from the one league grader. */
    letter: z.enum(['A', 'B', 'C', 'D', 'F']).optional(), partnerLetter: z.enum(['A', 'B', 'C', 'D', 'F']).optional(),
    pick: z.object({ year: z.number().int(), round: z.number().int() }).optional(),
    betterThanOffer: z.boolean(), reasons: z.array(z.string()),
    starters: z.object({ enter: z.array(z.string()), leave: z.array(z.string()) }).optional(),
    roto: z.object({ yours: z.number().finite(), theirs: z.number().finite() }).optional(),
  })),
  waiver: z.object({ player: playerSchema, drop: playerSchema.nullable(), lineupGain: z.number(), openingFilled: z.boolean() }).nullable(),
})
export type TradeOptions = z.infer<typeof tradeOptionsSchema>

export type TradeOptionPlayer = ImpactPlayer & z.infer<typeof playerSchema> & { young?: boolean }
type Team = { id: string; name: string; players: TradeOptionPlayer[]; rebuilding?: boolean }

function fitsPosition(player: TradeOptionPlayer, eligible: readonly string[]) {
  return (player.eligiblePositions ?? [player.position]).some((p) => eligible.includes(p))
}

const known = (p: TradeOptionPlayer) => p.projectedPoints != null && Number.isFinite(p.projectedPoints)
const round = (value: number) => Math.round(value * 100) / 100

/** Shortlist with legal starter assignments on both teams. The caller prices the shortlist on the league's chart. */
export function shortlistTradeOptions(args: {
  mine: Team; teams: Team[]; slots: string[]; eligibility: SlotEligibility;
  goal: TradeGoal; injured: TradeOptions['injuries']; offeredGiveIds: Set<string>; focusPositions: string[]; focusOnSelected?: boolean;
}) {
  const { mine, teams, slots, eligibility, goal, injured, offeredGiveIds, focusPositions } = args
  if (!slots.length || slots.some((slot) => !eligibility[slot]?.length)) return []
  const injuryIds = new Set(injured.map((p) => p.id))
  const playable = mine.players.filter((p) => !injuryIds.has(p.id))
  const before = fillLineup(playable, slots, eligibility)
  const priorityPositions = [...new Set(args.focusOnSelected ? focusPositions : [...injured.map((p) => p.position), ...focusPositions])].filter(Boolean)
  const outgoing = playable.filter(known).sort((a, b) =>
    Number(offeredGiveIds.has(b.id)) - Number(offeredGiveIds.has(a.id)) ||
    Number(before.starterIds.includes(a.playerId)) - Number(before.starterIds.includes(b.playerId)) ||
    (b.projectedPoints ?? 0) - (a.projectedPoints ?? 0)).slice(0, 9)
  const mineWithout = new Map(outgoing.map((player) => [player.id, playable.filter((p) => p.id !== player.id)]))
  return teams.filter((team) => team.id !== mine.id).flatMap((team) => {
    const otherBefore = fillLineup(team.players, slots, eligibility)
    const targets = team.players.filter((p) => known(p) && (goal === 'rebuild' ? p.young :
      !priorityPositions.length || fitsPosition(p, priorityPositions)))
      .sort((a, b) => (b.projectedPoints ?? 0) - (a.projectedPoints ?? 0)).slice(0, 8)
    const pairs = targets.flatMap((get) => {
      const without = team.players.filter((p) => p.id !== get.id)
      return outgoing.flatMap((give) => {
        if (goal === 'rebuild' && give.young) return []
        const after = fillLineup([...mineWithout.get(give.id)!, get], slots, eligibility)
        const otherAfter = fillLineup([...without, give], slots, eligibility)
        if (after.unfilledSlots.length > before.unfilledSlots.length ||
          otherAfter.unfilledSlots.length > otherBefore.unfilledSlots.length) return []
        const openingFilled = after.unfilledSlots.length < before.unfilledSlots.length
        const lineupGain = round(after.points - before.points)
        const partnerGain = round(otherAfter.points - otherBefore.points)
        if (goal !== 'rebuild' && !openingFilled && lineupGain <= 0) return []
        if (goal !== 'rebuild' && partnerGain < 0 && !(team.rebuilding && give.young)) return []
        const beforeIds = new Set(before.starterIds)
        const afterIds = new Set(after.starterIds)
        const starters = {
          enter: [...playable, get].filter((p) => afterIds.has(p.playerId) && !beforeIds.has(p.playerId)).map((p) => p.name),
          leave: playable.filter((p) => beforeIds.has(p.playerId) && !afterIds.has(p.playerId)).map((p) => p.name),
        }
        return [{ team, give, get, openingFilled, lineupGain, partnerGain, starters }]
      })
    }).sort((a, b) => {
      if (goal === 'rebuild') return b.partnerGain - a.partnerGain || b.lineupGain - a.lineupGain
      return Number(b.openingFilled) - Number(a.openingFilled) || b.lineupGain - a.lineupGain || b.partnerGain - a.partnerGain
    })
    return pairs.slice(0, 3)
  }).sort((a, b) => goal === 'rebuild' ? b.partnerGain - a.partnerGain || b.lineupGain - a.lineupGain
    : Number(b.openingFilled) - Number(a.openingFilled) || b.lineupGain - a.lineupGain || b.partnerGain - a.partnerGain)
}

export function bestTradeWaiver(args: {
  mine: TradeOptionPlayer[]; available: TradeOptionPlayer[]; slots: string[]; eligibility: SlotEligibility;
  hasSpace: boolean; droppableIds?: ReadonlySet<string>; focusPositions?: string[];
}): TradeOptions['waiver'] {
  const { mine, available, slots, eligibility } = args
  if (!slots.length || slots.some((slot) => !eligibility[slot]?.length)) return null
  const before = fillLineup(mine, slots, eligibility)
  const drops = args.hasSpace ? [null] : mine.filter((p) =>
    known(p) && args.droppableIds?.has(p.id) && !before.starterIds.includes(p.playerId))
    .sort((a, b) => (a.projectedPoints ?? 0) - (b.projectedPoints ?? 0)).slice(0, 5)
  let best: TradeOptions['waiver'] = null
  for (const player of available) {
    if (!known(player) || (args.focusPositions?.length && !fitsPosition(player, args.focusPositions))) continue
    for (const drop of drops) {
      const after = fillLineup([...mine.filter((p) => p.id !== drop?.id), player], slots, eligibility)
      const openingFilled = after.unfilledSlots.length < before.unfilledSlots.length
      const lineupGain = round(after.points - before.points)
      if (!openingFilled && (after.unfilledSlots.length > before.unfilledSlots.length || lineupGain <= 0)) continue
      if (!best || Number(openingFilled) > Number(best.openingFilled) ||
        (openingFilled === best.openingFilled && lineupGain > best.lineupGain)) {
        best = { player, drop, lineupGain, openingFilled }
      }
    }
  }
  return best
}
