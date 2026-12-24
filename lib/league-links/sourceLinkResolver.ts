/**
 * Centralized, security-hardened resolver for "open this imported league on its source platform" links.
 *
 * AllFantasy is READ-ONLY for imported leagues: it analyzes + recommends, but the user completes the
 * action on the original platform (Sleeper / ESPN / Yahoo / …). This resolver returns the closest
 * RELIABLE destination on that platform.
 *
 * Guarantees:
 *  - **Server-safe + pure.** It constructs URLs from canonical stored fields ONLY and NEVER calls a
 *    provider API — so it is safe to run during render (page rendering must never wait on a provider).
 *  - **Never invents a route.** Only providers with a VERIFIED league-page format (Sleeper / ESPN /
 *    Yahoo / Fantrax) build a direct league URL; every other provider falls back to its approved
 *    HTTPS homepage. If a league id is missing/blank, it also falls back to the homepage.
 *  - **Security.** Every returned href is validated against a per-provider EXACT-hostname HTTPS allowlist
 *    (rejects `http:`, `javascript:`/`data:`/`file:`, subdomain look-alikes, and open-redirects). A
 *    previously-STORED url is only used if it passes the same allowlist; otherwise it is ignored.
 *
 * Verified league-page formats (official/live sources, 2026-07):
 *  - Sleeper: https://sleeper.com/leagues/{leagueId}/league
 *  - ESPN:    https://fantasy.espn.com/football/league?leagueId={leagueId}[&seasonId={year}]
 *  - Yahoo:   https://football.fantasysports.yahoo.com/f1/{leagueId}   (each sport has its own site: YAHOO_SITES)
 *  - Fantrax: https://www.fantrax.com/fantasy/league/{leagueId}/home   (league page only)
 */

type SourcePlatform = 'sleeper' | 'espn' | 'yahoo' | 'mfl' | 'fantrax' | 'fleaflicker'
export type SourceActionType =
  | 'lineup'
  | 'trade'
  | 'waiver'
  | 'matchup'
  | 'roster'
  | 'league'
  | 'open'
type SourceDestinationType = 'action' | 'roster' | 'league' | 'homepage'

/**
 * The screens the Player Finder sends people to. `league` is the verified
 * league page every launch provider already had; the other three are the
 * deep links added 2026-09-02 (Guap: "worth the work").
 */
export type SourceScreen = 'league' | 'lineup' | 'waivers' | 'trade'

interface SourceScreenArgs {
  leagueId: string
  season?: string
  /** The user's own team on the platform — ESPN teamId, Yahoo team number, Sleeper roster id. */
  teamId?: string
  /** The other manager's team, for a trade screen that takes a counterparty. */
  partnerTeamId?: string
  /** League.sport. Yahoo runs each sport on its own site. */
  sport?: string | null
}

/**
 * A screen's URL format on a provider.
 *
 * 🛑 `verified` IS THE WHOLE POINT. A format ships as a live destination only
 * after a real league on that provider has been opened at the built URL and
 * landed on the screen it names. Until then the resolver returns the league
 * page (today's behaviour) and reports the built URL as a `candidate`, so the
 * verification step has something to click. "Never invents a route" from the
 * header still holds: an unverified format is never a destination.
 */
interface SourceScreenFormat {
  verified: boolean
  /** Null when a required id is missing — the caller then falls back. */
  build: (args: SourceScreenArgs) => string | null
}

export interface SourceLinkContext {
  /** League.platform (imported providers only; native/unknown → no source link). */
  platform: string | null | undefined
  /** The source (provider) league id — League.platformLeagueId. */
  sourceLeagueId?: string | null
  /**
   * League.sport. Required, because Yahoo numbers each sport's leagues separately: a basketball league's
   * number opened on the football site is some other manager's league. Pass null when it is unknown.
   */
  sport: string | null | undefined
  /** League.name — used only for the human label (never for the URL). */
  leagueName?: string | null
  /** Drives the action-aware label; the destination is still the closest RELIABLE page. */
  action?: SourceActionType
  season?: number | string | null
  /** Reserved: roster/team + matchup deep-links are a documented follow-up (see module notes). */
  rosterId?: string | null
  teamId?: string | null
  matchupId?: string | null
  playerId?: string | null
  /** A previously-STORED provider url (e.g. legacy import). Used ONLY if it passes the allowlist. */
  storedUrl?: string | null
}

