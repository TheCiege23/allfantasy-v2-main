import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { NormalizedImportResult } from '@/lib/league-import/types'
import { seasonRosterOwnerKeys } from '@/lib/league-runtime/seasonRosterPlan'
import { isDatedYahooTeamKey, isPastedYahooTeamKey } from './yahooLeagueIdentity'
import { loadStoredYahooTeams } from './storedYahooTeams'
import { matchYahooTeams, type YahooTeamPair } from './yahooTeamMatch'

/**
 * The first time Yahoo itself answers for a league that was pasted, move its teams to Yahoo's own keys.
 *
 * 🛑 WHAT HAPPENED WITHOUT IT. A pasted league's teams are keyed `nfl.l.<id>.t.<place in the table>`, and
 * Yahoo's are `470.l.<id>.t.<n>`. Nothing matched, so the first live read wrote ten NEW teams and dropped
 * the ten pasted ones. A manager's claim, their team's season roster, a co-owner and the college pairing all
 * hang off the old row, so going live, the thing the person connected Yahoo for, took their team away.
 *
 * The rows are renamed in place instead: same `LeagueTeam.id`, same `Roster.id`, a new key. The team's season
 * roster is found by its owner key, which for a pasted team was the team key, so that moves too: left behind,
 * lineups and trades could no longer find the team. Teams are recognised by name, players and owner
 * (`matchYahooTeams`), never by number. One that cannot be recognised is left as it is and Yahoo's team is
 * written as a new one, exactly as before.
 *
 * ⚠ IT THROWS ON A FAILED WRITE, ON PURPOSE. It runs before anything else is written, so a throw leaves the
 * pasted league whole for the next read to try again. Carrying on would write the ten new teams beside the
 * old ones, and from then on every one of Yahoo's keys is taken and nothing here could repair it.
 *
 * Returns whether anything was renamed, so the caller knows to read the league again.
 */
export async function rekeyPastedYahooTeams(args: {
  leagueId: string
  normalized: NormalizedImportResult
  /** Every team key stored for this league, archived ones too. A league with none to move costs no query. */
  storedTeamKeys: readonly string[]
}): Promise<boolean> {
  const { leagueId, normalized } = args
  if (normalized.source.source_provider !== 'yahoo') return false
  if (!args.storedTeamKeys.some(isPastedYahooTeamKey)) return false
  // Another paste carries no Yahoo keys: it was given the stored ones already (`alignPastedYahooTeams`).
  const held = new Set(args.storedTeamKeys)
  const incoming = normalized.rosters.filter((r) => isDatedYahooTeamKey(r.source_team_id) && !held.has(r.source_team_id))
  if (incoming.length === 0) return false

  const stored = (await loadStoredYahooTeams(leagueId)).filter((team) => isPastedYahooTeamKey(team.key))
  /*
   * The account that read Yahoo claimed one team when it pasted, and Yahoo says which team is theirs now.
   * That names the team even if it was renamed in between. Only when they hold exactly one.
   */
  const readerId = normalized.read_as_user_id?.trim()
  const readersTeams = readerId ? stored.filter((team) => team.claimedByUserId === readerId) : []
  const readersYahooTeam = normalized.viewer_source_team_id?.trim()
  const match = matchYahooTeams({
    stored,
    incoming: incoming.map((r) => ({
      key: r.source_team_id,
      teamName: r.team_name,
      ownerName: r.owner_name,
      playerIds: r.player_ids,
    })),
    samePerson:
      readersYahooTeam && readersTeams.length === 1
        ? { stored: readersTeams[0]!.key, incoming: readersYahooTeam }
        : null,
  })

  // Counts and the league only: no team, no name, no account.
  const report = {
    leagueId,
    renamed: match.pairs.length,
    by: match.pairs.reduce<Record<string, number>>((n, pair) => ({ ...n, [pair.by]: (n[pair.by] ?? 0) + 1 }), {}),
    pastedLeftOver: match.unmatchedStored.length,
    yahooLeftOver: match.unmatchedIncoming.length,
  }
  if (match.pairs.length === 0) {
    console.warn('[yahoo-import] a pasted league went live and none of its teams could be recognised', report)
    return false
  }

  const storedByKey = new Map(stored.map((team) => [team.key, team]))
  const [league, seasonRosters] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    prisma.redraftRoster.findMany({ where: { leagueId }, select: { ownerId: true } }),
  ])
  const settings = settingsUnderNewKeys(league?.settings, match.pairs)
  const seasonKeys = seasonKeysUnderNewKeys({
    pairs: match.pairs,
    storedByKey,
    normalized,
    seasonOwnerIds: seasonRosters.map((row) => row.ownerId),
  })
  await prisma.$transaction([
    ...match.pairs.flatMap(({ stored: from, incoming: to }) => [
      prisma.leagueTeam.updateMany({ where: { leagueId, externalId: from }, data: { externalId: to } }),
      prisma.leagueManagerClaim.updateMany({ where: { leagueId, teamExternalId: from }, data: { teamExternalId: to } }),
      prisma.franchiseLeagueMember.updateMany({ where: { leagueId, teamExternalId: from }, data: { teamExternalId: to } }),
      ...(storedByKey.get(from)?.rosters ?? []).map((roster) =>
        prisma.roster.update({ where: { id: roster.id }, data: { playerData: withSourceTeamId(roster.playerData, to) } }),
      ),
    ]),
    ...seasonKeys.map(({ from, to }) =>
      prisma.redraftRoster.updateMany({ where: { leagueId, ownerId: from }, data: { ownerId: to } }),
    ),
    ...(settings ? [prisma.league.update({ where: { id: leagueId }, data: { settings } })] : []),
  ])
  console.info('[yahoo-import] a pasted league is now read from Yahoo; its teams moved to Yahoo\'s keys', report)
  return true
}

