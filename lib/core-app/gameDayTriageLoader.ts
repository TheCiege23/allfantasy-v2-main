import 'server-only'

import { prisma } from '@/lib/prisma'
import { classifySkippedLeagues, compareTriageRows, offSeasonReason, triageRows, type GameDayTriage, type SkipReason, type TriageLeague, type TriageRow, type TriageStarter } from './gameDayTriage'
import { isDatedGamesSport } from './datedSports'
import { loadFinderNextGames } from './finderNextGamesLoad'
import { readInjuryClaims } from './injuryClaims'
import type { SectionState } from './leagueHome'
import { isBestBallLeagueRow } from './leagueBestBall'
import { composePlayerIdentities } from './playerIdentityCompose'
import { displayPosition } from './positionLabels'
import { unresolvedClubNames, weekKickoffs } from './playerGame'
import { applyBridge, loadBridgedLeagues } from './bridgedRosterIds'
import { collectRosterIds, loadEspnToSleeperMap, rosterIdSpaceOf } from './rosterIdSpace'
import { resolveSportsWeek } from './sportsWeek'
import { isEliminatedTeam } from './eliminatedTeam'
import { isTranslatedSportLeague, translateSportRosters, type SportCatalogPlayer } from './sportRosterTranslate'
import { rosterIdRouteFor } from './sportRosterKey'
import { isNativePlatform } from '@/lib/league/isNativeLeague'

/**
 * Your flagged starters across every league — the finder's game-day home.
 *
 * Five bounded reads, on the finder's own joins:
 *   1. your claimed teams in the leagues you play (the same three-candidate
 *      predicate resolveLeagueSlots uses — platformUserId | externalId | userId);
 *   2. those leagues' names and platforms;
 *   3. your rosters there, and their `starters` ids;
 *   4. one catalog read for every starter, and one injury read for their names;
 *   5. the week's schedule, for every club's kickoff.
 *
 * ⚠ NEVER computeLineupActionsForUser. That engine costs hundreds of HTTP
 * calls and dozens of queries per user and must not run from a page render;
 * this list answers a narrower question with a handful of indexed reads.
 *
 * ⚠ INJURY ROWS MATCH BY NAME, SO THE CLUB IS CHECKED. Two NFL players can
 * share a name; a row that names a club is used only when it folds to the
 * starter's club, and a row with no club is accepted as the feed's word.
 */

/*
 * ⚠ THIS WAS 40, AND IT SILENTLY DROPPED THE LEAGUES A MULTI-LEAGUE MANAGER HAS
 * MOST. The caller passes `playedLeagues`, sorted by NAME, so leagues 41+ were
 * whichever came last alphabetically — never read, never named. Measured on
 * production 2026-09-27: the largest account holds 64 NFL leagues for 2026 and six
 * accounts hold 20+; the finder read "40 of 65 lineups" for exactly the user this
 * screen is for. Every read below is one `IN (…)` query whatever the count, so the
 * bound exists only to stop a pathological account, and reaching it is said on
 * screen (`leaguesNotRead`) rather than swallowed. Ids are de-duplicated first
 * (559c56580), so a repeated id cannot spend the bound.
 */
const MAX_LEAGUES = 250

/** A lock further off than this reads as a bare weekday ("locks Sun 1:00p ET"), which would name the wrong one. */
const LOCK_AHEAD_MS = 6 * 86_400_000

/**
 * 🛑 BASKETBALL, HOCKEY AND BASEBALL HAVE NO WEEK, SO THEIR LOCK IS HIS CLUB'S GAME NOW OR ITS NEXT ONE. The week's
 * kickoffs are football's. Until 2027-01-01 every flagged starter in these sports read "no kickoff to count down to",
 * so nobody could see who had to be replaced tonight. The same read as his card's "Next game", one per sport a minute.
 */
async function withNextGames(sport: string, rows: TriageRow[], nowIso: string): Promise<TriageRow[]> {
  if (rows.length === 0 || !isDatedGamesSport(sport)) return rows
  const now = new Date(nowIso)
  const starts = new Map<string | null, string | null>()
  await Promise.all(
    [...new Set(rows.map((r) => r.player.team))].map(async (team) => {
      const next = await loadFinderNextGames(sport, team, now).catch(() => null)
      const game = next?.available ? (next.data.live ?? next.data.games[0]) : null
      starts.set(team, game && Date.parse(game.startTime) - now.getTime() < LOCK_AHEAD_MS ? game.startTime : null)
    }),
  )
  return rows.map((r) => ({ ...r, kickoff: starts.get(r.player.team) ?? null }))
}

