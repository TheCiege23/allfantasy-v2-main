import type { BestBallSportTemplate } from '@prisma/client'
import { bestBallDraftNotes } from '@/lib/bestball/ai/draftAssistant'
import { detectByeWeekClusters } from '@/lib/draft-room/teamNeeds'

/**
 * Best ball notes for the draft recap (best ball audit item H, 2026-12-04).
 *
 * The recap told a best ball league the same things it told a redraft league: positions drafted, value and reaches.
 * A best ball roster is set once and scores itself all season, so three things decide it, and the recap now says them
 * for every team:
 *   - how many it took at each position, and where it fell short of the best ball depth targets
 *     (the same targets and seat filter the draft room's notes use, `bestBallDraftNotes`);
 *   - its QB stacks: a quarterback with a pass catcher from his own club, whose big weeks count together;
 *   - its bye pile-ups: four or more players off the same week, when one bad week is a real hole.
 *
 * Pure. Stacks need a quarterback, so they only come up in football; byes only when a lookup is given.
 */

export type BestBallRecapPick = { playerName: string; position: string; team: string | null }

export type BestBallRecapTeamInput = { rosterId: string; displayName: string; picks: BestBallRecapPick[] }

export type BestBallTeamRecap = {
  rosterId: string
  displayName: string
  /** Players taken at each position, in the template's order and then by name. */
  counts: Array<{ position: string; count: number }>
  /** "TE 1 of 2, QB 1 of 2", or null when every depth target was met. */
  short: string | null
  stacks: Array<{ team: string; players: string[] }>
  byeClusters: Array<{ week: number; count: number }>
  /** The team's whole note, one sentence per part. */
  line: string
}

export type BestBallDraftRecap = { headline: string; teams: BestBallTeamRecap[] }

/** Four off the same week: the war room's bar too (`bestBallStackCorrelationEngine`). A 20-man roster has three often. */
export const BEST_BALL_BYE_CLUSTER_MIN = 4

const FOOTBALL = new Set(['NFL', 'NCAAF'])
const PASS_CATCHERS = new Set(['WR', 'TE', 'RB'])

function depthOrder(template: BestBallSportTemplate): string[] {
  const raw = template.depthRequirements
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.keys(raw as Record<string, unknown>).map((k) => k.toUpperCase()) : []
}

function shortName(name: string): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return parts[0] ?? ''
  return `${parts[0]![0]}. ${parts.slice(1).join(' ')}`
}

function qbStacks(picks: BestBallRecapPick[]): Array<{ team: string; players: string[] }> {
  const byTeam = new Map<string, BestBallRecapPick[]>()
  for (const p of picks) {
    const team = String(p.team ?? '').trim().toUpperCase()
    if (!team || team === 'FA') continue
    byTeam.set(team, [...(byTeam.get(team) ?? []), p])
  }
  const stacks: Array<{ team: string; players: string[] }> = []
  for (const [team, players] of byTeam) {
    const qbs = players.filter((p) => p.position.toUpperCase() === 'QB')
    const catchers = players.filter((p) => PASS_CATCHERS.has(p.position.toUpperCase()))
    if (!qbs.length || !catchers.length) continue
    stacks.push({ team, players: [...qbs, ...catchers].map((p) => shortName(p.playerName)) })
  }
  return stacks.sort((a, b) => b.players.length - a.players.length || a.team.localeCompare(b.team))
}

export function buildBestBallDraftRecap(input: {
  sport: string
  teams: BestBallRecapTeamInput[]
  template: BestBallSportTemplate
  /** Positions the league seats, so a kicker target is dropped in a league with no K slot. */
  seatedPositions?: string[] | null
  /** NFL club → bye week. Leave out where byes are unknown: no bye note is better than a wrong one. */
  byeWeekFor?: ((team: string | null) => number | null) | null
}): BestBallDraftRecap | null {
  const teams = (Array.isArray(input.teams) ? input.teams : []).filter((t) => Array.isArray(t.picks) && t.picks.length > 0)
  if (!teams.length) return null
  const sport = String(input.sport ?? '').trim().toUpperCase()
  const order = depthOrder(input.template)
  const rank = (pos: string) => {
    const i = order.indexOf(pos)
    return i < 0 ? order.length : i
  }

  const out: BestBallTeamRecap[] = teams.map((t) => {
    const tally = new Map<string, number>()
    for (const p of t.picks) {
      const pos = String(p.position ?? '').trim().toUpperCase()
      if (pos) tally.set(pos, (tally.get(pos) ?? 0) + 1)
    }
    const counts = [...tally.entries()]
      .map(([position, count]) => ({ position, count }))
      .sort((a, b) => rank(a.position) - rank(b.position) || a.position.localeCompare(b.position))
    const { short } = bestBallDraftNotes({
      roster: t.picks.map((p) => ({ pos: p.position })),
      available: [],
      template: input.template,
      // The draft is over: no picks are left, so there is never an urgent line here.
      rosterSize: t.picks.length,
      rosterSlots: input.seatedPositions ?? null,
    })
    // Only football has quarterbacks, so only football has QB stacks: no sport check needed here.
    const stacks = qbStacks(t.picks)
    const byeClusters = input.byeWeekFor
      ? detectByeWeekClusters(
          t.picks.map((p) => ({ position: p.position, byeWeek: input.byeWeekFor!(p.team) })),
          BEST_BALL_BYE_CLUSTER_MIN,
        ).map((c) => ({ week: c.byeWeek, count: c.count }))
      : []
    const parts = [`${t.displayName}: ${counts.map((c) => `${c.position} ${c.count}`).join(', ')}.`]
    parts.push(short ? `Short of best ball depth: ${short}.` : 'Every best ball depth target met.')
    if (stacks.length) {
      parts.push(`${stacks.length === 1 ? 'QB stack' : 'QB stacks'}: ${stacks.map((s) => `${s.team} (${s.players.join(', ')})`).join('; ')}.`)
    }
    for (const c of byeClusters) parts.push(`${c.count} players share the week ${c.week} bye.`)
    return { rosterId: t.rosterId, displayName: t.displayName, counts, short, stacks, byeClusters, line: parts.join(' ') }
  })

  const shortTeams = out.filter((t) => t.short)
  const headline: string[] = []
  if (shortTeams.length) {
    // The position most teams came up short at, by how many teams, then by template order.
    const misses = new Map<string, number>()
    for (const t of shortTeams) for (const part of t.short!.split(', ')) {
      const pos = part.split(' ')[0]!
      misses.set(pos, (misses.get(pos) ?? 0) + 1)
    }
    const [worst] = [...misses.entries()].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))
    headline.push(
      `Best ball: ${shortTeams.length} of ${out.length} teams finished short of a depth target, most often ${worst![0]}.`,
    )
  } else {
    headline.push(`Best ball: all ${out.length} teams met every depth target.`)
  }
  if (FOOTBALL.has(sport)) {
    const stacked = out.filter((t) => t.stacks.length).length
    headline.push(stacked ? `${stacked} of ${out.length} drafted a QB stack.` : 'Nobody drafted a QB stack.')
  }
  const worstBye = out
    .flatMap((t) => t.byeClusters.map((c) => ({ ...c, team: t.displayName })))
    .sort((a, b) => b.count - a.count || a.week - b.week)[0]
  if (worstBye) headline.push(`Biggest bye pile-up: ${worstBye.team}, ${worstBye.count} players off in week ${worstBye.week}.`)

  return { headline: headline.join(' '), teams: out }
}
