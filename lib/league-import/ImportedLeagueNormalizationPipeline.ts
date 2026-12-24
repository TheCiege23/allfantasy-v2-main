/**
 * Provider-aware pipeline: fetch provider payload, then normalize to AF canonical shape.
 * String input remains backward compatible for legacy Sleeper-only call sites.
 */

import {
  fetchSleeperLeagueForImport,
  SleeperImportUnavailableError,
} from './sleeper/SleeperLeagueFetchService'
import {
  EspnImportConnectionError,
  EspnImportLeagueNotFoundError,
  EspnFormatChangedError,
  EspnUnavailableError,
  fetchEspnLeagueForImport,
} from './espn/EspnLeagueFetchService'
import {
  fetchYahooLeagueForImport,
  YahooApiResponseError,
  YahooImportConnectionError,
  YahooImportLeagueNotFoundError,
  YahooImportUnknownSportError,
} from './yahoo/YahooLeagueFetchService'
import { describeYahooRejection } from './yahoo/yahooRejection'
import { isYahooSnapshotSourceId, YahooSnapshotIncompleteError } from './yahoo/snapshot/yahooSnapshotModel'
import { loadYahooSnapshotPayload } from './yahoo/snapshot/yahooSnapshotStore'
import {
  fetchMflLeagueForImport,
  MflImportConnectionError,
  MflImportLeagueNotFoundError,
  MflImportUnavailableError,
} from './mfl/MflLeagueFetchService'
import {
  fetchFantraxLeagueForImport,
  FantraxImportConnectionError,
  FantraxImportLeagueNotFoundError,
  FantraxImportUnavailableError,
} from './fantrax/FantraxLeagueFetchService'
import {
  fetchFleaflickerLeagueForImport,
  FleaflickerImportLeagueNotFoundError,
  FleaflickerImportUnavailableError,
} from './fleaflicker/FleaflickerLeagueFetchService'
import { runImportNormalizationPipeline } from './ImportNormalizationPipeline'
import { checkImportSportRunnable, checkImportSportSupported } from './provider-ui-config'
import { isYahooPreviewUser } from '@/lib/yahoo/yahooAvailability'
import type { ImportProvider, NormalizedImportResult } from './types'

export interface ImportedLeagueNormalizationInput {
  provider: ImportProvider
  sourceId: string
  userId?: string
  /**
   * Fetch ONLY the current season's mutable state — skip prior-season discovery.
   *
   * 🛑 A SCHEDULED REFRESH WAS PAYING FOR HISTORY IT THEN THREW AWAY. Every 30-minute
   * `fantasy-os-exec-sync` tick ran this pipeline with no options, so each provider applied its
   * IMPORT defaults and went looking for prior seasons — ESPN up to 6 SERIAL `loadEspnLeagueRaw`
   * calls (one per candidate season, `discoverEspnPreviousSeasons`), Sleeper up to 10 SERIAL hops
   * chasing `previous_league_id`, MFL likewise.
   *
   * ⚠ AND NOTHING ON THE REFRESH PATH READS THE RESULT. `previous_seasons` has exactly one
   * consumer in the codebase — `previousSeasonCount` in `importPersistenceService`, which the
   * collector never calls. The collector's own scope contract already says immutable historical
   * scopes belong to the `*HistoricalBackfill*` services and are "never refetched" here.
   *
   * Measured 2026-09-04: a healthy ESPN league syncs in ~20-25s against the runner's 240s budget,
   * but 70 of 1284 sync runs in 24h still crossed it — and because the runner checks the clock
   * BEFORE each scope, whatever remains is dropped. `traded_picks` is last in
   * `LEAGUE_SYNC_SCOPES`, so it is always the casualty. Removing work nobody reads is the cheapest
   * way to buy that budget back.
   *
   * Only ESPN, MFL and Sleeper expose a knob for this; for Yahoo, Fantrax and Fleaflicker it is a
   * no-op, which is correct — they do no prior-season discovery to skip.
   *
   * ⚠ IMPORT AND MANUAL RE-SYNC MUST NOT SET THIS. They persist through
   * `persistImportWithCanonicalAudit`, which counts `previous_seasons` into the legacy evidence
   * rows; a true here would silently record every imported league as having no history.
   */
  currentStateOnly?: boolean
  /**
   * Which `/transactions/{week}` weeks to fetch (Sleeper only). Omit for the full 1..18 sweep.
   *
   * ⚠ THE SAME ARGUMENT AS `currentStateOnly`, ONE LEVEL DOWN, AND IT SURVIVED THE FIRST PASS.
   * That flag stopped the refresh chasing prior SEASONS; this stops it re-reading the whole
   * current season's transaction log every ten minutes. `SleeperLeagueFetchService` issues one
   * request per week, so the 1..18 default is 18 requests per league per sync — and in week 1,
   * seventeen of them are for weeks that have not happened.
   *
   * ⚠ IT IS DELIBERATELY SEPARATE FROM `currentStateOnly` RATHER THAN IMPLIED BY IT. A caller can
   * want current-season-only with the FULL transaction history (the offseason case, where the
   * calendar cannot name a week), and coupling the two would remove that option silently.
   *
   * ⚠ IMPORT AND MANUAL RE-SYNC MUST NOT SET THIS, for the same reason they must not set
   * `currentStateOnly`: they persist the season's trades, and a windowed fetch would record a
   * league as having only the last three weeks of transactions.
   */
  transactionWeeks?: number[]
  /**
   * Highest `/matchups/{week}` week to fetch (Sleeper only). Omit for the full 1..18 sweep.
   *
   * ⚠ A CAP HERE, A WINDOW FOR TRANSACTIONS, AND THE DIFFERENCE IS LOAD-BEARING.
   * `bootstrapLeagueFromNormalizedImport` upserts `TeamPerformance` from every week in the
   * payload, so a past week dropped from this fetch stops being refreshed and nothing else
   * refreshes it — there is no scheduled historical matchup sync. Past weeks must therefore
   * always be included, which is exactly what "1..N" means and what a window would break.
   *
   * ⚠ IMPORT AND MANUAL RE-SYNC MUST NOT SET THIS, for the same reason as the other two knobs:
   * they persist the season, and a capped fetch would record a league as having a schedule that
   * stops at the current week.
   */
  maxMatchupWeeks?: number
  /**
   * True when this run REFRESHES a league that is already imported (scheduled activity
   * ingest, manual re-sync), rather than importing a new one. Skips the sport gate.
   *
   * ⚠ THE SPORT GATE IS AN IMPORT RULE, NOT A SYNC RULE. It refuses a league whose sport the
   * provider is not listed for in `provider-ui-config.ts`. Applied to a refresh it would strand
   * a league imported before the gate existed: every sync failing, its data frozen, with no way
   * for the user to fix it. New imports are refused; existing ones keep syncing.
   */
  refreshOfImportedLeague?: boolean
}

