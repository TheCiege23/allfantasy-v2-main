// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { betaItemBonus, planBetaItemSettlement, type BetaItem } from '@/lib/zombie/beta2025Items'
import { serumAwardsOpen, shouldReviveAtWeekEnd, hasHordeTakenOver } from '@/lib/zombie/hordeTakeover'
import { withoutSerumGains } from '@/lib/zombie/beta2025ItemSettlement'
import { planBetaAmbush } from '@/lib/zombie/beta2025CombatPolicy'
import { checkAmbushPairing, formatAmbushAnnouncement, type AmbushTeamLabel } from '@/lib/zombie/ambushSchedule'
import { buildZombiePhases, getZombieSeasonSchedule } from '@/lib/zombie/zombieSeasonSchedule'
import { getZombieCreationProfile } from '@/lib/zombie/creationPolicy'

const item = (id: string, itemType: string, extra: Partial<BetaItem> = {}): BetaItem =>
  ({ id, teamStatusId: 'A', itemType, isUsed: false, isExpired: false, activationState: 'ready', activatesAtWeek: null, ...extra })

describe('1a · two-weapon cap', () => {
  it('only the top two weapons count, whatever the inventory size', () => {
    const inv = [item('k', 'weapon_knife'), item('a', 'weapon_axe'), item('b', 'weapon_bow'), item('g', 'weapon_gun'), item('g2', 'weapon_gun')]
    expect(betaItemBonus('r', 'Survivor', inv, 3)).toMatchObject({ weaponIds: ['g', 'g2'], weaponBonus: 20 })
    expect(betaItemBonus('r', 'Survivor', inv.slice(0, 3), 3)).toMatchObject({ weaponIds: ['b', 'a'], weaponBonus: 14 })
  })
  it('a held (unspent) bomb is never one of the two counted weapons', () => {
    expect(betaItemBonus('r', 'Survivor', [item('x', 'weapon_bomb'), item('k', 'weapon_knife')], 3).weaponBonus).toBe(4)
  })
})

describe('1b · per-sport schedule, no playoffs', () => {
  it.each(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'])('%s ends on its last regular-season week with no championship / serum-freeze copy', sport => {
    const s = getZombieSeasonSchedule(sport)
    expect(s.hasPlayoffs).toBe(false)
    expect(s.totalWeeks).toBe(getZombieCreationProfile(sport).scoringPeriods)
    expect(s.phases[0].startWeek).toBe(1)
    expect(s.phases.at(-1)!.endWeek).toBe(s.totalWeeks)
    s.phases.slice(1).forEach((p, i) => expect(p.startWeek).toBe(s.phases[i].endWeek + 1))
    expect(JSON.stringify(s)).not.toMatch(/championship weeks|no new serums|ultimate survivor crowned/i)
  })
  it('NFL runs the 18-week regular season; NFL playoffs start after Week 18', () => {
    expect(getZombieSeasonSchedule('NFL').totalWeeks).toBe(18)
  })
  it('rejects too-short seasons', () => expect(() => buildZombiePhases(3, { early: '', mid: '', late: '', finale: '' })).toThrow())
})

describe('1c · revival only at end of week', () => {
  const zombie = { status: 'Zombie', weekBecameZombie: 2, killedAtWeek: 2 }
  it('revives a zombie holding two serums at week end', () => expect(shouldReviveAtWeekEnd(zombie, 2, 5)).toBe(true))
  it('needs two serums', () => expect(shouldReviveAtWeekEnd(zombie, 1, 5)).toBe(false))
  it('never revives in the week of infection', () => expect(shouldReviveAtWeekEnd({ ...zombie, weekBecameZombie: 5 }, 3, 5)).toBe(false))
  it('only zombies revive', () => expect(shouldReviveAtWeekEnd({ status: 'Survivor' }, 2, 5)).toBe(false))
})

describe('1d · horde victory: league plays on, no more serums', () => {
  it('detects the takeover', () => expect(hasHordeTakenOver(['Whisperer', 'Zombie', 'Zombie'])).toBe(true))
  it('closes serum awards in the takeover week and every week after', () => {
    expect(serumAwardsOpen({ takeoverWeek: 9, week: 9, statuses: ['Zombie', 'Survivor'] })).toBe(false)
    expect(serumAwardsOpen({ takeoverWeek: 9, week: 12, statuses: ['Zombie'] })).toBe(false)
  })
  it('closes awards once every Survivor is turned, unless a revival is due this week', () => {
    expect(serumAwardsOpen({ takeoverWeek: null, week: 6, statuses: ['Whisperer', 'Zombie'] })).toBe(false)
    expect(serumAwardsOpen({ takeoverWeek: null, week: 6, statuses: ['Whisperer', 'Zombie'], pendingRevivals: 1 })).toBe(true)
    expect(serumAwardsOpen({ takeoverWeek: null, week: 6, statuses: ['Whisperer', 'Zombie', 'Survivor'] })).toBe(true)
  })
  it('drops serum awards and serum loot but keeps weapons', () => {
    const teams = [{ id: 'A', rosterId: 'a', status: 'Zombie' }, { id: 'B', rosterId: 'b', status: 'Zombie' }]
    const items = [item('s1', 'serum', { teamStatusId: 'B' }), item('g', 'weapon_gun', { teamStatusId: 'B' })]
    const plan = planBetaItemSettlement({ week: 10, teams, items, openingByRoster: { a: 0, b: 0 }, bashingThreshold: 60, maulingThreshold: 60,
      weaponsEnabled: true, highScoreEnabled: true, combatSerumsEnabled: true,
      matchups: [{ matchupId: 'm', homeRosterId: 'a', awayRosterId: 'b', homeScore: 190, awayScore: 100, homeBaseScore: 190, awayBaseScore: 100, homeWeaponBonus: 0, awayWeaponBonus: 0 }] })
    expect(plan.awards.some(a => a.itemType === 'serum')).toBe(true)
    const closed = withoutSerumGains(plan, items)
    expect(closed.awards.some(a => a.itemType === 'serum')).toBe(false)
    expect(closed.transfers.map(t => t.itemId)).toEqual(['g'])
    expect(closed.awards.some(a => a.itemType.startsWith('weapon_'))).toBe(true)
  })
})

