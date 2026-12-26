// @vitest-environment node
/**
 * A Campus to Canton roster holds two lineups in one template: the pro spots, and the college ones (`C2C_QB`, `C2C_G`,
 * …). The draft seated pros in both (measured 2026-12-25 on a football league: 18 pro starters in a 9-spot lineup), and
 * every reader of the same template or saved layout counted the college spots as pro ones too. Here: the lineup a draft
 * writes, the lineup screen and the save check, and the season roster's layout, on the rosters creation really saves.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ league: null as Record<string, unknown> | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const prisma = { league: { findUnique: async () => h.league } }
  return { prisma, default: prisma }
})

import { computeProStartupDraftCapacity, isCollegeOnlySlot, startupDraftSeats } from '@/lib/draft/draftSettingsPolicy'
import { leagueRosterLimit } from '@/lib/league/rosterLimit'
import { resolveLineupStarterSlots } from '@/lib/league/lineupStarterSlots'
import { addFollowUpDraftPlayers, mergeNbaCollegeDraftPlayers } from '@/lib/live-draft-engine/RosterAssignmentService'
import { getRosterTemplateForLeague } from '@/lib/multi-sport/MultiSportRosterService'
import { getRosterTemplate } from '@/lib/multi-sport/RosterTemplateService'
import { resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { buildLineupSectionsFromPicks } from '@/lib/post-draft/buildStartersFromPicks'
import { validateRedraftLineup } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { starterSlotLabelChanges } from '@/lib/redraft/starterSlotLabels'
import { buildPlayerDataFromSections, collectTemplateSectionIssues, getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'

type Sport = 'NFL' | 'NBA'
type Slots = Record<string, number>

/** The saved roster, and one team's draft in the order it picked: one round per seat on each side. */
const LEAGUES = {
  NFL: {
    slots: resolveNflRosterTemplate('c2c').slots as Slots,
    // Enough depth at every position to fill both lineups, as the measured league had.
    pros: ['QB', 'QB', 'RB', 'WR', 'RB', 'WR', 'TE', 'RB', 'WR', 'RB', 'WR', 'TE', 'RB', 'WR', 'TE', 'WR', 'RB', 'WR', 'TE', 'RB', 'QB'],
    college: ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'RB', 'WR', 'QB', 'RB', 'WR', 'TE', 'RB', 'WR', 'QB', 'RB', 'WR', 'TE'],
    seats: { pro: 21, college: 19 },
    starters: ['QB', 'RB1', 'RB2', 'WR1', 'WR2', 'TE', 'FLEX1', 'FLEX2', 'SUPERFLEX'],
  },
  NBA: {
    slots: resolveNbaRosterTemplate('c2c').slots as Slots,
    pros: ['PG', 'C', 'SF', 'SG', 'PF', 'C', 'PG', 'SF', 'SG', 'PF', 'C', 'PG', 'SF', 'SG', 'PF'],
    college: Array.from({ length: 24 }, (_, i) => ['G', 'F', 'C'][i % 3]!),
    seats: { pro: 15, college: 24 },
    starters: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C1', 'C2', 'UTIL1', 'UTIL2'],
  },
}

const settingsOf = (sport: string, slots: Slots) => ({
  [`${sport.toLowerCase()}_roster_config`]: { slots },
  roster: { config: { sections: [{ key: 'all', slots }] } },
})
const leagueOf = (sport: string, slots: Slots) => ({
  id: 'c2c', platform: 'manual', sport, leagueType: 'c2c', leagueVariant: 'merged_devy_c2c', isDynasty: true, settings: settingsOf(sport, slots),
})
const pick = (side: 'pro' | 'college') => (position: string, i: number) => ({
  playerId: `${side}-${i}`, playerName: `${side} ${i}`, position, team: null, ...(side === 'college' ? { assetType: 'c2c_college' } : {}),
})

beforeEach(() => {
  h.league = null
})

/** What the season finalizer stores: a starter under his position, then the labels that fit the league's layout. */
function seasonRows(sport: Sport, playerData: Record<string, unknown>, settings: unknown) {
  const { starters, bench } = getNormalizedLineupSections(playerData)
  const rows = [...starters.map((p) => ({ p, slotType: String(p.position) })), ...bench.map((p) => ({ p, slotType: 'bench' }))].map(({ p, slotType }) => ({
    id: String(p.id), playerId: String(p.id), playerName: String(p.name), position: String(p.position), sport, slotType,
  }))
  const labels = starterSlotLabelChanges(sport, rows, resolveRedraftRosterConfig(sport, settings).starterCapacities)
  return rows.map((row) => ({ ...row, slotType: labels.get(row.id) ?? row.slotType }))
}