export interface ImportedLeagueNormalizationResult {
  success: true
  normalized: NormalizedImportResult
  /**
   * The raw, provider-native payload this normalization was built from (e.g. a
   * `SleeperImportPayload` for Sleeper). Already fetched once here — exposed so
   * downstream Sleeper-specific validation (SleeperImportValidation) can read
   * it without a second, wasteful, potentially-inconsistent fetch. `unknown`
   * because its real shape is provider-specific; callers narrow it themselves
   * after checking `normalized.source.source_provider`.
   */
  rawPayload?: unknown
}

export interface ImportedLeagueNormalizationError {
  success: false
  error: string
  code:
    | 'LEAGUE_NOT_FOUND'
    | 'NORMALIZATION_FAILED'
    | 'CONNECTION_REQUIRED'
    | 'UNAUTHORIZED'
    /**
     * The provider was reachable-in-principle but did not answer — a rate limit, a
     * 5xx, or a timeout that survived every retry. Distinct from LEAGUE_NOT_FOUND
     * because a retry is worth making and the league ID is not the problem; routes
     * map it to 503, not 404.
     */
    | 'PROVIDER_UNAVAILABLE'
    /**
     * The league's sport is not one this provider's import supports (`supportedSports` in
     * provider-ui-config.ts), or the provider did not say which sport it is. Routes map it to
     * 422: the request was understood, and retrying will not change the answer.
     */
    | 'UNSUPPORTED_SPORT'
}

/**
 * Fetch provider payload by source ID and normalize to NormalizedImportResult.
 */
