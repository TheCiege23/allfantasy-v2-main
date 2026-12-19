import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLeagueView } from '@/components/core-app/useLeagueView'
import { clearLeagueFilters, defaultLeagueView, leagueViewPatch } from '@/lib/core-app/leagueView'
import { leagueScope } from '@/components/core-app/LeagueScopeChips'

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('account league view', () => {
  it('keeps only permitted preferences and never restores roles or search text', () => {
    expect(leagueViewPatch({ rail: 'commissioner', playoffs: 'champion', full: true,
      query: 'private', isCommissioner: true, ids: ['x'], platform: {}, sport: '*', result: 'invalid' }))
      .toEqual({ rail: 'commissioner', playoffs: 'champion', full: true })
    expect(leagueViewPatch(defaultLeagueView)).toEqual(defaultLeagueView)
  })

  it('normalizes native platforms and intersects sport, favorites and source', () => {
    const scope = leagueScope({ ...defaultLeagueView, sport: 'NBA', favorites: true, source: 'hosted' }, new Set(['a']))
    expect(scope.matches({ id: 'a', sport: 'NBA', platform: 'manual' })).toBe(true)
    expect(scope.matches({ id: 'a', sport: 'NFL', platform: 'manual' })).toBe(false)
    expect(scope.matches({ id: 'a', sport: 'NBA', platform: 'sleeper' })).toBe(false)
    expect(scope.matches({ id: 'b', sport: 'NBA', platform: 'manual' })).toBe(false)
  })

  it('updates mounted screens together, survives remounts and isolates viewers', () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    localStorage.setItem('af-directory-view:one', 'full')
    const core = renderHook(() => useLeagueView('one'))
    const directory = renderHook(() => useLeagueView('one'))
    expect(core.result.current.view.full).toBe(true)
    act(() => directory.result.current.update({ rail: 'commissioner', playoffs: 'contention' }))
    expect(core.result.current.view.rail).toBe('commissioner')
    core.unmount()
    directory.unmount()
    const league = renderHook(({ id }) => useLeagueView(id), { initialProps: { id: 'one' } })
    expect(league.result.current.view.playoffs).toBe('contention')
    league.rerender({ id: 'two' })
    expect(league.result.current.view).toEqual(defaultLeagueView)
    league.rerender({ id: 'one' })
    act(() => league.result.current.update(clearLeagueFilters))
    expect(league.result.current.view).toEqual({ ...defaultLeagueView, full: true })
  })

  it('restores named views from the account and keeps them separate when switching users', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true, json: async () => ({ viewerId: 'saved-one', view: {
        savedViews: [{ name: 'My contenders', filters: { playoffs: 'active', sport: 'NFL' } }],
      } }),
    }).mockRejectedValue(new Error('offline')))
    const { result, rerender } = renderHook(({ id }) => useLeagueView(id), { initialProps: { id: 'saved-one' } })
    await waitFor(() => expect(result.current.view.savedViews[0]?.name).toBe('My contenders'))
    act(() => result.current.update(clearLeagueFilters))
    expect(result.current.view.savedViews[0].filters.sport).toBe('NFL')
    rerender({ id: 'saved-two' })
    expect(result.current.view.savedViews).toEqual([])
    rerender({ id: 'saved-one' })
    expect(result.current.view.savedViews[0].filters.playoffs).toBe('active')
  })

  it('refreshes account choices on focus and posts only the field that changed', async () => {
    let full = true
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ viewerId: 'remote', view: { full, rail: 'needs' } }) }))
    vi.stubGlobal('fetch', fetcher)
    const { result } = renderHook(() => useLeagueView('remote'))
    await waitFor(() => expect(result.current.view.full).toBe(true))
    full = false
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(result.current.view.full).toBe(false))
    act(() => result.current.update({ playoffs: 'active' }))
    expect(fetcher).toHaveBeenCalledWith('/api/core/league-view', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ viewerId: 'remote', view: { playoffs: 'active' } }),
    }))
  })
})
