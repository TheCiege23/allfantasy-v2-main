import { describe, expect, it, vi } from 'vitest'

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('Unexpected not found') },
  redirect: (path: string) => { throw new Error(path) },
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/tournament/seasonRegistration', () => ({ loadSeasonEntry: vi.fn() }))
vi.mock('@/components/tournament/SeasonTournamentEntry', () => ({ SeasonTournamentEntry: () => null }))

import TournamentEntryPage from '@/app/tournament-entry/[tournamentId]/page'
import { getRedirectAfterLogin } from '@/lib/auth/auth-intent-resolver'

describe('tournament entry sign-in', () => {
  it.each([
    ['a'.repeat(64), '?invite=' + 'a'.repeat(64)],
    ['malformed', ''],
  ])('sends the app login a relative entry callback with only a valid invite', async (invite, search) => {
    const tournamentId = 'test-tournament'
    const pathname = '/tournament-entry/' + tournamentId + search
    try {
      await TournamentEntryPage({ params: Promise.resolve({ tournamentId }), searchParams: Promise.resolve({ invite }) })
    } catch (error) {
      const url = new URL((error as Error).message, 'https://staging.example.invalid')
      expect(url.pathname).toBe('/login')
      expect(url.searchParams.get('callbackUrl')).toBe(pathname)
      expect(getRedirectAfterLogin(url.searchParams.get('callbackUrl'), null)).toBe(pathname)
      return
    }
    throw new Error('Unauthenticated tournament entry should redirect to sign-in.')
  })
})
