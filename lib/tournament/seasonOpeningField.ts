import { buildSeasonLeagueLayout } from './seasonLeagueLayout'
import { buildSeasonBlueprint } from './seasonBlueprint'

type OpeningEntrant = { id: string; userId: string; displayName: string; avatarUrl: string | null }
/** Fisher–Yates with an exclusive-upper-bound cryptographic draw supplied by the server. */
export function buildOpeningField(input: unknown, entrants: OpeningEntrant[], draw: (upper: number) => number) {
  const { config } = buildSeasonBlueprint(input)
  if (entrants.length !== config.participants) throw new Error('Exactly the published capacity must be registered before freezing.')
  if (new Set(entrants.map(e => e.id)).size !== entrants.length || new Set(entrants.map(e => e.userId)).size !== entrants.length) throw new Error('Duplicate tournament entries cannot be frozen.')
  const groupBySignup = config.rules?.draftPolicy?.openingOrder === 'shuffle_within_signup_groups'
  const ordered = groupBySignup ? [...entrants] : [...entrants].sort((a, b) => a.id.localeCompare(b.id))
  const shuffle = (members: OpeningEntrant[]) => {
    for (let i = members.length - 1; i > 0; i--) {
      const j = draw(i + 1)
      if (!Number.isInteger(j) || j < 0 || j > i) throw new Error('Invalid shuffle draw.')
      ;[members[i], members[j]] = [members[j]!, members[i]!]
    }
    return members
  }
  if (!groupBySignup) shuffle(ordered)
  let offset = 0
  const leagues = buildSeasonLeagueLayout(config)[0]!.leagues.map(league => {
    const roster = ordered.slice(offset, offset + league.slots)
    const members = (groupBySignup ? shuffle(roster) : roster).map((entrant, index) => ({ ...entrant, draftSlot: index + 1, waiverPriority: league.slots - index }))
    offset += league.slots
    return { key: league.key, name: league.name, division: league.division, slots: league.slots, members }
  })
  return { version: 1 as const, algorithm: groupBySignup ? 'crypto_room_fisher_yates_v1' as const : 'crypto_fisher_yates_v1' as const, leagues }
}
