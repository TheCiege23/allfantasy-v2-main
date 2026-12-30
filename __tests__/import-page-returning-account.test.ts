/**
 * /import?from=signup: a new account stays, someone who already plays here goes to their leagues.
 * Google and Apple sign up and sign in with one button, so both kinds of person arrive this way.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ user: vi.fn(), league: vi.fn(), team: vi.fn(), roster: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`)
  },
}))
vi.mock('@/components/core-app/screens/ImportV4', () => ({ ImportV4: () => null }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    appUser: { findFirst: h.user },
    league: { findFirst: h.league },
    leagueTeam: { findFirst: h.team },
    roster: { findFirst: h.roster },
    automationLock: { findUnique: vi.fn(async () => null) },
    leagueAuth: { findUnique: vi.fn(async () => null) },
  },
}))

import ImportPage from '@/app/import/page'
import { NEW_ACCOUNT_MS, isReturningAccountWithLeagues } from '@/lib/league-import/returningAccount'

/** Where the page sent them, or "import" when it rendered. */
async function visit(query: Record<string, string>): Promise<string> {
  try {
    await ImportPage({ searchParams: Promise.resolve(query) })
    return 'import'
  } catch (e) {
    return (e as Error).message
  }
}

const now = new Date('2026-12-29T12:00:00Z')

beforeEach(() => {
  h.user.mockReset().mockResolvedValue({ id: 'u1' })
  for (const read of [h.league, h.team, h.roster]) read.mockReset().mockResolvedValue(null)
})

describe('/import?from=signup', () => {
  it.each([
    ['a league they brought in', h.league],
    ['a team they claimed', h.team],
    ['a team in an AllFantasy league', h.roster],
  ])('sends an older account with %s to the home', async (_what, read) => {
    read.mockResolvedValue({ id: 'x' })
    expect(await visit({ from: 'signup' })).toBe('REDIRECT /core')
  })

  it('keeps an older account that has no league', async () => {
    expect(await visit({ from: 'signup' })).toBe('import')
  })

  it('keeps a new account even after its first import, so the success screen is never cut off', async () => {
    h.user.mockResolvedValue(null)
    h.league.mockResolvedValue({ id: 'x' })
    expect(await visit({ from: 'signup' })).toBe('import')
    expect(h.league).not.toHaveBeenCalled()
  })

  it('never sends anyone away from an ordinary import link', async () => {
    h.league.mockResolvedValue({ id: 'x' })
    expect(await visit({})).toBe('import')
    expect(await visit({ from: 'activation_email_1' })).toBe('import')
    expect(h.user).not.toHaveBeenCalled()
  })
})

describe('isReturningAccountWithLeagues', () => {
  it('asks for an account older than a day', async () => {
    await isReturningAccountWithLeagues('u1', now)
    expect(h.user.mock.calls[0][0].where).toEqual({
      id: 'u1',
      createdAt: { lt: new Date(now.getTime() - NEW_ACCOUNT_MS) },
    })
  })

  it('answers no when the database cannot be read', async () => {
    h.user.mockRejectedValue(new Error('down'))
    expect(await isReturningAccountWithLeagues('u1', now)).toBe(false)
  })
})
