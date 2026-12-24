import { NextRequest, NextResponse } from 'next/server'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { recordImportStarted } from '@/lib/analytics/importFunnel'
import { prisma } from '@/lib/prisma'
import { resolveProvider } from '@/lib/league-import/ImportProviderResolver'
import {
  checkImportSportSupported,
  getImportProviderLabel,
  importComingSoonMessage,
  supportsImportProviderDiscovery,
} from '@/lib/league-import/provider-ui-config'
import { isImportProviderOpenForUser, isYahooPreviewUser } from '@/lib/yahoo/yahooAvailability'
import {
  getFantraxLeagueTeams,
  parseFantraxLeagueId,
} from '@/lib/league-import/fantrax/fantraxApi'
import { lookupSleeperUser } from '@/lib/sleeper/user-lookup'
import { getUserLeagues } from '@/lib/sleeper-client'
import {
  listYahooLeaguesForAccount,
  YahooApiResponseError,
  YahooImportConnectionError,
} from '@/lib/league-import/yahoo/YahooLeagueFetchService'
import { describeYahooRejection } from '@/lib/league-import/yahoo/yahooRejection'
import {
  getTombstonedLookupKeys,
  tombstoneLookupKey,
} from '@/lib/league-delete/leagueTombstones'

/**
 * Mark the leagues this user previously deleted, so the import page can ask for
 * confirmation instead of silently re-importing something they threw away.
 *
 * ⚠ `platformLeagueId` IS NOT ALWAYS `sourceId`. Fantrax's sourceId is
 * `fantrax-league:<leagueId>|<teamName>` — matching a tombstone against that
 * whole string would never hit, and the flag would silently never appear for
 * Fantrax. Every caller therefore passes an explicit accessor for the
 * provider's own league id rather than letting this reach for `sourceId`.
 *
 * Fails OPEN: if the tombstone lookup throws, discovery still returns its
 * leagues with the flag absent. A discovery page that 500s is a worse outcome
 * than one that omits a confirmation prompt, and the import path re-checks the
 * tombstone server-side anyway — this flag is the prompt, not the enforcement.
 */
async function markPreviouslyDeleted<T>(
  userId: string,
  platform: string,
  leagues: T[],
  getPlatformLeagueId: (league: T) => string | null | undefined,
): Promise<Array<T & { previouslyDeleted: boolean }>> {
  const withIds = leagues.map((league) => ({
    league,
    platformLeagueId: String(getPlatformLeagueId(league) ?? '').trim(),
  }))

  try {
    const suppressed = await getTombstonedLookupKeys(
      userId,
      withIds
        .filter((entry) => entry.platformLeagueId.length > 0)
        .map((entry) => ({ platform, platformLeagueId: entry.platformLeagueId })),
    )

    return withIds.map(({ league, platformLeagueId }) => ({
      ...league,
      previouslyDeleted:
        platformLeagueId.length > 0 &&
        suppressed.has(tombstoneLookupKey(platform, platformLeagueId)),
    }))
  } catch (error) {
    console.error('[api/leagues/import/discover] tombstone lookup failed', error)
    return withIds.map(({ league }) => ({ ...league, previouslyDeleted: false }))
  }
}

function normalizeSeason(raw: unknown): string {
  const currentSeason = String(new Date().getFullYear())
  if (typeof raw !== 'string') return currentSeason
  const trimmed = raw.trim()
  return trimmed || currentSeason
}

function normalizeSport(raw: unknown): string {
  if (typeof raw !== 'string') return 'nfl'
  const trimmed = raw.trim().toLowerCase()
  return trimmed || 'nfl'
}

/** Account import lists NFL and NBA; a failed sport is reported while the other remains usable. */
const SLEEPER_ACCOUNT_DISCOVERY_SPORTS = ['nfl', 'nba'] as const