describe.each(['NFL', 'NBA'] as const)('%s Campus to Canton', (sport) => {
  const { slots, pros, college, seats, starters } = LEAGUES[sport]
  const settings = settingsOf(sport, slots)
  const proPicks = pros.map(pick('pro'))
  const collegePicks = college.map(pick('college'))
  const draftTemplate = () => {
    h.league = leagueOf(sport, slots)
    return getRosterTemplate(sport, 'standard', 'c2c')
  }
  const startup = async () =>
    mergeNbaCollegeDraftPlayers(buildPlayerDataFromSections({}, buildLineupSectionsFromPicks(proPicks, await draftTemplate())), collegePicks)
  // A yearly combined draft onto a team with no lineup builds one from the same board.
  const yearly = async () => addFollowUpDraftPlayers({}, [...proPicks, ...collegePicks], await draftTemplate(), true)

  it('the draft still reads both lineups from the template', async () => {
    const template = await draftTemplate()
    expect(template.slots.map((s) => s.slotName).sort()).toEqual(Object.keys(slots).filter((slot) => slots[slot]! > 0).sort())
    expect(startupDraftSeats(template.slots)).toEqual(seats)
    expect(computeProStartupDraftCapacity(template.slots)).toBe(proPicks.length)
  })

  it.each([
    ['the startup draft', startup],
    ['the yearly combined draft', yearly],
  ])('%s seats pros in the pro spots only, and the lineup is legal', async (_name, draft) => {
    const data = await draft()
    const sections = getNormalizedLineupSections(data)
    expect({ starters: sections.starters.length, bench: sections.bench.length, college: sections.devy.length })
      .toEqual({ starters: starters.length, bench: seats.pro - starters.length, college: seats.college })
    expect([...sections.starters, ...sections.bench].every((p) => String(p.id).startsWith('pro-'))).toBe(true)
    expect(sections.devy.every((p) => String(p.id).startsWith('college-'))).toBe(true)

    // No errors, and no warning either: "C2C_BN requires 10 starters" was the layout miscounting, not the lineup.
    const checked = validateRedraftLineup({
      sport, week: 1, players: seasonRows(sport, data, settings), rosterConfig: resolveRedraftRosterConfig(sport, settings),
    })
    expect(checked.issues).toEqual([])
  })

  it('the season layout counts the college spots as college spots', () => {
    const config = resolveRedraftRosterConfig(sport, settings)
    expect([...config.starterCapacities.keys()].filter((slot) => /^(C2C_.+|CAMPUS)$/.test(slot))).toEqual([])
    expect([...config.starterCapacities.values()].reduce((a, b) => a + b, 0)).toBe(starters.length)
    expect(config.devySlots).toBe(seats.college)
    expect(config.maxRosterSize, 'every spot, on both sides').toBe(Object.values(slots).reduce((a, b) => a + b, 0))
    // Waivers and trades: how many pros a team may hold. It was 40 in football, both sides together.
    expect(leagueRosterLimit({ sport, settings, platform: 'manual' }, 0)).toEqual({ limit: seats.pro, counts: 'active' })

    // College players on the season roster have a seat there, and one too many does not.
    const holding = (n: number) =>
      validateRedraftLineup({
        sport, week: 1, rosterConfig: config,
        players: Array.from({ length: n }, (_, i) => ({ playerId: `c${i}`, playerName: `C ${i}`, position: 'X', sport, slotType: 'devy' })),
      }).issues.filter((i) => i.severity === 'error').map((i) => i.code)
    expect(holding(seats.college)).toEqual([])
    expect(holding(seats.college + 1)).toEqual(['devy_slot_overflow'])
  })

  it('the lineup screen and the automatic lineup jobs offer the pro spots only, and the drafted lineup can be saved', async () => {
    const data = await startup()
    const template = await getRosterTemplateForLeague(sport, 'standard', 'c2c')
    expect(resolveLineupStarterSlots(leagueOf(sport, slots), template).map((s) => s.label)).toEqual(starters)
    expect(collectTemplateSectionIssues(data, template)).toEqual([])
  })
})

describe('which spots are college spots', () => {
  it('`C2C_*` is the college side of an NFL or NBA league, and the pro side of a college-sport one', async () => {
    for (const sport of ['NFL', 'NBA', 'nfl']) {
      expect([sport, isCollegeOnlySlot('C2C_QB', sport), isCollegeOnlySlot('c2c_bn', sport)]).toEqual([sport, true, true])
    }
    for (const sport of ['NCAAF', 'NCAAB', 'SOCCER']) expect([sport, isCollegeOnlySlot('C2C_QB', sport)]).toEqual([sport, false])
    for (const slot of ['DEVY', 'CAMPUS', 'COLLEGE']) expect([slot, isCollegeOnlySlot(slot, 'NFL')]).toEqual([slot, true])
    for (const slot of ['QB', 'BN', 'TAXI', 'IR', '', null]) expect([slot, isCollegeOnlySlot(slot, 'NFL')]).toEqual([slot, false])
  })

  it('a college-sport C2C league, which can no longer be created, keeps its pro spots', async () => {
    const slots = resolveNcaafRosterTemplate('c2c').slots as Slots
    h.league = leagueOf('NCAAF', slots)
    const template = await getRosterTemplateForLeague('NCAAF', 'standard', 'c2c')
    expect(template.slots.find((s) => s.slotName === 'C2C_QB')).toMatchObject({ starterCount: 1, devyCount: 0 })
    expect(resolveRedraftRosterConfig('NCAAF', settingsOf('NCAAF', slots)).starterCapacities.get('C2C_QB')).toBe(1)
  })
})
