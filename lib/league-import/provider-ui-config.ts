/**
 * Client-safe config for import provider UI: which providers to show and which are wired end-to-end.
 *
 * `available` means "a real, logged-in user can select this on an import screen and
 * successfully complete an import today" — it is a product/UX-readiness signal, not a backend
 * registration check. hasFullAdapter() (LeagueImportRegistry.ts) answers a narrower, structural
 * question ("is an adapter class registered") that is true for every provider below regardless of
 * `available` here, so it cannot serve as a sync check for this list. See
 * docs/redraft/G61_IMPORT_PROVIDER_AVAILABILITY_RECONCILIATION.md for the audit behind the current
 * values, and __tests__/league-import/provider-availability-reconciliation.test.ts, which fails
 * loudly if this list drifts from that audit without a conscious update.
 */

import type { ImportProvider } from './types';

export type ImportSupportedSport = 'NFL' | 'NCAAF' | 'MLB' | 'NBA' | 'NHL' | 'NCAAB' | 'SOCCER';

export const IMPORT_PROVIDER_UI_OPTIONS: {
  provider: ImportProvider;
  label: string;
  /** True if preview + create-from-import are implemented AND reachable/working end-to-end for a real user today. */
  available: boolean;
  /** True if the import UI can discover leagues from an account identifier. */
  supportsDiscovery?: boolean;
  /** Sports proven by the provider fetch/normalization source path. */
  supportedSports: readonly ImportSupportedSport[];
  /**
   * Sports only the preview list may import (YAHOO_PREVIEW_USER_IDS, lib/yahoo/yahooAvailability.ts).
   * Built and tested, but no real league of the sport has been through the importer yet. Moving a sport
   * from here to `supportedSports` opens it to everyone, and updates every page that lists our sports.
   */
  previewSports?: readonly ImportSupportedSport[];
}[] = [
  { provider: 'sleeper', label: 'Sleeper', available: true, supportsDiscovery: true, supportedSports: ['NFL'] },
  { provider: 'espn', label: 'ESPN', available: true, supportedSports: ['NFL', 'MLB'] },
  /*
   * yahoo: LIVE since 2026-12-23, after one false start. Yahoo enabled our Fantasy Sports API access on
   * 2026-12-22 and this opened the same evening (#5038), then closed (#5044): the cron worker still ran
   * the old Yahoo reader and emptied the rosters, and connected leagues kept Yahoo's player ids, which
   * most league screens drop. #5046 stores our ids. This reopened once the worker ran it, a real
   * 10-team league kept all 155 players through scheduled syncs, and the owner had checked the screens.
   *
   * 🛑 SO A CHANGE TO THE YAHOO READER IS NOT LIVE UNTIL `worker-release` HAS IT TOO: the worker's next
   * sync writes over what the website imported.
   *
   * 🛑 YAHOO ENABLES ONE APP, NOT THE ACCOUNT. An app it has not enabled connects and shows consent, then
   * answers every fantasy call with 403 "This application is not authorized to perform this action"
   * (measured 2026-09-13; this flag was switched off that day because of it). If that returns, check
   * YAHOO_CLIENT_ID first: Yahoo says the remedy is a NEW app (API Permissions: Fantasy Sports) whose
   * Client ID is submitted at https://sports.yahoo.com/developer/application-confirmation/.
   *
   * Setting this to false closes every Yahoo entry point at once, except to YAHOO_PREVIEW_USER_IDS
   * (lib/yahoo/yahooAvailability.ts).
   *
   * Basketball opened 2026-12-24, after a real 10-team points league came through: all 130 players on the
   * right man and club, the draft and scoring as Yahoo has them, kept through scheduled syncs, and the
   * lineup checked by its manager. Baseball and hockey stay `previewSports` until a real league of each
   * has been read (contracts/yahoo/GAPS.md Y-05). Pasted leagues stay football only.
   */
  { provider: 'yahoo', label: 'Yahoo', available: true, supportsDiscovery: true, supportedSports: ['NFL', 'NBA'], previewSports: ['MLB', 'NHL'] },
  /*
   * fantrax: LIVE. Fantrax turned out to have a real read API (`fxea`), so the
   * CSV upload is no longer the only way in — a league id is enough.
   *
   * ⚠ DISCOVERY LISTS TEAMS, NOT LEAGUES, and that is not a shortcut. Listing
   * someone's leagues needs their Fantrax Secret ID, which is a credential and
   * does not belong in an import box; a league id is public, so the flow asks
   * for the league and then which team is theirs. `supportsDiscovery` is true
   * because the import UI can populate a pickable list from an identifier,
   * which is exactly what that flag gates.
   *
   * NFL, NCAAF and MLB: resolve roster IDs against the three player maps.
   * A tied or empty result refuses to guess. Public MLB scoring/roster/player
   * evidence is captured in tests/fixtures/fantrax/mlb-points-public.json.
   *
   * NBA and NHL (2026-10-19): detected the same way, against `getPlayerIds?sport=NBA|NHL`; seasons
   * keyed by the year they begin; lineup slots mapped onto lib/nba-roster / lib/nhl-roster; minors
   * carried as taxi. Verified 2026-10-26 against real public pre-draft NBA and NHL leagues
   * (tests/fixtures/fantrax/*-public-2026.json); rosters, minors and IR remain unproven because
   * those leagues had not drafted — contracts/fantrax/GAPS.md F-04.
   */
  { provider: 'fantrax', label: 'Fantrax', available: true, supportsDiscovery: true, supportedSports: ['NFL', 'NCAAF', 'MLB', 'NBA', 'NHL', 'NCAAB', 'SOCCER'] },
  /*
   * mfl: FLIPPED 2026-08-27 with the missing piece built. The adapter, the fetch
   * service, the pipeline entry and the storage column all existed; what did not
   * was anywhere to type the API key `MflLeagueFetchService` requires — so
   * `getMflAuthForUser` threw on every import. `MflApiKeyConnection` in
   * Settings → Connected Accounts saves one, through the endpoint that already
   * encrypted it.
   *
   * ⚠ THE KEY IS REQUIRED FOR EVERY LEAGUE, NOT JUST PRIVATE ONES. MFL's export
   * API takes `APIKEY` on every call this service makes, so there is no
   * public-league shortcut and the tile must name the setup step the way ESPN's
   * does.
   *
   * ⚠ AND THIS IS THE ONE FLAG HERE NOT VERIFIED AGAINST A REAL LEAGUE.
   * Fantrax and Fleaflicker were both proven end to end before they flipped;
   * MFL cannot be, because the verification needs a key nobody on this side
   * holds. It is flipped on the same standard ESPN was held to — the missing
   * piece is built, and the failure path already names the fix in the user's
   * terms ("Save your MFL API key in League Sync before importing").
   */
  { provider: 'mfl', label: 'MyFantasyLeague (MFL)', available: true, supportedSports: ['NFL'] },
  /*
   * fleaflicker: FLIPPED 2026-08-27 with the missing piece built, not to unblock
   * anything. The blocker was never the adapter — it was that no field in the
   * main import flow accepted a Fleaflicker league id, so the only path in was
   * an orphaned page nothing linked to.
   *
   * ⚠ IT NEEDS NO CREDENTIAL AT ALL, which is what makes it the cheapest of the
   * six. `fetchFleaflickerLeagueForImport(sourceId)` takes one argument and
   * calls a public JSON API — no OAuth, no cookie, no key. Verified end to end
   * against a real league before this flag moved: league 206154 fetched and
   * normalised to "Jackpot Dynasty League", 16 teams, NFL, 2026.
   *
   * No discovery: listing someone's leagues would need an account identifier
   * Fleaflicker does not expose publicly, so the flow takes a league id the
   * same way ESPN does.
   */
  { provider: 'fleaflicker', label: 'Fleaflicker', available: true, supportedSports: ['NFL'] },
];