function sleeperFormat(league: Awaited<ReturnType<typeof getUserLeagues>>[number]) {
  const type = league.settings?.type
  const rec = league.scoring_settings?.rec
  return {
    leagueType: type === 2 ? 'Dynasty' : type === 1 ? 'Keeper' : type === 0 ? 'Redraft' : undefined,
    receptionPoints: league.sport?.toLowerCase() === 'nfl' && typeof rec === 'number' ? rec : undefined,
  }
}

async function getSleeperLeaguesForDiscovery(userId: string, sport: string, season: string) {
  if (sport !== 'all') {
    return { leagues: await getUserLeagues(userId, sport, season), warning: null }
  }

  const results = await Promise.allSettled(
    SLEEPER_ACCOUNT_DISCOVERY_SPORTS.map((requestedSport) =>
      getUserLeagues(userId, requestedSport, season),
    ),
  )
  const leagues: Awaited<ReturnType<typeof getUserLeagues>> = []
  const failedSports: string[] = []
  let firstFailure: unknown = null
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') leagues.push(...result.value)
    else {
      failedSports.push(SLEEPER_ACCOUNT_DISCOVERY_SPORTS[index].toUpperCase())
      firstFailure ??= result.reason
    }
  })
  if (failedSports.length === SLEEPER_ACCOUNT_DISCOVERY_SPORTS.length) {
    throw firstFailure instanceof Error ? firstFailure : new Error('Sleeper league discovery failed.')
  }
  return {
    leagues,
    warning: failedSports.length
      ? `Could not check your ${failedSports.join(' and ')} leagues right now. Other leagues are shown; try again to see the rest.`
      : null,
  }
}


