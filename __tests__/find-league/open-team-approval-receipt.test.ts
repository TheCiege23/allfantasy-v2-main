import { beforeEach, describe, expect, it, vi } from 'vitest'
import OpenTeamPage from '@/app/find-league/open-team/[listingId]/page'

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  listing: vi.fn(),
  roster: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccess: vi.fn() }))
vi.mock('@/lib/orphan-marketplace/openTeamListings', () => ({ getPublicOpenTeam: async () => null }))
vi.mock('@/components/find-league/OpenTeamsFinder', () => ({
  OpenTeamDetails: () => null,
  OpenTeamOutcome: () => null,
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    findLeagueListing: { findUnique: mocks.listing },
    roster: { findFirst: mocks.roster },
  },
}))

const adoption = {
  id: 'request-1',
  leagueId: 'league-1',
  userId: 'adopter',
  rosterId: 'roster-1',
  requesterName: 'Manager',
  status: 'approved',
  createdAt: '2026-12-06T19:00:00.000Z',
}

function closedListing(request = adoption, platform = 'allfantasy') {
  return {
    rosterId: 'roster-1',
    league: {
      id: 'league-1',
      name: 'Private League',
      platform,
      lifecycleState: 'in_season',
      settings: { orphan_adoption_requests: [request] },
    },
  }
}

async function loadOutcome() {
  const page = await OpenTeamPage({ params: Promise.resolve({ listingId: 'listing-1' }) })
  return page.props.assigned
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.session.mockResolvedValue({ user: { id: 'adopter' } })
  mocks.listing.mockResolvedValue(closedListing())
  mocks.roster.mockResolvedValue({ id: 'roster-1' })
})

describe('closed open-team approval receipt', () => {
  it('gives the approved manager a link while they still run that exact team', async () => {
    expect(await loadOutcome()).toEqual({
      leagueId: 'league-1',
      leagueName: 'Private League',
      needsHostSteps: false,
    })
    expect(mocks.listing).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'listing-1', isActive: false } }))
    expect(mocks.roster).toHaveBeenCalledWith({
      where: { leagueId: 'league-1', id: 'roster-1', OR: [{ platformUserId: 'adopter' }, { managerUserId: 'adopter' }] },
      select: { id: true },
    })
  })

  it('tells a manager of a synced team to finish on the host platform', async () => {
    mocks.listing.mockResolvedValue(closedListing(adoption, 'sleeper'))
    expect(await loadOutcome()).toMatchObject({ needsHostSteps: true })
  })

  it('keeps the closed listing generic for guests and other managers', async () => {
    mocks.session.mockResolvedValue(null)
    expect(await loadOutcome()).toBeNull()
    expect(mocks.listing).not.toHaveBeenCalled()

    mocks.session.mockResolvedValue({ user: { id: 'another-manager' } })
    expect(await loadOutcome()).toBeNull()
    expect(mocks.roster).not.toHaveBeenCalled()
  })

  it('hides the receipt after the seat is released or for a different approved roster', async () => {
    mocks.roster.mockResolvedValue(null)
    expect(await loadOutcome()).toBeNull()

    mocks.roster.mockClear()
    mocks.listing.mockResolvedValue(closedListing({ ...adoption, rosterId: 'different-roster' }))
    expect(await loadOutcome()).toBeNull()
    expect(mocks.roster).not.toHaveBeenCalled()
  })
})
