/**
 * A War Room tool that fails must not take the War Room with it (2026-12-20). The tool's failure went into the
 * panel's own error, and the panel shows that error INSTEAD of everything: one line, no plan, no standings, no
 * buttons, no way back but a reload. The failure now shows under the buttons and the next run clears it.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { guillotineWarRoomState } from '@/app/e2e/guillotine-league/fixtures'
import { evaluateRosterRisk } from '@/lib/guillotine-war-room/guillotineRosterRiskEngine'

const client = vi.hoisted(() => ({
  fetchGuillotineWarRoomState: vi.fn(),
  fetchGuillotineRosterRisk: vi.fn(),
  fetchGuillotineLineupSafety: vi.fn(),
  fetchGuillotineFaabPlan: vi.fn(),
  fetchGuillotineWaivers: vi.fn(),
  fetchGuillotineDroppedPlayers: vi.fn(),
  analyzeGuillotineWarRoomTrade: vi.fn(),
  askGuillotineWarRoom: vi.fn(),
}))
vi.mock('@/lib/guillotine-war-room/client', () => client)
// The reader's language, switchable per test.
const reader = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/guillotine/useGuillyT', async () => {
  const { guillyText } = await import('@/lib/guillotine/guillySpanish')
  return { useGuillyT: () => (english: string) => guillyText(reader.language, english) }
})
vi.mock('@/components/subscription/PlanLockedButton', () => ({
  PlanLockedButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

import { GuillotineWarRoomPanel } from '@/app/league/[leagueId]/tabs/guillotine/GuillotineWarRoomPanel'

const state = guillotineWarRoomState('chop_week')

beforeEach(() => {
  client.fetchGuillotineWarRoomState.mockResolvedValue(state)
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
})
afterEach(() => {
  reader.language = 'en'
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('a War Room tool that fails', () => {
  it('says so under the buttons and leaves the War Room on screen', async () => {
    client.fetchGuillotineRosterRisk.mockRejectedValue(new Error('Request failed (500)'))
    render(<GuillotineWarRoomPanel leagueId="L" />)
    fireEvent.click(await screen.findByTestId('guillotine-war-room-tool-roster-risk'))

    const alert = await screen.findByTestId('guillotine-war-room-tool-error')
    expect(alert.textContent).toContain('Request failed (500)')
    expect(alert.getAttribute('role')).toBe('alert')
    // The whole panel is still there: plan, standings and every button.
    expect(screen.queryByTestId('guillotine-war-room-error')).toBeNull()
    expect(screen.getByTestId('guillotine-war-room-weekly-plan')).toBeTruthy()
    expect(screen.getByTestId('guillotine-war-room-standings')).toBeTruthy()
    expect(screen.getByTestId('guillotine-war-room-tool-faab-plan')).toBeTruthy()
  })

  it('a Spanish reader is not shown the server\'s English sentence', async () => {
    reader.language = 'es'
    client.fetchGuillotineRosterRisk.mockRejectedValue(new Error('Request failed (500)'))
    render(<GuillotineWarRoomPanel leagueId="L" />)
    fireEvent.click(await screen.findByTestId('guillotine-war-room-tool-roster-risk'))

    const alert = await screen.findByTestId('guillotine-war-room-tool-error')
    expect(alert.textContent).toBe('No se pudo ejecutar. Toca el botón para intentarlo de nuevo.')
  })

  it('the next run that works clears the failure and shows its result', async () => {
    client.fetchGuillotineRosterRisk.mockRejectedValueOnce(new Error('Request failed (500)'))
    client.fetchGuillotineRosterRisk.mockResolvedValueOnce({ rosterRisk: evaluateRosterRisk(state.context, state.context.userRosterId!) })
    render(<GuillotineWarRoomPanel leagueId="L" />)
    const button = await screen.findByTestId('guillotine-war-room-tool-roster-risk')
    fireEvent.click(button)
    await screen.findByTestId('guillotine-war-room-tool-error')

    fireEvent.click(button)
    await screen.findByTestId('guillotine-war-room-roster-risk-result')
    await waitFor(() => expect(screen.queryByTestId('guillotine-war-room-tool-error')).toBeNull())
  })

  it('a War Room that never loaded still shows the panel error', async () => {
    client.fetchGuillotineWarRoomState.mockRejectedValue(new Error('Request failed (503)'))
    render(<GuillotineWarRoomPanel leagueId="L" />)
    expect((await screen.findByTestId('guillotine-war-room-error')).textContent).toContain('Request failed (503)')
  })
})
