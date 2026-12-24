import { prisma } from '@/lib/prisma'
import { platformLeagueIdWhere } from '@/lib/league-import/samePlatformLeague'
import { isSystemLeagueOwner } from '@/lib/league-import/systemLeagueOwner'
import type { NormalizedImportResult } from '@/lib/league-import/types'
import { isPastedYahooLeagueSettings } from './snapshot/yahooSnapshotModel'
import { loadStoredYahooTeams } from './storedYahooTeams'
import { matchYahooTeams, pastedTeamsAreThisLeague } from './yahooTeamMatch'

type OtherPastedCopies = {
  /** The pasted copy to bring up to date from this read and then join, if one can be trusted. */
  refresh: { leagueId: string; ownerUserId: string } | null
  /** Pasted copies this importer must not be joined to. */
  notJoinable: string[]
}

/**
 * Someone connected Yahoo and is importing a league another account has already PASTED.
 *
 * Owner's rule, 2026-11-21: everyone sees the same copy. So the pasted copy becomes the live one, refreshed
 * from this read, and the importer joins it. Joining it as it stands would be worse than a second copy: it
 * is a snapshot of one day, and nobody's team in it carries an id Yahoo could prove.
 *
 * 🛑 ONLY WHEN YAHOO BACKS THE COPY UP. A paste is whatever a person pasted, under whatever number they
 * typed, and its owner has said they run the league without anybody checking. This importer is proven, so
 * they are not placed inside someone's unproven league:
 *
 *   - the teams must be this league's (`pastedTeamsAreThisLeague`);
 *   - a copy a PERSON owns must be owned by the league's commissioner, in Yahoo's own words: the team they
 *     hold in it is one Yahoo marks as the commissioner's. A copy the system account owns (a member's paste)
 *     gives nobody any control, so the teams are enough.
 *
 * Otherwise the pasted copy is left exactly as it is and the importer gets their own, as before.
 *
 * ⚠ A copy that already updates from Yahoo always wins over a pasted one, whichever came first.
 */
export async function planOtherPastedYahooCopies(args: {
  userId: string
  platformLeagueId: string
  seasonYear: number
  sport: string
  rosters: NormalizedImportResult['rosters']
}): Promise<OtherPastedCopies> {
  const copies = await prisma.league.findMany({
    where: {
      userId: { not: args.userId },
      platform: 'yahoo',
      platformLeagueId: await platformLeagueIdWhere('yahoo', args.platformLeagueId, {
        season: args.seasonYear,
        sport: args.sport,
      }),
      season: args.seasonYear,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, userId: true, settings: true },
  })
  const pasted = copies.filter((copy) => isPastedYahooLeagueSettings(copy.settings))
  const none = { refresh: null, notJoinable: pasted.map((copy) => copy.id) }
  if (pasted.length === 0 || pasted.length < copies.length) return none

  const incoming = args.rosters.map((r) => ({
    key: r.source_team_id,
    teamName: r.team_name,
    ownerName: r.owner_name,
    playerIds: r.player_ids,
  }))
  const commissionerTeams = new Set(
    args.rosters.filter((r) => r.is_commissioner || r.is_co_commissioner).map((r) => r.source_team_id),
  )
  for (const copy of pasted) {
    const stored = await loadStoredYahooTeams(copy.id)
    const match = matchYahooTeams({ stored, incoming })
    if (!pastedTeamsAreThisLeague(match)) continue
    const ownersTeams = new Set(stored.filter((t) => t.claimedByUserId === copy.userId).map((t) => t.key))
    const runByItsOwner = match.pairs.some((p) => ownersTeams.has(p.stored) && commissionerTeams.has(p.incoming))
    if (!isSystemLeagueOwner(copy.userId) && !runByItsOwner) continue
    return {
      refresh: { leagueId: copy.id, ownerUserId: copy.userId },
      notJoinable: none.notJoinable.filter((id) => id !== copy.id),
    }
  }
  return none
}
