import { espnDailyPointKey } from '@/lib/league-import/espn/EspnDailyScoring'
import type { ILeagueImportAdapter } from '../ILeagueImportAdapter'
import type { NormalizedImportResult, SourceTracking } from '../../types'
import type { EspnImportPayload } from './types'
import { coverageAgainstExpected, emptyableHistoryCoverage } from '@/lib/league-import/coverageCompleteness'
import { readEspnDivisions, STANDINGS_DIVISIONS_KEY } from '@/lib/league-import/standingsDivisions'
import { commissionerTeamSet } from '../commissionerTeamSet'

function detectEspnScoringFormat(raw: EspnImportPayload): string | null {
  const receptionRule = raw.league.sport === 'NFL' ? raw.settings?.scoringItems.find((rule) => rule.statId === 53) : undefined
  const receptionPoints = receptionRule?.points ?? 0
  if (receptionPoints >= 1) return 'ppr'
  if (receptionPoints >= 0.5) return 'half'

  const scoringType = raw.settings?.scoringType?.toUpperCase() ?? ''
  if (scoringType.includes('TOTAL_POINTS')) return 'total-points'
  if (scoringType.includes('H2H_POINTS')) return 'h2h-points'
  if (scoringType.includes('H2H_CATEGORY')) return 'h2h-category'
  return raw.league.sport === 'NFL' ? 'standard' : raw.settings?.scoringType ?? null
}

/**
 * ESPN's own keeper count, or undefined when ESPN sent no number. Stored raw as `espn_keeper_count` so a
 * reader can tell "ESPN said zero keepers" (redraft) from "ESPN said nothing" — `isDynasty: false`
 * means both. Read by lib/league-media/redraftIdentity.ts (`isImportedRedraftLeague`).
 */
export function espnKeeperCount(raw: EspnImportPayload): number | undefined {
  const settings = raw.settings?.raw ?? {}
  if (typeof settings.keeperCount === 'number') return settings.keeperCount
  const draft = settings.draftSettings
  if (draft && typeof draft === 'object') {
    const count = (draft as Record<string, unknown>).keeperCount
    if (typeof count === 'number') return count
  }
  return undefined
}

function detectEspnDynasty(raw: EspnImportPayload): boolean {
  return (espnKeeperCount(raw) ?? 0) > 0
}

function detectEspnMatchupFrequency(raw: EspnImportPayload): string {
  const scoringType = raw.settings?.scoringType?.trim().toUpperCase() ?? ''
  if (scoringType.includes('TOTAL_POINTS')) return 'total_points'
  if (scoringType.includes('ROTO')) return 'rotisserie'
  return 'head_to_head'
}

