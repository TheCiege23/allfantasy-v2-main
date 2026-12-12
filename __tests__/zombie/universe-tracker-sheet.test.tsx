// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ZombieUniverseStandingsClient } from '@/components/zombie/ZombieUniverseStandingsClient'

const row = (over: Record<string, unknown>) => ({
  leagueId: 'lg-a', rosterId: 'r1', levelId: 'lvl-a', levelName: 'Alpha', levelRank: 3, status: 'Survivor',
  displayName: 'Team', leagueName: 'Alpha League', hordeTakeoverWeek: null, totalPoints: 100, pointsPerWeek: [],
  winnings: 0, serums: 0, weapons: 0, weekKilled: null, killedByRosterId: null, ...over,
})

const ROWS = [
  row({ leagueId: 'lg-g', rosterId: 'g1', levelId: 'lvl-g', levelName: 'Gamma', levelRank: 1, leagueName: 'Gamma League', displayName: 'Gamma One', hordeTakeoverWeek: 9, status: 'Zombie', weekKilled: 4, killedByRosterId: 'g2', ownerUserId: 'u-g1' }),
  row({ leagueId: 'lg-g', rosterId: 'g2', levelId: 'lvl-g', levelName: 'Gamma', levelRank: 1, leagueName: 'Gamma League', displayName: 'Gamma Two', hordeTakeoverWeek: 9, status: 'Zombie', ownerUserId: 'u-g2' }),
  row({ rosterId: 'a1', displayName: 'Alpha One', totalPoints: 90, ownerUserId: 'u-a1' }),
  row({ rosterId: 'a2', displayName: 'Alpha Two', totalPoints: 120, ownerUserId: 'u-a2' }),
]

function serve(body: Record<string, unknown>, post?: (init: RequestInit) => Response) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (init?.method === 'POST') return post ? post(init) : new Response('{"ok":true}', { status: 200 })
    return new Response(JSON.stringify({ standings: ROWS, movementProjections: [], ...body }), { status: 200 })
  }))
  return calls
}

function openEditor(team: string) {
  // jsdom draws both layouts (phone cards and the desktop table); work in the desktop row.
  const tr = screen.getAllByTestId('tracker-row').find((r) => r.textContent?.includes(team))!
  fireEvent.click(within(tr).getByRole('button', { name: `Change status for ${team}` }))
  // The form opens on its own full-width row under the team.
  return within(tr.nextElementSibling as HTMLElement).getByTestId('tracker-status-editor')
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the universe tracker sheet', () => {
  it('lists the top tier first, splits it by league and orders teams by points', async () => {
    serve({ canEdit: false })
    render(<ZombieUniverseStandingsClient universeId="uni-1" />)
    const tiers = await screen.findAllByTestId('tracker-tier')
    expect(tiers.map((t) => within(t).getByRole('heading', { level: 2 }).textContent)).toEqual(['Alpha', 'Gamma'])
    const alphaRows = within(tiers[0]).getAllByTestId('tracker-row').map((r) => r.querySelector('td')?.textContent)
    expect(alphaRows).toEqual(['Alpha Two', 'Alpha One'])
  })

  it('puts the Horde banner on the league it took, and only there', async () => {
    serve({ canEdit: false })
    render(<ZombieUniverseStandingsClient universeId="uni-1" />)
    const banners = await screen.findAllByTestId('tracker-horde-banner')
    expect(banners).toHaveLength(1)
    expect(banners[0].textContent).toContain('Week 9')
    expect(banners[0].closest('[data-testid="tracker-league"]')?.textContent).toContain('Gamma League')
  })

  it('names who killed a team, from the same league', async () => {
    serve({ canEdit: false })
    render(<ZombieUniverseStandingsClient universeId="uni-1" />)
    const gammaOne = (await screen.findAllByTestId('tracker-row')).find((r) => r.textContent?.includes('Gamma One'))!
    expect(gammaOne.textContent).toContain('Gamma Two')
  })

  it('is read-only for a member', async () => {
    serve({ canEdit: false })
    render(<ZombieUniverseStandingsClient universeId="uni-1" />)
    await screen.findAllByTestId('tracker-row')
    expect(screen.queryAllByRole('button', { name: /Change status/ })).toHaveLength(0)
  })

  it('lets the owner change a status with a reason, through the guarded override', async () => {
    const calls = serve({ canEdit: true })
    render(<ZombieUniverseStandingsClient universeId="uni-1" />)
    await screen.findAllByTestId('tracker-row')
    const editor = openEditor('Alpha One')
    const save = within(editor).getByRole('button', { name: 'Save' }) as HTMLButtonElement
    fireEvent.change(within(editor).getByRole('combobox'), { target: { value: 'Zombie' } })
    expect(save.disabled).toBe(true) // no reason yet
    fireEvent.change(within(editor).getByRole('textbox'), { target: { value: 'Missed the bash call' } })
    fireEvent.click(save)
    await waitFor(() => expect(screen.queryAllByTestId('tracker-status-editor')).toHaveLength(0))
    const post = calls.find((c) => c.init?.method === 'POST')!
    expect(post.url).toBe('/api/zombie/commissioner')
    expect(JSON.parse(String(post.init!.body))).toEqual({
      leagueId: 'lg-a', action: 'override_status', userId: 'u-a1', newStatus: 'Zombie', reason: 'Missed the bash call',
    })
  })

  it('shows the server\'s reason when a change is refused', async () => {
    serve({ canEdit: true }, () => new Response(JSON.stringify({ error: 'This week is being settled or is held for review.' }), { status: 409 }))
    render(<ZombieUniverseStandingsClient universeId="uni-1" />)
    await screen.findAllByTestId('tracker-row')
    const editor = openEditor('Alpha One')
    fireEvent.change(within(editor).getByRole('combobox'), { target: { value: 'Zombie' } })
    fireEvent.change(within(editor).getByRole('textbox'), { target: { value: 'Missed the bash call' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    expect((await within(editor).findByRole('alert')).textContent).toContain('held for review')
  })
})
