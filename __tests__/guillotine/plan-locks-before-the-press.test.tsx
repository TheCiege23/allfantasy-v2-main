/**
 * A Guilly setting that needs a plan says so BEFORE it is pressed (2026-12-16, audit findings 5.1, 5.3 and 5.6).
 *
 *   - setup offered Double-chop weeks to everyone, created the league without them, then showed an error, and left a
 *     Create button that made a second league;
 *   - the war room's Ask was refused by the server with no plan named and nowhere to go;
 *   - the Chimmy panel's upgrade prompt was for a different feature.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { plan, push, gate } = vi.hoisted(() => ({
  plan: { state: { featureAccess: true, loading: false, error: null as string | null, upgradePath: '/upgrade?x=1' }, asked: [] as string[] },
  push: vi.fn(),
  gate: vi.fn(),
}))
vi.mock('@/hooks/useEntitlement', () => ({ useEntitlement: (feature: string) => { plan.asked.push(feature); return plan.state } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/hooks/useAfSubGate', () => ({ useAfSubGate: (feature: string) => { gate(feature); return { handleApiResponse: async () => true } } }))
vi.mock('@/components/subscription/FeatureGate', () => ({ FeatureGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

import { PlanLockedButton } from '@/components/subscription/PlanLockedButton'
import { GuillotineAIPanel } from '@/components/guillotine/GuillotineAIPanel'
import { GuillotineWarRoomPanel } from '@/app/league/[leagueId]/tabs/guillotine/GuillotineWarRoomPanel'

const set = (over: Partial<typeof plan.state>) => { plan.state = { ...plan.state, ...over } }
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })

beforeEach(() => {
  set({ featureAccess: true, loading: false, error: null })
  plan.asked = []
  push.mockClear()
  gate.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the war room’s Ask is AF Legacy', () => {
  const context = { leagueId: 'L', leagueName: 'Chop Night', sport: 'NFL', currentWeek: 3, activeTeamCount: 10, eliminatedTeamCount: 2, guillotine: { tradesEnabled: false, dangerMarginPoints: 10, teamsPerChop: 1 }, standings: [], missingDataFlags: [] }
  const open = async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { context, survival: null, weeklyPlan: null })))
    render(<GuillotineWarRoomPanel leagueId="L" />)
  }

  it('🛑 shows the lock and the plan instead of a button the server refuses', async () => {
    set({ featureAccess: false })
    await open()
    const lock = await screen.findByTestId('guillotine-war-room-ask-locked')
    expect(lock.getAttribute('href')).toBe('/upgrade?x=1')
    expect(lock.textContent).toContain('AF Legacy')
    expect(screen.queryByTestId('guillotine-war-room-ask-submit')).toBeNull()
    expect(plan.asked).toContain('war_room_draft_strategy')
  })

  it('[control] with the plan it is the Ask button', async () => {
    await open()
    expect(await screen.findByTestId('guillotine-war-room-ask-submit')).toBeTruthy()
    expect(screen.queryByTestId('guillotine-war-room-ask-locked')).toBeNull()
  })
})

/* Guilly audit, 2026-12-15: a chopped manager was offered lineup, waiver and FAAB tools. */
describe('Guilly War Room: a chopped team', () => {
  const tools = () => [...document.querySelectorAll('[data-testid^="guillotine-war-room-tool-"]')].map((b) => b.textContent)
  const open = async (riskLevel: string) => {
    const mine = { rosterId: 'r1', teamName: 'Headless', ownerName: 'Me', isUserTeam: true, eliminated: riskLevel === 'eliminated', choppedInPeriod: riskLevel === 'eliminated' ? 2 : null, seasonPointsCumul: 200, tier: 'danger', pointsFromChopZone: null }
    const context = { leagueId: 'L', sport: 'NFL', currentWeek: 3, activeTeamCount: 10, eliminatedTeamCount: 2, guillotine: { tradesEnabled: true, dangerMarginPoints: 10, teamsPerChop: 1 }, standings: [mine], teams: [], missingDataFlags: [] }
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { context, survival: { riskLevel, safetyMargin: null }, weeklyPlan: null })))
    render(<GuillotineWarRoomPanel leagueId="L" />)
    return screen.findByTestId('guillotine-war-room-survival-card')
  }

  it('🛑 is told it is out, with no lineup, waiver, FAAB or trade tool', async () => {
    const card = await open('eliminated')
    expect(card.textContent).toContain('Chopped')
    expect(card.textContent).toContain('Out since week 2')
    expect(card.textContent).not.toMatch(/chop risk|cut line/)
    expect(tools()).toEqual(['Chopped teams’ players'])
    expect(screen.queryByText(/surviving the chop/)).toBeNull()
  })

  it('[control] a team still in keeps them all', async () => {
    expect((await open('moderate')).textContent).toContain('Your chop risk')
    expect(tools()).toEqual(['Roster risk', 'Lineup safety', 'FAAB plan', 'Waivers', 'Chopped teams’ players', 'Trade analyzer'])
  })
})

it('a locked button keeps its dark-card colour unless the page names another', () => {
  set({ featureAccess: false })
  render(<PlanLockedButton featureId="war_room_draft_strategy" label="Ask" testId="a"><button type="button">Ask</button></PlanLockedButton>)
  expect(screen.getByTestId('a').querySelector('.text-white\\/45')).toBeTruthy()
})

it('🛑 the Chimmy panel’s upgrade prompt is for the Guilly Chimmy plan', () => {
  render(<GuillotineAIPanel leagueId="L" deterministicSummary={{ survivalStandings: [], dangerTiers: [], choppedThisWeek: [], recentChopEvents: [] } as never} />)
  expect(gate).toHaveBeenCalledWith('guillotine_ai')
  expect(gate).not.toHaveBeenCalledWith('commissioner_ai_tools')
})