export const EspnAdapter: ILeagueImportAdapter<EspnImportPayload> = {
  provider: 'espn',

  async normalize(raw) {
    const importBatchId = `espn-${raw.league.leagueId}-${Date.now()}`
    const source: SourceTracking = {
      source_provider: 'espn',
      source_league_id: raw.league.leagueId,
      source_season_id: raw.league.season != null ? String(raw.league.season) : undefined,
      import_batch_id: importBatchId,
      imported_at: new Date().toISOString(),
    }

    const scoringFormat = detectEspnScoringFormat(raw)
    const matchupFrequency = detectEspnMatchupFrequency(raw)
    const expectsPairedSchedule = matchupFrequency === 'head_to_head'
    const isDynasty = detectEspnDynasty(raw)
    const rosterPositions = raw.settings?.lineupSlotCounts ?? []
    const rosterSize =
      rosterPositions.length > 0
        ? rosterPositions.reduce((total, slot) => total + Math.max(0, slot.count), 0)
        : null
    const receptionRule = raw.league.sport === 'NFL' ? raw.settings?.scoringItems.find((rule) => rule.statId === 53) : undefined

    /* ESPN's league-manager flag, resolved to teams by the fetch service. It was fetched and
       read by the commissioner gate, then dropped here — so no imported ESPN team was ever
       the commissioner's. */
    const commissionerTeams = commissionerTeamSet(
      raw.commissionerTeamIds,
      raw.teams.map((team) => team.teamId),
    )
    /*
     * ESPN reports a default acquisition budget (100) even for a league that does
     * not use one, so storing it verbatim gave every team "$100 left" in a
     * waiver-priority league. Only an explicit "no budget" clears it; when the
     * settings block is missing we do not know, and keep what ESPN sent.
     */
    const noWaiverBudget = raw.settings != null && raw.settings.usesFaab === false

    const rosters = raw.teams.map((team) => ({
      source_team_id: team.teamId,
      source_manager_id: team.managerId,
      owner_name: team.managerName,
      team_name: team.teamName,
      is_commissioner: commissionerTeams.has(team.teamId),
      avatar_url: team.logoUrl,
      wins: team.wins,
      losses: team.losses,
      ties: team.ties,
      points_for: team.pointsFor,
      points_against: team.pointsAgainst ?? undefined,
      player_ids: team.rosterPlayerIds,
      starter_ids: team.starterPlayerIds,
      starter_slot_by_id: team.starterSlotById,
      reserve_ids: team.reservePlayerIds,
      taxi_ids: [],
      faab_remaining: noWaiverBudget ? null : team.faabRemaining,
      waiver_priority: team.waiverPriority,
    }))

    const scoring =
      raw.settings != null
        ? {
            scoring_format: scoringFormat ?? raw.settings.scoringType ?? 'standard',
            rules: raw.settings.scoringItems.map((rule) => ({
              stat_key: (/POINTS/i.test(raw.settings?.scoringType ?? '') ? espnDailyPointKey(raw.league.sport, rule.statId) : undefined) ?? `espn_stat_${rule.statId}`,
              points_value: rule.points,
            })),
            raw: raw.settings.raw,
          }
        : null

    /*
     * 🛑 THE NORMALIZED SCHEDULE IS PAIRS ONLY, AND THAT IS A BOUNDARY RATHER THAN A
     * LIMITATION. `NormalizedMatchup.roster_id_2` is the CANONICAL shape every adapter
     * writes — Sleeper, Yahoo, MFL and this one — and it feeds the bootstrap and the
     * historical `MatchupFact` writer, both of which are pairwise by construction.
     * Widening it so ESPN could carry a side with no opponent would push `string | null`
     * through four providers to serve one format.
     *
     * A solo side is not lost: it reaches `WeeklyMatchup` through the COLLECTOR path
     * (`fetchEspnScheduleForSync` → `applySchedule`), which is where per-week scoring for
     * these leagues belongs. The two paths share `parseEspnSchedule` and diverge here.
     */
    const schedule = raw.schedule.map((week) => ({
      week: week.week,
      season: week.season,
      matchups: week.matchups.flatMap((matchup) =>
        matchup.teamId2 == null
          ? []
          : [
              /*
               * 🛑 AN UNDECIDED MATCHUP CARRIES NO POINTS INTO THE IMPORT. ESPN sends
               * `totalPoints: 0` for every week not yet played, and the bootstrap derives a result
               * from points — 0 vs 0 is 'T'. Measured on a week-9 league: weeks 9–14 became six
               * fake TIES per team in `TeamPerformance`, which Chimmy's league history and the
               * class-rating week log both count. The pairing is kept; the score arrives on the
               * sync after ESPN decides the matchup.
               */
              matchup.undecided
                ? { roster_id_1: matchup.teamId1, roster_id_2: matchup.teamId2 }
                : {
                    roster_id_1: matchup.teamId1,
                    roster_id_2: matchup.teamId2,
                    points_1: matchup.points1,
                    points_2: matchup.points2,
                  },
            ],
      ),
    }))

    const transactions = raw.transactions
      .map((transaction) => ({
        source_transaction_id: transaction.transactionId,
        espn_transaction: transaction,
        type:
          transaction.type === 'trade'
            ? ('trade' as const)
            : transaction.type === 'waiver'
              ? ('waiver' as const)
              : transaction.type === 'drop'
                ? ('drop' as const)
                : ('free_agent' as const),
        status: transaction.status,
        created_at: transaction.createdAt ?? source.imported_at,
        adds: Object.keys(transaction.adds).length > 0 ? transaction.adds : undefined,
        drops: Object.keys(transaction.drops).length > 0 ? transaction.drops : undefined,
        roster_ids: transaction.teamIds,
        draft_picks: [],
      }))
      .filter((transaction) => transaction.roster_ids.length > 0 || transaction.type === 'trade')

    const draftPicks = raw.draftPicks.map((pick) => ({
      round: pick.round,
      pick_no: pick.pickNumber,
      source_roster_id: pick.teamId,
      source_player_id: pick.playerId,
      season: raw.league.season,
      source_draft_id:
        pick.sourceDraftId ?? `${raw.league.leagueId}:${raw.league.season ?? 'unknown'}`,
      player_name: pick.playerName ?? null,
      position: pick.position ?? null,
      team: pick.team ?? null,
    }))

    const standings = raw.teams.map((team) => ({
      source_team_id: team.teamId,
      rank: team.rank ?? raw.teams.length,
      wins: team.wins,
      losses: team.losses,
      ties: team.ties,
      points_for: team.pointsFor,
      points_against: team.pointsAgainst ?? undefined,
    }))

    const playerMap = raw.teams.reduce<Record<string, { name: string; position: string; team: string }>>(
      (acc, team) => {
        Object.assign(acc, team.playerMap)
        return acc
      },
      {}
    )

    return {
      source,
      viewer_source_team_id: raw.viewerTeamId ?? null,
      league: {
        name: raw.league.name,
        sport: raw.league.sport,
        season: raw.league.season,
        leagueSize: raw.league.size,
        rosterSize,
        scoring: scoringFormat,
        isDynasty,
        espn_keeper_count: espnKeeperCount(raw),
        // Same fix as SleeperLeagueMapper (Phase OS-C5): `League.status` has no DB
        // default, so a missing value here leaves imported leagues invisible on
        // Dashboard. ESPN has no direct status string — `raw.league.isFinished`
        // (derived from `status.finalScoringPeriod` vs. current matchup period)
        // is the real, honest signal ESPN's API actually exposes.
        status: raw.league.isFinished ? 'complete' : 'in_season',
        ...(raw.league.currentWeek != null && Number.isInteger(raw.league.currentWeek) && raw.league.currentWeek > 0
          ? { current_week: raw.league.currentWeek }
          : {}),
        playoff_team_count: raw.settings?.playoffTeamCount ?? raw.league.playoffTeamCount ?? undefined,
        regular_season_length:
          raw.settings?.regularSeasonMatchupCount ??
          raw.settings?.matchupPeriodCount ??
          raw.league.regularSeasonLength ??
          undefined,
        schedule_unit: 'week',
        matchup_frequency: matchupFrequency,
        waiver_type: raw.settings?.usesFaab ? 'faab' : 'priority',
        faab_budget: noWaiverBudget ? null : raw.settings?.acquisitionBudget ?? null,
        roster_positions: rosterPositions.map((slot) => `${slot.slot}:${slot.count}`),
        scoring_settings: receptionRule ? { rec: receptionRule.points } : undefined,
        espn_settings: raw.settings?.raw ?? null,
        ...(/ROTO/i.test(raw.settings?.scoringType ?? '') && raw.league.season != null ? { category_trade_totals: {
          season: raw.league.season, asOf: source.imported_at,
          teams: Object.fromEntries(raw.teams.flatMap((team) => team.seasonCategoryTotals ? [[team.teamId, team.seasonCategoryTotals]] : [])),
        } } : {}),
        // Divisions — ESPN's team divisionId was dropped until 2026-09-17. `null` clears a stale key.
        [STANDINGS_DIVISIONS_KEY]: readEspnDivisions(raw.settings?.raw ?? null, raw.teams),
      },
      rosters,
      scoring,
      schedule,
      draft_picks: draftPicks,
      transactions,
      standings,
      player_map: playerMap,
      previous_seasons: raw.previousSeasons.map((season) => ({
        season: season.season,
        source_league_id: season.sourceLeagueId,
      })),
      coverage: {
        leagueSettings: {
          state: 'full',
          count: 1,
        },
        currentRosters: {
          state: rosters.length > 0 ? 'full' : 'missing',
          count: rosters.length,
        },
        historicalRosterSnapshots: {
          state: raw.previousSeasons.length > 0 ? 'partial' : 'missing',
          count: raw.previousSeasons.length,
          note:
            raw.previousSeasons.length > 0
              ? 'Historical ESPN season-end roster snapshots are completed during post-import backfill for discovered prior seasons.'
              : 'No prior ESPN seasons were discovered for historical roster backfill.',
        },
        scoringSettings: {
          state:
            raw.settings?.scoringItems.length != null && raw.settings.scoringItems.length > 0
              ? 'full'
              : raw.settings
                ? 'partial'
                : 'missing',
          count: raw.settings?.scoringItems.length ?? 0,
          note:
            raw.settings?.scoringItems.length
              ? null
              : 'ESPN scoring settings were only partially available from league metadata.',
        },
        playoffSettings: {
          state:
            raw.settings?.playoffTeamCount != null || raw.settings?.matchupPeriodCount != null
              ? 'full'
              : raw.settings
                ? 'partial'
                : 'missing',
          note:
            raw.settings?.playoffTeamCount != null || raw.settings?.matchupPeriodCount != null
              ? null
              : 'ESPN playoff settings were only partially available from league metadata.',
        },
        /*
         * Measured against the size the PROVIDER declared, not against the row
         * count these standings were built from. `standings = raw.teams.map(...)`,
         * so comparing the two would agree by construction and always say `full` —
         * the circular check already caught in FleaflickerAdapter.
         */
        currentStandings: coverageAgainstExpected({
          actual: standings.length,
          expected: raw.league.size,
          unit: 'teams',
        }),
        currentSchedule: {
          state: schedule.length > 0 || !expectsPairedSchedule ? 'full' : 'missing',
          count: schedule.length,
          note:
            schedule.length > 0
              ? null
              : !expectsPairedSchedule
                ? `ESPN reports this as ${matchupFrequency.replaceAll('_', ' ')} scoring, so there is no paired head-to-head schedule to import. Standings and points remain authoritative.`
              : 'No ESPN matchup schedule data was available for this league preview.',
        },
        draftHistory: {
          state:
            draftPicks.length > 0
              ? raw.previousSeasons.length > 0
                ? 'partial'
                : 'full'
              : raw.draftFetched
                ? 'missing'
                : 'partial',
          count: draftPicks.length,
          note:
            draftPicks.length > 0
              ? raw.previousSeasons.length > 0
                ? 'ESPN preview includes current-season draft results; discovered prior-season draft facts are completed during post-import backfill.'
                : null
              : raw.draftFetched
                ? 'The ESPN draft detail endpoint returned no picks for this league preview.'
                : 'ESPN draft detail was not available from the provider response for this league preview.',
        },
        /*
         * ⚠ THE `transactionsFetched` BRANCH WAS INVERTED IN EFFECT.
         *
         * A SUCCESSFUL fetch that returned nothing reported `missing`, while a
         * fetch that never happened reported `partial` — so the league we knew
         * most about was described most pessimistically. `missing` removes the
         * Trades tab and prints "ESPN doesn't publish trade history", which is
         * false for any season from 2019 on.
         *
         * Pre-2019 stays `missing` and is the one honest use of it here: ESPN
         * genuinely does not expose that activity, so the sentence is true.
         */
        tradeHistory: {
          state:
            transactions.length > 0
              ? raw.previousSeasons.length > 0
                ? 'partial'
                : 'full'
              : raw.league.season != null && raw.league.season < 2019
                ? 'missing'
                : emptyableHistoryCoverage({
                    fetched: raw.transactionsFetched,
                    unit: 'trades',
                  }).state,
          count: transactions.length,
          note:
            transactions.length > 0
              ? raw.previousSeasons.length > 0
                ? 'ESPN preview includes current-season transactions; discovered prior-season transaction facts are completed during post-import backfill.'
                : null
              : raw.league.season != null && raw.league.season < 2019
                ? 'ESPN transaction activity is not available for seasons before 2019.'
                : raw.transactionsFetched
                  ? 'No ESPN transaction activity matched the supported add, drop, waiver, or trade message types for this league preview.'
                  : 'ESPN transaction activity requires a provider response from the communication feed and may need league authentication.',
        },
        previousSeasons: {
          state: raw.previousSeasons.length > 0 ? 'partial' : 'missing',
          count: raw.previousSeasons.length,
          note:
            raw.previousSeasons.length > 0
              ? 'ESPN previous seasons were discovered by checking the same league ID across earlier seasons, then used during post-import backfill.'
              : 'No prior ESPN seasons were discovered for this league ID.',
        },
        playerIdentityMap: {
          state: Object.keys(playerMap).length > 0 ? 'partial' : 'missing',
          count: Object.keys(playerMap).length,
          note:
            Object.keys(playerMap).length > 0
              ? 'Current ESPN rosters include provider-local player identity metadata.'
              : 'ESPN player identity metadata was not available from the fetched rosters.',
        },
      },
    } satisfies NormalizedImportResult
  },
}
