// @vitest-environment jsdom
/**
 * The invite link, owner's ask 2026-11-30: "visually upgraded, opening on the draft page pre-draft with the draft info".
 *  1. A team taken before the draft lands on the Draft tab (before: always the league home).
 *  2. The invite preview carries a league card — format, teams filled, commissioner, logo, the draft.
 *  3. The card shows the sport by name, not its code.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const m = vi.hoisted(() => ({
  db: {
    league: { findUnique: vi.fn() },
    roster: { findMany: vi.fn(), count: vi.fn() },
    leagueTeam: { count: vi.fn() },
    appUser: { findMany: vi.fn() },
    userProfile: { findFirst: vi.fn() },
    leagueSettings: { findUnique: vi.fn() },
    draftSession: { findFirst: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: m.db }))

import { joinLandingHref } from '@/lib/league-join/joinLanding'
import { inviteDraftStatus, inviteFormatLabel, loadInviteLeagueCard } from '@/lib/league-join/inviteLeagueCard'
import { LeagueInviteCard } from '@/components/invite/LeagueInviteCard'

beforeEach(() => {
  vi.clearAllMocks()
  m.db.league.findUnique.mockResolvedValue({ userId: 'host', leagueType: 'dynasty', isDynasty: true, leagueSize: 12, logoUrl: null, avatarUrl: 'https://x/a.png' })
  m.db.appUser.findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }])
  m.db.roster.findMany.mockResolvedValue([{ platformUserId: 'u1' }, { platformUserId: 'u2' }, { platformUserId: 'orphan-3' }, { platformUserId: '' }])
  m.db.userProfile.findFirst.mockResolvedValue({ displayName: 'Guap' })
  m.db.leagueSettings.findUnique.mockResolvedValue({ draftDateUtc: new Date('2027-08-20T00:00:00Z'), draftType: 'snake' })
  m.db.draftSession.findFirst.mockResolvedValue({ status: 'pre_draft', draftType: 'linear', rounds: 4 })
})
afterEach(cleanup)

describe('where a join lands', () => {
  it('before the draft: the Draft tab', () => {
    expect(joinLandingHref({ leagueId: 'L', preDraft: true })).toBe('/league/L?tab=draft')
  })
  it('after the draft started: the league home, as before', () => {
    expect(joinLandingHref({ leagueId: 'L', preDraft: false })).toBe('/league/L')
    expect(joinLandingHref({ leagueId: 'L' })).toBe('/league/L')
  })
  it('a member-only (imported) join still opens the league chat', () => {
    expect(joinLandingHref({ leagueId: 'L', memberOnly: true, preDraft: true })).toBe('/league/L?openChat=league')
  })
  it('the join route says whether the draft has started', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('app/api/leagues/join/route.ts', 'utf8')).toMatch(/^\s*preDraft: !draftStarted,$/m)
  })
})

describe('the invite card', () => {
  it('loads format, teams filled (placeholders not counted), commissioner, logo and the draft', async () => {
    expect(await loadInviteLeagueCard('L')).toEqual({
      format: 'Dynasty', teamCount: 12, teamsFilled: 2, imported: false, commissioner: 'Guap', logoUrl: 'https://x/a.png',
      draft: { status: 'scheduled', at: '2027-08-20T00:00:00.000Z', type: 'Linear', rounds: 4 },
    })
  })
  it('shows only AllFantasy claims for a 16-team Sleeper import', async () => {
    m.db.league.findUnique.mockResolvedValue({ platform: 'sleeper', leagueSize: 16 })
    m.db.roster.findMany.mockResolvedValue(Array.from({ length: 16 }, (_, i) => ({ platformUserId: String(10000 + i) })))
    m.db.leagueTeam.count.mockResolvedValue(1)
    const card = await loadInviteLeagueCard('L', 0)
    expect(m.db.leagueTeam.count).toHaveBeenCalledWith({ where: { leagueId: 'L', claimedByUserId: { not: null } } })
    const view = render(<LeagueInviteCard name="Dynasty" sport="NFL" card={card!} />)
    expect(view.getByTestId('league-invite-teams').textContent).toBe('1 of 16 teams claimed on AllFantasy')
  })
  it('reuses the validated native count even when zero and falls back to roster size', async () => {
    m.db.league.findUnique.mockResolvedValue({ platform: 'af', leagueSize: null })
    m.db.roster.count.mockResolvedValue(16)
    expect(await loadInviteLeagueCard('L', 0)).toMatchObject({ teamsFilled: 0, teamCount: 16 })
    expect(m.db.roster.findMany).not.toHaveBeenCalled()
  })
  it('draft status reads the session first', () => {
    expect(inviteDraftStatus({ status: 'in_progress' }, null)).toBe('live')
    expect(inviteDraftStatus({ status: 'completed' }, new Date())).toBe('complete')
    expect(inviteDraftStatus(null, null)).toBe('unscheduled')
  })
  it('format labels', () => {
    expect(inviteFormatLabel({ leagueType: 'devy' })).toBe('Devy dynasty')
    expect(inviteFormatLabel({ leagueType: 'redraft', isDynasty: false })).toBe('Redraft')
  })
  it('no league: no card', async () => {
    m.db.league.findUnique.mockResolvedValue(null)
    expect(await loadInviteLeagueCard('L')).toBeNull()
  })
  it('the preview route returns it', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('app/api/leagues/join/preview/route.ts', 'utf8').match(/card: await loadInviteLeagueCard\(/g)?.length).toBe(2)
  })
})

describe('the card on screen', () => {
  it('names the sport and shows teams, commissioner and the draft', () => {
    const view = render(
      <LeagueInviteCard name="Dynasty Dads" sport="NCAAF" card={{
        format: 'Dynasty', teamCount: 12, teamsFilled: 9, commissioner: 'Guap', logoUrl: null,
        draft: { status: 'unscheduled', at: null, type: 'Snake', rounds: 4 },
      }} />,
    )
    expect(view.getByTestId('league-invite-format').textContent).toBe('College Football · Dynasty')
    expect(view.getByTestId('league-invite-teams').textContent).toBe('9 of 12 teams filled · 3 open')
    expect(view.getByTestId('league-invite-draft').textContent).toBe('Draft not scheduled yetSnake · 4 rounds')
    expect(view.getByText('Guap')).toBeTruthy()
  })
})
