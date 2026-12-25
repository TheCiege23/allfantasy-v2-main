import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { positionLimitsMessages, positionLimitsSummary, positionLimitText } from '@/lib/core-app/messages/positionLimits'
import {
  leaguePositionLimits,
  parsePositionLimits,
  positionLimitAllows,
  positionLimitBreach,
  positionLimitGroup,
  positionLimitGroups,
  positionLimitMessage,
} from '@/lib/league/positionLimits'
import { positionLimitChoices, positionLimitsProblem, positionLimitsProblemMessage, rosterChangeRefusedByLimits } from '@/lib/league/positionLimitsFit'
import { guardCandidates, starterGuardFor } from '@/lib/live-draft-engine/autopickStarterGuard'
import { chooseChimmyNomination, planChimmyBidRound, type AuctionRosterSlot, type ChimmyAuctionTeam } from '@/lib/live-draft-engine/auction/chimmyAuctionBidding'
import { resolveManagerProfile } from '@/lib/inactive-manager/managerProfile'
import { groupForSettingsKey } from '@/lib/league/settingsLock'

const SPORTS = ['NFL', 'NCAAF', 'NBA', 'NCAAB', 'MLB', 'NHL', 'SOCCER'] as const

describe('which position a player counts at', () => {
  it.each([
    ['NFL', 'HB', 'RB'], ['NFL', 'D/ST', 'DEF'], ['NFL', 'CB', 'DB'], ['NFL', 'edge', 'DL'], ['NFL', 'WR/RB', 'WR'],
    ['NBA', 'PG', 'G'], ['NBA', 'SF-PF', 'F'], ['NCAAB', 'G-F', 'G'],
    ['MLB', 'SP', 'P'], ['MLB', 'SS,2B', 'SS'], ['MLB', 'CF', 'OF'],
    ['NHL', 'LW', 'W'], ['NHL', 'D', 'D'], ['NHL', 'G', 'G'],
    ['SOCCER', 'Goalkeeper', 'GK'], ['SOCCER', 'LB', 'DEF'], ['SOCCER', 'CAM', 'MID'], ['SOCCER', 'ST', 'FWD'],
  ])('%s %s counts as %s', (sport, position, group) => {
    expect(positionLimitGroup(sport, position)).toBe(group)
  })

  it('does not count a position nobody can place', () => {
    for (const position of ['', null, undefined, 'UTIL', '???']) expect(positionLimitGroup('NFL', position)).toBeNull()
    expect(positionLimitGroup('CRICKET', 'QB')).toBeNull()
  })
})

describe('what can be saved', () => {
  it('keeps whole numbers for the sport’s own positions, in the sport’s order, and drops blanks', () => {
    expect(parsePositionLimits('NFL', { K: 1, QB: 3, RB: null, WR: '' , TE: 0 })).toEqual({ QB: 3, K: 1 })
    expect(Object.keys(parsePositionLimits('NFL', { K: 1, QB: 3 })!)).toEqual(['QB', 'K'])
  })

  it.each([[{ QB: -1 }], [{ QB: 1.5 }], [{ QB: '3' }], [{ QB: 41 }], [{ PG: 2 }], [{ HB: 2 }], [[3]], ['QB']])('refuses %j', (raw) => {
    expect(parsePositionLimits('NFL', raw)).toBeNull()
  })

  it('reads none for an imported league, or when what is stored cannot be read', () => {
    const settings = { position_limits: { QB: 2 } }
    expect(leaguePositionLimits({ sport: 'NFL', platform: 'allfantasy', settings })).toEqual({ QB: 2 })
    for (const platform of ['sleeper', 'espn', 'yahoo', 'mfl', 'fantrax', 'fleaflicker']) {
      expect(leaguePositionLimits({ sport: 'NFL', platform, settings }), platform).toEqual({})
    }
    expect(leaguePositionLimits({ sport: 'NFL', platform: 'allfantasy', settings: { position_limits: { QB: 'lots' } } })).toEqual({})
    expect(leaguePositionLimits(null)).toEqual({})
  })

  it('is part of the roster settings a commissioner can lock', () => {
    expect(groupForSettingsKey('position_limits')).toBe('rosters')
  })
})

