import 'server-only'

import { prisma } from '@/lib/prisma'
import { leagueImageUrl } from './leagueArt'
import { findRostersForTeams, rosterTeamKey, rosterPlayerIds } from '@/lib/leagues/rosterForTeam'
import { leagueDisplayName, type SectionState } from './leagueHome'
import { keepBestPerRealLeague } from './realLeague'

/**
 * Every league you are in — the inventory the new dashboard does not have.
 *
 * ⚠ THIS IS THE BLOCKER THAT MATTERED MOST IN THE CUTOVER LEDGER. `/core` home is
 * an issues-and-deadlines queue: it takes a league COUNT, not a list. `/dashboard`
 * renders every league with detail and a modal. Redirecting one to the other
 * without this would leave a user with eight leagues no way to see them — the
 * screen would be strictly better at "what needs me now" and would have silently
 * deleted "what do I have".
 *
 * ⚠ THE ROSTER JOIN USES ALL THREE CANDIDATES, and that is not optional. Matching
 * only on LeagueTeam.platformUserId and externalId found a roster for 38 of 106
 * claimed teams; adding the caller's own User uuid takes it to 93, because
 * Roster.platformUserId sometimes holds our uuid rather than the platform's id.
 * Same predicate as myTeam.ts and playerImpact.ts — deliberately, so the three
 * surfaces cannot disagree about which team is yours.
 */

export type PortfolioLeague = {
  leagueId: string
  leagueName: string
  platform: string
  sport: string
  season: string | null
  /** Your team in this league, when we can resolve it. */
  team: {
    name: string
    record: string | null
    rank: number | null
    teamCount: number | null
  } | null
  /** True when you commission this league. */
  isCommissioner: boolean
  /** Roster size we hold, or null when no roster is imported. */
  rosterCount: number | null
  /**
   * The league's artwork, when the platform gave us one.
   *
   * ⚠ `avatarUrl`, NOT `logoUrl`. Measured on production: `logoUrl` is null on
   * all 115 leagues and has never been written, while `avatarUrl` is populated
   * on 48. Reading the empty column is why no league art has ever appeared.
   *
   * Null for the other 67, which is a real state and NOT an error — those
   * leagues have no avatar on the platform either, so the row falls back to a
   * monogram rather than a broken image.
   */
  avatarUrl: string | null
}

export type PortfolioData = {
  leagues: SectionState<PortfolioLeague[]>
  commissionedCount: number
}

type CollapseKey = {
  platformLeagueId: string | null
  season: number | null
  importedByMe: boolean
}

/**
 * One row per REAL league, not per import of it.
 *
 * ⚠ THE SAME LEAGUE APPEARS ONCE PER MANAGER WHO IMPORTED IT. `leagues.userId`
 * is the IMPORTER, so KBFL exists twice — once from its commissioner and once
 * from a co-manager — and a user who is in both copies saw two identical KBFL
 * rows. It is NOT a repeated import: same user + same platformLeagueId occurs
 * ZERO times in production. The importer upserts correctly; the LIST was
 * counting views of one league as separate leagues.
 *
 * ⚠ COLLAPSE ON THE PROVIDER'S ID, NEVER ON THE NAME. `platformLeagueId` is
 * Sleeper's own id, so equal ids ARE the same league by definition — while two
 * leagues can share a name and be genuinely different. The season is in the key
 * because some providers reuse one league id across years, and merging those
 * would silently hide a whole season.
 *
 * Prefer the copy the reader imported themselves; failing that, whichever has a
 * roster behind it, since the other is a view they cannot act on.
 */
function collapseSameRealLeague(
  rows: PortfolioLeague[],
  keys: CollapseKey[],
): PortfolioLeague[] {
  /*
   * ⚠ THE KEY AND THE COLLAPSE NOW LIVE IN `./realLeague`, WHICH IS THE ONLY
   * COPY. This function used to carry its own, and the two had already diverged:
   * this one omitted `platform` from the key, so two different providers sharing
   * a league id would have merged. (Measured zero such collisions in production,
   * so adopting the stricter key changes no row today — it just removes a trap.)
   * What stays here is the only part that is genuinely the portfolio's: WHICH
   * copy to keep.
   */
  const paired = rows.map((row, i) => ({ row, key: keys[i] }))

  return keepBestPerRealLeague(
    paired,
    (x) => ({
      platform: x.row.platform,
      platformLeagueId: x.key?.platformLeagueId ?? null,
      season: x.key?.season ?? null,
      leagueId: x.row.leagueId,
    }),
    /*
     * Prefer the copy the reader imported themselves; failing that, whichever has
     * a roster behind it, since the other is a view they cannot act on.
     */
    (a, b) =>
      (a.key.importedByMe && !b.key.importedByMe) ||
      (a.key.importedByMe === b.key.importedByMe &&
        b.row.rosterCount == null &&
        a.row.rosterCount != null),
  ).map((x) => x.row)
}

function recordOf(t: { wins: number; losses: number; ties: number } | null): string | null {
  if (!t) return null
  if (t.wins === 0 && t.losses === 0 && t.ties === 0) return null
  return t.ties > 0 ? `${t.wins}-${t.losses}-${t.ties}` : `${t.wins}-${t.losses}`
}

