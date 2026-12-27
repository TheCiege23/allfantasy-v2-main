/**
 * "See your roster" on the Devy tab opens the manager's roster (owner, 2026-12-26). It went to /devy/[id]/roster, which
 * reads the old `DevyLeague` record: no league made today has one, so the manager got "Devy league not configured".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }))
const lang = vi.hoisted(() => ({ current: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => {
  const value = () => ({ language: lang.current, t: (k: string) => k, setLanguage: () => {} })
  return { useLanguage: value, useOptionalLanguage: value }
})
const page = vi.hoisted(() => ({ signedIn: true, oldRecord: null as { id: string } | null }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`) } }))
vi.mock('next-auth', () => ({ getServerSession: async () => (page.signedIn ? { user: { id: 'u' } } : null) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { devyLeague: { findUnique: async () => page.oldRecord } } }))
vi.mock('@/lib/subscription/livePlanFlags', () => ({ resolveLivePlanFlags: async () => ({ pro: false, commissioner: false }) }))
vi.mock('@/app/devy/[leagueId]/roster/DevyRosterClient', () => ({ DevyRosterClient: () => <p>old roster page</p> }))

import { DevySpecialtyHome } from '@/components/league/specialty/devy/DevySpecialtyHome'
import DevyRosterPage from '@/app/devy/[leagueId]/roster/page'
import { resolveTeamViewTab } from '@/lib/league/leagueTabSync'

const my = { rosterId: 'r', proRosterCount: 12, stash: [], pipeline: [] }
function openTab(sport: string, team: typeof my | null) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
  return render(
    <DevySpecialtyHome
      leagueId="a b" sport={sport} config={{ devySlotCount: 6, taxiSize: 4, rookieDraftRounds: 4 }} onOpenPromotion={() => {}} draftHref="/league/a%20b?tab=Draft"
      home={{ league: { name: 'L', season: 2026, teamCount: 12, rosterSize: 21 }, my: team, feed: [] }}
    />,
  )
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); lang.current = 'en'; page.oldRecord = null; page.signedIn = true })

describe.each(['NFL', 'NBA'])('the Devy tab of an %s league', (sport) => {
  it('opens My Team', () => {
    openTab(sport, my)
    expect(screen.getByRole('link', { name: 'See your roster' }).getAttribute('href')).toBe('/league/a%20b?view=team')
  })
  it('has no roster link for someone without a team', () => {
    openTab(sport, null)
    expect(screen.queryByRole('link', { name: 'See your roster' })).toBeNull()
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href')).filter((to) => to?.startsWith('/devy/'))).toEqual([])
  })
  it('in Spanish', () => {
    lang.current = 'es'
    openTab(sport, my)
    expect(screen.getByRole('link', { name: 'Ver tu plantilla' })).toBeTruthy()
  })
})

it('?view=team is a tab every league has, whatever it calls it', () => {
  expect(resolveTeamViewTab('team', new Set(['devy', 'team']))).toBe('team')
  expect(resolveTeamViewTab('roster', new Set(['devy', 'squad']))).toBe('squad')
})

describe('the old /devy/[id]/roster address', () => {
  const open = () => DevyRosterPage({ params: Promise.resolve({ leagueId: 'a b' }) })
  it('goes to My Team in a league without the old record', async () => {
    await expect(open()).rejects.toThrow('redirect /league/a%20b?view=team')
  })
  it('stays for a league that still has it', async () => {
    page.oldRecord = { id: 'old' }
    render(await open())
    expect(screen.getByText('old roster page')).toBeTruthy()
  })
  it('still asks a visitor to sign in first', async () => {
    page.signedIn = false
    await expect(open()).rejects.toThrow('redirect /login')
  })
})