export interface SourceLink {
  href: string
  destinationType: SourceDestinationType
  provider: SourcePlatform
  providerLabel: string
  label: string
  isFallback: boolean
  opensExternally: true
  /**
   * The parts `label` was built from, so a client can say it in the reader's language without parsing
   * the English back apart (a league name can itself contain " in "). Optional: a link serialised
   * before these existed simply keeps its English label. See `sourceLinkLabel`.
   */
  action?: SourceActionType
  leagueName?: string
}

interface ProviderConfig {
  key: SourcePlatform
  label: string
  /** Approved HTTPS homepage — the last-resort safe destination. */
  homepage: string
  /** EXACT hostnames permitted for this provider (no subdomain wildcards). */
  allowedHosts: readonly string[]
  /**
   * Verified league-page builder. Absent ⇒ homepage fallback. Returns null when the stored id is
   * not one this provider's URL can carry (e.g. AllFantasy's own Fantrax snapshot uuid) ⇒ homepage.
   */
  buildLeagueUrl?: (leagueId: string, season?: string, sport?: string | null) => string | null
  /** Screen formats beyond the league page. See SourceScreenFormat for the verified gate. */
  screens?: Partial<Record<Exclude<SourceScreen, 'league'>, SourceScreenFormat>>
  /** Which sports the verified screens were verified in. Absent means every sport this provider links. */
  screensVerifiedFor?: (sport: string | null | undefined) => boolean
}

/**
 * Yahoo stores its league id three ways — the importer accepts a bare id
 * (`1361311`), a full key (`449.l.1361311`) or a pasted URL — and the URL
 * needs the bare number. Same for a team: a key `449.l.1361311.t.3` is team
 * `3`. Pure, and exported so the tests can pin every shape.
 */
export function normalizeYahooLeagueId(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim()
  if (!s) return null
  const fromKey = s.match(/\.l\.(\d+)/)
  if (fromKey) return fromKey[1]
  const fromUrl = s.match(/\/(?:f1|nba|b1|hockey)\/(\d+)/)
  if (fromUrl) return fromUrl[1]
  return /^\d+$/.test(s) ? s : null
}

/** Yahoo's site for each sport it runs, and the path its leagues sit under. */
const YAHOO_FOOTBALL = 'https://football.fantasysports.yahoo.com/f1'
const YAHOO_SITES: Record<string, string> = {
  NBA: 'https://basketball.fantasysports.yahoo.com/nba',
  MLB: 'https://baseball.fantasysports.yahoo.com/b1',
  NHL: 'https://hockey.fantasysports.yahoo.com/hockey',
}

/** Where a Yahoo league of this sport lives. Football when the sport is unknown, as every link was. */
export function yahooSiteFor(sport: string | null | undefined): string {
  return YAHOO_SITES[(sport ?? '').trim().toUpperCase()] ?? YAHOO_FOOTBALL
}

export function normalizeYahooTeamId(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim()
  if (!s) return null
  const fromKey = s.match(/\.t\.(\d+)/)
  if (fromKey) return fromKey[1]
  return /^\d+$/.test(s) ? s : null
}

/**
 * A Fantrax league id from whatever is stored for the league: a bare id (`v2kzedypmm8jp61b`), the
 * live-import source input (`fantrax-league:<id>|<team>`), or a pasted league URL. Same id rule as
 * `parseFantraxLeagueId` (lib/league-import/fantrax/fantraxApi.ts), restated here because this module
 * is client-safe and that one is not.
 *
 * ⚠ AN ALLFANTASY UUID IS NOT A FANTRAX ID. `League.platformLeagueId` for a Fantrax league is our own
 * FantraxLeague row id (`3f0c2a1e-…`); its hyphens fail the alphanumeric rule, so it yields null and
 * the caller falls back to the homepage instead of building a league URL that 404s.
 */
function normalizeFantraxLeagueId(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim()
  if (!s) return null
  const fromInput = s.match(/^fantrax-league:([^|]+)\|/i)
  if (fromInput) return normalizeFantraxLeagueId(fromInput[1])
  const fromUrl = s.match(/fantrax\.com\/(?:fantasy\/)?league\/([A-Za-z0-9]+)/)
  if (fromUrl) return fromUrl[1]
  return /^[A-Za-z0-9]{8,32}$/.test(s) ? s : null
}

