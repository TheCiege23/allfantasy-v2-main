import { leagueSwitchHref } from '@/lib/league/leagueSwitchHref'
import { reviewHref } from './coreJourney'
import type { Activity, WaiverWindow } from './homeActivity'
import type { PlayoffBracketStatus } from './playoffBracketStatus'
import { matchesPlayoffFilter } from './playoffFilter'

export type PlayoffClock = { id: string; kind: 'kickoff' | 'waivers' | 'trade'; at: number }
export type PlayoffData = {
  clocks: PlayoffClock[]
  issues: Record<string, 'empty' | 'out' | 'both'>
}
export type PlayoffLeague = { id: string; name: string; platform?: string | null; sport?: string | null; isCommissioner?: boolean }
export type PlayoffAction = {
  league: PlayoffLeague
  kind: 'final' | 'lineup' | 'waivers' | 'trade'
  at?: number
  href: string
}

// Reuse the Home feeds. A scheduled waiver run is a processing time, never a submission cutoff.
export function playoffData(
  rows: readonly { id: string; hurtStarterKickoffAt?: string | null; hurtStarters?: number | null; emptyStarters?: number | null }[],
  activity?: Activity,
  schedules?: WaiverWindow[],
): PlayoffData {
  const issues: PlayoffData['issues'] = {}
  const clocks: PlayoffClock[] = []
  for (const row of rows) {
    const empty = (row.emptyStarters ?? 0) > 0
    const out = (row.hurtStarters ?? 0) > 0
    if (empty || out) issues[row.id] = empty && out ? 'both' : empty ? 'empty' : 'out'
    if (row.hurtStarterKickoffAt && (row.hurtStarters ?? 0) > 0) {
      clocks.push({ id: row.id, kind: 'kickoff', at: Date.parse(row.hurtStarterKickoffAt) })
    }
  }
  for (const { id, expiresAt, count } of activity?.offers ?? []) {
    if (count > 0 && expiresAt) clocks.push({ id, kind: 'trade', at: expiresAt })
  }
  for (const { id, runAt } of [...(activity?.windows ?? []), ...(schedules ?? [])]) {
    if (runAt) clocks.push({ id, kind: 'waivers', at: runAt })
  }
  return { issues, clocks: clocks.filter(clock => Number.isFinite(clock.at)) }
}

export function playoffActions(
  leagues: readonly PlayoffLeague[], brackets: Readonly<Record<string, PlayoffBracketStatus>>,
  lineup: readonly string[] | null | undefined, clocks: readonly PlayoffClock[], now: number,
) {
  const issues = new Set(lineup)
  const times = new Map<string, number>()
  for (const { id, kind, at } of clocks) {
    if (!(at > now && at <= now + 7 * 86400000)) continue
    const key = kind + ':' + id
    times.set(key, Math.min(at, times.get(key) ?? Infinity))
  }
  const actions: PlayoffAction[] = []
  for (const league of leagues) {
    const { id } = league
    if (!matchesPlayoffFilter('active', null, brackets[id])) continue
    if (brackets[id] === 'contention') {
      actions.push({ league, kind: 'final', href: leagueSwitchHref(league, { coreScreen: 'matchup' }) })
    }
    if (issues.has(id)) {
      actions.push({ league, kind: 'lineup', at: times.get('kickoff:' + id),
        href: reviewHref({ leagueId: id, name: league.name, kind: 'lineup' }) })
    }
    for (const kind of ['trade', 'waivers'] as const) {
      const at = times.get(kind + ':' + id)
      if (at) actions.push({ league, kind, at, href: leagueSwitchHref(league, { coreScreen: kind === 'trade' ? 'trades' : 'waivers' }) })
    }
  }
  // Keep one example of each priority visible even for a large portfolio.
  actions.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) ||
    Number(brackets[b.league.id] === 'contention') - Number(brackets[a.league.id] === 'contention'))
  const first = [actions.find(a => a.kind === 'lineup'), actions.find(a => a.kind === 'final'),
    actions.find(a => a.kind === 'trade' || a.kind === 'waivers')].filter((a): a is PlayoffAction => !!a)
  return [...first, ...actions.filter(a => !first.includes(a))]
}
