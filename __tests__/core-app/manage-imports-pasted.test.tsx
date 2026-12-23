/** Manage imports: a pasted Yahoo league says it is a copy and offers the connection, not a sync that cannot work. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ManageImports } from '@/components/core-app/import/ManageImports'
import type { Existing } from '@/components/core-app/import/useImportHistory'

const PASTED: Existing = {
  id: 'lg-y', name: 'Sunday Funday', platform: 'yahoo', sourceId: '424242', season: 2026, sport: 'NFL', paused: false, syncKey: null, pasted: true,
  freshness: { state: 'stale', lastSyncedAt: '2026-12-01T11:00:00Z' },
}
const show = (row: Existing, spanish = false) =>
  render(<ManageImports active spanish={spanish} leagues={[row]} canSync refresh={vi.fn()} refreshing={false} goImport={vi.fn()} />)

afterEach(cleanup)

describe('a pasted league in Manage imports', () => {
  it('is not counted as needing attention', () => {
    show(PASTED)
    expect(screen.getByText('Pasted copy')).toBeTruthy()
    expect(screen.queryByText('Out of date')).toBeNull()
    expect(screen.getByRole('link', { name: 'Connect Yahoo for Sunday Funday' }).getAttribute('href')).toBe('/core/sync?league=lg-y')
    expect(screen.queryByRole('button', { name: 'Sync Sunday Funday' })).toBeNull()
    expect(screen.getByRole('button', { name: /attention/i }).textContent).toMatch(/0$/)
  })

  it('syncs like any other once somebody in it has connected Yahoo', () => {
    show({ ...PASTED, syncKey: 'yahoo:nfl.l.424242' })
    expect(screen.getByRole('button', { name: 'Sync Sunday Funday' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Connect Yahoo/ })).toBeNull()
  })

  it('reads in Spanish', () => {
    show(PASTED, true)
    expect(screen.getByText('Copia pegada')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Conectar Yahoo para Sunday Funday' }).textContent).toBe('Conectar')
  })
})