/**
 * The league's settings with every mention of a renamed team renamed too, or null when there is none. A
 * commissioner's own choices are saved there by team key (the college half's team map is one), as a key or as
 * a value. A pasted team key is a string that can mean nothing else, so the text is replaced whole.
 */
function settingsUnderNewKeys(settings: unknown, pairs: readonly YahooTeamPair[]): Prisma.InputJsonValue | null {
  const text = JSON.stringify(settings ?? null)
  const renamed = pairs.reduce((json, pair) => json.replaceAll(`"${pair.stored}"`, `"${pair.incoming}"`), text)
  return renamed === text ? null : (JSON.parse(renamed) as Prisma.InputJsonValue)
}

/**
 * The owner key each renamed team's season roster moves to: the one a fresh import of this league would give
 * it (`seasonRosterOwnerKeys`). Only a row still under the pasted key moves. One a manager's account has taken
 * over is already found by that account.
 */
function seasonKeysUnderNewKeys(args: {
  pairs: readonly YahooTeamPair[]
  storedByKey: ReadonlyMap<string, { id: string }>
  normalized: NormalizedImportResult
  seasonOwnerIds: readonly string[]
}): Array<{ from: string; to: string }> {
  const underPastedKey = new Set(args.seasonOwnerIds.filter(isPastedYahooTeamKey))
  const moving = args.pairs.filter((pair) => underPastedKey.has(pair.stored))
  if (moving.length === 0) return []
  const rowIdByNewKey = new Map(args.pairs.map((pair) => [pair.incoming, args.storedByKey.get(pair.stored)!.id]))
  const team = (key: string, managerId: string | null) => ({
    id: rowIdByNewKey.get(key) ?? key,
    externalId: key,
    platformUserId: managerId,
  })
  const allTeams = args.normalized.rosters.map((r) => team(r.source_team_id, r.source_manager_id))
  const movingKeys = new Set(moving.map((pair) => pair.incoming))
  const keys = seasonRosterOwnerKeys({
    allTeams,
    teams: allTeams.filter((t) => movingKeys.has(t.externalId)),
    taken: new Set(args.seasonOwnerIds),
  })
  return moving.map((pair) => ({ from: pair.stored, to: keys.get(rowIdByNewKey.get(pair.incoming)!)! }))
}

/** The roster's stored data under a new team key, in both places an import records it. */
function withSourceTeamId(playerData: unknown, teamKey: string): Prisma.InputJsonValue {
  const data = playerData as Record<string, unknown>
  const meta = data.import
  return {
    ...data,
    source_team_id: teamKey,
    ...(meta && typeof meta === 'object' && !Array.isArray(meta) ? { import: { ...meta, sourceTeamId: teamKey } } : {}),
  } as Prisma.InputJsonValue
}
