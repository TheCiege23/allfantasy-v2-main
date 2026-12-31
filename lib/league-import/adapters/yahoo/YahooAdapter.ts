import { yahooCategoryPlayoff } from './yahooCategoryPlayoff'
import type { ILeagueImportAdapter } from '../ILeagueImportAdapter'
import type { NormalizedImportResult, SourceTracking } from '../../types'
import type { YahooImportPayload } from './types'
import { coverageAgainstExpected, emptyableHistoryCoverage } from '@/lib/league-import/coverageCompleteness'
import { commissionerTeamSet } from '../commissionerTeamSet'
import { yahooManagerKey } from '@/lib/league-import/yahoo/yahooManagerIdentity'

/** Yahoo baseball and hockey carry an `NA` minors slot; that is the taxi squad there. */
function yahooMinorsAreTaxi(sport: string | null | undefined): boolean {
  const s = String(sport ?? '').trim().toUpperCase()
  return s === 'MLB' || s === 'NHL'
}

function detectYahooScoringFormat(raw: YahooImportPayload): string | null {
  const receptionCategory = raw.settings?.statCategories.find((category) => {
    const name = `${category.name ?? ''} ${category.displayName ?? ''}`.toLowerCase()
    return name.includes('reception') || name === 'rec'
  })
  if (!receptionCategory?.statId) {
    return raw.league.sport === 'NFL' ? 'standard' : raw.settings?.scoringType ?? null
  }

  const receptionModifier = raw.settings?.statModifiers.find(
    (modifier) => modifier.statId === receptionCategory.statId
  )
  const receptionValue = receptionModifier?.value ?? 0
  if (receptionValue >= 1) return 'ppr'
  if (receptionValue >= 0.5) return 'half'
  return 'standard'
}

function detectYahooDynasty(raw: YahooImportPayload): boolean {
  const settings = raw.settings?.raw ?? {}
  const keeperLikeKeys = ['keeper_players', 'is_keeper', 'uses_keepers', 'keeper_deadline']
  return keeperLikeKeys.some((key) => Boolean(settings[key]))
}

