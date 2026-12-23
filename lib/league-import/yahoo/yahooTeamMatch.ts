/**
 * Which stored Yahoo team is which incoming one, when their keys cannot say.
 *
 * A pasted league's teams are numbered by where they stood on the day they were pasted; Yahoo's own keys
 * number them by when they joined. So `nfl.l.5.t.1` (first in the table) and `470.l.5.t.1` (first to join)
 * are usually different teams, and a second paste after the table moved numbers them differently again.
 * Everything a manager has on a team hangs off that key, so pairing them wrong hands someone another
 * person's team.
 *
 * 🛑 EACH STEP PAIRS ONLY WHAT IS UNIQUE ON BOTH SIDES, STRONGEST EVIDENCE FIRST, AND WHAT IS LEFT STAYS
 * UNPAIRED. An unpaired team is reported and written as a new one; a wrongly paired one is silent.
 *
 *   name       the same team name, exactly, then ignoring case, accents and punctuation
 *   roster     mostly the same players: a player is on one team at a time, so a renamed team is still
 *              plain from who is on it
 *   person     the caller already knows one person holds both (their claim here, Yahoo's own marker there)
 *   extension  one name continues the other ("4th & Short" / "4th & Short Darren"): Yahoo's default names
 *              carry the manager's first name and a copied page can split it off
 *   owner      the same manager name, where Yahoo shows one
 *   last_left  one team left on each side
 *
 * Pure.
 */
import { realYahooValue } from './yahooManagerIdentity'

export type YahooTeamLabel = {
  key: string
  teamName?: string | null
  ownerName?: string | null
  /** In the same id space on both sides, or left out. */
  playerIds?: readonly string[] | null
}

export type YahooTeamPairReason = 'name' | 'roster' | 'person' | 'extension' | 'owner' | 'last_left'
export type YahooTeamPair = { stored: string; incoming: string; by: YahooTeamPairReason }

export type YahooTeamMatch = {
  pairs: YahooTeamPair[]
  unmatchedStored: string[]
  unmatchedIncoming: string[]
}

/** Players two rosters must share before the roster says anything at all. */
const MIN_SHARED_PLAYERS = 4
/** …and the share of the smaller roster that must be. Waivers and trades move a few players a week. */
const MIN_SHARED_FRACTION = 0.4

/** The name as written, folding only what copying a page changes: case, spacing and character width. */
function exactName(name: string | null | undefined): string {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Letters and digits of any alphabet, without accents. A name made only of symbols or emoji is empty. */
function looseName(name: string | null | undefined): string {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** The manager's name, or empty when Yahoo hides it or an import filled in the team's name for it. */
function ownerLabel(team: YahooTeamLabel): string {
  const owner = looseName(realYahooValue(team.ownerName))
  return owner === looseName(team.teamName) ? '' : owner
}

function extendsAtWordBoundary(a: string, b: string): boolean {
  if (!a || !b || a === b) return false
  return a.startsWith(`${b} `) || b.startsWith(`${a} `)
}

export function matchYahooTeams(args: {
  stored: readonly YahooTeamLabel[]
  incoming: readonly YahooTeamLabel[]
  /** One person's team on each side, known from who holds it and not from what it is called. */
  samePerson?: { stored: string; incoming: string } | null
}): YahooTeamMatch {
  const left = new Map(args.stored.map((team) => [team.key, team]))
  const right = new Map(args.incoming.map((team) => [team.key, team]))
  const pairs: YahooTeamPair[] = []
  const pair = (stored: string, incoming: string, by: YahooTeamPairReason) => {
    if (!left.has(stored) || !right.has(incoming)) return
    left.delete(stored)
    right.delete(incoming)
    pairs.push({ stored, incoming, by })
  }

  /** Pairs every value that names exactly one team still unpaired on each side. */
  const pairUnique = (by: YahooTeamPairReason, valueOf: (team: YahooTeamLabel) => string) => {
    const index = (side: ReadonlyMap<string, YahooTeamLabel>) => {
      const keys = new Map<string, string | null>()
      for (const team of side.values()) {
        const value = valueOf(team)
        if (value) keys.set(value, keys.has(value) ? null : team.key)
      }
      return keys
    }
    const incoming = index(right)
    for (const [value, storedKey] of index(left)) {
      const incomingKey = incoming.get(value)
      if (storedKey && incomingKey) pair(storedKey, incomingKey, by)
    }
  }

  /**
   * Pairs teams that are each other's only candidate. `score` is 0 for "not a candidate"; the highest
   * score must be reached once, on both sides, so a tie pairs nobody.
   */
  const pairMutualBest = (by: YahooTeamPairReason, score: (a: YahooTeamLabel, b: YahooTeamLabel) => number) => {
    const best = (from: Iterable<YahooTeamLabel>, to: Iterable<YahooTeamLabel>, of: typeof score) => {
      const targets = [...to]
      const out = new Map<string, string | null>()
      for (const team of from) {
        let top = 0
        let key: string | null = null
        for (const other of targets) {
          const value = of(team, other)
          if (value > top) [top, key] = [value, other.key]
          else if (value > 0 && value === top) key = null
        }
        out.set(team.key, key)
      }
      return out
    }
    const fromLeft = best(left.values(), right.values(), score)
    const fromRight = best(right.values(), left.values(), (a, b) => score(b, a))
    for (const [storedKey, incomingKey] of fromLeft) {
      if (incomingKey && fromRight.get(incomingKey) === storedKey) pair(storedKey, incomingKey, by)
    }
  }

  pairUnique('name', (team) => exactName(team.teamName))
  pairUnique('name', (team) => looseName(team.teamName))
  pairMutualBest('roster', (a, b) => {
    const mine = new Set(a.playerIds ?? [])
    const theirs = new Set(b.playerIds ?? [])
    const smaller = Math.min(mine.size, theirs.size)
    let shared = 0
    for (const id of mine) if (theirs.has(id)) shared++
    return shared >= MIN_SHARED_PLAYERS && shared >= smaller * MIN_SHARED_FRACTION ? shared : 0
  })
  if (args.samePerson) pair(args.samePerson.stored, args.samePerson.incoming, 'person')
  pairMutualBest('extension', (a, b) => (extendsAtWordBoundary(looseName(a.teamName), looseName(b.teamName)) ? 1 : 0))
  pairUnique('owner', ownerLabel)
  if (left.size === 1 && right.size === 1) {
    pair([...left.keys()][0]!, [...right.keys()][0]!, 'last_left')
  }

  return { pairs, unmatchedStored: [...left.keys()], unmatchedIncoming: [...right.keys()] }
}

/**
 * Is a pasted copy the league it says it is? Its number was typed or read off a link by a person, so a
 * slip can file one league under another's number. The teams settle it: at least half of the pasted ones
 * must be recognisable in what Yahoo returned, by name or by who is on them.
 */
export function pastedTeamsAreThisLeague(match: YahooTeamMatch): boolean {
  const recognised = match.pairs.filter((p) => p.by === 'name' || p.by === 'roster').length
  const pasted = match.pairs.length + match.unmatchedStored.length
  return recognised > 0 && recognised * 2 >= pasted
}
