import type { SleeperLeague, SleeperMatchup, SleeperRoster } from '@/lib/sleeper-client'

export type Schedule = Array<{ week: number; matchups: SleeperMatchup[] }>
export type OpeningLink = { accountId: string; rosterId: number; draftId: string; matched: number; archivedAt: string }
export type SeasonEvidence = { inactive?: boolean; openingLink?: OpeningLink }

export function blankSeason(source: SleeperLeague, teams: SleeperRoster[], weeks: Schedule) {
  return source.status === 'complete' && source.total_rosters > 0 && teams.length === source.total_rosters &&
    new Set(teams.map(t => t.roster_id)).size === teams.length &&
    teams.every(t => Number.isInteger(t.roster_id) && t.roster_id > 0 && t.settings &&
      t.settings.wins === 0 && t.settings.losses === 0 && t.settings.ties === 0 && t.settings.fpts === 0 &&
      !t.settings.fpts_decimal && !t.settings.fpts_against && !t.settings.fpts_against_decimal &&
      !t.settings.ppts && !t.settings.ppts_decimal && !(t.settings as { total_moves?: number }).total_moves &&
      [t.players, t.starters, t.reserve, t.taxi].every(ids => ids == null ||
        (Array.isArray(ids) && !ids.some(id => id && id !== '0')))) &&
    weeks.length === 18 && Array.from({ length: 18 }, (_, i) => i + 1).every(n =>
      weeks.some(w => w.week === n && Array.isArray(w.matchups) && !w.matchups.length))
}

/** Points a team's stored weeks may fall short of Sleeper's own season total. A lost week is a whole game. */
const SEASON_POINTS_SLACK = 1

/**
 * The first week a league really played, when it drafted after its `start_week` (2026-12-24).
 *
 * Sleeper leaves `start_week` at 1 for a league that drafts in October or December, and answers the
 * earlier weeks with pairings and no points. That reads exactly like lost data, so those leagues were
 * failed on every refresh and their matchups never stored. Sleeper's own season total tells the two
 * apart: when every team's played weeks add up to its `fpts`, no week is missing.
 *
 * Returns undefined when the league started on time or the totals do not prove it.
 */
export function lateStartWeek(source: SleeperLeague, teams: SleeperRoster[], weeks: Schedule): number | undefined {
  const points = (m: SleeperMatchup) => m.custom_points ?? m.points ?? 0
  const start = Math.max(1, Number(source.settings?.start_week) || 1)
  const opened = Math.min(...weeks.filter(w => w.matchups.some(m => points(m) !== 0)).map(w => w.week))
  if (!Number.isFinite(opened) || opened <= start) return
  for (let week = start; week < opened; week++) {
    if (!weeks.some(w => w.week === week && w.matchups.length > 0)) return
  }
  if (!source.total_rosters || new Set(teams.map(t => t.roster_id)).size !== source.total_rosters) return
  // `fpts` covers the regular season, up to the last week Sleeper has closed.
  const playoffs = Number(source.settings?.playoff_week_start)
  const through = Math.min(playoffs > 0 ? playoffs - 1 : 18, Number(source.settings?.last_scored_leg) || 18)
  let total = 0
  for (const t of teams) {
    if (!Number.isFinite(t.settings?.fpts)) return
    const season = t.settings.fpts + (t.settings.fpts_decimal ?? 0) / 100
    const stored = weeks.filter(w => w.week >= opened && w.week <= through)
      .flatMap(w => w.matchups).filter(m => m.roster_id === t.roster_id).reduce((n, m) => n + points(m), 0)
    if (season - stored > SEASON_POINTS_SLACK) return
    total += season
  }
  return total > 0 ? opened : undefined
}

export function preDraftOnly(source: SleeperLeague, drafts: Array<{
  status: string; league_id: string; season: string; draft_id: string
}>, picks: unknown[][]) {
  return drafts.length > 0 && drafts.length === picks.length &&
    drafts.some(d => d.draft_id === source.draft_id) &&
    drafts.every((d, i) => d.status === 'pre_draft' && !!d.draft_id && d.league_id === source.league_id &&
      d.season === source.season && Array.isArray(picks[i]) && picks[i].length === 0)
}

// The archive establishes identity. Player IDs establish continuity to the first
// lineup, even when Sleeper later renumbers the teams. Never infer trade owners.
export function confirmOpening(link: Omit<OpeningLink, 'matched'>, teams: SleeperRoster[],
  opening: SleeperMatchup[], selections: Array<{ picked_by?: string; player_id?: string }>): OpeningLink | undefined {
  const { accountId, rosterId } = link
  const team = teams.filter(t => t.roster_id === rosterId)
  if (!accountId || team.length !== 1 || team[0].owner_id ||
      teams.some(t => t.owner_id === accountId || t.co_owners?.includes(accountId))) return
  const picks = selections.filter(p => p.picked_by === accountId).map(p => p.player_id)
  if (picks.length < 3 || new Set(picks).size !== picks.length || picks.some(id => !id || id === '0')) return
  const rows = opening.filter(m => m.roster_id === rosterId)
  if (rows.length !== 1 || !picks.every(id => rows[0].players?.includes(id!)) ||
      opening.some(m => m.roster_id !== rosterId && picks.some(id => m.players?.includes(id!)))) return
  return { ...link, matched: picks.length }
}

export function retryDemand(due: string[], viewed: string[], eligible: string[]) {
  const allowed = new Set(eligible)
  return [...new Set([...due.filter(id => allowed.has(id)).slice(0, 3), ...viewed])]
}

// Keep all reserved tail slots, but start overdue checks before the time budget
// can expire on the entire tail. Do not change which leagues won a slot.
export function earlyRetries(selected: string[], retryIds: string[]) {
  const retry = new Set(retryIds)
  const first = selected.filter(id => !retry.has(id))
  const priority = selected.filter(id => retry.has(id))
  return [...first.slice(0, 4), ...priority, ...first.slice(4)]
}