export const YahooAdapter: ILeagueImportAdapter<YahooImportPayload> = {
  provider: 'yahoo',

  async normalize(raw) {
    const importBatchId = `yahoo-${raw.league.leagueKey}-${Date.now()}`
    const categoryPlayoff = yahooCategoryPlayoff(raw)
    const source: SourceTracking = {
      source_provider: 'yahoo',
      source_league_id: raw.league.leagueKey,
      source_season_id: raw.league.season != null ? String(raw.league.season) : undefined,
      import_batch_id: importBatchId,
      imported_at: new Date().toISOString(),
    }

    const rosterPositions = raw.settings?.rosterPositions ?? []
    /*
     * MLB/NHL `NA` (not active / minors) is the taxi squad: its players go to `taxi_ids` rather than
     * the injured reserve, its slot count becomes `taxi_slots`, and it leaves `rosterSize` — a taxi
     * player does not count against the roster limit (lib/league/rosterLimit.ts), so the limit must
     * not hold his slot either. Every other sport is unchanged.
     */
    const minorsAsTaxi = yahooMinorsAreTaxi(raw.league.sport)
    const taxiSlotCount = minorsAsTaxi
      ? rosterPositions
          .filter((slot) => slot.position.toUpperCase() === 'NA')
          .reduce((total, slot) => total + Math.max(0, slot.count), 0)
      : 0
    const rosterSize =
      rosterPositions.length > 0
        ? rosterPositions.reduce((total, slot) => total + Math.max(0, slot.count), 0) - taxiSlotCount
        : null
    const scoringFormat = detectYahooScoringFormat(raw)
    const isDynasty = detectYahooDynasty(raw)
    const regularSeasonLength =
      raw.settings?.usesPlayoff && raw.settings.playoffStartWeek != null && raw.league.startWeek != null
        ? Math.max(0, raw.settings.playoffStartWeek - raw.league.startWeek)
        : raw.league.endWeek ?? undefined

    /* ⚠ `headCommissionerTeamKeys`, NOT `commissionerTeamKeys`: the broad list also carries team
       co-managers, and this becomes `LeagueTeam.isCommissioner` — a permission. */
    const commissionerTeams = commissionerTeamSet(
      raw.headCommissionerTeamKeys,
      raw.teams.map((team) => team.teamKey),
    )
    const rosters = raw.teams.map((team) => {
      const minors = minorsAsTaxi ? new Set(team.minorsPlayerIds ?? []) : new Set<string>()
      return {
      source_team_id: team.teamKey,
      /*
       * 🛑 NEVER `managerId`, AND NEVER A HIDDEN GUID. Yahoo's `manager_id` is "1" to "12" in every
       * league, and its hidden guid is one string for every manager. Either one as a manager id makes
       * strangers the same person: the importer was handed all ten teams of a league (production,
       * 2026-12-23). A real guid, else the team's own key. One rule, in `yahooManagerIdentity.ts`.
       */
      source_manager_id: yahooManagerKey(team),
      owner_name: team.managerName || team.teamName,
      team_name: team.teamName,
      is_commissioner: commissionerTeams.has(team.teamKey),
      avatar_url: team.managerAvatarUrl || team.logoUrl,
      wins: team.wins,
      losses: team.losses,
      ties: team.ties,
      points_for: team.pointsFor,
      points_against: team.pointsAgainst ?? undefined,
      player_ids: team.rosterPlayerIds,
      starter_ids: team.starterPlayerIds,
      ...(team.starterSlotById ? { starter_slot_by_id: team.starterSlotById } : {}),
      reserve_ids: team.reservePlayerIds.filter((id) => !minors.has(id)),
      taxi_ids: team.rosterPlayerIds.filter((id) => minors.has(id)),
      faab_remaining: team.faabBalance,
      waiver_priority: team.waiverPriority,
      /* IMP-04 — a rejected roster request must not read as an empty roster. */
      fetch_status: team.rosterFetchStatus,
      }
    })

    const statCategoryById = new Map(
      (raw.settings?.statCategories ?? []).map((category) => [category.statId, category])
    )
    const scoring = raw.settings
      ? {
          scoring_format: scoringFormat ?? raw.settings.scoringType ?? 'standard',
          rules: raw.settings.statModifiers.flatMap((rule) => {
            const category = statCategoryById.get(rule.statId)
            const base = {
              stat_key: `yahoo_stat_${rule.statId}`,
              points_value: rule.value,
              multiplier: undefined,
              name: category?.name ?? undefined,
              ...(raw.league.sport === 'NFL' ? {
                stat_name: category?.name || category?.displayName || undefined,
                position_type: category?.positionType ?? undefined,
              } : {}),
              display_name: category?.displayName ?? undefined,
            }
            if (raw.league.sport !== 'NFL') return [base]
            return [base, ...(rule.bonuses ?? []).map((bonus, index) => ({
              ...base, stat_key: base.stat_key + '_bonus_' + index, points_value: bonus.points,
              conditional: true, once: true, lower: bonus.target,
            }))]
          }),
          raw: raw.settings.raw,
        }
      : null

    const schedule = raw.schedule.map((week) => ({
      week: week.week,
      season: week.season,
      matchups: week.matchups.map((matchup) => ({
        roster_id_1: matchup.teamKey1,
        roster_id_2: matchup.teamKey2,
        points_1: matchup.points1,
        points_2: matchup.points2,
      })),
    }))

    const transactions = raw.transactions
      .map((transaction) => {
        const normalizedType =
          transaction.type === 'trade'
            ? 'trade'
            : transaction.type.includes('add')
              ? 'free_agent'
              : 'drop'
        return {
          source_transaction_id: transaction.transactionId,
          type: normalizedType as 'trade' | 'drop' | 'free_agent',
          status: transaction.status,
          created_at: transaction.createdAt ?? source.imported_at,
          adds: Object.keys(transaction.adds).length > 0 ? transaction.adds : undefined,
          drops: Object.keys(transaction.drops).length > 0 ? transaction.drops : undefined,
          roster_ids: transaction.teamKeys,
          draft_picks: [],
        }
      })
      .filter((transaction) => transaction.roster_ids.length > 0 || transaction.type === 'trade')

    const draftPicks = raw.draftPicks.map((pick) => ({
      round: pick.round,
      pick_no: pick.pickNumber,
      source_roster_id: pick.teamKey,
      source_player_id: pick.playerId,
      season: raw.league.season,
      source_draft_id: `${raw.league.leagueKey}:${raw.league.season ?? 'unknown'}`,
      player_name: pick.playerName ?? null,
      position: pick.position ?? null,
      team: pick.team ?? null,
    }))

    const standings = raw.teams.map((team) => ({
      source_team_id: team.teamKey,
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

    const result: NormalizedImportResult = {
      source,
      viewer_source_team_id: raw.viewerTeamKey ?? null,
      viewer_signal: raw.viewerSignal ?? null,
      league: {
        name: raw.league.name,
        sport: raw.league.sport,
        season: raw.league.season,
        leagueSize: raw.league.numTeams,
        rosterSize,
        scoring: scoringFormat,
        isDynasty,
        // Same fix as SleeperLeagueMapper/EspnAdapter: `League.status` has no DB
        // default, so a missing value here leaves imported leagues invisible on
        // Dashboard. Yahoo exposes a real `is_finished` boolean directly
        // (`YahooImportLeague.isFinished`), already fetched but never surfaced.
        status: raw.league.isFinished ? 'complete' : 'in_season',
        playoff_team_count: raw.settings?.usesPlayoff === false ? 0 : raw.settings?.playoffTeamCount ?? undefined,
        playoff_start_week: raw.settings?.playoffStartWeek ?? undefined,
        start_week: raw.league.startWeek ?? undefined,
        current_week: raw.league.currentWeek ?? undefined,
        ...(raw.league.endWeek != null ? { end_week: raw.league.endWeek } : {}),
        regular_season_length: regularSeasonLength,
        schedule_unit: raw.league.sport === 'NFL' ? 'week' : 'period',
        matchup_frequency: raw.settings?.scoringType ?? 'head',
        waiver_type: raw.settings?.usesFaab ? 'faab' : 'priority',
        faab_budget: null,
        ...(taxiSlotCount > 0 ? { taxi_slots: taxiSlotCount } : {}),
        roster_positions: rosterPositions.map((slot) => `${slot.position}:${slot.count}`),
        yahoo_settings: raw.settings ? { ...raw.settings.raw, weekly_deadline: raw.settings.raw?.weekly_deadline ?? raw.league.weeklyDeadline,
          ...(categoryPlayoff ? { categoryPlayoff } : {}) } : null,
        ...(['roto', 'head', 'headone', 'headpoint'].includes(raw.settings?.scoringType ?? '') ? {
          category_trade_calendar: raw.schedule.flatMap((period) => period.startDay && period.endDay ? [{
            week: period.week, startDay: period.startDay, endDay: period.endDay,
          }] : []),
          ...(raw.settings?.scoringType === 'roto' && raw.league.season != null ? { category_trade_totals: {
            season: raw.league.season, asOf: source.imported_at,
            teams: Object.fromEntries(raw.teams.flatMap((team) => team.seasonCategoryTotals ? [[team.teamKey, team.seasonCategoryTotals]] : [])),
          }, category_trade_usage: { season: raw.league.season, asOf: source.imported_at,
            teams: Object.fromEntries(raw.teams.flatMap((team) => team.seasonCategoryUsage ? [[team.teamKey, team.seasonCategoryUsage]] : [])),
          } } : {}),
        } : {}),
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
        /*
         * 🛑 IMP-04 — COVERAGE MUST MEASURE SUCCESSFUL FETCHES, NOT TEAM RECORDS.
         *
         * `rosters.length` counts the teams we know about, every one of which gets a
         * roster entry even when its fetch rejected. So eleven of twelve teams loading
         * still reported `full`, and removal reconciliation trusts that claim — meaning
         * a transient failure on one team could be read as "these players are gone".
         * Completeness has to be established before reconciliation, not assumed.
         */
        currentRosters: (() => {
          const failed = raw.failedRosterTeamKeys ?? []
          if (rosters.length === 0) return { state: 'missing' as const, count: 0 }
          if (failed.length > 0) {
            return {
              state: 'partial' as const,
              count: rosters.length - failed.length,
              note: `${failed.length} of ${rosters.length} team roster requests failed; those teams' stored rosters were left unchanged.`,
            }
          }
          return { state: 'full' as const, count: rosters.length }
        })(),
        historicalRosterSnapshots: {
          state: raw.previousSeasons.length > 0 ? 'partial' : 'missing',
          count: raw.previousSeasons.length,
          note:
            raw.previousSeasons.length > 0
              ? 'Historical Yahoo season-end roster snapshots are completed during post-import backfill.'
              : 'No prior Yahoo seasons were discovered for historical roster backfill.',
        },
        scoringSettings: {
          state: raw.settings?.statModifiers.length ? 'full' : raw.settings ? 'partial' : 'missing',
          count: raw.settings?.statModifiers.length ?? 0,
          note:
            raw.settings?.statModifiers.length
              ? null
              : 'Yahoo scoring settings were only partially available from league metadata.',
        },
        playoffSettings: {
          state: raw.settings ? 'full' : 'partial',
          note:
            raw.settings?.usesPlayoff != null
              ? null
              : 'Yahoo playoff settings were only partially available from league metadata.',
        },
        /*
         * Measured against the size the PROVIDER declared, not against the row
         * count these standings were built from. `standings = raw.teams.map(...)`,
         * so comparing the two would agree by construction and always say `full` —
         * the circular check already caught in FleaflickerAdapter.
         */
        currentStandings: coverageAgainstExpected({
          actual: standings.length,
          expected: raw.league.numTeams,
          unit: 'teams',
        }),
        currentSchedule: {
          state:
            schedule.length === 0
              ? 'missing'
              : raw.scheduleWeeksExpected != null && raw.scheduleWeeksCovered >= raw.scheduleWeeksExpected
                ? 'full'
                : 'partial',
          count: schedule.length,
          note:
            schedule.length === 0
              ? 'No Yahoo matchup data was available for this league preview.'
              : raw.scheduleWeeksExpected != null && raw.scheduleWeeksCovered >= raw.scheduleWeeksExpected
                ? null
                : 'Yahoo import captured part of the current-season matchup history, but not every expected week.',
        },
        draftHistory: {
          state:
            draftPicks.length > 0
              ? raw.previousSeasons.length > 0
                ? 'partial'
                : 'full'
              : 'missing',
          count: draftPicks.length,
          note:
            draftPicks.length > 0
              ? raw.previousSeasons.length > 0
                ? 'Yahoo preview includes current-league draft results; discovered historical Yahoo draft facts are completed during post-import backfill.'
                : null
              : 'No Yahoo draft results were available for this league preview.',
        },
        tradeHistory: {
          state:
            raw.transactions.length > 0
              ? raw.previousSeasons.length > 0
                ? 'partial'
                : 'full'
              /*
               * Yahoo types `transactions` as a required array, so `[]` cannot be
               * told apart from a fetch that returned nothing. `partial` keeps the
               * Trades tab and says so; `missing` would remove it and assert that
               * Yahoo does not publish trade history, which is false.
               */
              : emptyableHistoryCoverage({ fetched: null, unit: 'trades' }).state,
          count: transactions.length,
          note:
            raw.previousSeasons.length > 0
              ? 'Yahoo preview includes current-league transactions; discovered historical transaction import is completed during post-import backfill.'
              : raw.transactions.length > 0
                ? null
                : 'No Yahoo transactions were available for this league preview.',
        },
        previousSeasons: {
          state: raw.previousSeasons.length > 0 ? 'partial' : 'missing',
          count: raw.previousSeasons.length,
          note:
            raw.previousSeasons.length > 0
              ? 'Yahoo previous seasons were inferred from the connected account using matching league name, sport, and team count, then used during post-import backfill.'
              : 'No matching prior Yahoo seasons were discovered for this connected league.',
        },
        playerIdentityMap: {
          state: Object.keys(playerMap).length > 0 ? 'partial' : 'missing',
          count: Object.keys(playerMap).length,
          note:
            Object.keys(playerMap).length > 0
              ? 'Current Yahoo rosters include provider-local player identity metadata.'
              : 'Yahoo player identity metadata was not available from the fetched rosters.',
        },
      },
    }

    return result
  },
}