export async function POST(req: NextRequest) {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) {
    return auth.response
  }

  let body: {
    provider?: string
    accountIdentifier?: string
    season?: string
    sport?: string
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const provider = resolveProvider(body.provider ?? '')
  const accountIdentifier =
    typeof body.accountIdentifier === 'string' ? body.accountIdentifier.trim() : ''
  const season = normalizeSeason(body.season)
  const sport = normalizeSport(body.sport)

  if (!provider) {
    return NextResponse.json({ error: 'Unsupported import provider' }, { status: 400 })
  }

  // Yahoo in owner preview: listed accounts may discover, everyone else hears "coming soon".
  if (provider === 'yahoo' && !isImportProviderOpenForUser(provider, auth.userId)) {
    return NextResponse.json({ error: importComingSoonMessage(provider), code: 'coming_soon' }, { status: 400 })
  }

  if (provider !== 'yahoo' && !supportsImportProviderDiscovery(provider)) {
    return NextResponse.json(
      {
        error: `${getImportProviderLabel(provider)} account discovery is not available yet.`,
      },
      { status: 400 },
    )
  }

  /*
   * The sport asked for must be one this provider imports (`supportedSports`), or the list
   * would offer leagues the import then refuses. The import screens ask Yahoo for `all`: every
   * league in a sport this account may import, which for the preview list is more than football.
   */
  const yahooSports = { preview: provider === 'yahoo' && isYahooPreviewUser(auth.userId) }
  const requestedSportCheck =
    provider === 'yahoo' && sport !== 'all' ? checkImportSportSupported(provider, sport, yahooSports) : { ok: true as const }
  if (!requestedSportCheck.ok) {
    return NextResponse.json({ error: requestedSportCheck.message }, { status: 400 })
  }

  // The funnel's "import started": a supported provider, accepted. Not awaited into the answer's path.
  void recordImportStarted(auth.userId, provider, 'discover')

  // ── Yahoo: discovery reads the CONNECTED Yahoo account (OAuth use_login=1).
  // No accountIdentifier is needed or used — Yahoo scopes the list to the
  // logged-in session, so we never enumerate someone else's account.
  if (provider === 'yahoo') {
    try {
      const leagues = await listYahooLeaguesForAccount(auth.userId)
      /*
       * ⚠ A LEAGUE WITH NO SPORT USED TO PASS THIS FILTER, so an unreadable sport was listed
       * under whatever sport was asked for. It now has to name the requested sport AND be one
       * Yahoo's import supports — the same check the import itself runs.
       */
      const filtered = leagues
        .filter(
          (league) =>
            !!league.sport &&
            (sport === 'all' || league.sport.toLowerCase() === sport) &&
            checkImportSportSupported('yahoo', league.sport, yahooSports).ok,
        )
        .sort((a, b) => (b.season ?? 0) - (a.season ?? 0))
      /*
       * ⚠ AN EMPTY YAHOO LIST WAS INVISIBLE FROM BOTH SIDES. The screen showed
       * nothing and the server recorded nothing, so "Yahoo returned no leagues"
       * and "the sport filter dropped every league it returned" were the same
       * observation — and they have completely different fixes. Two counts
       * separate them.
       *
       * Counts and a sport, nothing else: league keys are the user's data and a
       * token must never reach a log line. Safe to log the count on every call
       * because it is a fixed-size fact, not a payload.
       */
      console.log(
        '[Yahoo discovery] user=%s yahoo_returned=%d after_%s_filter=%d',
        auth.userId.slice(0, 8),
        leagues.length,
        sport,
        filtered.length,
      )
      return NextResponse.json({
        provider,
        sport,
        season: null,
        account: {
          providerUserId: null,
          accountIdentifier: 'connected-yahoo-account',
          displayName: 'Your connected Yahoo account',
        },
        leagues: await markPreviouslyDeleted(
          auth.userId,
          'yahoo',
          filtered.map((league) => ({
            sourceId: league.leagueKey,
            name: league.name ?? league.leagueKey,
            sport: league.sport ? league.sport.toLowerCase() : null,
            season: league.season != null ? String(league.season) : null,
            totalTeams: league.numTeams,
          })),
          (league) => league.sourceId,
        ),
      })
    } catch (error) {
      if (error instanceof YahooImportConnectionError) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      if (error instanceof YahooApiResponseError) {
        /*
         * Logged as an error with the status attached, because this is the line
         * that was missing while a manager pressed Connect Yahoo eight times: the
         * 502s were in the request log with no message beside them, so the
         * failure was real, repeated, and unattributable.
         */
        console.error(
          '[Yahoo discovery] user=%s REJECTED yahoo_status=%d',
          auth.userId.slice(0, 8),
          error.status,
        )
        return NextResponse.json(
          { error: describeYahooRejection(error.status), yahooStatus: error.status },
          { status: 502 },
        )
      }
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Failed to discover Yahoo leagues.',
        },
        { status: 500 },
      )
    }
  }

  /*
   * ── Fantrax: the identifier is a LEAGUE, and what comes back is its TEAMS.
   *
   * ⚠ THIS IS THE ONE PROVIDER WHERE DISCOVERY DOES NOT LIST LEAGUES, and the
   * shape is deliberate. Listing someone's Fantrax leagues needs their Secret
   * ID, which is a credential we will not ask for in an import box. A league id
   * is not a credential — it is in the URL of the league page — so the flow
   * inverts: you name the league, and we ask which team is yours.
   *
   * ⚠ AND THE TEAM QUESTION IS NOT OPTIONAL. Fantrax's API will not say which
   * team belongs to the caller, and `importFantraxLeague` refuses to guess:
   * defaulting to the first roster attributes a stranger's players to them and
   * then grades trades against those players.
   */
  if (provider === 'fantrax') {
    /*
     * ── SECRET ID FIRST, when the caller has stored one.
     *
     * The league-id flow below asks for a league and then asks which team is theirs,
     * because a league id is public and says nothing about who is asking. A Secret ID
     * is the one thing Fantrax offers that identifies a PERSON: `getLeagues` is keyed
     * on it and names the teams the holder owns. So with one stored we can list their
     * leagues AND already know their team — no league id, no season, no sport, and no
     * "which team is yours" step.
     *
     * It is read from the same encrypted `leagueAuth` row every other provider uses
     * (`apiKey`, platform `fantrax`), never from the request body — a credential does
     * not belong in an import box, which is what the note below is about.
     */
    if (!accountIdentifier) {
      const { getDecryptedAuth } = await import('@/lib/league-sync-core')
      const stored = await getDecryptedAuth(auth.userId, 'fantrax').catch(() => null)
      const secretId = stored?.apiKey?.trim()
      if (!secretId) {
        return NextResponse.json(
          {
            error:
              'Connect Fantrax once with your Secret ID to list your leagues, or paste a league ID here instead.',
          },
          { status: 400 },
        )
      }

      const { getFantraxLeagues } = await import('@/lib/league-import/fantrax/fantraxApi')
      const mine = await getFantraxLeagues(secretId)
      if (!mine.ok) {
        return NextResponse.json(
          { error: mine.failure.message },
          { status: mine.failure.kind === 'not_found' ? 404 : 502 },
        )
      }
      /* ⚠ An empty answer is NOT "you own no leagues" -- getLeagues returns 200 {} for a
         mistyped Secret ID too, which is why fantraxApi documents it as ambiguous. Saying
         "no leagues" to someone with a typo would send them looking in the wrong place. */
      if (mine.data.length === 0) {
        return NextResponse.json(
          {
            error:
              'Fantrax returned nothing for that Secret ID. Check the ID is right — an empty answer here does not prove the account has no leagues.',
          },
          { status: 502 },
        )
      }

      return NextResponse.json({
        provider,
        sport: null,
        season: null,
        account: {
          providerUserId: null,
          accountIdentifier: 'connected-fantrax-account',
          displayName: 'Your Fantrax account',
        },
        /* Same `fantrax-league:<id>|<team>` contract the league-id path emits, so preview,
           commit and importFantraxLeague need no changes -- the difference is only that the
           team came from Fantrax instead of from a person clicking. */
        leagues: await markPreviouslyDeleted(
          auth.userId,
          'fantrax',
          /* ⚠ ONE ENTRY PER TEAM, NOT PER LEAGUE. A manager can own two teams in one Fantrax
             league, and `getLeagues` names both; taking `teamNames[0]` silently hid the second,
             with no way to import it. Each team imports as its own copy of the league (the
             import is keyed per team), so each is offered, named after its team. */
          mine.data.flatMap((league) => {
            const entry = (teamName: string | null) => ({
              sourceId: teamName ? `fantrax-league:${league.leagueId}|${teamName}` : `fantrax-league:${league.leagueId}`,
              name: teamName && league.teamNames.length > 1 ? `${league.leagueName} — ${teamName}` : league.leagueName,
              sport: null,
              season: null,
              totalTeams: null,
              /* Carried separately from `sourceId` on purpose: the sourceId embeds the
                 team name, so it is not the id a tombstone is keyed on. */
              fantraxLeagueId: league.leagueId,
            })
            const teams = [...new Set(league.teamNames.map((t) => t.trim()).filter(Boolean))]
            return teams.length ? teams.map(entry) : [entry(null)]
          }),
          (league) => league.fantraxLeagueId,
        ),
      })
    }

    const leagueId = parseFantraxLeagueId(accountIdentifier)
    if (!leagueId) {
      return NextResponse.json(
        {
          error:
            'Paste your Fantrax league ID, or the address of the league page. The ID is the code in the URL, like fantrax.com/fantasy/league/THIS-PART/home.',
        },
        { status: 400 },
      )
    }

    const info = await getFantraxLeagueTeams(leagueId)
    if (!info.ok) {
      /* Fantrax answers 200 with an error body, so `ok` is the only signal; a
         bad id reads as not-found rather than as a server fault. */
      return NextResponse.json(
        { error: info.failure.message },
        { status: info.failure.kind === 'not_found' ? 404 : 502 },
      )
    }

    const teams = Object.values(info.data.teamInfo ?? {})
    if (teams.length === 0) {
      return NextResponse.json(
        { error: 'Fantrax returned no teams for that league, so there is nothing to import yet.' },
        { status: 502 },
      )
    }

    const season = info.data.seasonYear != null ? String(info.data.seasonYear) : null
    return NextResponse.json({
      provider,
      sport: null,
      season,
      accountLabel: info.data.leagueName,
      account: {
        providerUserId: null,
        accountIdentifier: leagueId,
        displayName: info.data.leagueName,
      },
      /*
       * The team name round-trips in the sourceId because preview and commit are
       * stateless — `fantrax-league:<leagueId>|<teamName>` is the only place the
       * choice is carried, and FantraxLeagueFetchService parses it back out.
       */
      /* Every entry here is a TEAM in one league, so they all carry the same
         `leagueId` and therefore the same deletion flag — correct, because
         picking any of them imports that one league. */
      leagues: await markPreviouslyDeleted(
        auth.userId,
        'fantrax',
        teams.map((team) => ({
          sourceId: `fantrax-league:${leagueId}|${team.name}`,
          name: team.name,
          sport: null,
          season,
          totalTeams: teams.length,
        })),
        () => leagueId,
      ),
    })
  }

  // ── Sleeper self-discovery: with no identifier, use the caller's own linked
  // Sleeper account — this is what lets the import page show "your leagues"
  // (and the Import All button) without typing anything.
  if (!accountIdentifier && provider === 'sleeper') {
    const profile = await prisma.userProfile
      .findUnique({ where: { userId: auth.userId }, select: { sleeperUserId: true, sleeperUsername: true } })
      .catch(() => null)
    if (!profile?.sleeperUserId) {
      return NextResponse.json(
        { error: 'accountIdentifier is required (no linked Sleeper account on your profile)' },
        { status: 400 },
      )
    }
    try {
      const { leagues, warning } = await getSleeperLeaguesForDiscovery(profile.sleeperUserId, sport, season)
      return NextResponse.json({
        provider,
        sport,
        season,
        ...(warning ? { warning } : {}),
        account: {
          providerUserId: profile.sleeperUserId,
          accountIdentifier: profile.sleeperUsername ?? profile.sleeperUserId,
          displayName: profile.sleeperUsername ?? 'Your Sleeper account',
        },
        leagues: await markPreviouslyDeleted(
          auth.userId,
          'sleeper',
          leagues.map((league) => ({
            sourceId: league.league_id,
            name: league.name,
            sport: league.sport,
            season: league.season,
            status: league.status,
            totalTeams: league.total_rosters,
            isDynasty: league.settings?.type === 2,
            ...sleeperFormat(league),
            avatarUrl: league.avatar
              ? `https://sleepercdn.com/avatars/thumbs/${league.avatar}`
              : null,
          })),
          (league) => league.sourceId,
        ),
      })
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Failed to discover your Sleeper leagues.' },
        { status: 500 },
      )
    }
  }

  if (!accountIdentifier) {
    return NextResponse.json(
      { error: 'accountIdentifier is required' },
      { status: 400 },
    )
  }

  if (provider !== 'sleeper') {
    return NextResponse.json(
      {
        error: `${getImportProviderLabel(provider)} account discovery is not implemented yet.`,
      },
      { status: 400 },
    )
  }

  const sleeperUser = await lookupSleeperUser(accountIdentifier)
  if (sleeperUser.status === 'not_found') {
    return NextResponse.json(
      {
        error:
          'We could not find a Sleeper account with that username. Check the spelling, or leave the field blank to use your linked Sleeper account.',
      },
      { status: 404 },
    )
  }
  if (sleeperUser.status === 'unavailable') {
    return NextResponse.json(
      { error: 'Provider lookup is temporarily unavailable. Try again shortly.' },
      { status: 503 },
    )
  }

  /*
   * ⚠ STAMP THE LINK WHILE WE HOLD THE RESOLVED USER. The commissioner gate
   * on preview/commit requires a linked Sleeper account, but nothing in this
   * modern pipeline ever wrote one — a direct signup discovered their leagues
   * here and then failed the very next step with "Link your Sleeper account",
   * with no surface to do the linking. First-write-wins: an already-linked
   * profile is never overwritten, and a handle claimed by ANOTHER account is
   * left alone (unique constraint) — discovery still works, the gate then
   * refuses with its own message.
   */
  /*
   * 🛑 THE STAMP'S UNIQUE-VIOLATION WAS SWALLOWED, AND IT IS THE ONE FAILURE THE USER MUST HEAR
   * ABOUT. When this Sleeper handle is already linked to a DIFFERENT AllFantasy login, discovery
   * lists the leagues, the stamp fails on `sleeperUserId`'s unique key, and the very next step —
   * preview — refuses with "Link your Sleeper account". Linking is impossible from this login, so
   * that advice is a loop. Reported to the screen instead, which says what actually fixes it.
   */
  let handleLinkedElsewhere = false
  try {
    const profile = await prisma.userProfile.upsert({
      where: { userId: auth.userId },
      update: {},
      create: { userId: auth.userId },
    })
    if (!profile.sleeperUserId) {
      await prisma.userProfile.update({
        where: { userId: auth.userId },
        data: {
          sleeperUserId: sleeperUser.user.user_id,
          sleeperUsername: sleeperUser.user.username ?? accountIdentifier,
          sleeperLinkedAt: new Date(),
        },
      })
    }
  } catch (error) {
    /* unique-violation (handle owned by another account), a partial prisma in
       tests, or a transient DB failure — discovery itself must not break on
       the stamp. try/catch, not .catch(): a mocked client without the
       userProfile delegate throws SYNCHRONOUSLY, before any promise exists.
       Only the unique-violation on the Sleeper id is reported; the others stay silent. */
    handleLinkedElsewhere = isSleeperIdUniqueViolation(error)
  }

  try {
    const { leagues, warning } = await getSleeperLeaguesForDiscovery(sleeperUser.user.user_id, sport, season)
    return NextResponse.json({
      provider,
      sport,
      season,
      ...(warning ? { warning } : {}),
      account: {
        providerUserId: sleeperUser.user.user_id,
        accountIdentifier: sleeperUser.user.username ?? accountIdentifier,
        displayName:
          sleeperUser.user.display_name?.trim() ||
          sleeperUser.user.username ||
          accountIdentifier,
      },
      /* Present only when true, so every existing consumer of this shape reads it unchanged. */
      ...(handleLinkedElsewhere ? { handleLinkedElsewhere: true } : {}),
      leagues: await markPreviouslyDeleted(
        auth.userId,
        'sleeper',
        leagues.map((league) => ({
          sourceId: league.league_id,
          name: league.name,
          sport: league.sport,
          season: league.season,
          status: league.status,
          totalTeams: league.total_rosters,
          isDynasty: league.settings?.type === 2,
          ...sleeperFormat(league),
          avatarUrl: league.avatar
            ? `https://sleepercdn.com/avatars/thumbs/${league.avatar}`
            : null,
        })),
        (league) => league.sourceId,
      ),
    })
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to discover provider leagues.',
      },
      { status: 500 },
    )
  }
}

/**
 * Prisma's unique-constraint failure (P2002) on the profile's Sleeper id — the handle is linked to a
 * different AllFantasy login. `meta.target` is a field list on most connectors and an index name on
 * some, so both shapes are read.
 */
function isSleeperIdUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; meta?: { target?: unknown } }
  if (e.code !== 'P2002') return false
  const target = e.meta?.target
  const text = Array.isArray(target) ? target.join(',') : typeof target === 'string' ? target : ''
  return /sleeper_?user_?id/i.test(text)
}
