// @vitest-environment jsdom
/** What a commissioner and a manager read when playoff steals start partway through the playoffs. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { PirateRulesEditor } from '@/components/league-settings/home/PirateRulesEditor'
import { WeeklyDeck } from '@/components/pirate/PirateWeekly'
import type { PirateDashboard } from '@/components/pirate/PirateHome'
import { buildPirateRuleGroups } from '@/lib/league-settings-hub/hubModel'
import { pirateState } from '@/lib/pirate/demo'
import { piratePlayoffStartNote, pirateStealsResumeWeek, readPirateRules } from '@/lib/pirate/rules'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const rulesWith = (extra: Record<string, unknown> = {}) => readPirateRules({ pirate: extra })
const fromWeek16 = { playoffClaims: true, playoffClaimsFrom: { season: 2026, week: 16 } }

describe('Pirate rules', () => {
  async function open(rules: Record<string, unknown>, note: string | null = null) {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ rules: rulesWith(rules), playoffStealsNote: note }) })
    vi.stubGlobal('fetch', fetchMock)
    render(<PirateRulesEditor leagueId="L" />)
    return { fetchMock, box: await screen.findByRole('checkbox', { name: /Allow steals in playoffs/ }) }
  }

  it('explains the next-round start before it is saved, then names the week', async () => {
    const { fetchMock, box } = await open({})
    expect(screen.queryByTestId('pirate-playoff-start')).toBeNull()
    fireEvent.click(box)
    expect(screen.getByTestId('pirate-playoff-start')).toHaveTextContent('steals begin with the next round, so every team can set locks first')

    const saved = rulesWith(fromWeek16)
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ rules: saved, playoffStealsNote: piratePlayoffStartNote(saved, 2026) }) })
    fireEvent.click(screen.getByTestId('pirate-rules-save'))
    await waitFor(() => expect(screen.getByTestId('pirate-playoff-start')).toHaveTextContent('Playoff steals count from Week 16 on'))
    expect(box).toHaveAccessibleDescription(/Week 16/)

    fireEvent.click(box)
    expect(screen.queryByTestId('pirate-playoff-start')).toBeNull()
  })

  it('[control] adds nothing when the whole postseason counts', async () => {
    await open({ playoffClaims: true })
    expect(screen.queryByTestId('pirate-playoff-start')).toBeNull()
  })
})

describe('the Deck while steals wait for their first round', () => {
  const deck = (rules: Record<string, unknown>, week = 15, enabled = false): PirateDashboard => ({ ...pirateState('quiet'),
    rules: rulesWith(rules), season: { season: 2026, playoffStartWeek: 15 }, week, canEditProtections: enabled, protectionsEnabled: enabled, claims: [], protections: [] })
  const headline = (data: PirateDashboard) => {
    render(<WeeklyDeck data={data} commissioner={false} selected={[]} ranking={[]} />)
    return screen.getByRole('status')
  }

  it('says when they start', () => { expect(headline(deck(fromWeek16))).toHaveTextContent('Steals start in Week 16') })
  it('[control] says paused when they are off', () => { expect(headline(deck({}))).toHaveTextContent('Steals paused') })
  it('says paused when no round was left', () => {
    expect(headline(deck({ playoffClaims: true, playoffClaimsFrom: { season: 2026, week: null } }))).toHaveTextContent('Steals paused')
  })
})

describe('League Setup', () => {
  const row = (rules: Record<string, unknown>, season = 2026) => buildPirateRuleGroups({ league: { season }, settingsSnapshot: { pirate: rules } } as never)
    .flatMap((group) => group.rows).find((entry) => entry.key === 'piratePlayoffs')!.value

  it('names the first week that counts, for that season only', () => {
    expect(row(fromWeek16)).toBe('From Week 16')
    expect(row(fromWeek16, 2027)).toBe(row({ playoffClaims: true }))
    expect(row({ playoffClaims: true, playoffClaimsFrom: { season: 2026, week: null } })).toBe('From next season')
  })
})

it('knows when paused steals come back', () => {
  const season = { season: 2026, playoffStartWeek: 15 }
  expect(pirateStealsResumeWeek(15, season, rulesWith(fromWeek16))).toBe(16)
  expect(pirateStealsResumeWeek(16, season, rulesWith(fromWeek16))).toBeNull()
  expect(pirateStealsResumeWeek(15, season, rulesWith({}))).toBeNull()
  expect(pirateStealsResumeWeek(14, season, rulesWith(fromWeek16))).toBeNull()
})