describe('Step 2 · Ambush schedule picker', () => {
  const current = [{ homeRosterId: 'a', awayRosterId: 'b' }, { homeRosterId: 'c', awayRosterId: 'd' }, { homeRosterId: 'e', awayRosterId: 'f' }]
  const teamIds = ['a', 'b', 'c', 'd', 'e', 'f']
  it('accepts any-vs-any pairings (zombie vs zombie, survivor vs survivor)', () => {
    const proposed = [{ homeRosterId: 'a', awayRosterId: 'c' }, { homeRosterId: 'b', awayRosterId: 'd' }, { homeRosterId: 'e', awayRosterId: 'f' }]
    expect(checkAmbushPairing({ teamIds, current, proposed })).toMatchObject({ ok: true, changed: true })
  })
  it('flags duplicates, self-pairing, missing teams and unchanged plans inline', () => {
    const dup = checkAmbushPairing({ teamIds, current, proposed: [{ homeRosterId: 'a', awayRosterId: 'c' }, { homeRosterId: 'c', awayRosterId: 'd' }, { homeRosterId: 'e', awayRosterId: 'f' }] })
    expect(dup.ok).toBe(false)
    expect(dup.slotErrors[2]).toBe('Already in Matchup 1')
    expect(dup.unpaired).toEqual(['b'])
    const self = checkAmbushPairing({ teamIds, current, proposed: [{ homeRosterId: 'a', awayRosterId: 'a' }, ...current.slice(1)] })
    expect(self.slotErrors[1]).toBe('A team cannot play itself')
    expect(checkAmbushPairing({ teamIds, current, proposed: [{ homeRosterId: 'a', awayRosterId: '' }, ...current.slice(1)] }).slotErrors[1]).toBe('Pick a team')
    expect(checkAmbushPairing({ teamIds, current, proposed: current })).toMatchObject({ ok: false, error: 'Change at least one matchup.' })
  })
  it('keeps locked matchups in place', () => {
    const proposed = [{ homeRosterId: 'a', awayRosterId: 'c' }, { homeRosterId: 'b', awayRosterId: 'd' }, { homeRosterId: 'e', awayRosterId: 'f' }]
    expect(checkAmbushPairing({ teamIds, current, proposed, lockedRows: new Set([0]) }).ok).toBe(false)
  })
  it('server plan rewrites only changed rows, keeps ids, and rejects invalid plans', () => {
    const rows = current.map((m, i) => ({ id: `m${i}`, ...m }))
    const plan = planBetaAmbush(rows, [{ homeRosterId: 'a', awayRosterId: 'd' }, { homeRosterId: 'c', awayRosterId: 'b' }, { homeRosterId: 'e', awayRosterId: 'f' }], new Set())
    expect(plan.filter(r => r.changed).map(r => [r.id, r.homeRosterId, r.awayRosterId])).toEqual([['m0', 'a', 'd'], ['m1', 'c', 'b']])
    expect(plan.find(r => r.id === 'm2')).toMatchObject({ changed: false })
    expect(() => planBetaAmbush(rows, [{ homeRosterId: 'a', awayRosterId: 'a' }, ...current.slice(1)], new Set())).toThrow('exactly once')
    expect(() => planBetaAmbush(rows, current, new Set())).toThrow('at least one')
    expect(() => planBetaAmbush(rows, [{ homeRosterId: 'a', awayRosterId: 'd' }, { homeRosterId: 'c', awayRosterId: 'b' }, current[2]], new Set(['b']))).toThrow('locked')
  })
  it('announces every new pairing in chat without exposing team roles', () => {
    const labels = new Map<string, AmbushTeamLabel>([['a', { name: 'Alpha', role: 'Whisperer' }], ['b', { name: 'Bravo', role: 'Zombie' }], ['c', { name: 'Charlie', role: 'Survivor' }], ['d', { name: 'Delta', role: null }]])
    const text = formatAmbushAnnouncement(7, [{ homeRosterId: 'a', awayRosterId: 'c' }, { homeRosterId: 'b', awayRosterId: 'd' }], labels)
    expect(text.split('\n')).toEqual(['🧟 AMBUSH! The Whisperer has rewritten Week 7 matchups', '• Alpha vs Charlie', '• Bravo vs Delta'])
  })
})
