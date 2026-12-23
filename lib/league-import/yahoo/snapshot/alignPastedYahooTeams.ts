/**
 * Give a pasted league's teams the keys the league is already stored under.
 *
 * 🛑 WITHOUT THIS, PASTING A LEAGUE AGAIN MOVED PEOPLE BETWEEN TEAMS. A pasted team's key is its place in
 * the standings that day. Paste in week 3 and again in week 9 and `t.1` is a different team, so "Update my
 * existing league" wrote the new leader's name and players onto the row the old leader's manager had
 * claimed. The stored league's own keys never move here; the incoming teams take them over.
 *
 * It also lets a league mate paste a league that already updates from Yahoo and pick their team from it:
 * the team they picked carries Yahoo's own key, so the claim lands on the row that is there.
 *
 * A team the stored league does not have gets a number nobody holds. Pure.
 */
import type { YahooImportPayload } from '@/lib/league-import/adapters/yahoo/types'
import { matchYahooTeams, type YahooTeamLabel } from '@/lib/league-import/yahoo/yahooTeamMatch'

export function alignPastedYahooTeams(
  payload: YahooImportPayload,
  stored: readonly YahooTeamLabel[],
): YahooImportPayload {
  if (stored.length === 0) return payload

  const { pairs } = matchYahooTeams({
    stored,
    incoming: payload.teams.map((team) => ({
      key: team.teamKey,
      teamName: team.teamName,
      ownerName: team.managerName,
      playerIds: team.rosterPlayerIds,
    })),
  })
  const keyFor = new Map(pairs.map((pair) => [pair.incoming, pair.stored]))
  const held = new Set(stored.map((team) => team.key))
  let next = 1
  for (const team of payload.teams) {
    if (keyFor.has(team.teamKey)) continue
    let key = team.teamKey
    while (held.has(key)) key = `${payload.league.leagueKey}.t.${next++}`
    held.add(key)
    keyFor.set(team.teamKey, key)
  }

  const rename = (key: string) => keyFor.get(key) ?? key
  return {
    ...payload,
    teams: payload.teams.map((team) => {
      const teamKey = rename(team.teamKey)
      return { ...team, teamKey, teamId: teamKey.split('.t.')[1] ?? team.teamId }
    }),
    draftPicks: payload.draftPicks.map((pick) => ({ ...pick, teamKey: rename(pick.teamKey) })),
    failedRosterTeamKeys: payload.failedRosterTeamKeys?.map(rename),
  }
}
