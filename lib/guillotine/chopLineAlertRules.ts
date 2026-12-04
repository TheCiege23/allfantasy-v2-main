/**
 * Live chop-line alerts (2026-12-02): tell a manager the moment their team crosses the chop line during a live
 * week — into the chop zone or the bottom two — and once more when it climbs back above it. Pure; the sender is
 * ./chopLineAlerts.ts.
 *
 * HOW IT DIFFERS FROM THE TWO ALERTS ALREADY THERE, so the three do not say the same thing:
 *   - the chop-zone warning (./chopAlerts.ts) speaks only in the last day before the week's final game, and only
 *     ever about a team getting WORSE. In that last day it owns "you're in the chop zone"; this one then only says
 *     "back above the line" (which it never says), and a team it already warned counts as told.
 *   - the survival-odds alert (./survivalAlerts.ts) reads a projection, not the board. This one reads the board
 *     as it stands — Chop Watch, the same live danger tiers every member's Chop page draws (./chopWatch.ts).
 *
 * THE LINE. A team is "below the line" when it is in the chop zone or among the bottom two of the teams that can
 * be chopped (immune teams are skipped; a double chop's zone is already the bottom two). "Bottom two" is the
 * owner's word: one spot above the chop is still the spot to worry about.
 *
 * ONE PER TEAM PER WEEK PER DIRECTION. `down` once, `up` once, and `up` only for a team that was told it was
 * down (by this alert or the last-day warning). A team that climbs out and falls back in is not told again.
 */
import type { ChopWatch } from './chopWatch'

export type ChopLineDirection = 'down' | 'up'

export type ChopLinePosition = {
  rosterId: string
  /** In the chop zone or the bottom two of the choppable teams. */
  belowLine: boolean
  /** The chop itself would take this team if the week ended now. */
  inChopZone: boolean
  /** This week's points so far. */
  points: number
  /** Points needed to pass the lowest team that is safe (chop zone only); 0 on a tie. */
  pointsToSafety: number | null
  /** Points above the chop line (0 or less in the chop zone). */
  pointsAboveLine: number
}

export const CHOP_LINE_BOTTOM = 2

const round1 = (n: number) => Math.round(n * 10) / 10

/** Where every team stands against the line, from the live watch. Immune teams are never below it. */
export function chopLinePositions(watch: ChopWatch): ChopLinePosition[] {
  const choppable = watch.dangerTiers.filter((t) => !t.immune)
  // The watch's tiers come lowest first; sort again so a reordered input cannot move the line.
  const ordered = [...choppable].sort((a, b) => (watch.scores[a.rosterId] ?? 0) - (watch.scores[b.rosterId] ?? 0) || a.pointsFromChopZone - b.pointsFromChopZone)
  const bottom = new Set(ordered.slice(0, Math.max(CHOP_LINE_BOTTOM, watch.chopCount)).map((t) => t.rosterId))
  const lowestSafe = ordered.find((t) => t.tier !== 'chop_zone')
  const safeScore = lowestSafe ? watch.scores[lowestSafe.rosterId] ?? 0 : null
  return watch.dangerTiers.map((t) => {
    const points = watch.scores[t.rosterId] ?? 0
    const inChopZone = !t.immune && t.tier === 'chop_zone'
    return {
      rosterId: t.rosterId,
      belowLine: !t.immune && (inChopZone || bottom.has(t.rosterId)),
      inChopZone,
      points,
      pointsToSafety: inChopZone && safeScore != null ? round1(Math.max(0, safeScore - points)) : null,
      pointsAboveLine: t.pointsFromChopZone,
    }
  })
}

/**
 * The alerts due now. `told`: what each team has already heard this week (this alert's own record, plus `down`
 * for a team the last-day warning already warned). `allowDown`: false in the last day, which belongs to that
 * warning.
 */
export function chopLineAlertsDue(
  positions: readonly ChopLinePosition[],
  told: ReadonlyMap<string, ReadonlyArray<ChopLineDirection>>,
  opts: { allowDown: boolean },
): Array<{ position: ChopLinePosition; direction: ChopLineDirection }> {
  const due: Array<{ position: ChopLinePosition; direction: ChopLineDirection }> = []
  for (const position of positions) {
    const had = told.get(position.rosterId) ?? []
    if (position.belowLine) {
      if (opts.allowDown && !had.includes('down')) due.push({ position, direction: 'down' })
    } else if (had.includes('down') && !had.includes('up')) {
      due.push({ position, direction: 'up' })
    }
  }
  return due.sort((a, b) => a.position.points - b.position.points || a.position.rosterId.localeCompare(b.position.rosterId))
}

const pts = (n: number) => {
  const r = round1(n)
  return `${r} ${r === 1 ? 'point' : 'points'}`
}

function span(week: number, periodWeeks?: number): string {
  const n = Math.max(1, periodWeeks ?? 1)
  return n > 1 ? `weeks ${week - n + 1}–${week}` : `week ${week}`
}

/** "from 3 players left", or the honest version when none or an unknown number are left. */
function playersLeftPhrase(playersLeft: number | null): { from: string; none: boolean } {
  if (playersLeft == null) return { from: '', none: false }
  if (playersLeft <= 0) return { from: '', none: true }
  return { from: ` from ${playersLeft === 1 ? 'your 1 player' : `your ${playersLeft} players`} left`, none: false }
}

/** The words. `playersLeft`: starters with a game still to play this week (null when unknown). */
export function chopLineAlertCopy(args: {
  leagueName: string
  week: number
  direction: ChopLineDirection
  position: ChopLinePosition
  playersLeft: number | null
  periodWeeks?: number
}): { title: string; body: string; severity: 'low' | 'medium' | 'high' } {
  const when = span(args.week, args.periodWeeks)
  const p = args.position
  if (args.direction === 'up') {
    const clear = p.pointsAboveLine > 0 ? ` You're ${pts(p.pointsAboveLine)} clear of the chop line.` : ''
    return {
      title: `✅ Back above the chop line — ${args.leagueName}`,
      body: `You've climbed out of the bottom ${CHOP_LINE_BOTTOM} in ${when}.${clear} Keep it there.`,
      severity: 'low',
    }
  }
  const left = playersLeftPhrase(args.playersLeft)
  if (p.inChopZone) {
    const need = p.pointsToSafety == null ? null : p.pointsToSafety === 0 ? 'just a point' : pts(p.pointsToSafety)
    const ask = left.none
      ? need ? ` You're ${need === 'just a point' ? 'tied on the line' : `${need} short`}, and none of your starters has a game left.` : ' None of your starters has a game left.'
      : need ? ` You need ${need}${left.from} to climb out.` : ''
    return {
      title: `🪓 You just dropped into the chop zone — ${args.leagueName}`,
      body: `If ${when} ended now, your team would be chopped.${ask}`,
      severity: 'high',
    }
  }
  const above = p.pointsAboveLine > 0 ? `only ${pts(p.pointsAboveLine)} above the chop line` : 'level with the chop line'
  const n = args.playersLeft
  const tail = left.none ? ' None of your starters has a game left.' : n != null ? ` ${n === 1 ? '1 of your players still has' : `${n} of your players still have`} a game to play.` : ''
  return {
    title: `⚠️ You've dropped into the bottom ${CHOP_LINE_BOTTOM} — ${args.leagueName}`,
    body: `One spot above the chop in ${when}: ${above}.${tail}`,
    severity: 'medium',
  }
}
