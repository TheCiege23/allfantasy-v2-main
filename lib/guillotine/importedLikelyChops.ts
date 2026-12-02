/**
 * LIKELY chops in an imported Guilly league whose provider never reports them (2026-12-02).
 *
 * 🛑 THE GAP. ../import-os/collector/importedChops.ts mirrors the provider's chops onto
 * `RedraftRoster.isEliminated` from Sleeper's `roster.settings.eliminated` — which only a native Sleeper
 * Chopped league (`sleeper_league_type = '3'`) sends. A commissioner-run Sleeper guillotine league and an
 * ESPN guillotine league never do, so a team the commissioner chopped there has its roster CLEARED (the sync
 * drops its redraft rows) and is still marked alive here. Measured in production 2026-12-02: 9 teams in 8
 * leagues.
 *
 * ⚠ THIS NEVER MARKS ANYTHING. An empty roster is an INFERENCE, not the provider's word — the same reason
 * importedChops.ts refuses to read one. It is only offered to the league's commissioner as "Mark as
 * chopped?" (app/league/[leagueId]/tabs/ImportedGuillyTab.tsx); their Confirm is the evidence that writes.
 *
 * A team is a likely chop only when ALL of these hold, and each one is a guard against a live team:
 *   - the league is in season. During or just after a draft a team can legitimately hold nobody yet.
 *   - the team itself SCORED in some week of this season. That puts it past the draft, says it once had a
 *     roster, and gives the chop week: the last week it scored. A team that never scored and holds nobody
 *     is an orphan, not a chop.
 *   - its roster is observed empty, by `rosterObservedEmpty` (../league-runtime/redraftSlotType.ts): the
 *     platform SAID nobody (`players: []`) while another roster in the league names players. A response in
 *     which every roster is empty is a hiccup or a pre-draft league, never a wave of chops.
 *   - it is not already eliminated, it has a redraft roster to mark, AllFantasy does not run it (a switched
 *     team), and the commissioner has not said "Not chopped" for that team and week.
 *
 * Pure. The loader and the writes are ./importedLikelyChopsLoad.ts.
 */
import { rosterObservedEmpty } from '@/lib/league-runtime/redraftSlotType'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import type { ImportedGuillyRow } from './importedGuillyHealth'

/** `League.settings` key: `{ "<sourceTeamId>:<week>": { by, at } }` for each "Not chopped". */
export const IMPORTED_CHOP_DISMISSALS_KEY = 'importedChopDismissals'

export type LikelyChopRoster = {
  /** The provider's team id: `Roster.playerData.source_team_id`, which is `LeagueTeam.externalId`. */
  sourceTeamId: string
  redraftRosterId: string | null
  playerData: unknown
  /** The redraft roster is already marked eliminated. */
  isEliminated: boolean
}

export type LikelyChop = {
  sourceTeamId: string
  redraftRosterId: string
  name: string
  /** The last week the team scored — the week it was chopped after. */
  week: number
}

export function importedChopDismissalKey(sourceTeamId: string, week: number): string {
  return `${sourceTeamId}:${week}`
}

export function readImportedChopDismissals(settings: unknown): Set<string> {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  const d = s[IMPORTED_CHOP_DISMISSALS_KEY]
  return new Set(d && typeof d === 'object' && !Array.isArray(d) ? Object.keys(d) : [])
}

export function inferLikelyImportedChops(args: {
  inSeason: boolean
  rosters: ReadonlyArray<LikelyChopRoster>
  /** This season's weekly scores, keyed by the provider's roster id (= `sourceTeamId`). */
  rows: ReadonlyArray<Pick<ImportedGuillyRow, 'week' | 'rosterId' | 'pointsFor'>>
  teamNames: ReadonlyMap<string, string>
  dismissed?: ReadonlySet<string>
  /** Source team ids AllFantasy runs (a switched team) — the old platform's roster says nothing about them. */
  skipSourceTeamIds?: ReadonlySet<string>
}): LikelyChop[] {
  if (!args.inSeason) return []
  const lastScored = new Map<string, number>()
  for (const r of args.rows) {
    if (!(r.pointsFor > 0)) continue
    const id = String(r.rosterId)
    lastScored.set(id, Math.max(lastScored.get(id) ?? 0, r.week))
  }
  const leagueHasPopulatedRoster = args.rosters.some((r) => getRosterPlayerIds(r.playerData).some((id) => id !== '0'))

  const out: LikelyChop[] = []
  for (const r of args.rosters) {
    if (!r.sourceTeamId || r.isEliminated || !r.redraftRosterId) continue
    if (args.skipSourceTeamIds?.has(r.sourceTeamId)) continue
    const week = lastScored.get(r.sourceTeamId)
    if (week == null) continue
    if (!rosterObservedEmpty(r.playerData, leagueHasPopulatedRoster)) continue
    if (args.dismissed?.has(importedChopDismissalKey(r.sourceTeamId, week))) continue
    out.push({ sourceTeamId: r.sourceTeamId, redraftRosterId: r.redraftRosterId, name: args.teamNames.get(r.sourceTeamId) ?? `Team ${r.sourceTeamId}`, week })
  }
  return out.sort((a, b) => b.week - a.week || a.name.localeCompare(b.name))
}