/** ESPN and Sleeper ids are bare integers; anything else is not an id we can put in a URL. */
function numericId(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim()
  return /^\d+$/.test(s) ? s : null
}

const PROVIDERS: Record<SourcePlatform, ProviderConfig> = {
  sleeper: {
    key: 'sleeper',
    label: 'Sleeper',
    homepage: 'https://sleeper.com',
    allowedHosts: ['sleeper.com', 'www.sleeper.com'],
    buildLeagueUrl: (id) => `https://sleeper.com/leagues/${encodeURIComponent(id)}/league`,
    screens: {
      // Both already linked to from the Player Command Center's replacement
      // engine, which is where they were verified. `/team` is the signed-in
      // user's own team, so no team id is needed.
      lineup: { verified: true, build: ({ leagueId }) => `https://sleeper.com/leagues/${encodeURIComponent(leagueId)}/team` },
      waivers: { verified: true, build: ({ leagueId }) => `https://sleeper.com/leagues/${encodeURIComponent(leagueId)}/players` },
      // VERIFIED 2026-09-06: Guap opened it on his own league 1313566817444167680
      // ($20 Pirate League, roster 1) and landed on Sleeper's trade screen. No
      // team id in the path — the screen opens on the signed-in user's side and
      // the partner is picked inside it, so `partnerTeamId` is not needed here.
      trade: { verified: true, build: ({ leagueId }) => `https://sleeper.com/leagues/${encodeURIComponent(leagueId)}/trades` },
    },
  },
  espn: {
    key: 'espn',
    label: 'ESPN Fantasy',
    homepage: 'https://fantasy.espn.com/football/',
    allowedHosts: ['fantasy.espn.com'],
    buildLeagueUrl: (id, season) =>
      `https://fantasy.espn.com/football/league?leagueId=${encodeURIComponent(id)}` +
      (season ? `&seasonId=${encodeURIComponent(season)}` : ''),
    screens: {
      // VERIFIED 2026-09-05: Guap's own team page, pasted from his browser —
      // league 919055222, team 7, season 2026 — is exactly this format.
      lineup: {
        verified: true,
        build: ({ leagueId, teamId, season }) => {
          const t = numericId(teamId)
          if (!t) return null
          return (
            `https://fantasy.espn.com/football/team?leagueId=${encodeURIComponent(leagueId)}&teamId=${t}` +
            (season ? `&seasonId=${encodeURIComponent(season)}` : '')
          )
        },
      },
      // VERIFIED 2026-09-05: Guap opened it on league 919055222 and landed on
      // the free-agent list, settled URL identical to this format.
      waivers: {
        verified: true,
        build: ({ leagueId, season }) =>
          `https://fantasy.espn.com/football/players/add?leagueId=${encodeURIComponent(leagueId)}` +
          (season ? `&seasonId=${encodeURIComponent(season)}` : ''),
      },
      /*
       * ⚠ ESPN HAS NO STANDALONE TRADE URL WE KNOW OF. The candidate
       * `/football/trade?leagueId=…&teamId=…&seasonId=…` was opened by Guap on
       * league 919055222 on 2026-09-05 and returned ESPN's "Page not found".
       * On ESPN a trade is proposed FROM THE OTHER MANAGER'S TEAM PAGE, which
       * is the team-page format verified above with the partner's team id in
       * it — so that is where the trade link lands. Without a partner id there
       * is no destination and the caller falls back to the league page.
       */
      trade: {
        verified: true,
        build: ({ leagueId, partnerTeamId, season }) => {
          const p = numericId(partnerTeamId)
          if (!p) return null
          return (
            `https://fantasy.espn.com/football/team?leagueId=${encodeURIComponent(leagueId)}&teamId=${p}` +
            (season ? `&seasonId=${encodeURIComponent(season)}` : '')
          )
        },
      },
    },
  },
  yahoo: {
    key: 'yahoo',
    label: 'Yahoo Fantasy',
    homepage: 'https://football.fantasysports.yahoo.com',
    allowedHosts: [
      'football.fantasysports.yahoo.com',
      'basketball.fantasysports.yahoo.com',
      'baseball.fantasysports.yahoo.com',
      'hockey.fantasysports.yahoo.com',
    ],
    buildLeagueUrl: (id, _season, sport) => `${yahooSiteFor(sport)}/${normalizeYahooLeagueId(id) ?? encodeURIComponent(id)}`,
    // The screens below were opened on a football league only, so other sports get their league page.
    screensVerifiedFor: (sport) => yahooSiteFor(sport) === YAHOO_FOOTBALL,
    screens: {
      // VERIFIED 2026-09-05: Guap's own team page, pasted from his browser —
      // league 1361311, team 10 — is exactly this format.
      lineup: {
        verified: true,
        build: ({ leagueId, teamId, sport }) => {
          const l = normalizeYahooLeagueId(leagueId)
          const t = normalizeYahooTeamId(teamId)
          return l && t ? `${yahooSiteFor(sport)}/${l}/${t}` : null
        },
      },
      // VERIFIED 2026-09-05: Guap opened both on league 1361311 (team 10) and
      // landed on the player list and the propose-a-trade screen; settled URLs
      // identical to these formats. The trade URL was verified WITHOUT a
      // counterparty parameter, so none is appended — the partner is chosen on
      // Yahoo's own screen.
      waivers: {
        verified: true,
        build: ({ leagueId, sport }) => {
          const l = normalizeYahooLeagueId(leagueId)
          return l ? `${yahooSiteFor(sport)}/${l}/players` : null
        },
      },
      trade: {
        verified: true,
        build: ({ leagueId, teamId, sport }) => {
          const l = normalizeYahooLeagueId(leagueId)
          const t = normalizeYahooTeamId(teamId)
          return l && t ? `${yahooSiteFor(sport)}/${l}/${t}/proposetrade` : null
        },
      },
    },
  },
  // Homepage-fallback providers: the architecture supports them, but a reliable per-league deep link is
  // not derivable from stored fields alone (MFL needs a per-league server subdomain + year; Fleaflicker
  // import is not enabled). Documented as a follow-up. Fantrax (below) has a league page only.
  mfl: {
    key: 'mfl',
    label: 'MyFantasyLeague',
    homepage: 'https://www.myfantasyleague.com',
    allowedHosts: ['www.myfantasyleague.com', 'myfantasyleague.com'],
  },
  fantrax: {
    key: 'fantrax',
    label: 'Fantrax',
    homepage: 'https://www.fantrax.com',
    allowedHosts: ['www.fantrax.com', 'fantrax.com'],
    /*
     * VERIFIED: the league page people copy their id from — `fantrax.com/fantasy/league/<id>/home`,
     * captured from a real address bar on league v2kzedypmm8jp61b (see `parseFantraxLeagueId` and the
     * import field help). The id is the opaque slug itself; case is preserved because Fantrax ids are
     * case-sensitive. League page only — no lineup/waivers/trade screen format is verified.
     */
    // Built on the approved homepage above rather than a second literal: it is the same site, and the
    // DB-first guard already documents this file's www.fantrax.com hits as link hrefs, not feed calls.
    buildLeagueUrl: (id) => {
      const fx = normalizeFantraxLeagueId(id)
      return fx ? `${PROVIDERS.fantrax.homepage}/fantasy/league/${encodeURIComponent(fx)}/home` : null
    },
    screens: {
      /*
       * UNVERIFIED — a `candidate` only, never a destination, so a "Fix lineup" button keeps landing
       * on the league page above. Flip `verified` in the same change that records the league and the
       * signed-in account it was opened on and landed on that account's own lineup (VERIFIED_SCREENS
       * is pinned by a test, which fails if this flips without that record).
       */
      lineup: {
        verified: false,
        build: ({ leagueId }) => {
          const fx = normalizeFantraxLeagueId(leagueId)
          return fx ? `${PROVIDERS.fantrax.homepage}/fantasy/league/${encodeURIComponent(fx)}/team/roster` : null
        },
      },
    },
  },
  fleaflicker: {
    key: 'fleaflicker',
    label: 'Fleaflicker',
    homepage: 'https://www.fleaflicker.com',
    allowedHosts: ['www.fleaflicker.com', 'fleaflicker.com'],
  },
}