describe('when a move is refused', () => {
  const limits = { QB: 2, K: 1 }
  const breach = (before: string[], after: string[]) => positionLimitBreach({ sport: 'NFL', limits, before, after })

  it('only when it takes a position past its limit', () => {
    expect(breach(['QB'], ['QB', 'QB'])).toBeNull()
    expect(breach(['QB', 'QB'], ['QB', 'QB', 'QB'])).toEqual({ position: 'QB', limit: 2, count: 3 })
    expect(breach(['QB', 'QB', 'RB'], ['QB', 'QB', 'WR'])).toBeNull()
  })

  it('never for a team already over that is not adding there', () => {
    const over = ['QB', 'QB', 'QB', 'QB']
    expect(breach([...over, 'RB'], [...over, 'WR'])).toBeNull()
    expect(breach(over, over.slice(1))).toBeNull()
    expect(breach([...over, 'RB'], [...over, 'QB'])).toEqual({ position: 'QB', limit: 2, count: 5 })
  })

  it('and never over a player whose position is not on file', () => {
    expect(positionLimitAllows({ sport: 'NFL', limits, held: ['QB', 'QB'], position: null })).toBe(true)
    expect(positionLimitAllows({ sport: 'NFL', limits, held: ['QB', null, undefined], position: 'QB' })).toBe(true)
    expect(positionLimitAllows({ sport: 'NFL', limits, held: ['QB', 'QB'], position: 'QB' })).toBe(false)
  })
})

describe('limits a team could never be built inside', () => {
  it.each(SPORTS)('%s: the default roster offers a limit per position it uses, and takes one', (sport) => {
    const { choices, spots } = positionLimitChoices(sport, null)
    expect(choices.length).toBeGreaterThan(2)
    expect(spots).toBeGreaterThan(8)
    for (const { position, starters } of choices) {
      expect(positionLimitGroups(sport)).toContain(position)
      // The lowest number the menu offers is one the server takes, and one lower is one it refuses.
      expect(positionLimitsProblem(sport, null, { [position]: Math.max(1, starters) }), `${sport} ${position} at ${starters}`).toBeNull()
      if (starters > 1) expect(positionLimitsProblem(sport, null, { [position]: starters - 1 }), `${sport} ${position} under`).toMatchObject({ code: 'starters' })
    }
    // Every position capped at exactly its starters leaves no room for a flex or a bench.
    const tight = Object.fromEntries(choices.map(({ position, starters }) => [position, Math.max(1, starters)]))
    expect(positionLimitsProblem(sport, null, tight)).not.toBeNull()
  })

  it('counts a flex: one running back, one receiver and one tight end cannot also fill it', () => {
    const settings = { roster: { config: { sections: [{ slots: { QB: 1, RB: 1, WR: 1, TE: 1, FLEX: 1, BN: 4 } }] } } }
    expect(positionLimitsProblem('NFL', settings, { RB: 1, WR: 1, TE: 1 })).toEqual({ code: 'starters', slots: ['FLEX'] })
    expect(positionLimitsProblem('NFL', settings, { RB: 1, WR: 1, TE: 2 })).toBeNull()
  })

  it('leaves a league with no limits, and an imported one, free to change its roster', () => {
    const slots = { QB: 2, RB: 2, BN: 3 }
    expect(rosterChangeRefusedByLimits({ sport: 'NFL', platform: 'allfantasy', settings: {} }, slots)).toBeNull()
    expect(rosterChangeRefusedByLimits({ sport: 'NFL', platform: 'sleeper', settings: { position_limits: { QB: 1 } } }, slots)).toBeNull()
    expect(rosterChangeRefusedByLimits({ sport: 'NFL', platform: 'allfantasy', settings: { position_limits: { QB: 1 } } }, slots)).toContain('(QB)')
  })
})

