/**
 * Fantrax has refused our requests since 2026-12-15, while /import went on offering it as if it worked: someone found
 * out only after pasting a league link. The page now says so first, and stops saying so by itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const db = vi.hoisted(() => ({ findUnique: vi.fn(), upsert: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { automationLock: db } }))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}))

import ImportV4 from '@/components/core-app/screens/ImportV4'
import { holdFantrax, isFantraxRefusingLeagues } from '@/lib/league-import/fantrax/accessHold'

const MINUTE = 60_000
const NOW = Date.parse('2026-12-24T07:00:00Z')

describe('knowing that Fantrax is refusing us', () => {
  let rows: Map<string, Date>
  beforeEach(() => {
    rows = new Map()
    db.findUnique.mockImplementation(async ({ where }) => (rows.has(where.lockKey) ? { expiresAt: rows.get(where.lockKey) } : null))
    db.upsert.mockImplementation(async ({ where, update }) => { rows.set(where.lockKey, update.expiresAt) })
  })

  it('is true from a refusal until shortly after the next try was due', async () => {
    expect(await isFantraxRefusingLeagues(NOW)).toBe(false)
    await holdFantrax('/getLeagueInfo?leagueId=x', NOW)
    expect(await isFantraxRefusingLeagues(NOW + 1)).toBe(true)
    // The hour is up but no sync has asked again yet: the notice must not blink off every hour.
    expect(await isFantraxRefusingLeagues(NOW + 70 * MINUTE)).toBe(true)
    expect(await isFantraxRefusingLeagues(NOW + 81 * MINUTE)).toBe(false)
  })

  it('is about leagues, not the player lists', async () => {
    await holdFantrax('/getAdp?sport=NFL', NOW)
    expect(await isFantraxRefusingLeagues(NOW)).toBe(false)
  })

  it('says nothing is wrong when the database cannot be read', async () => {
    db.findUnique.mockRejectedValue(new Error('down'))
    expect(await isFantraxRefusingLeagues(NOW)).toBe(false)
  })
})

describe('the import page', () => {
  afterEach(() => vi.restoreAllMocks())
  const csv = () => document.querySelector<HTMLDetailsElement>('.af-im-fx-disclosure')!

  it('warns on the platform list, then on the Fantrax screen, with the CSV upload open', () => {
    render(<ImportV4 fantraxPaused />)
    expect(screen.getByTestId('import-tab-fantrax').textContent).toContain('CSV upload only for now')
    fireEvent.click(screen.getByTestId('import-tab-fantrax'))
    expect(screen.getByTestId('import-fantrax-paused').textContent).toContain('isn’t sharing live leagues')
    expect(csv().open).toBe(true)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bring in a past Fantrax season')
    expect(document.body.textContent).not.toContain('A league ID is all an import needs')
    expect(screen.queryByTestId('import-where-door')).toBeNull()
    // Still there, so an import works the moment Fantrax lets us back in.
    expect(screen.getByTestId('import-discovery-account')).toBeTruthy()
  })

  it('says nothing about Fantrax on another platform', () => {
    render(<ImportV4 fantraxPaused defaultProvider="sleeper" />)
    expect(screen.queryByTestId('import-fantrax-paused')).toBeNull()
    expect(screen.getByTestId('import-where-door')).toBeTruthy()
  })

  it('is unchanged when Fantrax is answering', () => {
    render(<ImportV4 defaultProvider="fantrax" />)
    expect(screen.queryByTestId('import-fantrax-paused')).toBeNull()
    expect(csv().open).toBe(false)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Paste your Fantrax league link')
    expect(screen.getByTestId('import-where-door')).toBeTruthy()
    expect(document.body.textContent).toContain('A league ID is all an import needs')
  })
})
