/**
 * What redraft League Setup SENDS (owner, 2026-11-28, step 3). The page container (LeagueSettingsHub) with fetch
 * stubbed: turning custom daily waivers on writes a whole day-by-day schedule (the flag alone created none, so the
 * days stayed locked), and one day's picker rewrites only that day of a schedule read fresh.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHub } from '@/components/league-settings/hub/LeagueSettingsHub'
import { DAILY_WAIVER_SCHEDULE_SETTINGS_KEY, defaultDailyWaiverSchedule } from '@/lib/waivers/dailyWaiverSchedule'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

type Call = { url: string; method: string; body: Record<string, unknown> | null }
let calls: Call[] = []
let snapshot: Record<string, unknown> = {}
let customOn = false

function payload() {
  return {
    canEdit: true,
    settingsSnapshot: snapshot,
    league: { id: 'L1', name: 'Kingdom North', sport: 'NFL', season: 2026, timezone: 'America/New_York', teamCount: 12, waiverType: 'faab', waiverBudget: 100, waiverMinBid: 0, customDailyWaivers: customOn, irSlots: 1, teams: [] },
    settings: { draftType: 'snake', rounds: 15 },
  }
}

beforeEach(() => {
  calls = []
  snapshot = {}
  customOn = false
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    calls.push({ url, method, body })
    // Only the settings read and the saves answer; every other section's read is "not found", as a missing endpoint.
    if (method === 'GET' && !url.startsWith('/api/league/settings?')) return new Response('{}', { status: 404 })
    const json = method === 'GET' ? payload() : { ok: true }
    return new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const league = { id: 'L1', name: 'Kingdom North', avatarUrl: null, logoUrl: null, platform: 'allfantasy', sport: 'NFL', season: 2026, leagueSize: 12, leagueType: 'redraft', leagueVariant: null, isDynasty: false, bestBallMode: false, guillotineMode: false, settings: {} }
const inline = { canInline: () => false, render: () => null }

describe('redraft League Setup saves', () => {
  it('turning custom daily waivers on sends a whole enabled schedule, not just the flag', async () => {
    render(<LeagueSettingsHub league={league as never} userId="u1" isHeadCommissioner initialTab="setup" onOpenEditor={() => {}} inlineEditor={inline} />)
    const sw = await screen.findByRole('switch', { name: 'Allow Custom Daily Waivers' })
    fireEvent.click(sw)
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.url).toBe('/api/league/settings')
    expect(patch.body?.customDailyWaivers).toBeUndefined()
    expect(patch.body?.dailyWaiverSchedule).toEqual({ ...defaultDailyWaiverSchedule(), enabled: true })
  })

  it('one day’s picker sends the stored schedule with only that day changed', async () => {
    const stored = { ...defaultDailyWaiverSchedule(), enabled: true, processHour: 4 }
    snapshot = { [DAILY_WAIVER_SCHEDULE_SETTINGS_KEY]: stored }
    customOn = true
    render(<LeagueSettingsHub league={league as never} userId="u1" isHeadCommissioner initialTab="setup" onOpenEditor={() => {}} inlineEditor={inline} />)
    fireEvent.click(await screen.findByTestId('setting-row-__dailyWaiverDay:tue'))
    fireEvent.click(await screen.findByRole('radio', { name: /^Locked/ }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.body?.dailyWaiverSchedule).toEqual({ ...stored, days: { ...stored.days, tue: 'locked' } })
  })
})