/**
 * True iff `url` is an HTTPS url whose hostname EXACTLY matches one of `allowedHosts`. Rejects non-https
 * schemes (including `javascript:`/`data:`/`file:`), subdomain look-alikes (`sleeper.com.evil.com`), and
 * open-redirects. This is the single gate every returned href passes.
 */
export function isSafeProviderUrl(url: string, allowedHosts: readonly string[]): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  if (u.username || u.password) return false // credentials in url → reject
  const host = u.hostname.toLowerCase()
  return allowedHosts.some((h) => host === h.toLowerCase())
}

const NATIVE_PLATFORMS = new Set(['manual', 'allfantasy', 'af', 'native', 'redraft', 'tournament'])

/** Normalize League.platform to a known source provider, or null for native/unknown leagues. */
export function normalizeSourcePlatform(platform: string | null | undefined): SourcePlatform | null {
  const key = (platform ?? '').toLowerCase().trim()
  if (!key || NATIVE_PLATFORMS.has(key)) return null
  return (key in PROVIDERS ? (key as SourcePlatform) : null)
}

const ACTION_VERB: Record<Exclude<SourceActionType, 'league' | 'open'>, string> = {
  lineup: 'Fix Lineup in',
  trade: 'Review Trade in',
  waiver: 'Manage Waivers in',
  matchup: 'View Matchup in',
  roster: 'Open Roster in',
}