describe('a pick or a bid made for a manager', () => {
  const slots = [
    { slotName: 'QB', allowedPositions: ['QB'], starterCount: 1 },
    { slotName: 'RB', allowedPositions: ['RB'], starterCount: 1 },
    { slotName: 'BN', allowedPositions: ['QB', 'RB', 'WR'], starterCount: 0 },
  ]
  const withinOneQb = (held: string[]) => (position: string | null | undefined) => positionLimitAllows({ sport: 'NFL', limits: { QB: 1 }, held, position })

  it('passes by a full position, even when no starting spot is forced', () => {
    const guard = starterGuardFor(slots, ['QB', 'RB'], 6, withinOneQb(['QB', 'RB']))
    expect(guard.mustFill).toBe(false)
    expect(guardCandidates(guard, ['QB', 'WR', 'RB'], (p) => p)).toEqual(['WR', 'RB'])
  })

  it('still picks somebody when only a full position is left', () => {
    const guard = starterGuardFor(slots, ['QB', 'RB'], 6, withinOneQb(['QB', 'RB']))
    expect(guardCandidates(guard, ['QB', 'QB'], (p) => p)).toEqual(['QB', 'QB'])
  })

  it('keeps to the limits first when a forced starter is not there to take', () => {
    // Running back is forced; none is left, so it is a receiver before a second quarterback.
    const guard = starterGuardFor(slots, ['QB'], 2, withinOneQb(['QB']))
    expect(guard.mustFill).toBe(true)
    expect(guardCandidates(guard, ['QB', 'WR'], (p) => p)).toEqual(['WR'])
  })

  it('is unchanged in a league with no limits', () => {
    const guard = starterGuardFor(slots, ['QB', 'RB'], 6)
    expect(guardCandidates(guard, ['QB', 'WR'], (p) => p)).toEqual(['QB', 'WR'])
    expect(guard.withinLimits('QB')).toBe(true)
  })

  const team = (withinLimits?: (position: string) => boolean): ChimmyAuctionTeam => ({
    rosterId: 'a', budget: 200, openSpots: 10, ownPositions: ['QB'], enabled: true,
    profile: resolveManagerProfile({ rosterId: 'a', style: 'dynasty_owner', savedPersonality: 'BALANCED' }),
    ...(withinLimits ? { withinLimits } : {}),
  })
  const bidSlots: AuctionRosterSlot[] = [{ allowedPositions: ['QB'], count: 2, starter: true }, { allowedPositions: ['QB', 'RB'], count: 8, starter: false }]

  it('Chimmy does not bid on a player the team may not hold, and names someone it can', () => {
    const lot = { playerName: 'Star', position: 'QB', value: 60, tier: 'star' as const, unavailable: false }
    const round = (t: ChimmyAuctionTeam) => planChimmyBidRound({ teams: [t], lot, slots: bidSlots, currentBid: 1, currentBidderRosterId: 'b', minBid: 1, minIncrement: 1 })
    expect(round(team())).toHaveLength(1)
    expect(round(team(withinOneQb(['QB'])))).toHaveLength(0)
    const candidates = [{ player: 'Star', position: 'QB', value: 60, tier: 'star' as const }, { player: 'Back', position: 'RB', value: 5, tier: 'depth' as const }]
    expect(chooseChimmyNomination({ team: team(withinOneQb(['QB'])), candidates, slots: bidSlots, minBid: 1 })?.player).toBe('Back')
  })
})

describe('the words', () => {
  const texts = [
    positionLimitMessage({ position: 'QB', limit: 2, count: 3 }),
    positionLimitMessage({ position: 'QB', limit: 2, count: 3 }, 'Los Tigres (2)'),
    positionLimitMessage({ position: 'DEF', limit: 1, count: 2 }, 'The other team'),
    positionLimitMessage({ position: '1B', limit: 1, count: 2 }, 'One team'),
    positionLimitsProblemMessage({ code: 'starters', slots: ['RB', 'FLEX'] }),
    positionLimitsProblemMessage({ code: 'total', allowed: 10, spots: 15 }),
    rosterChangeRefusedByLimits({ sport: 'NFL', platform: 'allfantasy', settings: { position_limits: { QB: 1 } } }, { QB: 2, RB: 2, BN: 3 })!,
    rosterChangeRefusedByLimits({ sport: 'NFL', platform: 'allfantasy', settings: { position_limits: { QB: 1, RB: 1 } } }, { QB: 1, RB: 1, BN: 3 })!,
  ]

  it('says each server message in Spanish, with its numbers and names, and leaves English as it was', () => {
    for (const text of texts) {
      expect(positionLimitText('en', text)).toBe(text)
      const spanish = positionLimitText('es', text)
      expect(spanish, text).not.toBe(text)
      expect(spanish).not.toMatch(/\b(would|allow|allows|players|league|team|roster|limit|spot)\b/i)
      expect(spanish.match(/\d+/g)).toEqual(text.match(/\d+/g))
    }
    expect(positionLimitText('es', texts[1]!)).toContain('Los Tigres (2)')
    expect(positionLimitText('es', 'Some other refusal.')).toBe('Some other refusal.')
  })

  it('names every position of every sport in both languages', () => {
    for (const sport of SPORTS) {
      for (const position of positionLimitGroups(sport)) {
        for (const m of [positionLimitsMessages.en, positionLimitsMessages.es!]) expect(m.name!(sport, position), `${sport} ${position}`).not.toBe(position)
      }
    }
    expect(positionLimitsSummary('en', { QB: 3, K: 1 })).toBe('QB 3 · K 1')
    expect(positionLimitsSummary('es', {})).toBe('Sin límites')
  })
})