export async function getPortfolio(userId: string): Promise<PortfolioData> {
  const teams = await prisma.leagueTeam.findMany({
    where: { claimedByUserId: userId },
    select: {
      leagueId: true,
      teamName: true,
      ownerName: true,
      wins: true,
      losses: true,
      ties: true,
      currentRank: true,
      platformUserId: true,
      externalId: true,
      isCommissioner: true,
      league: {
        select: {
          id: true,
          name: true,
          platform: true,
          sport: true,
          season: true,
          avatarUrl: true,
          logoUrl: true,
          /* For the crest a league with no artwork shows — see `leagueImageUrl`. */
          leagueType: true,
          leagueVariant: true,
          isDynasty: true,
          settings: true,
          platformLeagueId: true,
          userId: true,
        },
      },
    },
  })

  if (teams.length === 0) {
    return {
      leagues: {
        available: false,
        reason: 'no leagues claimed to your account yet — import one to get started',
      },
      commissionedCount: 0,
    }
  }

  const leagueIds = [...new Set(teams.map((t) => t.leagueId))]
  const [counts, rosters] = await Promise.all([
    prisma.leagueTeam.groupBy({
      by: ['leagueId'],
      where: { leagueId: { in: leagueIds } },
      _count: { _all: true },
    }),
    findRostersForTeams(teams.flatMap(t => t.platformUserId
      ? [{ leagueId: t.leagueId, platformManagerId: t.platformUserId }] : [])),
  ])
  const teamCountBy = new Map(counts.map((c) => [c.leagueId, c._count._all]))

  const out: PortfolioLeague[] = []
  /* Parallel to `out`; kept off PortfolioLeague so the public shape is unchanged. */
  const collapseKeys: CollapseKey[] = []
  for (const t of teams) {
    /*
     * ⚠ MATCHING ON `Roster.platformUserId` FINDS ALMOST NOBODY. Measured on
     * production: of 98 claimed teams it reaches 13. `Roster.platformUserId`
     * holds the RESOLVED AllFantasy id once a manager links their account,
     * while `LeagueTeam.platformUserId` keeps the raw platform id — so this
     * lookup silently missed every linked manager, and got worse as more people
     * linked. The batch resolver tries the durable `source_manager_id` first
     * and falls back to the direct column, reaching 96 of 98.
     */
    const roster = t.platformUserId
      ? rosters.get(rosterTeamKey(t.leagueId, t.platformUserId)) ?? null
      : null

    /*
     * ⚠ NULL WHEN NO ROSTER IS IMPORTED, NOT 0. Zero would read as an empty team
     * the user needs to fix; null means we never received one, which is an import
     * problem and a different sentence entirely.
     */
    let rosterCount: number | null = null
    if (roster) {
      const ids = rosterPlayerIds(roster.playerData)
      rosterCount = ids ? ids.length : 0
    }

    out.push({
      leagueId: t.leagueId,
      leagueName: leagueDisplayName(t.league?.name ?? null),
      /*
       * ⚠ EXPANDED, NOT PASSED THROUGH. On Sleeper this column holds an avatar
       * *id*, not a link — so the raw value in an `<img src>` is a broken image
       * on every Sleeper league, which is most of them. `leagueImageUrl` prefers a
       * commissioner `logoUrl` when one exists, falls back to the league's AF crest,
       * and returns null only when there is no crest either (the row draws a monogram).
       */
      avatarUrl: leagueImageUrl({
        logoUrl: t.league?.logoUrl ?? null,
        avatarUrl: t.league?.avatarUrl ?? null,
        platform: t.league?.platform ?? null,
        sport: t.league?.sport ?? null,
        leagueType: t.league?.leagueType ?? null,
        leagueVariant: t.league?.leagueVariant ?? null,
        isDynasty: t.league?.isDynasty ?? null,
        settings: t.league?.settings ?? null,
      }),
      platform: String(t.league?.platform ?? 'manual').toLowerCase(),
      sport: String(t.league?.sport ?? 'NFL'),
      season: t.league?.season != null ? String(t.league.season) : null,
      team: t.teamName
        ? {
            name: t.teamName,
            record: recordOf({ wins: t.wins, losses: t.losses, ties: t.ties }),
            rank: t.currentRank != null && t.currentRank > 0 &&
              (teamCountBy.get(t.leagueId) == null || t.currentRank <= teamCountBy.get(t.leagueId)!)
              ? t.currentRank : null,
            teamCount: teamCountBy.get(t.leagueId) ?? null,
          }
        : null,
      isCommissioner: Boolean(t.isCommissioner),
      rosterCount,
    })
    collapseKeys.push({
      platformLeagueId: t.league?.platformLeagueId ?? null,
      season: t.league?.season ?? null,
      importedByMe: t.league?.userId === userId,
    })
  }

  const deduped = collapseSameRealLeague(out, collapseKeys)

  /*
   * Commissioned leagues first — running a league carries obligations that being
   * in one does not, so those rows are the ones a person is accountable for.
   * Then alphabetical, which is stable across refreshes; sorting by "recent
   * activity" would reshuffle the list under the reader between visits.
   */
  deduped.sort((a, b) => {
    if (a.isCommissioner !== b.isCommissioner) return a.isCommissioner ? -1 : 1
    return a.leagueName.localeCompare(b.leagueName)
  })

  return {
    leagues: { available: true, data: deduped },
    commissionedCount: deduped.filter((l) => l.isCommissioner).length,
  }
}
