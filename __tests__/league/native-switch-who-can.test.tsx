/**
 * The screens that offer "Switch to AllFantasy" never offer it to someone the server would refuse. They say who can do
 * it instead, in English and Spanish (lib/league/hostCommissioner.ts, components/league-home/HostCommissionerOnly.tsx).
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const lang = vi.hoisted(() => ({ current: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: lang.current, t: (k: string) => k }) }))

import { NativeReadinessCard } from '@/components/league-home/NativeReadinessCard'
import { ImportedLeagueSwitchCard, SwitchingLeagueCommissionerView } from '@/components/league-home/SwitchingLeagueCard'
import { WhatsNextPanel } from '@/components/league/whats-next/WhatsNextPanel'
import { judgeHostCommissioner, onlyHostCommissionerText, switchOnlyByFor } from '@/lib/league/hostCommissioner'

const EN = 'Only Marcus or Dana can switch this league to AllFantasy, because they run it on Sleeper.'
const ES = 'Solo quien dirige la liga en Sleeper puede pasarla a AllFantasy: Marcus o Dana.'
const WHO = { names: ['Marcus', 'Dana'], platformLabel: 'Sleeper' }
const READY = { leagueId: 'L1', status: 'ready', platformLabel: 'ESPN', sport: 'NFL', teamCount: 12, playerCount: 200, checkedAt: new Date().toISOString(), items: [] }

let fetchMock: ReturnType<typeof vi.fn>
const assign = vi.fn()
const json = (status: number, body: unknown) => Promise.resolve({ ok: status < 300, status, json: async () => body })

beforeEach(() => {
  lang.current = 'en'
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window, 'location', { value: { ...window.location, assign, hash: '' }, configurable: true })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('the offseason card', () => {
  const refuse = () => fetchMock.mockImplementation(() => json(403, { error: EN, code: 'not_host_commissioner', ...WHO }))

  it.each([['en', EN], ['es', ES]])('says who can switch it, with no button (%s)', async (language, sentence) => {
    lang.current = language
    refuse()
    render(<NativeReadinessCard leagueId="L1" />)
    expect((await screen.findByTestId('native-switch-other-commissioner')).textContent).toContain(sentence)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('still draws nothing for any other refusal, such as a co-commissioner', async () => {
    fetchMock.mockImplementation(() => json(403, { error: 'Only the head commissioner can do this.' }))
    const { container } = render(<NativeReadinessCard leagueId="L1" />)
    await waitFor(() => expect(container.innerHTML).toBe(''))
  })

  it('waits for "I\'m the commissioner" when the import stored none, then sends it', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { ...READY, confirmCommissioner: true })).mockImplementationOnce(() => json(200, { kind: 'converted' }))
    render(<NativeReadinessCard leagueId="L1" />)
    fireEvent.click(await screen.findByTestId('native-switch-start'))
    const go = screen.getByTestId('native-switch-confirm-button') as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/I'm the commissioner of this league on ESPN/))
    expect(go.disabled).toBe(false)
    fireEvent.click(go)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/league/L1?view=settings&settingsPanel=invite'))
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ body: JSON.stringify({ acceptWeeklyLineups: false, confirmCommissioner: true }) })
  })

  it('[control] asks nothing extra of a commissioner the platform names', async () => {
    fetchMock.mockImplementationOnce(() => json(200, READY))
    render(<NativeReadinessCard leagueId="L1" />)
    fireEvent.click(await screen.findByTestId('native-switch-start'))
    expect(screen.queryByTestId('native-switch-confirm-commissioner')).toBeNull()
    expect((screen.getByTestId('native-switch-confirm-button') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('the in-season card', () => {
  const inSeason = { applies: true, official: false, seasonInProgress: true, platformLabel: 'Sleeper', isHeadCommissioner: true, myTeam: null, teams: [], invitePath: null }

  it('says who can switch it instead of "Make it official"', async () => {
    fetchMock.mockImplementation(() => json(200, { ...inSeason, onlyCommissioner: WHO }))
    render(<ImportedLeagueSwitchCard leagueId="L1" offseasonCard={<p>offseason</p>} />)
    expect(await screen.findByText(EN)).toBeTruthy()
    expect(screen.queryByText('Make it official')).toBeNull()
    expect(screen.queryByText('offseason')).toBeNull()
  })

  it('waits for "I\'m the commissioner" when the import stored none, then sends it', async () => {
    fetchMock.mockImplementation(() => json(200, { ok: true }))
    const onChanged = vi.fn()
    render(<SwitchingLeagueCommissionerView leagueId="L1" state={{ ...inSeason, confirmCommissioner: true }} onChanged={onChanged} />)
    fireEvent.click(screen.getByText('Make it official'))
    const go = screen.getByText('Yes, make it official') as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(go)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0]).toEqual(['/api/leagues/L1/switching', expect.objectContaining({ method: 'POST', body: JSON.stringify({ confirmCommissioner: true }) })])
  })

  it('keeps an official league’s invite link, and drops only the "Everyone\'s here" button', () => {
    const teams = [{ name: 'Owls', manager: 'B', switched: false }]
    const official = { ...inSeason, official: true, invitePath: '/join/tok', teams }
    render(<SwitchingLeagueCommissionerView leagueId="L1" state={{ ...official, onlyCommissioner: WHO }} onChanged={() => {}} />)
    expect(screen.getByText(/\/join\/tok$/)).toBeTruthy()
    expect(screen.queryByText("Everyone's here")).toBeNull()
  })
})

describe('"What\'s next?"', () => {
  const league = { id: 'L1', leagueType: 'redraft', format: 'redraft' } as never
  const imported = { platform: 'sleeper', sport: 'NFL', sourceLeagueId: '9', season: 2026, name: 'Going Deep', status: 'complete' }
  const panel = (props: Record<string, unknown> = {}) =>
    render(<WhatsNextPanel league={league} userId="u1" isCommissioner draftDateIso={null} onSelectTab={() => {}} imported={imported} switchOnlyBy={WHO} {...props} />)

  it.each([['en', EN], ['es', ES]])('says who can switch it, with no link (%s)', (language, sentence) => {
    lang.current = language
    panel()
    expect(screen.getByTestId('whats-next-switch-only-by').textContent).toBe(sentence)
    expect(screen.queryByTestId('whats-next-make-native')).toBeNull()
    expect(screen.queryByTestId('whats-next-make-native-note')).toBeNull()
  })

  it('says nothing about it to a plain member, or on a platform whose leagues may not move', () => {
    panel({ isCommissioner: false })
    expect(screen.queryByTestId('whats-next-switch-only-by')).toBeNull()
    cleanup()
    panel({ imported: { ...imported, platform: 'fantrax' } })
    expect(screen.queryByTestId('whats-next-switch-only-by')).toBeNull()
  })
})

describe('the rule behind both', () => {
  const host = (ownerName: string, claimedByUserId: string | null = null) => ({ ownerName, claimedByUserId, isCommissioner: true, role: 'commissioner' })
  const ask = (teams: unknown[], isHeadCommissioner = true) =>
    switchOnlyByFor({ teams: teams as never, settings: {}, userId: 'u1', isHeadCommissioner, platformLabel: 'Sleeper' })

  it('lets the platform’s commissioner through, alone or beside another one', () => {
    expect(ask([host('Me', 'u1')])).toBeNull()
    expect(ask([host('Me', 'u1'), host('Dana')])).toBeNull()
  })

  it('names the others once each, and falls back to the team name', () => {
    expect(ask([host('Marcus'), host('Marcus'), { ...host(' '), teamName: 'The Owls' }])).toEqual({ names: ['Marcus', 'The Owls'], platformLabel: 'Sleeper' })
  })

  it('offers the switch when nobody is named, to the head commissioner only', () => {
    expect(ask([{ ownerName: 'Me', claimedByUserId: 'u1', isCommissioner: false, role: 'member' }])).toBeNull()
    expect(ask([], false)).toEqual({ names: [], platformLabel: 'Sleeper' })
  })

  it('ignores a viewer seat, and an answer somebody else gave at import', () => {
    expect(judgeHostCommissioner({ teams: [{ ...host('X', 'u1'), role: 'viewer' }], settings: {}, userId: 'u1' })).toEqual({ kind: 'unknown' })
    const settings = { commissionerAttestation: { accepted: true, appUserId: 'u2' } }
    expect(judgeHostCommissioner({ teams: [], settings, userId: 'u1' })).toEqual({ kind: 'unknown' })
  })

  it('stays one sentence however many there are, and reads without a name', () => {
    expect(onlyHostCommissionerText({ names: ['A', 'B', 'C', 'D', 'E'], platformLabel: 'Yahoo' })).toBe('Only A, B or C can switch this league to AllFantasy, because they run it on Yahoo.')
    expect(onlyHostCommissionerText({ names: [], platformLabel: 'ESPN' })).toBe('Only the commissioner on ESPN can switch this league to AllFantasy.')
  })
})
