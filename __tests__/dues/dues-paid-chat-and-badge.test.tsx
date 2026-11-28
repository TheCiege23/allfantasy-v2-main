/**
 * Dues paid (owner, 2026-11-28): league chat hears about a recorded payment, a green P marks a paid manager's
 * picture, and a step-by-step LeagueSafe FAQ sits in Finance.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
const lang = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict[lang.language]?.[k] ?? dict.en[k] ?? k
  return { useLanguage: () => ({ language: lang.language, t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: lang.language, t }) }
})
import { duesPaidChatText, newlyPaidTeamIds } from '@/lib/dues/duesTracker'
import { PaidBadge, usePaidTeamIds } from '@/components/league/dues/PaidBadge'
import { LeagueSafeFaq } from '@/components/league-settings/LeagueSafeFaq'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const entry = (teamId: string, paid: boolean) => ({ teamId, paid, paidSeasons: [], paidAt: null, selfReportedAt: null, selfReportedNote: null, confirmedBy: null })

describe('league chat on payment', () => {
  it('names who paid and the running count, never an amount', () => {
    expect(duesPaidChatText(['Diamond Kings'], 8, 12, 'leaguesafe')).toBe('💵 Diamond Kings paid league dues through LeagueSafe. 8 of 12 teams paid.')
    expect(duesPaidChatText(['A', 'B', 'C'], 3, 10, 'commissioner')).toBe('💵 A, B and C paid league dues. 3 of 10 teams paid.')
    expect(duesPaidChatText(['A'], 1, 10, 'commissioner')).not.toMatch(/\$/)
  })
  it('only teams that just became paid are announced', () => {
    expect(newlyPaidTeamIds({ entries: [entry('a', true), entry('b', false)] }, { entries: [entry('a', true), entry('b', true), entry('c', true)] })).toEqual(['b', 'c'])
    expect(newlyPaidTeamIds({ entries: [entry('a', true)] }, { entries: [entry('a', true)] })).toEqual([])
  })
  it('both writers post — the commissioner route and the LeagueSafe sync (after its commit) — and a self-report does not', () => {
    const route = read('app/api/commissioner/leagues/[leagueId]/dues/route.ts')
    expect(route).toContain("await postDuesPaidToLeagueChat(v.leagueId, newlyPaid.map((e) => e.teamId), 'commissioner')")
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post).not.toContain('postDuesPaidToLeagueChat')
    const sync = read('lib/leaguesafe/league-connection.ts')
    const fn = sync.slice(sync.indexOf('export async function syncDuesTrackerFromLeagueSafe'))
    expect(fn.indexOf("await postDuesPaidToLeagueChat(leagueId, newlyPaid, 'leaguesafe')")).toBeGreaterThan(fn.indexOf('prisma.$transaction'))
    expect(fn.slice(fn.indexOf('prisma.$transaction'), fn.indexOf("await postDuesPaidToLeagueChat"))).toContain('return newlyPaidTeamIds(before, after)')
  })
})

describe('the green P', () => {
  afterEach(() => vi.unstubAllGlobals())
  function Probe({ id }: { id: string }) {
    const paid = usePaidTeamIds('L1')
    return <PaidBadge show={paid.has(id)} />
  }
  const dues = (enabled: boolean) =>
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ config: { enabled, amount: enabled ? 50 : null, entries: [entry('t1', true)] }, teams: [{ id: 't1', externalId: 'r1' }, { id: 't2', externalId: 'r2' }], currentSeason: 2027, isMultiSeason: false }),
    })))
  it('shows on a paid team by either id, and not on an unpaid one', async () => {
    dues(true)
    const { rerender } = render(<Probe id="r1" />)
    await waitFor(() => expect(screen.queryByTestId('paid-badge')).toBeTruthy())
    rerender(<Probe id="t2" />)
    expect(screen.queryByTestId('paid-badge')).toBeNull()
  })
  // Tracking = the switch on OR an amount set (isTracking); neither here.
  it('never shows when the league does not track dues', async () => {
    dues(false)
    render(<Probe id="t1" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('paid-badge')).toBeNull()
  })
  it('sits on standings, the Draft tab teams and the dues list', () => {
    expect(read('components/league/native/screens/NativeStandingsScreen.tsx').match(/<PaidBadge show=\{paidIds\.has\(r\.rosterId\)\} \/>/g)).toHaveLength(2)
    expect(read('components/league/draft-home/PredraftDraftHome.tsx')).toContain('paidIds.has(team.id)')
    expect(read('components/league-settings/LeagueDuesTrackerPanel.tsx')).toContain('data-testid="dues-progress"')
  })
})

describe('LeagueSafe FAQ', () => {
  it('walks through connecting LeagueSafe step by step', () => {
    render(<LeagueSafeFaq />)
    const steps = screen.getByTestId('leaguesafe-faq').querySelectorAll('ol > li')
    expect(steps.length).toBe(6)
    expect(screen.getByText('Add that address to your LeagueSafe league')).toBeTruthy()
  })
  it('reads in Spanish', () => {
    lang.language = 'es'
    render(<LeagueSafeFaq />)
    expect(screen.getByText('¿Cómo conecto LeagueSafe? (paso a paso)')).toBeTruthy()
    lang.language = 'en'
  })
})
