import React, { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SavedLeagueViews } from '@/components/core-app/SavedLeagueViews'
import { defaultLeagueView, leagueViewPatch, maxSavedViews, snapshotFilters } from '@/lib/core-app/leagueView'

function TestMenu() {
  const [view, setView] = useState({ ...defaultLeagueView, sport: 'NFL' as string | null, full: true })
  return <>
    <SavedLeagueViews view={view} update={patch => setView(previous => ({ ...previous, ...patch }))}
      needs={5} contenders={2} commissioner={3} />
    <output>{JSON.stringify(view)}</output>
  </>
}

describe('personal league views', () => {
  it('saves a named filter, switches, restores, rejects duplicates and confirms removal', () => {
    const { container } = render(<TestMenu />)
    const menu = container.querySelector('details')!
    const state = () => JSON.parse(container.querySelector('output')!.textContent!)
    const open = () => { menu.open = true; return within(menu.querySelector('div')!) }
    const input = open().getByPlaceholderText('Name this view')
    fireEvent.change(input, { target: { value: '  My   football  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(state().savedViews[0].name).toBe('My football')
    fireEvent.click(open().getByText('Playoff Contenders'))
    expect(state()).toMatchObject({ sport: null, playoffs: 'active', full: true })
    fireEvent.click(open().getByText('My football'))
    expect(state()).toMatchObject({ sport: 'NFL', playoffs: 'all', full: true })
    fireEvent.change(open().getByPlaceholderText('Name this view'), { target: { value: 'MY FOOTBALL' } })
    expect(screen.getByText('Choose a different name.')).toBeTruthy()
    fireEvent.click(open().getByLabelText('Remove My football'))
    expect(state().savedViews).toHaveLength(1)
    fireEvent.click(open().getByText('Remove “My football”'))
    expect(state().savedViews).toEqual([])
    expect(state().sport).toBe('NFL')
  })

  it('keeps only validated filters, without nested views, search text or league ids', () => {
    const patch = leagueViewPatch({ savedViews: [{ name: 'NBA', filters: {
      sport: 'NBA', savedViews: [{ name: 'nested' }], ids: ['secret'], search: 'transient', isCommissioner: true,
    } }] })
    expect(patch.savedViews).toEqual([{ name: 'NBA', filters: { ...snapshotFilters(defaultLeagueView), sport: 'NBA' } }])
    expect(leagueViewPatch({ savedViews: Array(maxSavedViews + 1).fill(patch.savedViews![0]) })).toEqual({})
    expect(leagueViewPatch({ savedViews: [{ name: ' ', filters: { full: true } }] })).toEqual({})
    expect(leagueViewPatch({ savedViews: [] })).toEqual({ savedViews: [] })
  })

  it('does not offer commissioner-only shortcuts or saved filters after role changes', () => {
    const view = { ...defaultLeagueView, savedViews: [
      { name: 'My office', filters: { ...snapshotFilters(defaultLeagueView), rail: 'commissioner' as const } },
    ] }
    render(<SavedLeagueViews view={view} update={() => {}} needs={0} contenders={0} commissioner={0} />)
    expect(screen.queryByText('Leagues I Run')).toBeNull()
    expect(screen.queryByText('My office')).toBeNull()
  })
})