/** The shortest name a sentence can use for a platform (the option labels are for menus). */
const SHORT_LABEL: Partial<Record<ImportProvider, string>> = { mfl: 'MFL' };

/**
 * "Sleeper, ESPN, Fantrax, MFL or Fleaflicker" — every platform a league can be imported from TODAY,
 * read from `available` above.
 *
 * 🛑 ONE LIST, BECAUSE THE COPIES DISAGREED (2026-09-29 UI audit). The nav card and the read-only tip
 * said "Sleeper, ESPN or Yahoo", the welcome tour named Yahoo too, and the home card named Fantrax,
 * MFL and Fleaflicker instead — while Yahoo is unavailable ("Coming soon" on the importer). Every
 * sentence that names platforms reads this, so flipping a platform's `available` updates them all.
 */
export function availableImportPlatformsPhrase(
  conjunction: 'or' | 'and' = 'or',
  include: (provider: ImportProvider) => boolean = () => true,
): string {
  const names = IMPORT_PROVIDER_UI_OPTIONS.filter((o) => o.available && include(o.provider)).map((o) => SHORT_LABEL[o.provider] ?? o.label);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]}`;
}

/**
 * The status a marketing or onboarding surface shows for a platform.
 *
 * ⚠ DERIVED FROM `available`, NOT STORED BESIDE IT. A second field would be a second fact about the
 * same thing, and the whole point of this file is that there is one. `live` is exactly
 * `available: true` — the same flag the import API routes refuse on — so a page can never call a
 * platform live that the backend will turn away.
 */
type ImportPlatformStatus = 'live' | 'coming_soon';

export type ImportPlatform = {
  provider: ImportProvider;
  /** Short display name for chips and sentences ("MFL", not "MyFantasyLeague (MFL)"). */
  name: string;
  /** Full menu label. */
  label: string;
  status: ImportPlatformStatus;
  supportedSports: readonly ImportSupportedSport[];
};

/**
 * Why a coming-soon platform is not live yet, in the user's terms. Only platforms with a reason a
 * customer should hear are listed; the rest fall back to a plain "coming soon".
 */
const COMING_SOON_REASON: Partial<Record<ImportProvider, string>> = {
  yahoo: "we're testing our new Yahoo connection",
};

/** Every platform, in config order, with its status. The list every surface should render from. */
export function getImportPlatforms(): ImportPlatform[] {
  return IMPORT_PROVIDER_UI_OPTIONS.map((o) => ({
    provider: o.provider,
    name: SHORT_LABEL[o.provider] ?? o.label,
    label: o.label,
    status: o.available ? 'live' : 'coming_soon',
    supportedSports: o.supportedSports,
  }));
}

export function getImportPlatformStatus(provider: ImportProvider): ImportPlatformStatus {
  return isImportProviderAvailable(provider) ? 'live' : 'coming_soon';
}

/**
 * The one friendly sentence for "you tried a platform that is not live". Used by the API routes that
 * refuse a coming-soon provider, so the refusal reads as a status rather than an error.
 */
export function importComingSoonMessage(provider: ImportProvider): string {
  const name = SHORT_LABEL[provider] ?? getImportProviderLabel(provider);
  const reason = COMING_SOON_REASON[provider];
  // The refused platform is never in its own "you can import from" list — even if a caller's view of
  // availability (a test spy, a stale flag) disagrees with the config this list is read from.
  const others = IMPORT_PROVIDER_UI_OPTIONS.filter((o) => o.available && o.provider !== provider).map(
    (o) => SHORT_LABEL[o.provider] ?? o.label,
  );
  const alternatives =
    others.length === 0
      ? ''
      : ` You can import from ${others.length === 1 ? others[0] : `${others.slice(0, -1).join(', ')} or ${others[others.length - 1]}`} today.`;
  return reason ? `${name} import is coming soon — ${reason}.${alternatives}` : `${name} import is coming soon.${alternatives}`;
}

export function getImportProviderLabel(provider: ImportProvider): string {
  return IMPORT_PROVIDER_UI_OPTIONS.find((o) => o.provider === provider)?.label ?? provider;
}

export function isImportProviderAvailable(provider: ImportProvider): boolean {
  return IMPORT_PROVIDER_UI_OPTIONS.some((o) => o.provider === provider && o.available);
}

export function supportsImportProviderDiscovery(provider: ImportProvider): boolean {
  return IMPORT_PROVIDER_UI_OPTIONS.some(
    (o) => o.provider === provider && o.available && o.supportsDiscovery === true,
  );
}

/** The sports `provider` imports: for everyone, or with `preview` for an account on the preview list. */
export function getImportProviderSupportedSports(
  provider: ImportProvider,
  { preview = false }: { preview?: boolean } = {},
): readonly ImportSupportedSport[] {
  const option = IMPORT_PROVIDER_UI_OPTIONS.find((o) => o.provider === provider);
  return [...(option?.supportedSports ?? []), ...(preview ? option?.previewSports ?? [] : [])];
}

type ImportSportCheck =
  | { ok: true; sport: ImportSupportedSport }
  | { ok: false; reason: 'missing' | 'unsupported'; message: string };

/**
 * May a league of `sport` be imported from `provider`? Read from `supportedSports` above.
 *
 * 🛑 `supportedSports` WAS DISPLAY-ONLY. The import page printed "Yahoo · NFL" while the Yahoo
 * fetch read NBA, MLB and NHL leagues too and the pipeline imported whatever came back. This is
 * the enforcement, called by `runImportedLeagueNormalizationPipeline` for every provider, so the
 * list a manager is shown and the list the importer accepts are the same list.
 *
 * A missing sport is refused, never defaulted: a league of unknown sport imported as NFL is a
 * basketball league with football rules.
 */
/** Every sport AllFantasy runs leagues for. A league in any other sport has nowhere to go. */
const IMPORT_RUNNABLE_SPORTS: readonly ImportSupportedSport[] = ['NFL', 'NCAAF', 'MLB', 'NBA', 'NHL', 'NCAAB', 'SOCCER'];

/**
 * The looser gate for the live importers that are not held to their `supportedSports` list
 * (Sleeper, ESPN, MFL, Fantrax, Fleaflicker): refuse only a league in a sport AllFantasy does not run
 * at all, or one that does not say its sport. Owner decision 2026-10-25 ("use your judgment"):
 * NBA / NHL / MLB leagues those importers already accept keep importing, while a Sleeper esports
 * league no longer lands as a broken or football league.
 */
export function checkImportSportRunnable(
  provider: ImportProvider,
  sport: string | null | undefined,
): ImportSportCheck {
  const label = getImportProviderLabel(provider);
  const normalized = typeof sport === 'string' ? sport.trim().toUpperCase() : '';
  if (!normalized) {
    return {
      ok: false,
      reason: 'missing',
      message: `${label} did not say which sport this league is, so it was not imported. Nothing was saved.`,
    };
  }
  // Soccer imports need a provider-specific mapping. Fantrax has one from its captured scoring groups.
  if (normalized === 'SOCCER') return checkImportSportSupported(provider, normalized);
  if (!(IMPORT_RUNNABLE_SPORTS as readonly string[]).includes(normalized)) {
    return {
      ok: false,
      reason: 'unsupported',
      message: `AllFantasy runs ${IMPORT_RUNNABLE_SPORTS.join(', ')} leagues — this ${label} league is ${normalized}, so it was not imported. Nothing was saved.`,
    };
  }
  return { ok: true, sport: normalized as ImportSupportedSport };
}

export function checkImportSportSupported(
  provider: ImportProvider,
  sport: string | null | undefined,
  options: { preview?: boolean } = {},
): ImportSportCheck {
  const label = getImportProviderLabel(provider);
  const normalized = typeof sport === 'string' ? sport.trim().toUpperCase() : '';
  if (!normalized) {
    return {
      ok: false,
      reason: 'missing',
      message: `${label} did not say which sport this league is, so it was not imported. Nothing was saved.`,
    };
  }
  const supported = getImportProviderSupportedSports(provider, options);
  if (!(supported as readonly string[]).includes(normalized)) {
    const list = supported.length > 0 ? supported.join(', ') : 'no sports';
    return {
      ok: false,
      reason: 'unsupported',
      message: `${label} imports support ${list} leagues right now — this league is ${normalized}, so it was not imported. Nothing was saved.`,
    };
  }
  return { ok: true, sport: normalized as ImportSupportedSport };
}
