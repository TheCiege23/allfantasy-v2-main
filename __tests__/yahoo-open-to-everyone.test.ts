/**
 * Yahoo is live (2026-12-22): any signed-in manager reaches Yahoo's consent screen, with no allowlist.
 * Copy-paste import is a separate rollout, because every pasted page costs an AI call: opening the API
 * import must not open it. The switched-off side is yahoo-coming-soon-gate.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '@/__tests__/helpers/createMockNextRequest'
import { isImportProviderOpenForUser, isYahooSnapshotImportOpenFor } from '@/lib/yahoo/yahooAvailability'

const getServerSessionMock = vi.hoisted(() => vi.fn())
vi.mock('next-auth', () => ({ getServerSession: getServerSessionMock }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

const ANYONE = '00000000-0000-0000-0000-000000000001'
const LISTED = 'aaaaaaaa-0000-4000-8000-00000000beef'

beforeEach(() => {
  vi.stubEnv('YAHOO_PREVIEW_USER_IDS', LISTED)
  vi.stubEnv('YAHOO_SNAPSHOT_IMPORT_OPEN', '')
  vi.stubEnv('YAHOO_CLIENT_ID', 'test-client-id')
  vi.stubEnv('YAHOO_REDIRECT_URI', 'http://localhost:3000/api/league/yahoo/callback')
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Yahoo is open to everyone', () => {
  it('the import routes accept Yahoo for a user on no list', () => {
    expect(isImportProviderOpenForUser('yahoo', ANYONE)).toBe(true)
  })

  it('Connect sends a signed-in user on no list to Yahoo', async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: ANYONE } })
    const { GET } = await import('@/app/api/auth/yahoo/route')
    const res = await GET(createMockNextRequest('http://localhost:3000/api/auth/yahoo?returnTo=%2Fimport') as never)
    expect(res.headers.get('location')).toMatch(/^https:\/\/api\.login\.yahoo\.com\/oauth2\/request_auth/)
  })

  it('copy-paste import stays on its own list and switch', () => {
    expect(isYahooSnapshotImportOpenFor(ANYONE)).toBe(false)
    expect(isYahooSnapshotImportOpenFor(LISTED)).toBe(true)
    vi.stubEnv('YAHOO_SNAPSHOT_IMPORT_OPEN', '1')
    expect(isYahooSnapshotImportOpenFor(ANYONE)).toBe(true)
  })
})
