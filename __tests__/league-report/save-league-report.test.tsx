// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const replace = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams() }))
const track = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/dataLayer', () => ({ track, markOnce: () => true }))

import { SaveLeagueReport } from '@/components/league-report/SaveLeagueReport'
import { signupVariant } from '@/components/core-app/screens/AuthV4'
import {
  forgetSavePress,
  readSaveIntent,
  rememberSavePress,
  savedLeaguePath,
  savePath,
  savePressRemembered,
  type SaveIntent,
} from '@/lib/league-report/saveLink'

const INTENT: SaveIntent = { username: 'Guap', leagueId: '1000001', then: 'league', runs: true }

type Answer = [number, Record<string, unknown>]
const FOUND: Answer = [200, { leagues: [] }]
const IMPORTED: Answer = [200, { leagueId: 'af-league-1', league: { id: 'af-league-1' } }]
let discover: Answer
let commit: Answer
const fetchMock = vi.fn()
const calls = (part: string) => fetchMock.mock.calls.filter((c) => String(c[0]).includes(part))
const sentTo = (part: string) => calls(part).map((c) => JSON.parse(c[1].body) as Record<string, unknown>)

const open = (intent: SaveIntent = INTENT, lang: 'en' | 'es' = 'en') =>
  render(<SaveLeagueReport intent={intent} lang={lang} email="someone@example.test" />)

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  discover = FOUND
  commit = IMPORTED
  fetchMock.mockImplementation(async (url: string) => {
    const [status, body] = url.includes('discover') ? discover : url.includes('import') ? commit : [200, { ok: true }]
    const text = JSON.stringify(body)
    return { ok: status === 200, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => text }
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('claiming a team from a shared report', () => {
  const CLAIM: SaveIntent = { ...INTENT, then: 'team', runs: false }

  it('opens their team, and talks about a team rather than a report', async () => {
    open(CLAIM)
    const yes = await screen.findByRole('button', { name: 'Claim my team' })
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(yes)
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/core/my-team?league=af-league-1'))
  })

  it('goes back to the link they were sent, and sign-up says what it is for', async () => {
    open(CLAIM)
    await screen.findByRole('button', { name: 'Claim my team' })
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toContain('/league-health/1000001')
    expect(readSaveIntent({ u: 'Guap', league: '1000001', then: 'team' })?.then).toBe('team')
    expect(signupVariant(null, savePath(CLAIM), 'en').key).toBe('join')
    expect(signupVariant(null, savePath(INTENT), 'en').key).toBe('report')
  })
})

describe('after sign-up: the league from the report comes in', () => {
  it('imports it with nothing typed again and opens it', async () => {
    rememberSavePress(INTENT.leagueId)
    open()
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/core/commissioner?league=af-league-1'))
    expect(JSON.stringify(sentTo('discover'))).toContain('Guap')
    expect(JSON.stringify(sentTo('import'))).toContain('1000001')
    expect(track).toHaveBeenCalledWith(expect.objectContaining({ event: 'league_connected', platform: 'sleeper' }))
    // Done, so a later visit to this link asks instead of acting.
    expect(savePressRemembered(INTENT.leagueId)).toBe(false)
  })

  it('a link nobody pressed the button for asks first, and touches nothing until they say yes', async () => {
    open()
    const yes = await screen.findByRole('button', { name: 'Add this league' })
    expect(screen.getByText(/link @Guap to your account/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(yes)
    await waitFor(() => expect(replace).toHaveBeenCalled())
  })

  it('a press for one league does not import another', async () => {
    rememberSavePress('9999999')
    open()
    await screen.findByRole('button', { name: 'Add this league' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks for the email to be confirmed, then carries on by itself', async () => {
    rememberSavePress(INTENT.leagueId)
    discover = [403, { error: 'VERIFICATION_REQUIRED' }]
    open()
    await screen.findByText('Confirm your email to save this report')
    expect(calls('commit')).toHaveLength(0)
    // The emailed link comes back to this page and this league.
    const send = screen.getAllByRole('button')[0]!
    fireEvent.click(send)
    await waitFor(() => expect(sentTo('verify-email/send')).toEqual([{ returnTo: savePath(INTENT) }]))
    await screen.findByText(/your league comes in right after/)
    discover = FOUND
    window.dispatchEvent(new Event('focus'))
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/core/commissioner?league=af-league-1'))
  })

  it('sends someone with no date of birth to confirm it, and back here', async () => {
    rememberSavePress(INTENT.leagueId)
    discover = [403, { error: 'AGE_REQUIRED' }]
    open()
    const link = await screen.findByRole('link', { name: 'Confirm my date of birth' })
    const to = new URL(link.getAttribute('href')!, 'https://allfantasy.test')
    expect([to.pathname, to.searchParams.get('error'), to.searchParams.get('returnTo')]).toEqual(['/verify', 'AGE_REQUIRED', savePath(INTENT)])
  })

  it('stops when the username belongs to another account', async () => {
    rememberSavePress(INTENT.leagueId)
    discover = [200, { leagues: [], handleLinkedElsewhere: true }]
    open()
    expect((await screen.findByRole('alert')).textContent).toContain('already linked to a different AllFantasy account')
    expect(calls('commit')).toHaveLength(0)
    expect(replace).not.toHaveBeenCalled()
  })

  it('asks before bringing back a league they deleted', async () => {
    rememberSavePress(INTENT.leagueId)
    commit = [409, { error: 'You deleted this league.', code: 'LEAGUE_PREVIOUSLY_DELETED' }]
    open()
    const yes = await screen.findByRole('button', { name: 'Bring it back' })
    commit = IMPORTED
    fireEvent.click(yes)
    await waitFor(() => expect(replace).toHaveBeenCalled())
    expect(JSON.stringify(sentTo('import').at(-1))).toMatch(/onfirm\w*":true/)
  })

  it('a league that is already in opens AllFantasy and is not counted as a new one', async () => {
    rememberSavePress(INTENT.leagueId)
    commit = [409, { error: 'Already imported', code: 'LEAGUE_ALREADY_IMPORTED' }]
    open()
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/core'))
    expect(track).not.toHaveBeenCalled()
  })

  it('a failure says so, can be tried again, and hands over to the import screen with everything filled in', async () => {
    rememberSavePress(INTENT.leagueId)
    commit = [502, { error: 'Sleeper timed out.' }]
    open()
    await screen.findByText('We couldn’t bring your league in')
    const other = screen.getByRole('link', { name: 'Open the import screen' })
    expect(other.getAttribute('href')).toBe('/import?provider=sleeper&username=Guap&leagueId=1000001')
    commit = IMPORTED
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(replace).toHaveBeenCalled())
  })
})

describe('the link that carries the league through sign-up', () => {
  it('survives a round trip, in both languages', () => {
    for (const intent of [INTENT, { ...INTENT, runs: false, then: 'alerts' as const }]) {
      const query = Object.fromEntries(new URL(savePath(intent, 'es'), 'https://x.test').searchParams)
      expect(readSaveIntent(query)).toEqual(intent)
      expect(query.lang).toBe('es')
    }
  })

  it('refuses a username or league that is not one', () => {
    expect(readSaveIntent({ u: 'Guap' })).toBeNull()
    expect(readSaveIntent({ u: '../x', league: '1000001' })).toBeNull()
    expect(readSaveIntent({ u: 'Guap', league: '../../user' })).toBeNull()
  })

  it('opens the screen they asked for', () => {
    expect(savedLeaguePath('L', { then: 'alerts', runs: true })).toBe('/core/notifications?league=L')
    expect(savedLeaguePath('L', { then: 'league', runs: true })).toBe('/core/commissioner?league=L')
    expect(savedLeaguePath('L', { then: 'league', runs: false })).toBe('/core?league=L')
  })

  it('forgets the button press after a day, and when told to', () => {
    rememberSavePress('1000001', 0)
    expect(savePressRemembered('1000001', 23 * 3_600_000)).toBe(true)
    expect(savePressRemembered('1000001', 25 * 3_600_000)).toBe(false)
    forgetSavePress()
    expect(savePressRemembered('1000001', 1)).toBe(false)
  })
})

describe('the sign-up page says what they came for', () => {
  it.each([
    ['en', 'Save your League Health report'],
    ['es', 'Guarda tu informe de Salud de la Liga'],
  ] as const)('%s', (lang, title) => {
    expect(signupVariant(null, savePath(INTENT), lang).title).toBe(title)
    expect(signupVariant(null, '/core', lang).title).not.toBe(title)
  })
})
