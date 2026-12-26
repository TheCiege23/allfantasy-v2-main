/** The IDP roster page in Spanish: everything it can say, and every reason a save can be refused. */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import { translations } from '@/lib/i18n/translations'

const reader = vi.hoisted(() => ({ language: 'es' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const value = () => ({ t: (key: string) => translations[reader.language]?.[key] ?? key, language: reader.language, setLanguage: () => {}, tInterpolate: (key: string) => key })
  return { ...actual, useLanguage: value, useOptionalLanguage: value }
})

import { IDPRosterPanel } from '@/app/idp/components/settings/IDPRosterPanel'
import { idpRosterMessages, idpRosterRefusal } from '@/lib/core-app/messages/idpRoster'
import { missingScopeMessage } from '@/lib/league/coCommissionerScopes'
import { rosterChangeRefusedByLimits } from '@/lib/league/positionLimitsFit'
import { lockedMessage } from '@/lib/league/settingsLock'

const fetchMock = vi.fn()
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const loaded = (config: Record<string, unknown> = {}, preview: Record<string, unknown> = {}) =>
  reply(200, {
    config: { positionMode: 'standard', rosterPreset: 'standard', settingsLockedAt: null, ...config },
    rosterPreview: { starterSlots: { QB: 1, DL: 2, LB: 2, DB: 2, IDP_FLEX: 2 }, matchesPreset: true, ...preview },
  })
const open = () => render(<IDPRosterPanel leagueId="L1" canEdit />)

/** Position codes and "IDP" are the same in both languages. */
const ENGLISH = /\b(the|roster|starters?|slots?|spots?|league|defensive|position|preset|locked|season|could|load|save|custom|layout|standard|advanced|beginner|hybrid|draft is|vote|commissioner|settings)\b/i

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('the IDP roster page in Spanish', () => {
  it('reads in Spanish, with no English left', async () => {
    fetchMock.mockResolvedValueOnce(loaded())
    open()
    expect(screen.getByTestId('idp-roster-panel').textContent).toBe('Cargando…')
    expect((await screen.findByTestId('idp-roster-preview')).textContent?.replace(/\u00a0/g, ' ')).toBe('QB 1 · DL 2 · LB 2 · DB 2 · Flex IDP 2')
    expect(screen.getByText('IDP estándar').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('idp-roster-panel').textContent).not.toMatch(ENGLISH)
  })

  it.each([
    ['locked', loaded({ settingsLockedAt: '2026-09-01T00:00:00Z' }), 'están bloqueadas esta temporada'],
    ['no defensive spots', loaded({}, { starterSlots: { QB: 1 }, matchesPreset: false }), 'aún no tiene puestos defensivos'],
    ['a layout of its own', loaded({}, { matchesPreset: false }), 'Distribución personalizada en uso'],
    ['not loading', reply(500, { error: 'Internal error' }), 'No se pudo cargar la plantilla IDP.'],
  ])('%s', async (_name, response, words) => {
    fetchMock.mockResolvedValueOnce(response)
    open()
    expect(await screen.findByText(new RegExp(words))).toBeTruthy()
    expect(screen.getByTestId('idp-roster-panel').textContent).not.toMatch(ENGLISH)
  })

  it('shows a refusal in Spanish, and says a cancelled change was not saved', async () => {
    fetchMock.mockResolvedValueOnce(loaded()).mockResolvedValueOnce(reply(423, { code: 'settings_locked', lockedGroups: ['rosters'], error: lockedMessage(['rosters']) }))
    open()
    fireEvent.click(await screen.findByText('IDP avanzado'))
    expect((await screen.findByRole('alert')).textContent).toBe('Bloqueado para la temporada: Plantillas. Una votación de la liga puede desbloquearlo.')

    cleanup()
    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce(loaded()).mockResolvedValueOnce(reply(409, { code: 'mid_season_confirmation_required', error: 'x' }))
    open()
    fireEvent.click(await screen.findByText('IDP básico'))
    fireEvent.click(await screen.findByTestId('mid-season-confirm-cancel'))
    expect((await screen.findByRole('alert')).textContent).toBe('El cambio no se guardó.')
  })
})

describe('every reason a save is refused', () => {
  const route = readFileSync('app/api/leagues/[leagueId]/idp/config/route.ts', 'utf8')
  const lifecycle = readFileSync('lib/league/settingsLifecycleGate.ts', 'utf8')
  const idpLocked = /error: '(Settings are locked\. Set unlockSettings[^']+)'/.exec(route)?.[1]
  const limits = rosterChangeRefusedByLimits(
    { sport: 'NFL', platform: 'manual', settings: { position_limits: { LB: 1 } } },
    { QB: 1, LB: 3, BN: 6 },
  )

  const cases: Array<[string, number, Parameters<typeof idpRosterRefusal>[2]]> = [
    ['a locked area', 423, { code: 'settings_locked', lockedGroups: ['format'], error: lockedMessage(['format']) }],
    ['the IDP position lock', 400, { error: idpLocked }],
    ['position limits', 400, { code: 'POSITION_LIMITS', error: limits ?? undefined }],
    ['the draft', 409, { code: 'LIFECYCLE_BLOCKED', error: "Roster slots can't be changed while the draft is in progress. Try again once it finishes." }],
    ['an archived league', 409, { code: 'LIFECYCLE_BLOCKED', error: "Roster slots can't be changed on an archived league." }],
    ['another phase', 409, { code: 'LIFECYCLE_BLOCKED', error: "Roster slots can't be changed in the league's current phase. Contact support if a rule is wrong." }],
    ['a tournament league', 409, { code: 'TOURNAMENT_RULES_FROZEN', error: 'Roster and scoring rules are published by the Tournament commissioner.' }],
    ['a co-commissioner without rosters', 403, { code: 'co_commissioner_scope', error: missingScopeMessage(['rosters']) }],
    ['someone who is not a commissioner', 403, { error: 'Forbidden' }],
    ['anything else', 500, { error: 'Update failed' }],
    ['no reason at all', 500, {}],
  ]

  it('the server still says what these are matched on', () => {
    expect(idpLocked).toBeTruthy()
    expect(limits).toMatch(/^This roster does not fit your position limits/)
    for (const words of ['draft is in progress', 'archived league', 'LIFECYCLE_BLOCKED', 'TOURNAMENT_RULES_FROZEN']) expect(lifecycle).toContain(words)
  })

  it.each(cases)('%s is said in Spanish, and in plain English', (_name, status, body) => {
    const es = idpRosterRefusal('es', status, body)
    expect(es).not.toBe('')
    expect(es).not.toMatch(ENGLISH)
    const en = idpRosterRefusal('en', status, body)
    expect(en).toMatch(/\.$|^Update failed$/)
    expect(en).not.toContain('unlockSettings')
    expect(en === es).toBe(false)
  })

  it('has every message in both languages', () => {
    expect(Object.keys(idpRosterMessages.es ?? {}).sort()).toEqual(Object.keys(idpRosterMessages.en).sort())
  })
})