/** An unfilled starting slot, as every other roster reader spells it. */
const EMPTY_SLOT = '0'

export async function loadGameDayTriage(userId: string | null | undefined, leagueIds: string[], nowIso: string = new Date().toISOString()): Promise<SectionState<GameDayTriage>> {
  if (!userId) return { available: false, reason: 'sign in to see your flagged starters' }
  const unique = [...new Set(leagueIds)]
  const ids = unique.slice(0, MAX_LEAGUES)
  const leaguesNotRead = Math.max(0, unique.length - ids.length)
  if (ids.length === 0) return { available: false, reason: 'connect a league to see your starters here' }

  const teams = await prisma.leagueTeam
    .findMany({ where: { claimedByUserId: userId, leagueId: { in: ids } }, select: { id: true, leagueId: true, platformUserId: true, externalId: true } })
    .catch(() => [] as Array<{ id: string; leagueId: string; platformUserId: string | null; externalId: string }>)
  const candidatesByLeague = new Map<string, Set<string>>()
  for (const t of teams) {
    const set = candidatesByLeague.get(t.leagueId) ?? new Set<string>()
    for (const c of [t.platformUserId, t.externalId, userId]) if (c) set.add(c)
    candidatesByLeague.set(t.leagueId, set)
  }
  // Your team's platform id per league — the ESPN teamId / Yahoo team number a lineup deep link needs (as playerFinder.resolveLeagueSlots).
  const teamIdByLeague = new Map<string, string>()
  for (const t of teams) if (t.externalId && !teamIdByLeague.has(t.leagueId)) teamIdByLeague.set(t.leagueId, t.externalId)
  const claimedLeagueIds = [...candidatesByLeague.keys()]
  const allCandidates = [...new Set([...candidatesByLeague.values()].flatMap((s) => [...s]))]
  if (claimedLeagueIds.length === 0) return { available: false, reason: 'none of your leagues has a claimed team, so there is no starting lineup to read' }

  type LeagueRow = {
    id: string
    name: string | null
    platform: string | null
    platformLeagueId: string | null
    season: number | null
    status: string | null
    lifecycleState: string | null
    bestBallMode: boolean | null
    leagueVariant: string | null
    guillotineMode: boolean | null
    leagueType: string | null
    settings: unknown
    sport: string | null
  }
  /*
   * ⚠ THE LEAGUE READ COVERS EVERY ID ASKED, NOT ONLY THE CLAIMED ONES — so a league skipped for
   * having no claimed team can still be NAMED in `skipped`. Same single `IN (…)` query; everything
   * below works on `leagues`, the claimed subset, exactly as before.
   */
  const [leagueRowsAsked, rawRosters, chopped, eliminations] = await Promise.all([
    prisma.league
      .findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          platform: true,
          platformLeagueId: true,
          season: true,
          status: true,
          lifecycleState: true,
          bestBallMode: true,
          leagueVariant: true,
          guillotineMode: true,
          leagueType: true,
          settings: true,
          sport: true,
        },
      })
      .catch(() => [] as LeagueRow[]),
    prisma.roster
      .findMany({ where: { leagueId: { in: claimedLeagueIds }, platformUserId: { in: allCandidates } }, select: { id: true, leagueId: true, platformUserId: true, playerData: true, updatedAt: true } })
      .catch(() => [] as Array<{ id: string; leagueId: string; platformUserId: string | null; playerData: unknown; updatedAt: Date | null }>),
    prisma.guillotineRosterState.findMany({ where: { leagueId: { in: claimedLeagueIds }, choppedAt: { not: null } }, select: { leagueId: true, rosterId: true } }).catch(() => []),
    prisma.guillotineElimination.findMany({
      where: { leagueId: { in: claimedLeagueIds }, eliminatedOwnerId: { in: [userId, ...teams.map((t) => t.platformUserId).filter((id): id is string => Boolean(id))] } },
      select: { leagueId: true, eliminatedOwnerId: true, season: { select: { season: true } } },
    }).catch(() => []),
  ])
  const leagues = leagueRowsAsked.filter((l) => candidatesByLeague.has(l.id))
  const leagueById = new Map<string, LeagueRow>(leagues.map((l) => [l.id, l]))

  /*
   * ⚠ BEST BALL HAS NO LINEUP TO SET. The platform starts the best scorers after the
   * fact, so a hurt player in its `starters` is not a decision — and listing him put an
   * "Open lineup" button on a screen with nothing to change (Jaxson Dart, IR, "starting
   * in Dynasty BestBall League!"). Those leagues are left out and counted instead.
   */
  const bestBall = new Set(leagues.filter((l) => isBestBallLeagueRow(l)).map((l) => l.id))

  /*
   * ⚠ ONLY SLEEPER-ID ROSTERS ARE READ AS THEY ARE. Everything below looks players up by
   * Sleeper id, so a roster speaking another vocabulary must be translated or left out:
   *
   *   - ESPN rosters hold ESPN ids. The card translated them since 2026-09-07
   *     (rosterIdSpace.ts); this list did not, so every ESPN starter dropped out without a
   *     word. They are translated now — and an id WITHOUT a link is dropped, not kept:
   *     looked up raw, ESPN 4046 would be read as whoever is Sleeper 4046, a different
   *     person, and his injury would flag your lineup.
   *   - Fleaflicker / MFL ids go through the identity bridge (bridgedRosterIds.ts), as the
   *     finder does: a league is read only when most of its ids translate, and an id with no
   *     bridge is DROPPED — kept raw, it is whichever Sleeper player shares the number.
   *   - Yahoo / Fantrax, and a bridged league below the coverage bar, have no usable link. The
   *     same collision applies, so those leagues are counted, not read.
   */
  const platformOf = new Map(leagues.map((l) => [l.id, l.platform]))
  /*
   * 🛑 ANOTHER SPORT'S LEAGUES ARE TRANSLATED, NOT COUNTED (2026-11-11). A Fantrax NHL league or a native
   * NBA league holds ids that are never Sleeper ids, and every one of them used to land in "on a platform
   * we can't read yet" — so a manager with NBA, NHL and college leagues saw a football-only list.
   * sportRosterTranslate.ts reads them through PlayerIdentityMap into catalog players; only a platform
   * with no id link at all in that sport (rosterIdRouteFor → null) is still counted as unreadable.
   */
  const otherSport = new Set(leagues.filter((l) => isTranslatedSportLeague(l)).map((l) => l.id))
  const noRoute = new Set(leagues.filter((l) => otherSport.has(l.id) && !rosterIdRouteFor(l.platform, l.sport)).map((l) => l.id))
  const bridged = await loadBridgedLeagues(
    leagues.filter((l) => !bestBall.has(l.id) && !otherSport.has(l.id) && rosterIdSpaceOf(l.platform) === 'other'),
  )
  const bridgeReadable = (leagueId: string) => bridged.get(leagueId)?.readable === true
  const readable = rawRosters
    .filter(
      (r) =>
        !bestBall.has(r.leagueId) &&
        !noRoute.has(r.leagueId) &&
        (otherSport.has(r.leagueId) || rosterIdSpaceOf(platformOf.get(r.leagueId)) !== 'other' || bridgeReadable(r.leagueId)),
    )
    .map((r) => (bridgeReadable(r.leagueId) ? { ...r, playerData: applyBridge(r.playerData, bridged.get(r.leagueId)!.map) } : r))
  // ESPN → Sleeper is a football crosswalk; an ESPN league of another sport goes through the translator.
  const isNflEspn = (leagueId: string) => !otherSport.has(leagueId) && rosterIdSpaceOf(platformOf.get(leagueId)) === 'espn'
  const espnMap = await loadEspnToSleeperMap(collectRosterIds(readable.filter((r) => isNflEspn(r.leagueId)).map((r) => r.playerData)))
  const otherLeagues = new Set(
    leagues
      .filter((l) => !bestBall.has(l.id) && (noRoute.has(l.id) || (!otherSport.has(l.id) && rosterIdSpaceOf(l.platform, l.sport) === 'other' && !bridgeReadable(l.id))))
      .map((l) => l.id),
  )
  const teamByLeague = new Map(teams.map((t) => [t.leagueId, t]))

  // One roster per league — the first that matches your candidates — and its starters.
  const startersByLeague = new Map<string, string[]>()
  /*
   * "Lineups as of …" — the OLDEST roster read, because the list is only as current as its
   * stalest league. `Roster.updatedAt` bumps on every successful roster sync (the collector's
   * teams_rosters scope updates every row it writes), so it is when we last saw the lineup.
   */
  let oldestRosterMs: number | null = null
  const rosterAges: Array<{ leagueId: string; leagueName: string; asOf: string }> = []
  const emptyByLeague = new Map<string, number>()
  // Why the loop passed over a league, for `skipped` — a league with no entry here and no lineup read is `no_roster`.
  const loopReasons = new Map<string, SkipReason>()
  for (const r of readable) {
    if (startersByLeague.has(r.leagueId)) continue
    if (!r.platformUserId || !candidatesByLeague.get(r.leagueId)?.has(r.platformUserId)) continue
    const pd = (r.playerData ?? {}) as Record<string, unknown>
    const league = leagueById.get(r.leagueId)
    if (!league) continue
    // A league that is not in season has no lineup to fix (559c56580).
    const stage = String(pd.leagueStatus ?? league.status ?? league.lifecycleState ?? '').toLowerCase()
    const offSeason = offSeasonReason(stage)
    if (offSeason) {
      loopReasons.set(r.leagueId, offSeason)
      continue
    }
    // The roster's own best-ball flag, for a league the column/settings rule above missed — counted like the rest.
    if (pd.bestBall === true) {
      bestBall.add(r.leagueId)
      continue
    }
    // A guillotine team already chopped has no lineup left to set (559c56580).
    const team = teamByLeague.get(r.leagueId)
    const guillotine = league.guillotineMode === true || league.leagueVariant === 'guillotine' || String(league.leagueType).toLowerCase() === 'guillotine'
    // The shared rule (eliminatedTeam.ts) — Scout marks rivals out of the league with the same one.
    // The eliminations query is already narrowed to the viewer's own owner ids, so any row for this
    // league and season names the viewer; its owner id is passed as one of the team's ids.
    const eliminated = isEliminatedTeam({
      playerData: pd,
      ids: [team?.externalId, team?.id, r.id, ...eliminations.filter((e) => e.leagueId === r.leagueId && e.season.season === league.season).map((e) => e.eliminatedOwnerId)],
      chopped: new Set(chopped.filter((c) => c.leagueId === r.leagueId).map((c) => c.rosterId)),
      eliminated: new Set(eliminations.filter((e) => e.leagueId === r.leagueId && e.season.season === league.season).map((e) => e.eliminatedOwnerId)),
      elimination: guillotine,
    })
    if (eliminated) {
      loopReasons.set(r.leagueId, 'eliminated')
      continue
    }
    /*
     * ⚠ '0' IS AN EMPTY STARTING SLOT, AND IT WAS FILTERED OUT AS NOISE. An empty slot is the
     * most certain zero a lineup can carry — more urgent than any Questionable tag — and this
     * list dropped it without a word while the home's urgency badge counted it. Same marker as
     * every other reader (dash34's countEmptySlots, matchup.ts, nextMatchup.ts). A bridged
     * roster has already lost its '0's in applyBridge, so those leagues can only under-report.
     */
    const empty = Array.isArray(pd.starters) ? pd.starters.filter((x) => String(x ?? '') === EMPTY_SLOT).length : 0
    if (empty > 0) emptyByLeague.set(r.leagueId, empty)
    const raw = Array.isArray(pd.starters) ? pd.starters.map((x) => (x == null ? '' : String(x))).filter((x) => x && x !== EMPTY_SLOT) : []
    const starters = isNflEspn(r.leagueId) ? raw.map((id) => espnMap.get(id) ?? '').filter(Boolean) : raw
    startersByLeague.set(r.leagueId, starters)
    /*
     * 🛑 THE AGE IS TAKEN HERE, AFTER EVERY SKIP — IT WAS TAKEN BEFORE THEM. A league skipped as complete,
     * pre-draft, best ball or chopped still set "Lineups as of …", so a finished season's roster made the
     * stamp read "Lineups as of 101d ago" over a list of lineups synced minutes earlier (War Room, live,
     * 2026-10-03). The stamp describes the lineups READ, and only those.
     */
    /*
     * 🛑 A LEAGUE HOSTED HERE HAS NO SYNC TO BE BEHIND (2026-12-04). Its roster row IS the lineup, so
     * `updatedAt` is when the manager last changed it, not when we last read it. Aged like an import, a
     * hosted league nobody had edited for three days was named under "Not synced in over 3 days" — next
     * to Sleeper leagues synced minutes earlier, from a push notification. Its lineup is always current.
     */
    const at = r.updatedAt && !isNativePlatform(league.platform) ? new Date(r.updatedAt).getTime() : NaN
    if (Number.isFinite(at)) {
      if (oldestRosterMs === null || at < oldestRosterMs) oldestRosterMs = at
      rosterAges.push({ leagueId: r.leagueId, leagueName: league.name ?? 'League', asOf: new Date(at).toISOString() })
    }
  }
  /*
   * Another sport's starters, still in their platform's ids, become catalog keys here (sportRosterKey.ts).
   * A translator failure leaves that league unread and counted — never its raw ids read as Sleeper's.
   */
  const otherSportStarters = new Map([...startersByLeague].filter(([leagueId]) => otherSport.has(leagueId)).map(([leagueId, ids]) => [leagueId, { starters: ids }]))
  const translated = otherSportStarters.size
    ? await translateSportRosters(leagues.filter((l) => otherSportStarters.has(l.id)), otherSportStarters).catch(() => null)
    : null
  for (const leagueId of otherSportStarters.keys()) {
    const t = translated?.rosters.get(leagueId)
    if (t) {
      startersByLeague.set(leagueId, t.starters)
      continue
    }
    startersByLeague.delete(leagueId)
    otherLeagues.add(leagueId)
  }
  const sportCatalog = translated?.catalog ?? new Map<string, SportCatalogPlayer>()
  const unidentifiedStarters = [...(translated?.rosters.values() ?? [])].reduce((n, r) => n + r.unidentified, 0)
  const coverage = {
    unidentifiedStarters,
    leaguesNotRead,
    bestBallLeagues: bestBall.size,
    unsupportedLeagues: otherLeagues.size,
    rostersAsOf: oldestRosterMs === null ? null : new Date(oldestRosterMs).toISOString(),
    rosterAges,
    skipped: classifySkippedLeagues({
      ids: unique,
      overflow: new Set(unique.slice(MAX_LEAGUES)),
      claimed: new Set(claimedLeagueIds),
      bestBall,
      unsupported: otherLeagues,
      loopReasons,
      read: new Set(startersByLeague.keys()),
      leagueInfo: new Map(leagueRowsAsked.map((l) => [l.id, { name: l.name, platform: l.platform }])),
    }),
  }
  const leagueRef = (leagueId: string): TriageLeague => {
    const league = leagueById.get(leagueId)
    return {
      leagueId,
      leagueName: league?.name ?? 'League',
      platform: String(league?.platform ?? 'manual').toLowerCase(),
      sport: league?.sport ?? null,
      platformLeagueId: league?.platformLeagueId ?? null,
      season: league?.season ?? null,
      teamId: teamIdByLeague.get(leagueId) ?? null,
    }
  }
  const emptySlots = [...emptyByLeague].map(([leagueId, count]) => ({ ...leagueRef(leagueId), count }))

  /*
   * 🛑 EACH LEAGUE IS READ IN ITS OWN SPORT. This used to take ONE sport for the whole account —
   * the sport of whichever catalog row Prisma happened to return first — and use it for the injury
   * read, the week and the kickoffs. An NBA row first meant NFL injuries were never read, and the
   * screen then said "No starter in any of your leagues is flagged this week": a false all-clear.
   * NFL first meant an in-season NBA league's starters were flagged NO GAME, or took an NFL club's
   * kickoff where the abbreviations collide (LAC, MIA, DAL…). And the catalog lookup was not
   * filtered by sport at all, so a Sleeper id present in two sports could resolve to the wrong
   * player. Now starters are grouped by their league's sport and every read is scoped to it.
   */
  const sportOf = (leagueId: string) => String(leagueById.get(leagueId)?.sport ?? 'NFL').toUpperCase()
  const idsBySport = new Map<string, Set<string>>()
  for (const [leagueId, ids] of startersByLeague) {
    const set = idsBySport.get(sportOf(leagueId)) ?? new Set<string>()
    for (const id of ids) set.add(id)
    idsBySport.set(sportOf(leagueId), set)
  }
  for (const [sport, ids] of idsBySport) if (ids.size === 0) idsBySport.delete(sport)
  if (idsBySport.size === 0) {
    return { available: true, data: { rows: [], week: null, leaguesRead: startersByLeague.size, startersRead: 0, emptySlots, ...coverage } }
  }

  const groups = await Promise.all(
    [...idsBySport].map(async ([sport, ids]) => {
      type CatalogRow = { sleeperId: string | null; sport: string; externalId: string; name: string; position: string | null; team: string | null; imageUrl: string | null; source: string; fetchedAt: Date }
      // Another sport's ids are already catalog keys; its rows come from the translator's read, in this shape.
      const players: CatalogRow[] =
        sport !== 'NFL'
          ? [...ids].flatMap((key) => {
              const p = sportCatalog.get(key)
              return p ? [{ sleeperId: key, sport: p.sport, externalId: p.externalId, name: p.name, position: p.position, team: p.team, imageUrl: p.imageUrl, source: p.source, fetchedAt: new Date(0) }] : []
            })
          : await prisma.sportsPlayer
              .findMany({
                where: { sport, sleeperId: { in: [...ids] } },
                select: { sleeperId: true, sport: true, externalId: true, name: true, position: true, team: true, imageUrl: true, source: true, fetchedAt: true },
              })
              .catch(() => [] as CatalogRow[])
      // The catalog holds several provider rows per Sleeper id. Compose fields, as My Team and
      // Matchup do; the arbitrary headshot-first row can carry the wrong club or position.
      const identities = composePlayerIdentities(players)
      const playerById = new Map<string, (typeof players)[number]>()
      for (const p of players) {
        if (!p.sleeperId) continue
        const cur = playerById.get(p.sleeperId)
        if (!cur || p.externalId === p.sleeperId) playerById.set(p.sleeperId, p)
      }

      // One claim per name, with the club check against namesakes — shared with the shares list (injuryClaims.ts).
      const [injuries, sportsWeek] = await Promise.all([
        // Name and club from the COMPOSED identity, not an arbitrary catalog row — the row can carry a
        // stale club, and a wrong club drops the player's own injury as a namesake's.
        readInjuryClaims(sport, [...identities.values()].flatMap((p) => (p.name ? [{ name: p.name, team: p.team ?? null }] : []))),
        resolveSportsWeek(sport).catch(() => null),
      ])

      /*
       * ⚠ KICKOFFS ARE NFL-ONLY, BECAUSE `weekKickoffs` IS. It keys only clubs `getTeamInfo` knows,
       * and that table is the 32 NFL teams: for another sport it would key the handful of
       * abbreviations that happen to collide with an NFL club and drop the rest — so "the schedule
       * is on file" would hold and every other starter would read NO GAME. No kickoff is the honest
       * answer for a sport we cannot fold clubs for. `withNextGames` then finds the lock of the ones that play by date.
       */
      const games =
        sportsWeek && sport === 'NFL'
          ? await prisma.sportsGame
              .findMany({
                where: { sport, season: sportsWeek.season, week: sportsWeek.week, seasonType: sportsWeek.seasonType },
                orderBy: { startTime: 'asc' },
                take: 400,
                select: { homeTeam: true, awayTeam: true, startTime: true, seasonType: true, venue: true },
              })
              .catch(() => [])
          : []
      const kickoffs = weekKickoffs(games)

      const starters: TriageStarter[] = []
      for (const [leagueId, leagueIds] of startersByLeague) {
        if (sportOf(leagueId) !== sport) continue
        const ref = leagueRef(leagueId)
        for (const id of leagueIds) {
          const p = playerById.get(id)
          if (!p || !p.sleeperId) continue
          const identity = identities.get(id)
          if (!identity?.name) continue
          starters.push({
            // First: his own sport, below, wins over the league's.
            ...ref,
            sleeperId: p.sleeperId,
            sport: identity.sport ?? p.sport,
            externalId: p.externalId,
            // The ref names THIS row, so it carries this row's source (playerRef.ts).
            source: p.source,
            name: identity.name,
            position: displayPosition(identity.position),
            team: identity.team,
            imageUrl: identity.imageUrl,
          })
        }
      }

      return {
        sport,
        sportsWeek,
        startersRead: starters.length,
        rows: await withNextGames(sport, triageRows({ starters, injuries, kickoffs, nowIso, week: sportsWeek?.week ?? null, unresolved: unresolvedClubNames(games).length }), nowIso),
      }
    }),
  )

  // The header's week: football's when football is in the account, as it was before; otherwise the first sport that has
  // one. The sports that play by date file every game under week 0, which printed "week 0" over a basketball list.
  const weeks = groups.filter((g) => g.sportsWeek && g.sportsWeek.week > 0)
  const headline = weeks.find((g) => g.sport === 'NFL') ?? weeks[0] ?? null
  return {
    available: true,
    data: {
      rows: groups.flatMap((g) => g.rows).sort(compareTriageRows(nowIso)),
      week: headline?.sportsWeek ? { season: headline.sportsWeek.season, week: headline.sportsWeek.week } : null,
      leaguesRead: startersByLeague.size,
      startersRead: groups.reduce((n, g) => n + g.startersRead, 0),
      emptySlots,
      ...coverage,
    },
  }
}
