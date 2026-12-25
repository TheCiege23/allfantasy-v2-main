/**
 * Who won a season is a FACT ABOUT A FINISHED SEASON. It is not "whoever is top of
 * the table right now", and the two must never be written to the same column.
 *
 * WHAT WENT WRONG. Both the import-time writer (ImportedLeagueCommitService) and the
 * daily Sleeper sync (applySleeperLeagueSync) built a LeagueSeason row by sorting
 * current standings and crowning rank 1:
 *
 *     championName: nameForTeamId(topStanding?.source_team_id)
 *
 * unconditionally, in BOTH the create and the update branch. Measured in production
 * on 2026-08-28, one day before the college season and thirteen days before the NFL
 * one: all 73 `league_seasons` rows were season 2026, and all 73 carried BOTH a
 * champion and a runner-up — for a season with zero games played
 * (`select sum(wins+losses) from season_results where season = 2026` → 0). Not one
 * league in the table had status `complete`; the distribution was in_season 60,
 * null 29, setup 13, pre_draft 8, drafting 5.
 *
 * So every imported league was showing its members a champion who had won nothing,
 * on the History tab, with a trophy — and the value was also being fed into AI
 * prompts as established fact.
 *
 * ⚠ IT REGENERATED DAILY, WHICH IS WHY A BACKFILL ALONE COULD NOT FIX IT. The sync's
 * `update` branch rewrote championName on every run, so any repair would have been
 * undone by the next cron tick. That same property is what makes this fix
 * self-healing: because the update branch always writes the field, gating it to
 * `null` means the next sync CLEARS all 73 fabricated rows with no migration and no
 * manual backfill.
 *
 * WHAT IS DELIBERATELY NOT CHANGED. `app/api/commissioner/leagues/[leagueId]/renew`
 * also writes a champion, and it is correct to: it is an explicit commissioner action
 * that closes out a season, and it sets `status: 'complete'` in the same write. A
 * commissioner rolling their league into next year IS the completion signal. Leave it.
 */

/**
 * Which team ids a completed season's champion and runner-up are, for a writer
 * that only has the normalized import.
 *
 * ⚠ A SLEEPER STANDINGS RANK IS NOT A FINISH. `SleeperHistoryMapper` builds
 * `standings[].rank` by sorting wins then points, so "rank 1 of a completed season"
 * was the regular-season leader and "rank 2" was second — measured as the source of
 * every Sleeper runner-up these writers stored. For Sleeper the answer comes from the
 * winners bracket, or a Guilly league's last team left (`normalized.season_placement`), or not at all.
 *
 * Other providers keep the standings fallback they had: their `rank` is the
 * provider's own field, and whether it is a final placement is a per-provider
 * question this fix does not answer.
 */
export function seasonPlacementTeamIds(normalized: {
  source: { source_provider: string }
  standings: ReadonlyArray<{ source_team_id: string; rank: number }>
  season_placement?: { champion_source_team_id: string | null; runner_up_source_team_id: string | null } | null
}): { championTeamId: string | null; runnerUpTeamId: string | null } {
  if (normalized.season_placement) {
    return {
      championTeamId: normalized.season_placement.champion_source_team_id,
      runnerUpTeamId: normalized.season_placement.runner_up_source_team_id,
    }
  }
  if (String(normalized.source.source_provider).toLowerCase() === 'sleeper') {
    return { championTeamId: null, runnerUpTeamId: null }
  }
  const byRank = [...normalized.standings].sort((a, b) => a.rank - b.rank)
  return {
    championTeamId: byRank[0]?.source_team_id ?? null,
    runnerUpTeamId: byRank[1]?.source_team_id ?? null,
  }
}

/**
 * Sleeper's `status` vocabulary is `pre_draft` | `drafting` | `in_season` |
 * `complete`. Only the last means the season is over. `complete` is the spelling
 * Sleeper uses; `completed` is accepted because other importers normalise to it and
 * a placement that silently depends on a suffix is the kind of thing that rots.
 */
const COMPLETE_LEAGUE_STATUSES = new Set(['complete', 'completed'])

/** True only when the source platform says this season has actually finished. */
export function seasonIsComplete(leagueStatus: string | null | undefined): boolean {
  return COMPLETE_LEAGUE_STATUSES.has(String(leagueStatus ?? '').trim().toLowerCase())
}

interface SeasonPlacementInput {
  /** The league's status as reported by the source platform. */
  leagueStatus: string | null | undefined
  /** Rank-1 team's display name, as the caller derived it from current standings. */
  championName: string | null
  /** Rank-2 team's display name. */
  runnerUpName: string | null
}

interface SeasonPlacement {
  championName: string | null
  runnerUpName: string | null
}

/**
 * Resolve the placement fields to write for a season row.
 *
 * Returns explicit `null`s rather than omitting the keys, and callers must spread the
 * result into BOTH the create and the update branch of their upsert. Omitting the
 * keys on update would leave a previously-fabricated champion in place forever —
 * writing null is what heals the rows already in the table.
 */
export function resolveSeasonPlacement(input: SeasonPlacementInput): SeasonPlacement {
  if (seasonIsComplete(input.leagueStatus)) {
    return {
      championName: input.championName,
      runnerUpName: input.runnerUpName,
    }
  }
  return { championName: null, runnerUpName: null }
}

/**
 * The placement fields for the UPDATE branch of a season row.
 *
 * A finished season whose winner this read cannot name says nothing about the winner on file, which another reader of
 * the same season may have found (`syncLeagueHistory` has a fallback this path does not, and a bracket fetch can
 * fail). So nothing is written then. An unfinished season still writes its nulls: that is what clears a winner
 * invented mid-season.
 */
export function seasonPlacementUpdate(leagueStatus: string | null | undefined, placement: SeasonPlacement): Partial<SeasonPlacement> {
  return seasonIsComplete(leagueStatus) && placement.championName == null ? {} : placement
}