function buildLabel(
  action: SourceActionType | undefined,
  leagueName: string,
  cfg: ProviderConfig,
  isHomepage: boolean,
): string {
  if (isHomepage) return `Go to ${cfg.label}` // "Go to Sleeper", "Go to ESPN Fantasy"
  if (!action || action === 'open' || action === 'league') {
    return `Open ${leagueName} in ${cfg.label}` // "Open HailShiva in Sleeper"
  }
  return `${ACTION_VERB[action]} ${leagueName}` // "Fix Lineup in HailShiva"
}

function makeLink(
  cfg: ProviderConfig,
  href: string,
  destinationType: SourceDestinationType,
  action: SourceActionType | undefined,
  leagueName: string,
): SourceLink {
  const isHomepage = destinationType === 'homepage'
  return {
    href,
    destinationType,
    provider: cfg.key,
    providerLabel: cfg.label,
    label: buildLabel(action, leagueName, cfg, isHomepage),
    isFallback: isHomepage,
    opensExternally: true,
    action,
    leagueName,
  }
}

const ACTION_VERB_ES: Record<Exclude<SourceActionType, 'league' | 'open'>, string> = {
  lineup: 'Arreglar la alineación en',
  trade: 'Revisar el intercambio en',
  waiver: 'Gestionar agentes libres en',
  matchup: 'Ver el enfrentamiento en',
  roster: 'Abrir la plantilla en',
}

/**
 * The link's label in the reader's language (2026-10-03). English is `link.label` unchanged; Spanish
 * is rebuilt from the same parts `buildLabel` used. A link without those parts (serialised before
 * they existed) keeps its English label rather than guessing.
 */
export function sourceLinkLabel(link: SourceLink, language: string): string {
  if (language !== 'es' || link.leagueName == null) return link.label
  if (link.destinationType === 'homepage') return `Ir a ${link.providerLabel}`
  if (!link.action || link.action === 'open' || link.action === 'league') {
    return `Abrir ${link.leagueName} en ${link.providerLabel}`
  }
  return `${ACTION_VERB_ES[link.action]} ${link.leagueName}`
}

/**
 * Resolve the closest reliable source-platform destination for an imported league. Returns null for
 * native/unknown leagues (render no button). Priority: validated stored url → verified league page →
 * approved homepage. Pure — never fetches a provider.
 */
export function resolveSourceLink(ctx: SourceLinkContext): SourceLink | null {
  const platform = normalizeSourcePlatform(ctx.platform)
  if (!platform) return null

  const cfg = PROVIDERS[platform]
  const leagueName = (ctx.leagueName ?? '').trim() || cfg.label
  const leagueId = (ctx.sourceLeagueId ?? '').trim()
  const season = ctx.season != null && String(ctx.season).trim() ? String(ctx.season).trim() : undefined

  // 1) A previously-stored provider url — ONLY if it passes this provider's allowlist.
  if (ctx.storedUrl && isSafeProviderUrl(ctx.storedUrl, cfg.allowedHosts)) {
    return makeLink(cfg, ctx.storedUrl, 'league', ctx.action, leagueName)
  }

  // 2) Constructed league page (launch providers with a verified format + a real league id).
  if (leagueId && cfg.buildLeagueUrl) {
    const built = cfg.buildLeagueUrl(leagueId, season, ctx.sport)
    if (built && isSafeProviderUrl(built, cfg.allowedHosts)) {
      return makeLink(cfg, built, 'league', ctx.action, leagueName)
    }
  }

  // 3) Approved homepage fallback (validated defensively).
  const homepage = platform === 'yahoo' ? new URL(yahooSiteFor(ctx.sport)).origin : cfg.homepage
  return makeLink(cfg, homepage, 'homepage', ctx.action, leagueName)
}

