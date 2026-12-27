import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { tradeLead, seasonLead, waiverLead } from '@/lib/core-app/chimmyBriefing'
import { TriageFreeAgentCta } from '@/components/core-app/screens/TriageBestAdd'
import { homeTitleOdds } from '@/lib/core-app/homeTitleOdds'
import { SeasonNote, TradeNote, WaiverNote, ChimmyBriefing } from '@/components/core-app/home/ChimmyBriefing'
import type { HomeLoads } from '@/components/core-app/home/HomeCards'
import type { TriageBookRow } from '@/components/core-app/screens/Dash3ATriage'
import type { RecentTrade } from '@/lib/core-app/recentTrades'

const db = vi.hoisted(() => ({ leagueTeam: { findMany: vi.fn() }, $queryRaw: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
// The best-add card waits for the page to finish loading (its own suite: core-app/after-page-load.test.ts).
vi.mock('@/lib/core-app/afterPageLoad', async (original) => ({
  ...(await original<typeof import('@/lib/core-app/afterPageLoad')>()),
  afterPageLoad: (run: () => void) => { run(); return () => {} },
}))
vi.mock('next/link', () => ({
  default: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}))

const now = new Date('2026-12-13T12:00:00Z')
const names = new Map([['A & B', 'Sunday Legends'], ['C', 'Midtown']])
const props = { names, now, language: 'en' }
const player = {
  name: 'Starter', tone: 'bad', sport: 'NFL', sleeperId: '23', startingIn: 1,
  leagues: [{ id: 'C', slot: 'starter', bench: [] }],
} as unknown as TriageBookRow
const recent = { acceptedAt: now.toISOString(), leagueId: 'C' } as RecentTrade

describe('Chimmy briefing', () => {
  it('prioritizes a scoped incoming offer over completed activity and encodes the destination', async () => {
    const loads = {
      pendingOffers: Promise.resolve([{ id: 'excluded', count: 9 }, { id: 'A & B', count: 2 }]),
      trades: Promise.resolve([recent]),
    } as HomeLoads
    render(await TradeNote({ ...props, loads }))
    expect(screen.getByRole('link', { name: /2 incoming/ })).toHaveAttribute('href', '/core/trades?league=A%20%26%20B')
  })

  it('does not report reversed, stale or completed deals as offers', () => {
    expect(tradeLead(names, [], [recent], now)).toEqual({ id: 'C', count: 0 })
    expect(tradeLead(names, [], [{ ...recent, status: 'reversed' }, { ...recent, acceptedAt: '2025-01-01' }], now)).toBeNull()
  })

  it('ignores kickoff in the past, available bench cover and questionable designations', () => {
    const bench = { ...player.leagues[0]!, bench: [{ name: 'Backup', position: 'RB' }] }
    expect(waiverLead(names, [
      { ...player, nextKickoffAt: now.toISOString() }, { ...player, leagues: [bench] }, { ...player, tone: 'warn' },
    ], now)).toBeNull()
    expect(waiverLead(names, [player], now)?.injuredId).toBe('23')
  })

  it('keeps the waiver search available without requesting paid player analysis', async () => {
    const loads = { dash34: Promise.resolve({ book: [player] }) } as unknown as HomeLoads
    render(await WaiverNote({ ...props, loads }))
    expect(screen.getByRole('link', { name: /Starter/ })).toHaveAttribute('href', '/core/waivers?league=C')
  })

  it('selects a modelled result in scope, never fabricating a probability from standings', async () => {
    const odds = [{ id: 'X', pct: 90, week: 10 }, { id: 'C', pct: 14.5, week: 11 }]
    expect(seasonLead(names, odds, [])?.id).toBe('C')
    const loads = {
      titleOdds: Promise.reject(new Error('missing snapshot')),
      standings: Promise.resolve([{ id: 'C', name: 'Midtown', platform: 'sleeper', teams: 12,
        standing: { rank: 2, wins: 8, losses: 2, ties: 0 } }]),
    } as HomeLoads
    render(await SeasonNote({ ...props, loads }))
    expect(screen.getByRole('link')).toHaveTextContent('Ranked 2 of 12')
    expect(screen.getByRole('link')).not.toHaveTextContent('%')
  })

  it('shares the same waiver request between the briefing and the injury report', async () => {
    const fetchBoard = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ state: 'ok', candidates: [{ sleeperId: '12', name: 'Backup', gain: 4.1 }] }),
    })
    vi.stubGlobal('fetch', fetchBoard)
    try {
      const target = <TriageFreeAgentCta leagueId="shared" leagueName="Midtown" injuredId="22"
        baseHref="/core/waivers?league=shared" auto es={false} />
      render(<>{target}{target}</>)
      await waitFor(() => expect(screen.getAllByText(/Backup/)).toHaveLength(2))
      expect(fetchBoard).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses Spanish copy with the simulation week and a league-specific link', async () => {
    const loads = { titleOdds: Promise.resolve([{ id: 'C', pct: 14.5, week: 11 }]) } as HomeLoads
    render(await SeasonNote({ ...props, language: 'es', loads }))
    expect(screen.getByRole('link', { name: /semana 11.*14\.5%/ })).toHaveAttribute('href', '/core/season-outlook?league=C')
  })

  it('does not mount notes from hidden sections', () => {
    render(<ChimmyBriefing {...props} loads={{} as HomeLoads} isHidden={() => true} />)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('binds the roster, league scope and season and rejects duplicate claims', async () => {
    const claim = { externalId: 'team17', league: { id: 'C', platform: 'sleeper', platformLeagueId: '111', season: 2026 } }
    db.leagueTeam.findMany.mockResolvedValueOnce([claim, claim]).mockResolvedValueOnce([claim])
    expect(await homeTitleOdds('user', ['C'], now)).toEqual([])
    expect(db.$queryRaw).not.toHaveBeenCalled()
    db.$queryRaw.mockResolvedValueOnce([])
    await homeTitleOdds('user', ['C'], now)
    expect(db.leagueTeam.findMany.mock.calls[0][0].where).toEqual({ claimedByUserId: 'user', leagueId: { in: ['C'] } })
    expect(db.$queryRaw.mock.calls[0][1].values).toEqual(['C', 'sleeper:111', 2026, 'team17'])
  })
})
