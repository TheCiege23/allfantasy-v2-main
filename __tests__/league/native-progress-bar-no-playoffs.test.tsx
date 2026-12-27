/**
 * The progress bar in a league's header, for a season with no playoffs (2026-12-27). Every format but Survivor and
 * Guilly drew one fixed list of stages, so a season-total best ball league read "Setup · Draft · Regular season ·
 * Playoffs · Offseason" and waited for a stage that never comes. A roto league draws the season race instead, which
 * named the league's stored playoff week until its season existed.
 */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'

const TABS = [{ id: 'native_home', label: 'League home' }, { id: 'roster', label: 'My team' }]
const WITH_PLAYOFFS = ['Setup', 'Draft', 'Regular season', 'Playoffs', 'Offseason']
const NO_PLAYOFFS = ['Setup', 'Draft', 'Regular season', 'Offseason']

function mount(over: Record<string, unknown>, props: Record<string, unknown> = {}) {
  const league = {
    id: 'lg1', name: 'Sample League', platform: 'allfantasy', sport: 'NFL', season: 2026, teamCount: 8, format: 'best_ball',
    scoring: 'Half PPR', currentWeek: 9, lifecycleState: 'in_season', ...over,
  } as never
  const { container } = render(
    <NativeLeagueWorkspace native league={league} leagues={[league]} tabs={TABS} activeTab="native_home" isCommissioner
      onSelectTab={() => {}} onOpenSettings={() => {}} leftPanel={null} rightPanel={null} {...props}>
      <div>tab</div>
    </NativeLeagueWorkspace>,
  )
  return container
}
const stages = (root: Element) => [...root.querySelectorAll('.nl-phase li')].map((li) => li.textContent)
const current = (root: Element) => [...root.querySelectorAll('.nl-phase li[aria-current=step]')].map((li) => li.textContent)
const race = (root: Element) => [...root.querySelectorAll('.nl-rd-track-marks li')].map((li) => li.textContent)

const seasonTotal = { bestBallMode: true, leagueType: 'best_ball', settings: { best_ball_settings: { cumulativeScoring: true, playoffTeams: 0, playoffFormat: 'none' } } }
const bestBallWithPlayoffs = { bestBallMode: true, leagueType: 'best_ball', settings: { best_ball_settings: { cumulativeScoring: false, matchupFormat: 'h2h', playoffTeams: 4, playoffFormat: 'bracket' } } }
const redraft = { format: 'redraft', leagueType: 'redraft', leagueVariant: null }

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
  HTMLDialogElement.prototype.showModal ??= function () {}
  HTMLDialogElement.prototype.close ??= function () {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('a league with no playoffs', () => {
  it.each([
    ['season-total best ball', seasonTotal],
    ['Zombie', { format: 'zombie', leagueType: 'zombie', leagueVariant: 'zombie' }],
  ])('🛑 %s: the bar goes from the regular season to the offseason', (_name, over) => {
    const root = mount(over)
    expect(stages(root)).toEqual(NO_PLAYOFFS)
    expect(current(root)).toEqual(['Regular season'])
  })

  it.each([['pre_draft', 'Setup'], ['drafting', 'Draft'], ['completed', 'Offseason']])('%s still marks its own stage', (lifecycleState, stage) => {
    const root = mount({ ...seasonTotal, lifecycleState })
    expect(stages(root)).toEqual(NO_PLAYOFFS)
    expect(current(root)).toEqual([stage])
  })

  it('🛑 roto: the season race names no playoff week, even before its season exists', () => {
    const root = mount({ ...redraft, settings: { scoring_mode: 'roto' } }, { seasonFacts: { totalWeeks: 17, playoffStartWeek: 14 } })
    expect(race(root)).toEqual(['Draft ✓', 'Week 9 · now'])
  })
})

it('🛑 Zombie: the line above its Standings page promises no playoff race', () => {
  const root = mount(
    { format: 'zombie', leagueType: 'zombie', leagueVariant: 'zombie' },
    { activeTab: 'standings', tabs: [...TABS, { id: 'standings', label: 'Standings' }] },
  )
  expect(root.querySelector('.nl-zombie-scene-detail')?.textContent).toBe('See where every team stands.')
})

describe('a season that is already in its playoffs keeps the stage it is in', () => {
  it('the bar', () => {
    const root = mount({ ...seasonTotal, lifecycleState: 'playoffs' })
    expect(stages(root)).toEqual(WITH_PLAYOFFS)
    expect(current(root)).toEqual(['Playoffs'])
  })

  it('the season race', () => {
    const root = mount({ ...redraft, lifecycleState: 'playoffs', currentWeek: 15, settings: { scoring_mode: 'roto' } }, { seasonFacts: { totalWeeks: 17, playoffStartWeek: 14 } })
    expect(race(root)).toContain('Playoffs · Wk 14')
  })
})

describe('[control] a league that has playoffs', () => {
  it.each([
    ['best ball with a bracket', bestBallWithPlayoffs],
    ['dynasty', { format: 'dynasty', leagueType: 'dynasty', isDynasty: true, settings: {} }],
    ['an imported best ball league', { ...seasonTotal, platform: 'sleeper' }],
  ])('%s keeps all five stages', (_name, over) => {
    const root = mount(over)
    expect(stages(root)).toEqual(WITH_PLAYOFFS)
    expect(current(root)).toEqual(['Regular season'])
  })

  it('redraft keeps its playoff and championship weeks', () => {
    const root = mount({ ...redraft, settings: {} }, { seasonFacts: { totalWeeks: 17, playoffStartWeek: 14 } })
    expect(race(root)).toEqual(['Draft ✓', 'Week 9 · now', 'Playoffs · Wk 14', 'Championship · Wk 17'])
  })
})
