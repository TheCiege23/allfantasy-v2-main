/**
 * "Fine-tune your league" topic rules (lib/league-settings-home/fineTuneTopics.ts): which topics show, what each
 * says, and which choices are offered — all of them ones the existing saves accept.
 */
import { describe, expect, it } from 'vitest'
import type { SettingsHomeSection } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import {
  buildFineTuneTopics,
  draftOrderChoices,
  formatDraftWhen,
  pickClockLabel,
  pickClockSteps,
  playoffTeamChoices,
  teamCountChoices,
  waiverSummary,
} from '@/lib/league-settings-home/fineTuneTopics'

const row = (id: string, value: string, editable = true) => ({ id, label: id, value, ...(editable ? { target: 'general' as const } : {}) })
const sections = (editable = true): SettingsHomeSection[] => [
  { id: 'general', title: 'General', rows: [row('teams', '12', editable), row('waivers', 'FAAB · $100', editable)] },
  { id: 'roster-scoring', title: 'Roster', rows: [row('roster', 'QB, 2 RB, 2 WR, TE, FLEX, K, DEF, 6 BN', editable), row('scoring', 'Half PPR', editable)] },
  { id: 'draft', title: 'Draft', rows: [row('draft-shape', 'Snake · 15 rounds · 90s', editable)] },
  { id: 'playoffs', title: 'Playoffs', rows: [row('playoffs', '6 teams · starts Wk 15', editable)] },
]

const redraft = { leagueType: 'redraft', timezone: 'America/New_York', waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 }

describe('buildFineTuneTopics', () => {
  it('lists the six topics in the mockup order with their current answers', () => {
    const topics = buildFineTuneTopics({
      sections: sections(),
      league: redraft,
      teamCount: 12,
      draft: { type: 'snake', dateIso: null, timerSeconds: 90 },
    })
    expect(topics.map((t) => [t.id, t.value])).toEqual([
      ['draft', 'Snake · date not set'],
      ['teams', '12'],
      ['scoring', 'Half PPR'],
      ['roster', 'QB, 2 RB, 2 WR, TE, FLEX, K, DEF, 6 BN'],
      ['waivers', '$100 free-agent budget'],
      ['playoffs', '6 teams'],
    ])
  })

  it('shows the draft date in the league time zone', () => {
    const [draft] = buildFineTuneTopics({
      sections: sections(),
      league: redraft,
      teamCount: 12,
      draft: { type: 'linear', dateIso: '2026-12-06T00:30:00.000Z', timerSeconds: 90 },
    })
    expect(draft!.value).toBe('Linear · Sat, Dec 5 · 7:30 PM')
  })

  it('marks the draft as loading until its settings arrive', () => {
    const [draft] = buildFineTuneTopics({ sections: sections(), league: redraft, teamCount: 12, draft: null })
    expect(draft).toMatchObject({ id: 'draft', pending: true })
  })

  it('leaves out Playoffs for formats that have none', () => {
    for (const leagueType of ['guillotine', 'survivor', 'big_brother']) {
      const ids = buildFineTuneTopics({ sections: sections(), league: { ...redraft, leagueType }, teamCount: 12, draft: null }).map((t) => t.id)
      expect(ids).not.toContain('playoffs')
    }
  })

  it('leaves out every topic the viewer cannot edit', () => {
    expect(buildFineTuneTopics({ sections: sections(false), league: redraft, teamCount: 12, draft: null })).toEqual([])
  })
})

describe('choices', () => {
  it('offers the pick clocks the save accepts, keeping a custom current one', () => {
    expect(pickClockSteps(90)).toEqual([30, 60, 90, 120, 300, 600, 1200, 1800, 3600, 7200, 14400, 21600, 28800])
    expect(pickClockSteps(45)).toContain(45)
    expect(pickClockLabel(90)).toBe('90 seconds')
    expect(pickClockLabel(60)).toBe('1 minute')
    expect(pickClockLabel(14400)).toBe('4 hours')
  })

  it('never offers fewer teams than have joined, and keeps an odd current size', () => {
    expect(teamCountChoices(12, 0)).toEqual([4, 6, 8, 10, 12, 14, 16, 18, 20])
    expect(teamCountChoices(12, 7)[0]).toBe(8)
    expect(teamCountChoices(11, 3)).toContain(11)
    expect(teamCountChoices(24, 0).at(-1)).toBe(24)
  })

  it('offers playoff fields that fit the league', () => {
    expect(playoffTeamChoices(8, 4)).toEqual([2, 4, 6, 8])
    expect(playoffTeamChoices(12, 7)).toEqual([2, 4, 6, 7, 8, 10, 12])
  })

  it('offers only the draft orders the format allows', () => {
    expect(draftOrderChoices({ leagueType: 'redraft' })).toEqual(['snake', 'linear', 'auction'])
  })

  it('summarises waivers in plain words', () => {
    expect(waiverSummary('faab', 250)).toBe('$250 free-agent budget')
    expect(waiverSummary('rolling', null)).toBe('Rolling waivers')
    expect(waiverSummary('reverse_standings', null)).toBe('Worst team first')
  })

  it('formats a missing or bad draft date as null', () => {
    expect(formatDraftWhen(null, 'America/New_York')).toBeNull()
    expect(formatDraftWhen('not a date', 'America/New_York')).toBeNull()
  })
})