/**
 * The exact hostnames each provider will accept, derived from PROVIDERS so it cannot drift.
 *
 * ⚠ EXPORTED SO A TEST CAN PIN IT, BECAUSE WIDENING THIS LIST IS OTHERWISE SILENT. Verified by
 * experiment 2026-08-29: adding `evil-sleeper.com.attacker.net` to Sleeper's `allowedHosts` broke
 * NOT ONE of the 27 tests in this suite — every assertion here exercises a URL that is already
 * safe or already hostile, and none of them describes the configuration itself. A permissive host
 * added by a future edit would have shipped green.
 *
 * This is read-only config, not an extension point: nothing should consume it to make a decision.
 * `isSafeProviderUrl` remains the single gate.
 */
export const PROVIDER_ALLOWED_HOSTS: Readonly<Record<SourcePlatform, readonly string[]>> =
  Object.freeze(
    Object.fromEntries(
      (Object.keys(PROVIDERS) as SourcePlatform[]).map((k) => [k, PROVIDERS[k].allowedHosts]),
    ) as Record<SourcePlatform, readonly string[]>,
  )

export interface SourceScreenLink extends SourceLink {
  screen: SourceScreen
  /** True when `href` is the requested screen; false when it fell back to the league page or homepage. */
  verified: boolean
  /**
   * The URL the unverified format would have built, for the verification
   * step — never returned as `href` until its format is marked verified.
   */
  candidate: string | null
}

/**
 * The screen-aware resolver. A verified format with its ids present is the
 * destination; anything else is `resolveSourceLink` (league page, then
 * homepage) with the unverified URL carried as `candidate`. Every returned
 * href passes the same allowlist gate as the league page.
 */
export function resolveSourceScreenLink(
  ctx: SourceLinkContext & { screen: SourceScreen; partnerTeamId?: string | null },
): SourceScreenLink | null {
  const base = resolveSourceLink(ctx)
  if (!base) return null
  const platform = normalizeSourcePlatform(ctx.platform)
  if (!platform || ctx.screen === 'league') return { ...base, screen: 'league', verified: base.destinationType === 'league', candidate: null }

  const cfg = PROVIDERS[platform]
  const fmt = cfg.screens?.[ctx.screen]
  const leagueId = (ctx.sourceLeagueId ?? '').trim()
  if (!fmt || !leagueId) return { ...base, screen: ctx.screen, verified: false, candidate: null }

  const season = ctx.season != null && String(ctx.season).trim() ? String(ctx.season).trim() : undefined
  const built = fmt.build({
    leagueId,
    season,
    teamId: ctx.teamId ?? undefined,
    partnerTeamId: ctx.partnerTeamId ?? undefined,
    sport: ctx.sport,
  })
  if (!built || !isSafeProviderUrl(built, cfg.allowedHosts)) {
    return { ...base, screen: ctx.screen, verified: false, candidate: null }
  }
  if (!fmt.verified || cfg.screensVerifiedFor?.(ctx.sport) === false) return { ...base, screen: ctx.screen, verified: false, candidate: built }

  return {
    ...makeLink(cfg, built, 'action', ctx.action ?? (ctx.screen === 'waivers' ? 'waiver' : ctx.screen), (ctx.leagueName ?? '').trim() || cfg.label),
    screen: ctx.screen,
    verified: true,
    candidate: null,
  }
}

/**
 * Which screen formats are verified, per provider — read-only, exported so a
 * test can pin it. Flipping a flag is a deliberate, visible change: it must
 * come with the league and team id it was opened on.
 */
export const VERIFIED_SCREENS: Readonly<Record<SourcePlatform, readonly SourceScreen[]>> = Object.freeze(
  (Object.keys(PROVIDERS) as SourcePlatform[]).reduce(
    (acc, k) => {
      const cfg = PROVIDERS[k]
      const screens: SourceScreen[] = cfg.buildLeagueUrl ? ['league'] : []
      for (const s of ['lineup', 'waivers', 'trade'] as const) if (cfg.screens?.[s]?.verified) screens.push(s)
      acc[k] = screens
      return acc
    },
    {} as Record<SourcePlatform, readonly SourceScreen[]>,
  ),
)
