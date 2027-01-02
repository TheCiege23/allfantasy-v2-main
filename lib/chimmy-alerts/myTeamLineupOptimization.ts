import type { LineupPlayer, LineupSlot, MyTeamData } from '@/lib/core-app/myTeam'
import { hasStarted } from '@/lib/core-app/lineupDecision'
import { optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'
import { confirmedNflTeamless, currentNflRosterTeam, eligibleNflRosterPlayer, loadNflNotificationRoster, type NflRosterDirectory } from '@/lib/sports-data/notificationPlayerRoster'
import { sameNflTeam } from '@/lib/sports/teamRef'
import type { LineupOptimization, OptimizerPlayer } from '@/lib/chimmy/lineupOptimizerGrounding'

/**
 * THE LINEUP ALERTS ANSWER FROM MY TEAM'S BEST LINEUP (2026-11-21 code re-score: "the scheduled lineup check uses a
 * second optimizer").
 *
 * The Sunday lineup check and the slate-lock check priced the roster with the weekly-feed optimizer
 * (`lineupOptimizerGrounding.ts` — `priceLeagueWeek` + the Trade Center's greedy `fillLineup`), while the My Team screen
 * and Chimmy's lineup answer use `optimizeLineup` on AllFantasy's league projection (`decision-os/lineup/bestLineup.ts`).
 * Two engines, two numbers: an alert could say "start X over Y" that My Team, opened from the alert, did not show.
 *
 * This turns My Team's own load into the shape the alerts read (`findLineupIssues`), so the alert, the screen and Chimmy
 * are one answer. PURE: My Team's data and a clock in, an optimization out.
 *
 *   - Swaps: My Team's changes, and only on a `swap` verdict — a `close` call inside projection noise is not pushed.
 *   - A starter My Team cannot price is a starter with no projection; with one, My Team gives no total and no swap,
 *     unless nobody else's spot depends on his (a kicker or defense), and then the totals leave him out.
 *   - Byes and ruled-out players are priced at 0, as My Team prices them, and a ruled-out player carries "Out".
 */

const toPlayer = (p: LineupPlayer): OptimizerPlayer => ({
  playerId: p.sleeperId,
  name: p.name,
  position: p.position,
  team: p.team,
  injury: p.ruledOut ? (p.injuryStatus && /out/i.test(p.injuryStatus) ? p.injuryStatus : 'Out') : p.injuryStatus,
  points: p.onBye || p.ruledOut || p.noTeam ? 0 : p.afProjectedPoints,
  ...(p.onBye ? { onBye: true } : {}),
})

type NflRosterVerification = { directory: NflRosterDirectory; kickoffs?: ReadonlyMap<string, Date> }

export function lineupOptimizationFromMyTeam(data: MyTeamData, now: Date, roster?: NflRosterVerification): LineupOptimization {
  if (data.bestBall || data.league.bestBall || data.league.lineupMode === 'automatic') {
    return { status: 'unresolved', reason: 'unknown_slots', detail: 'A best-ball lineup is set automatically each week.' }
  }
  if (!data.starters.available) return { status: 'unresolved', reason: 'no_viewer_roster', detail: data.starters.reason }
  if (!data.projections || !data.projections.available) {
    return { status: 'unresolved', reason: 'no_league_projections', detail: data.projections ? data.projections.reason : 'No projections this week.' }
  }
  const canStart = new Set<string>()
  const teamless = new Set<string>()
  const unverified = new Set<string>()
  const verify = (player: LineupPlayer): LineupPlayer => {
    if (!roster) return player
    const id = player.sleeperId
    const team = currentNflRosterTeam(roster.directory, id)
    const offTeam = confirmedNflTeamless(roster.directory, id)
    const sameClub = sameNflTeam(player.team, team)
    const kickoff = team ? roster.kickoffs?.get(team) : undefined
    const eligible = eligibleNflRosterPlayer(roster.directory, id)
    const onBye = sameClub && player.onBye
    const activeGame = !roster.kickoffs || Boolean(kickoff)
    if (offTeam) teamless.add(id)
    else if (!team) unverified.add(id)
    if (eligible && sameClub && activeGame && !onBye && !player.ruledOut) canStart.add(id)
    return {
      ...player,
      team,
      onBye,
      kickoff: offTeam ? null : kickoff ?? player.kickoff,
      afProjectedPoints: offTeam || (team && !eligible) ? 0
        : sameClub && (activeGame || onBye) ? player.afProjectedPoints : null,
    }
  }
  const alertPlayer = (player: LineupPlayer): OptimizerPlayer => {
    const result = toPlayer(player)
    return roster ? {
      ...result,
      rosterTeamVerified: !unverified.has(player.sleeperId),
      points: teamless.has(player.sleeperId) ? null : result.points,
    } : result
  }
  const slots: LineupSlot[] = data.starters.data.map((slot) =>
    slot.player ? { ...slot, player: verify(slot.player) } : slot,
  )
  const benchPlayers: LineupPlayer[] = data.bench.available ? data.bench.data.map(verify) : []
  // A filled seat My Team could not resolve is an identity gap, not a hole — no honest alert exists (as My Team says).
  if (slots.some((s) => !s.empty && !s.player)) {
    return { status: 'unresolved', reason: 'unknown_slots', detail: 'A starter could not be identified.' }
  }
  const starters = slots.flatMap((s) => (s.player ? [s.player] : []))
  const emptySlots = slots.filter((s) => s.empty).length
  const current = starters.map(alertPlayer)
  const unpricedStarters = current.filter((p) => p.points == null)
  const injuredStarters = current.filter((p) => Boolean(p.injury))

  const opt = optimizeLineup({
    starters: slots, bench: benchPlayers, sport: data.league.sport ?? null, bestBall: false, now,
    ...(roster ? { canStart: (player) => canStart.has(player.sleeperId) } : {}),
  })
  const byId = new Map([...starters, ...benchPlayers].map(p => [p.sleeperId, p]))
  const swaps = opt?.state === 'improve' && opt.verdict === 'swap' ? opt.changes : []
  const entering = new Set(swaps.map(c => c.inId))
  const leaving = new Set(swaps.map(c => c.outId))
  const startInstead = swaps.flatMap(c => {
    const player = c.inId && byId.get(c.inId)
    return player && !leaving.has(c.inId) ? [alertPlayer(player)] : []
  })
  const benchInstead = swaps.flatMap(c => {
    const player = slots[c.slotIndex]?.player
    return player && !entering.has(player.sleeperId) ? [alertPlayer(player)] : []
  })
  const currentPoints = opt ? opt.currentTotal : null
  const gain = !opt ? null : opt.state === 'improve' && swaps.length > 0 ? opt.gain : 0
  const bestPoints = opt ? (opt.state === 'improve' && (opt.verdict === 'close' || swaps.length > 0) ? opt.bestTotal : opt.currentTotal) : 0
  const moved = new Set(benchInstead.map((p) => p.playerId))
  // Kicked off by `now`: `optimizeLineup` holds such a starter in its seat and leaves such a bench player out.
  const lockedPlayers = [...starters, ...benchPlayers]
    .filter((p) => hasStarted(p, now.getTime()))
    .map(alertPlayer)

  return {
    status: 'ready',
    projectionSource: 'allfantasy',
    week: { season: String(data.projections.data.season), week: data.projections.data.week },
    best: {
      points: bestPoints,
      slots: slots.flatMap((s, i) => {
        const change = swaps.find((c) => c.slotIndex === i)
        const who = change?.inId ? byId.get(change.inId) : s.player
        return who ? [{ slot: s.slotLabel, player: alertPlayer(who) }] : []
      }),
    },
    current: { starters: current, points: currentPoints, emptySlots, known: true },
    startInstead,
    benchInstead,
    gain,
    unpricedStarters,
    injuredStarters,
    bench: benchPlayers
      .filter((p) => !startInstead.some((s) => s.playerId === p.sleeperId))
      .map(alertPlayer)
      .concat(current.filter((p) => moved.has(p.playerId)))
      .sort((a, b) => (b.points ?? -1) - (a.points ?? -1)),
    unpricedActive: benchPlayers.filter((p) => alertPlayer(p).points == null).length,
    unfilledSlots: slots.filter((s, i) => s.empty && !swaps.some((c) => c.slotIndex === i)).map((s) => s.slotLabel),
    ...(lockedPlayers.length ? { lockedPlayers } : {}),
  }
}

/**
 * The alerts' default optimizer: My Team's load for this league and user, read the same way the screen reads it. Also
 * what Chimmy's lineup decision lane (`decisionAnswerService.ts`) and the portfolio report (`portfolio/data.ts`) read
 * (2026-11-23), so neither can name a different lineup from My Team.
 */
export function createMyTeamNotificationOptimizer(kickoffs: ReadonlyMap<string, Date>, now: Date) {
  let directory: Promise<NflRosterDirectory> | undefined
  return (leagueId: string, userId: string) => myTeamLineupOptimization(leagueId, userId, now, {
    kickoffs,
    loadRoster: () => directory ??= loadNflNotificationRoster(),
  })
}

export async function myTeamLineupOptimization(
  leagueId: string,
  userId: string,
  now: Date = new Date(),
  opts: { kickoffs?: ReadonlyMap<string, Date>; loadRoster?: typeof loadNflNotificationRoster } = {},
): Promise<LineupOptimization> {
  const { getMyTeamData } = await import('@/lib/core-app/myTeam')
  const data = await getMyTeamData(leagueId, userId)
  if (!data) return { status: 'unresolved', reason: 'no_viewer_roster', detail: 'My Team could not load this lineup.' }
  if (data.bestBall || data.league.bestBall || data.league.sport?.toUpperCase() !== 'NFL') return lineupOptimizationFromMyTeam(data, now)
  const directory = await (opts.loadRoster ?? loadNflNotificationRoster)().catch(() => null)
  if (!directory) return { status: 'unresolved', reason: 'roster_unavailable', detail: 'Current NFL rosters could not be verified.' }
  return lineupOptimizationFromMyTeam(data, now, { directory, kickoffs: opts.kickoffs })
}
