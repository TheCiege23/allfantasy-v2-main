import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import DemoLeagueAdminClient from '@/app/admin/demo-league/DemoLeagueAdminClient'

/**
 * What the "Record a week" panel tells the admin. It used to say "Off. Turn it on…" for a league that can
 * never be recorded, and "/demo does not change" after replays had shipped.
 */
type Recording = { recording: { fromWeek: number; toWeek: number; startedAt: string } | null; recorded: never[]; recordableWeeks: number[]; supported: boolean } | null

async function panel(recording: Recording): Promise<HTMLElement> {
  const body = {
    configured: true, replay: null, frozen: null, finishedWeeks: [], recording,
    source: { leagueId: 'lg-1', setAt: '2026-10-01T00:00:00.000Z' },
    league: { id: 'lg-1', name: 'Sample League', platform: 'espn', sport: 'NFL', season: 2026 },
  }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })))
  render(<DemoLeagueAdminClient />)
  return screen.findByTestId('demo-league-record')
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const off = { recording: null, recorded: [] as never[] }

describe('the record panel', () => {
  it('says a league that cannot be recorded cannot be, and never tells the admin to turn it on', async () => {
    const el = await panel({ ...off, supported: false, recordableWeeks: [] })
    expect(el.textContent).toContain('Not available for this league. Only a Sleeper NFL league can be recorded.')
    expect(el.textContent).not.toMatch(/Turn it on|Visitors see/)
    expect(el.querySelector('button, select')).toBeNull()
  })

  it('says so when no week is left, without offering the switch', async () => {
    const el = await panel({ ...off, supported: true, recordableWeeks: [] })
    expect(el.textContent).toContain('No weeks left to record this season.')
    expect(el.textContent).not.toMatch(/Turn it on|Not available/)
    expect(el.querySelector('button, select')).toBeNull()
  })

  it('offers the switch when a week can be recorded, and says when visitors will see it', async () => {
    const el = await panel({ ...off, supported: true, recordableWeeks: [16, 17] })
    expect(el.textContent).toContain('Off. Turn it on to save how a week plays out')
    expect(el.textContent).toContain('until you freeze the demo on a recorded week')
    expect(el.textContent).not.toContain('/demo does not change')
    expect([...el.querySelectorAll('#demo-record-from option')].map((o) => o.textContent)).toEqual(['Choose a week', 'Week 16', 'Week 17'])
  })

  it('does not call a failed check an unsupported league', async () => {
    const el = await panel(null)
    expect(el.textContent).toContain('Could not check the recording.')
    expect(el.textContent).not.toMatch(/Not available|Turn it on/)
  })

  it('shows a running recording with its stop button', async () => {
    const el = await panel({ recording: { fromWeek: 16, toWeek: 17, startedAt: '2026-12-22T17:57:00.000Z' }, recorded: [], supported: true, recordableWeeks: [16, 17] })
    expect(el.textContent).toContain('Recording Weeks 16–17')
    expect(screen.getByRole('button', { name: 'Stop recording' })).toBeTruthy()
  })
})
