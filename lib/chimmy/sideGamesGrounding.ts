/**
 * The Standings side games, for Chimmy (2026-12-15).
 *
 * Standings shows two games scored from the weekly points (`board.sideGames`, lib/core-app/standingsModel.ts):
 * last team standing, and weekly high scores. Chimmy reads the SAME board the screen draws, so "who is
 * still alive?" gets the answer the member can see, not a second calculation.
 *
 * ⚠ THESE ARE NOT THE LEAGUE'S PRIZE CONTESTS. A commissioner's paid weekly prizes live in
 * lib/side-contests; these are a free scoreboard with nothing at stake, and the block says so.
 * ⚠ NOT FOR AN ELIMINATION LEAGUE (guillotine, survivor). It has its own "who is out" table, and a
 * second, different answer to that question would be wrong. The loader returns nothing there.
 */
import { sanitizeUntrusted } from '@/lib/chimmy/sanitizeUntrusted'
import type { StandingsBoard } from '@/lib/core-app/standingsModel'

const MAX_HIGH_SCORE_ROWS = 12

/** The lines for one board. Empty when the board has no side games. */
export function sideGamesGroundingLines(board: Pick<StandingsBoard, 'sideGames' | 'teams'>): string[] {
  const games = board.sideGames
  if (!games) return []
  const teamOf = new Map(board.teams.map((t) => [t.rosterId, t]))
  const nameOf = (id: string) => {
    const t = teamOf.get(id)
    return t ? sanitizeUntrusted(t.name) + (t.isYou ? ' (THIS USER)' : '') : 'a team no longer in the league'
  }
  const { survivor, highScores } = games
  const lines: string[] = [
    'SIDE GAMES on the Standings page, scored from each week’s points. A free scoreboard: no entry, no prize, and not the league’s own weekly prizes. They never change the standings.',
    'LAST TEAM STANDING (every team starts in; each scored week the lowest scorer still in goes out):',
  ]
  if (survivor.out.length === 0) lines.push('- Nobody has gone out yet.')
  for (const o of survivor.out) lines.push(`- Week ${o.week}: ${nameOf(o.rosterId)} went out with ${o.points.toFixed(2)}.`)
  for (const s of survivor.skipped) {
    lines.push(
      s.reason === 'tie'
        ? `- Week ${s.week}: nobody went out, because the lowest score was a tie.`
        : `- Week ${s.week}: nobody went out, because a team still in had no score that week.`,
    )
  }
  lines.push(
    survivor.alive.length === 1
      ? `- Winner: ${nameOf(survivor.alive[0]!)}.`
      : `- Still in (${survivor.alive.length}): ${survivor.alive.map(nameOf).join(', ')}.`,
  )
  if (highScores.length > 0) {
    lines.push('WEEKLY HIGH SCORES (weeks each team had the top score; a tie counts for each):')
    for (const h of highScores.slice(0, MAX_HIGH_SCORE_ROWS)) {
      lines.push(`- ${nameOf(h.rosterId)}: ${h.weeks.length} (week${h.weeks.length === 1 ? '' : 's'} ${h.weeks.join(', ')}).`)
    }
    if (highScores.length > MAX_HIGH_SCORE_ROWS) lines.push(`- ${highScores.length - MAX_HIGH_SCORE_ROWS} more teams are not listed.`)
  }
  lines.push('Use only the weeks listed. Do not predict who goes out next as a fact, and do not call these games a payout.')
  return lines
}

/** How long the standings read may take before the side games are simply left out. */
const SIDE_GAMES_DEADLINE_MS = 2500

/**
 * The block for one league, or null: no side games, an elimination league, or the read failed or ran
 * long. The caller has already proven `userId` is in `leagueId`.
 */
export async function buildSideGamesGrounding(leagueId: string, userId: string): Promise<string | null> {
  if (!leagueId || !userId) return null
  const [{ prisma }, { isEliminationFormat }] = await Promise.all([import('@/lib/prisma'), import('@/lib/core-app/weekBoard')])
  const league = await prisma.league
    .findUnique({ where: { id: leagueId }, select: { leagueType: true, leagueVariant: true } })
    .catch(() => null)
  // Unknown format: say nothing rather than risk a second elimination story.
  if (!league) return null
  if (isEliminationFormat(league.leagueType) || isEliminationFormat(league.leagueVariant)) return null

  // Loaded only now: the standings reader is a large module, and most questions never get this far.
  const { getLeagueStandings } = await import('@/lib/core-app/leagueStandings')
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), SIDE_GAMES_DEADLINE_MS) })
  const result = await Promise.race([getLeagueStandings(leagueId, userId).catch(() => null), late])
  if (timer) clearTimeout(timer)
  if (!result || !result.available) return null
  const lines = sideGamesGroundingLines(result.board)
  return lines.length > 0 ? lines.join('\n') : null
}