export async function runImportedLeagueNormalizationPipeline(
  input: string | ImportedLeagueNormalizationInput
): Promise<ImportedLeagueNormalizationResult | ImportedLeagueNormalizationError> {
  const provider = typeof input === 'string' ? 'sleeper' : input.provider
  const sourceId = typeof input === 'string' ? input : input.sourceId
  /* Legacy string input is an import call site, so it keeps the full-history default. */
  const currentStateOnly = typeof input === 'string' ? false : input.currentStateOnly === true
  /* Legacy string input is an import call site, so it keeps the full 1..18 transaction sweep too. */
  const transactionWeeks = typeof input === 'string' ? undefined : input.transactionWeeks
  const maxMatchupWeeks = typeof input === 'string' ? undefined : input.maxMatchupWeeks
  const refreshOfImportedLeague = typeof input === 'string' ? false : input.refreshOfImportedLeague === true

  try {
    let payload: unknown

    if (provider === 'sleeper') {
      payload = await fetchSleeperLeagueForImport(
        sourceId,
        currentStateOnly ? { maxPreviousSeasons: 0, transactionWeeks, maxMatchupWeeks } : {},
      )
      if (!(payload as any)?.league?.league_id) {
        return {
          success: false,
          error: 'League not found. Please check your League ID.',
          code: 'LEAGUE_NOT_FOUND',
        }
      }
    } else if (provider === 'yahoo') {
      if (typeof input === 'string' || !input.userId) {
        return {
          success: false,
          error: 'Sign in and connect Yahoo before importing from Yahoo.',
          code: 'UNAUTHORIZED',
        }
      }
      /*
       * A league the commissioner PASTED (yahoo-snapshot:<id>) is read from their own stored
       * snapshot, never from Yahoo — see lib/league-import/yahoo/snapshot/. It builds the same
       * YahooImportPayload, so everything below is unchanged.
       */
      payload = isYahooSnapshotSourceId(sourceId)
        ? await loadYahooSnapshotPayload(input.userId, sourceId)
        : await fetchYahooLeagueForImport(input.userId, sourceId)
    } else if (provider === 'espn') {
      if (typeof input === 'string' || !input.userId) {
        return {
          success: false,
          error: 'Sign in before importing from ESPN.',
          code: 'UNAUTHORIZED',
        }
      }
      payload = await fetchEspnLeagueForImport(
        input.userId,
        sourceId,
        // recordPlayerWeekScores: the bench ledger's ESPN week scores, from the response this already reads.
        currentStateOnly ? { includePreviousSeasons: false, recordPlayerWeekScores: true } : { recordPlayerWeekScores: true },
      )
    } else if (provider === 'mfl') {
      if (typeof input === 'string' || !input.userId) {
        return {
          success: false,
          error: 'Sign in before importing from MyFantasyLeague.',
          code: 'UNAUTHORIZED',
        }
      }
      payload = await fetchMflLeagueForImport(
        input.userId,
        sourceId,
        currentStateOnly ? { includePreviousSeasons: false } : {},
      )
    } else if (provider === 'fantrax') {
      if (typeof input === 'string' || !input.userId) {
        return {
          success: false,
          error: 'Sign in before importing from Fantrax.',
          code: 'UNAUTHORIZED',
        }
      }
      payload = await fetchFantraxLeagueForImport(input.userId, sourceId)
    } else if (provider === 'fleaflicker') {
      /** Public JSON API — no OAuth; optional `userId` ignored for fetch. */
      payload = await fetchFleaflickerLeagueForImport(sourceId)
    } else {
      return {
        success: false,
        error: `Import from ${provider} is not yet available.`,
        code: 'NORMALIZATION_FAILED',
      }
    }

    const normalized = await runImportNormalizationPipeline({
      provider,
      raw: payload,
    })
    /*
     * Yahoo is held to its listed sports. The live importers keep the sports they already accept and
     * refuse only a sport AllFantasy does not run, or a league that does not say (owner, 2026-10-25).
     * Sleeper's mapper fills a missing sport with NFL, so its RAW sport is what is checked for that.
     * A refresh of an already-imported league is never gated: it must keep syncing.
     */
    if (!refreshOfImportedLeague) {
      const sportCheck =
        provider === 'yahoo'
          ? checkImportSportSupported(provider, normalized.league?.sport, {
              preview: isYahooPreviewUser(typeof input === 'string' ? null : input.userId),
            })
          : checkImportSportRunnable(
              provider,
              provider === 'sleeper' && !sleeperRawSport(payload) ? null : normalized.league?.sport,
            )
      if (!sportCheck.ok) {
        return { success: false, error: sportCheck.message, code: 'UNSUPPORTED_SPORT' }
      }
    }
    /*
     * Whose credential read this. Set HERE and nowhere else, and always overwritten, so the value the
     * bootstrap trusts for "the viewer's team belongs to this account" can only be the account the
     * provider was actually asked as. See `read_as_user_id` in ./types.
     */
    normalized.read_as_user_id = typeof input === 'string' ? null : input.userId?.trim() || null
    return { success: true, normalized, rawPayload: payload }
  } catch (e) {
    /*
     * First, because it is the one failure that used to be reported as its own
     * opposite: a throttled or timed-out Sleeper league answered "League not found.
     * Please check your League ID." The message on this error already names what
     * happened and what to do, so it is passed through verbatim.
     */
    if (e instanceof SleeperImportUnavailableError) {
      return { success: false, error: e.message, code: 'PROVIDER_UNAVAILABLE' }
    }
    if (e instanceof EspnImportConnectionError) {
      return { success: false, error: e.message, code: 'CONNECTION_REQUIRED' }
    }
    if (e instanceof EspnImportLeagueNotFoundError) {
      return { success: false, error: e.message, code: 'LEAGUE_NOT_FOUND' }
    }
    /*
     * ESPN timed out / 5xx'd through every retry, or answered with something that is not a league
     * object. Both messages are written for users ("ESPN import temporarily unavailable…") and
     * neither is a missing league, so they must not fall through to the generic code below.
     */
    if (e instanceof EspnUnavailableError || e instanceof EspnFormatChangedError) {
      return { success: false, error: e.message, code: 'PROVIDER_UNAVAILABLE' }
    }
    if (e instanceof YahooImportConnectionError) {
      return { success: false, error: e.message, code: 'CONNECTION_REQUIRED' }
    }
    if (e instanceof YahooImportLeagueNotFoundError) {
      return { success: false, error: e.message, code: 'LEAGUE_NOT_FOUND' }
    }
    /* A pasted league missing its settings or standings page: the message names the page. */
    if (e instanceof YahooSnapshotIncompleteError) {
      return { success: false, error: e.message, code: 'NORMALIZATION_FAILED' }
    }
    if (e instanceof YahooImportUnknownSportError) {
      return { success: false, error: e.message, code: 'UNSUPPORTED_SPORT' }
    }
    /*
     * ⚠ WITHOUT THIS, YAHOO'S RAW JSON REACHED THE SCREEN. The message on a
     * YahooApiResponseError is the provider's response body, and the generic
     * handler below returns `e.message` verbatim — so an import attempt rendered
     * `{"error":{"xml:lang":"en-us","yahoo:uri":"/fantasy/v2/league/…"}}` to the
     * user, publishing our own API path and explaining nothing. Observed on the
     * first real use of the league-ID fallback.
     */
    if (e instanceof YahooApiResponseError) {
      /*
       * Mapped onto the existing codes rather than widening the union: 401 and
       * 403 are both "this connection cannot do it as it stands", 404 is a league
       * that is not there, and anything else keeps the generic code it already
       * fell through to. Only the message changes for that last group.
       */
      return {
        success: false,
        error: describeYahooRejection(e.status),
        code:
          e.status === 404
            ? 'LEAGUE_NOT_FOUND'
            : e.status === 401 || e.status === 403
              ? 'CONNECTION_REQUIRED'
              : 'NORMALIZATION_FAILED',
      }
    }
    if (e instanceof MflImportConnectionError) {
      return { success: false, error: e.message, code: 'CONNECTION_REQUIRED' }
    }
    /* A throttle or 5xx is retryable; it must not be reported as a missing league. */
    if (e instanceof MflImportUnavailableError) {
      return { success: false, error: e.message, code: 'PROVIDER_UNAVAILABLE' }
    }
    if (e instanceof MflImportLeagueNotFoundError) {
      return { success: false, error: e.message, code: 'LEAGUE_NOT_FOUND' }
    }
    if (e instanceof FantraxImportConnectionError) {
      return { success: false, error: e.message, code: 'CONNECTION_REQUIRED' }
    }
    /* A throttle or 5xx is retryable; it must not be reported as a missing league. */
    if (e instanceof FantraxImportUnavailableError) {
      return { success: false, error: e.message, code: 'PROVIDER_UNAVAILABLE' }
    }
    if (e instanceof FantraxImportLeagueNotFoundError) {
      return { success: false, error: e.message, code: 'LEAGUE_NOT_FOUND' }
    }
    /* A throttle or 5xx is retryable; it must not be reported as a missing league. */
    if (e instanceof FleaflickerImportUnavailableError) {
      return { success: false, error: e.message, code: 'PROVIDER_UNAVAILABLE' }
    }
    if (e instanceof FleaflickerImportLeagueNotFoundError) {
      return { success: false, error: e.message, code: 'LEAGUE_NOT_FOUND' }
    }
    const message = e instanceof Error ? e.message : 'Import normalization failed'
    return { success: false, error: message, code: 'NORMALIZATION_FAILED' }
  }
}

/** The sport Sleeper itself sent (`nfl`, `nba`, `lol`…), before the mapper defaults a missing one. */
function sleeperRawSport(payload: unknown): string | null {
  const league = (payload as { league?: { sport?: unknown } } | null | undefined)?.league
  return typeof league?.sport === 'string' && league.sport.trim() ? league.sport.trim() : null
}
