import type { MyTeamData } from './myTeam'
import { summariseLineupCheck } from './lineupCheck'
import { lineupPlan } from './lineupPlan'
import { lineupReviewAt, reviewedSlots } from '@/lib/decision-os/lineup/lineupReview'
import { optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'

/** Use My Team's whole-lineup answer. A conditional backup is a separate scenario,
 * never a second commitment of a player already used by the primary plan. */
export function warPriorities(team: MyTeamData, at: number) {
  if (!team.starters.available || !team.starters.data.length || team.preDraft || team.completed ||
      team.eliminated || team.bestBall || team.league.bestBall || team.league.lineupMode === 'automatic') return null
  const now = Math.max(at, team.lineupReadAt ?? at)
  const sport = team.league.sport
  const bench = team.bench.available ? team.bench.data : []
  const review = lineupReviewAt(team, now)
  const starters = reviewedSlots(team.starters.data, review.result)
  const check = summariseLineupCheck(starters, now)
  const plan = lineupPlan(starters, check, review.result, bench, sport, now)
  const steps = plan.close ? [] : plan.steps
  const committed = new Set(steps.map(s => s.start.id))
  const reserves = bench.filter(p => !committed.has(p.sleeperId) && !p.ruledOut && !p.onBye &&
    !/question|doubt|out|injured reserve|^ir$|susp/i.test(p.injuryStatus ?? ''))
  // Only a direct fit can be combined safely with the moves above. Earlier
  // kickoffs need a decision before the starter's own game.
  const watch = plan.watch.map(item => {
    const slot = starters.find(s => s.player?.sleeperId === item.playerId)
    const options = slot && plan.compared && !steps.some(s => s.moves.some(m => m.id === item.playerId))
      ? optimizeLineup({ starters: [{ ...slot, player: null, empty: true }], bench: reserves, sport, now: new Date(now) })
      : null
    const pick = options?.state === 'improve' ? reserves.find(p => p.sleeperId === options.changes[0]?.inId) : null
    if (pick) reserves.splice(reserves.indexOf(pick), 1)
    return { name: item.name, slot: item.slotLabel, backup: pick?.name ?? null, kickoff: pick?.kickoff ?? null }
  })
  const kickoffs = [...starters.flatMap(s => s.player ? [s.player] : []), ...bench]
    .flatMap(p => p.kickoff ? [new Date(p.kickoff).getTime()] : []).filter(t => t > now)
  return { refreshAt: kickoffs.length ? Math.min(...kickoffs) : null, steps, watch, holes: plan.holes, compared: plan.compared, locked: check.locked,
    uncertain: Boolean(check.unresolved || review.unpriced || review.unknownKickoff) }
}

export type WarPrioritiesData = ReturnType<typeof warPriorities>
