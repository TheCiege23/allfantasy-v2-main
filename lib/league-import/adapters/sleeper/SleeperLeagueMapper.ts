import type { IExternalLeagueMapper } from '../../mappers/ExternalLeagueMapper'
import type { SleeperImportPayload } from './types'
import { readSleeperDivisions, STANDINGS_DIVISIONS_KEY } from '../../standingsDivisions'
import { receptionScoringLabel } from '../../receptionScoringLabel'
import { sleeperKeeperWindowSnapshot } from '@/lib/league/sleeperKeeperFlow'

/**
 * Tier 0 helpers — Sleeper stores most settings as numbers (0/1 flags, week ints,
 * day counts). These helpers normalize into the shape the canonical normalizer and
 * persistence layer expect. `undefined` means "source did not provide" so downstream
 * code can distinguish it from an explicit zero.
 */
function toIntOrUndef(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const n = Number.parseInt(v, 10)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function toBoolFromNumeric(v: unknown): boolean | undefined {
  if (v === true) return true
  if (v === false) return false
  if (v === 1) return true
  if (v === 0) return false
  if (typeof v === 'string') {
    if (v === '1' || v.toLowerCase() === 'true') return true
    if (v === '0' || v.toLowerCase() === 'false') return false
  }
  return undefined
}

/**
 * Sleeper `settings.waiver_type` int → AF vocabulary.
 *   2 → 'faab', 1 → 'reverse_standings', 0 → 'rolling'.
 * Unknown / missing returns `undefined` so downstream keeps whatever default it holds.
 */
function mapSleeperWaiverType(v: unknown): string | undefined {
  const n = toIntOrUndef(v)
  if (n === 2) return 'faab'
  if (n === 1) return 'reverse_standings'
  if (n === 0) return 'rolling'
  return undefined
}

export const SleeperLeagueMapper: IExternalLeagueMapper<SleeperImportPayload> = {
  map(source) {
    const league = source.league
    if (!league) return null
    const seasonNum = league.season ? parseInt(league.season, 10) : null
    const rosterCount = league.total_rosters ?? league.settings?.num_teams ?? 0
    const settings = (league.settings ?? {}) as Record<string, unknown>
    const currentWeek = Number(settings.leg)
    const type = settings.type
    const isDynasty = type === 2
    /*
     * Sleeper's `settings.type` is the ONLY signal that separates a keeper league from a
     * redraft one: 0 = redraft, 1 = keeper, 2 = dynasty. Measured against production, every
     * other candidate is a Sleeper default that says nothing — `max_keepers` is >= 1 on
     * 225/225 imported leagues and `League.keeperCount` on 225/225, dynasty and guillotine
     * included, so neither discriminates.
     *
     * 🛑 AND `type` REACHES THE DATABASE NOWHERE ELSE. It is absent from the stored settings
     * blob on 225/225 rows, because the blob is rebuilt from THIS mapper's output rather than
     * from Sleeper's raw payload. So a keeper league was indistinguishable from redraft the
     * moment the import finished, which is why `isKeeper` in the grounding packet was false
     * for every league in production.
     */
    const isKeeper = toIntOrUndef(type) === 1
    const currentDraft = league.draft_id ? source.drafts?.find(draft => draft.draft_id === league.draft_id) : source.drafts?.length === 1 ? source.drafts[0] : undefined
    const rosterPositions = league.roster_positions ?? []
    const rosterSize = rosterPositions.length || null
    const ppr = league.scoring_settings?.rec ?? 0
    const superflex = rosterPositions.filter((p: string) => p === 'SUPER_FLEX').length > 0
    const tep = league.scoring_settings?.bonus_rec_te ?? 0
    // ⚠ THE LABEL FOLLOWS THE RATE. `ppr > 0 && 'PPR'` stored a 0.5-a-catch league as "PPR", and the
    // free-text readers of `League.scoring` (e.g. Chimmy's waiver board) then priced it at a full point.
    const pprLabel = receptionScoringLabel(ppr)
    const scoring = [pprLabel, superflex && 'Superflex', tep > 0 && 'TEP'].filter(Boolean).join(' ') || 'Standard'

    // Tier 0 — every field below was audit-verified as previously dropped by this
    // mapper. Each now flows through the normalizer + persistence via the type
    // extension in `lib/league-import/types.ts`.
    const waiverType = mapSleeperWaiverType(settings.waiver_type)
    const waiverBudget = toIntOrUndef(settings.waiver_budget)
    const waiverBidMin = toIntOrUndef(settings.waiver_bid_min)
    const playoffStartWeek = toIntOrUndef(settings.playoff_week_start)
    const playoffTeams = toIntOrUndef(settings.playoff_teams)
    const tradeDeadlineWeek = toIntOrUndef(settings.trade_deadline)
    const tradeReviewDays = toIntOrUndef(settings.trade_review_days)
    const pickTrading = toBoolFromNumeric(settings.pick_trading)
    const reserveSlots = toIntOrUndef(settings.reserve_slots)
    const taxiSlots = toIntOrUndef(settings.taxi_slots)
    const taxiYears = toIntOrUndef(settings.taxi_years)
    const taxiAllowVets = toBoolFromNumeric(settings.taxi_allow_vets)
    const taxiDeadlineWeek = toIntOrUndef(settings.taxi_deadline)
    const maxKeepers = toIntOrUndef(settings.max_keepers)
    const reserveAllowCov = toBoolFromNumeric(settings.reserve_allow_cov)
    const reserveAllowSus = toBoolFromNumeric(settings.reserve_allow_sus)
    const reserveAllowOut = toBoolFromNumeric(settings.reserve_allow_out)
    const reserveAllowNa = toBoolFromNumeric(settings.reserve_allow_na)
    const reserveAllowDnr = toBoolFromNumeric(settings.reserve_allow_dnr)
    const reserveAllowDoubtful = toBoolFromNumeric(settings.reserve_allow_doubtful)

    const rawSchedule = {
      waiver_day_of_week: toIntOrUndef(settings.waiver_day_of_week),
      daily_waivers: toIntOrUndef(settings.daily_waivers),
      daily_waivers_hour: toIntOrUndef(settings.daily_waivers_hour),
      waiver_clear_days: toIntOrUndef(settings.waiver_clear_days),
    }
    const sleeperWaiverSchedule = Object.values(rawSchedule).some((v) => v !== undefined)
      ? Object.fromEntries(Object.entries(rawSchedule).filter(([, v]) => v !== undefined))
      : null

    // Sleeper regular season = weeks before playoff_week_start. Previously hardcoded
    // to 14 which broke every league whose playoffs didn't start on week 15.
    const regularSeasonLength =
      playoffStartWeek != null && playoffStartWeek > 0 ? playoffStartWeek - 1 : undefined

    return {
      name: league.name || 'Imported League',
      sport: league.sport === 'nfl' ? 'NFL' : (league.sport?.toUpperCase?.() || 'NFL'),
      season: Number.isNaN(seasonNum) ? null : seasonNum,
      leagueSize: rosterCount,
      rosterSize,
      scoring: scoring || null,
      isDynasty,
      best_ball: toBoolFromNumeric(settings.best_ball),
      // Sleeper's real league.status ('pre_draft' | 'drafting' | 'in_season' | 'complete').
      // Never omit this: `League.status` has no DB default, so a missing value here
      // leaves the row `status: null`, which `leagueListFilter.ts` reads as an
      // incomplete/legacy-only import and hides from the commissioner's own Dashboard.
      // Explicit `null` (not `undefined`) when genuinely absent — an honest "no status
      // reported" signal, never a fabricated default.
      status: league.status ?? null,
      ...(Number.isInteger(currentWeek) && currentWeek > 0 && currentWeek <= 30
        ? { current_week: currentWeek }
        : {}),
      playoff_team_count: playoffTeams ?? undefined,
      regular_season_length: regularSeasonLength,
      schedule_unit: 'week',
      matchup_frequency: 'weekly',
      roster_positions: rosterPositions,
      scoring_settings: league.scoring_settings,
      avatar: league.avatar,
      // Tier 0 fields
      waiver_type: waiverType,
      faab_budget: waiverBudget ?? null,
      waiver_bid_min: waiverBidMin,
      playoff_start_week: playoffStartWeek,
      playoff_round_type: toIntOrUndef(settings.playoff_round_type),
      playoff_seed_type: toIntOrUndef(settings.playoff_seed_type),
      playoff_reseed: toBoolFromNumeric(settings.playoff_reseed),
      division_count: toIntOrUndef(settings.divisions),
      playoff_teams: playoffTeams,
      ...(Number(settings.type) === 2 ? { draft_rounds: toIntOrUndef(settings.draft_rounds) } : {}),
      trade_deadline_week: tradeDeadlineWeek,
      trade_review_days: tradeReviewDays,
      pick_trading: pickTrading,
      reserve_slots: reserveSlots,
      taxi_slots: taxiSlots,
      taxi_years: taxiYears,
      taxi_allow_vets: taxiAllowVets,
      taxi_deadline_week: taxiDeadlineWeek,
      max_keepers: maxKeepers,
      // See the `isKeeper` note above: max_keepers is a Sleeper default, this is the real flag.
      is_keeper: isKeeper,
      ...(isKeeper ? { sleeper_keeper_window: sleeperKeeperWindowSnapshot(league, currentDraft?.start_time) } : {}),
      /*
       * Sleeper's `settings.type` itself (0 redraft, 1 keeper, 2 dynasty, 3 Chopped), stored raw.
       * `isDynasty` and `is_keeper` above are both `false` when the type is ABSENT, so neither can say
       * "redraft"; this can. Read by lib/league-media/redraftIdentity.ts (`isImportedRedraftLeague`)
       * and by `inferLeagueConceptFromNormalized`, which maps 3 to `guillotine`.
       */
      sleeper_league_type: toIntOrUndef(type),
      /*
       * Sleeper's weekly median game (1 = every week is also a game against the league median).
       * Dropped at import until 2026-10-29, so Season Outlook and the public standings ignored it;
       * `lib/core-app/medianGame.ts` reads it, and falls back to the platform records for leagues
       * imported before. contracts/sleeper/GAPS.md S-10.
       */
      league_average_match: toIntOrUndef(settings.league_average_match),
      /*
       * Sleeper's first scoring week (2026-11-14). Dropped at import until now, so a league
       * started mid-season looked like a full-season league and the draft engine could not tell
       * that a bye already played costs nothing. Kept only as a real NFL week (1–18). The name
       * comes from code already in the repo (lib/league-import/sleeper/survivalEvidence.ts), not
       * from a fixture — contracts/sleeper/GAPS.md S-11.
       */
      start_week: (() => {
        const w = toIntOrUndef(settings.start_week)
        return w != null && w >= 1 && w <= 18 ? w : undefined
      })(),
      /*
       * 🛑 SLEEPER'S WAIVER SCHEDULE FIELDS, STORED RAW — AND ONLY ONE OF THEM IS INTERPRETED.
       *
       * Dropped at import until 2026-10-02 (`lib/chimmy-alerts/waiverCheck.ts` measured no league
       * carrying `waiver_day_of_week`). Compared on 2026-10-03 against the schedule OBSERVED from
       * when each league's claims processed (lib/waivers/observedWaiverSchedule.ts):
       * - `daily_waivers_hour` IS the Pacific run hour (246 of 249 leagues, ~20 distinct hours —
       *   contracts/sleeper/GAPS.md S-06). lib/waivers/sleeperWaiverSchedule.ts uses it where
       *   nothing has been observed.
       * - `waiver_day_of_week`: which weekday it names is unresolved in general (S-05). ONE value is
       *   measured — `2` is Wednesday — and sleeperWaiverSchedule.ts reads that value and no other.
       *   Never render the number as a weekday by arithmetic.
       */
      ...(sleeperWaiverSchedule ? { sleeper_waiver_schedule: sleeperWaiverSchedule } : {}),
      reserve_allow_cov: reserveAllowCov,
      reserve_allow_sus: reserveAllowSus,
      reserve_allow_out: reserveAllowOut,
      reserve_allow_na: reserveAllowNa,
      reserve_allow_dnr: reserveAllowDnr,
      reserve_allow_doubtful: reserveAllowDoubtful,
      // Divisions — dropped by every Sleeper path until 2026-09-17. `null` clears a stale key.
      [STANDINGS_DIVISIONS_KEY]: readSleeperDivisions(league, source.rosters),
    }
  },
}
