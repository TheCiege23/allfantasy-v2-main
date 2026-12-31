/**
 * The create screen asks who runs a Survivor Guilly season (2026-12-30). AllFantasy could already run one by itself,
 * but nothing on the screen asked for it. These check the choice shown, the choice sent, and that the server accepts it.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (k: string) => k, tInterpolate: (k: string) => k, language: 'en' }) }))

import { LeagueBasicsStep } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { survivorGuillySeasonForWizard } from '@/lib/create-league-v2/survivorGuillySeason'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { resolveSGCreateConfig, sgCreateTeamCounts } from '@/lib/survivor-guillotine/createFit'
import { translations } from '@/lib/i18n/translations'
import { translationsEn } from '@/lib/i18n/translations-en'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-30T15:00:00Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const PRESET: Record<string, string> = { NBA: 'nba_points', NHL: 'nhl_points', MLB: 'mlb_points', NFL: 'half_ppr', NCAAF: 'ncaaf_ppr' }
const guilly = (sport: string, over: Partial<CreateLeagueV2State> = {}): CreateLeagueV2State =>
  ({ ...DEFAULT_V2_STATE, sport, leagueType: 'survivor_guillotine', leagueTypeTouched: true, teamCount: 22, name: 'SG', nameTouched: true,
    scoringPresetId: PRESET[sport], draftScheduleLater: true, ...over }) as CreateLeagueV2State

async function sent(state: CreateLeagueV2State) {
  const bodies: Array<Record<string, unknown>> = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')))
    return { ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) } as Response
  }))
  await submitCreateLeagueV2(state)
  expect(bodies).toHaveLength(1)
  return bodies[0] as { concept: string; sport: string; teamCount: number; conceptSetup: Record<string, unknown> }
}

describe('who runs a Survivor Guilly season', () => {
  it('🛑 AllFantasy runs it by default, and the server saves the season it plans', async () => {
    const body = await sent(guilly('NBA'))
    expect(body.conceptSetup).toMatchObject({ survivorGuillotineTribeCount: 2, survivorGuillotineEliminationOverrides: {} })
    expect(validateCreatePayload(body)).toMatchObject({ ok: true })
    const saved = resolveSGCreateConfig(body)
    expect(saved).toMatchObject({ kind: 'ok', config: { teamCount: 22, tribeCount: 2, tribeFormation: 'random' } })
    expect(saved.kind === 'ok' && saved.config.eliminationPlan).toBeTruthy()
    expect(saved.kind === 'ok' && Object.keys(saved.calendar ?? {}).length).toBeGreaterThan(5)
  })

  it.each([['NFL', 17, '2028-01-04'], ['NCAAF', 14, '2027-11-30']] as const)('🛑 AllFantasy can run a 2027 %s season: %i weeks, over by %s', async (sport, weeks, over) => {
    expect(survivorGuillySeasonForWizard(guilly(sport))).toMatchObject({ handsOff: true, unavailable: null })
    const saved = resolveSGCreateConfig(await sent(guilly(sport)))
    expect(saved).toMatchObject({ kind: 'ok', config: { championshipPeriod: weeks, eliminationPlan: { firstPeriod: 1 } } })
    const calendar = saved.kind === 'ok' ? saved.calendar ?? {} : {}
    expect(Object.keys(calendar)).toHaveLength(weeks)
    expect(calendar[weeks].scoringEndsAt.slice(0, 10)).toBe(over)
  })

  it('"I run it" sends exactly what the screen sent before', async () => {
    const body = await sent(guilly('NBA', { survivorGuillotineRunBy: 'commissioner', survivorGuillotineTribeCount: 3 }))
    expect(body.conceptSetup.survivorGuillotineTribeCount).toBe(3)
    expect(body.conceptSetup).not.toHaveProperty('survivorGuillotineEliminationOverrides')
    const saved = resolveSGCreateConfig(body)
    expect(saved.kind === 'ok' && saved.config.eliminationPlan).toBeFalsy()
  })

  it.each([
    // December 2027: new NFL leagues join 2028.
    ['a season with no dates yet', guilly('NFL'), 'no_dates', '2027-12-30T15:00:00Z'],
    ['a size with no equal tribes', guilly('NBA', { teamCount: 23 }), 'uneven_tribes', '2026-12-30T15:00:00Z'],
    ['too few weeks for the size', guilly('NBA', { teamCount: 30 }), 'season_too_short', '2026-12-30T15:00:00Z'],
  ] as const)('falls back to the commissioner for %s, and says why', async (_name, state, reason, today) => {
    vi.setSystemTime(new Date(today))
    expect(survivorGuillySeasonForWizard(state)).toMatchObject({ handsOff: false, unavailable: reason })
    const { getByTestId } = render(<LeagueBasicsStep state={state} onChange={vi.fn()} fieldErrors={{}} />)
    const blocked = getByTestId('g30-sg-run-allfantasy') as HTMLButtonElement
    expect(blocked.disabled).toBe(true)
    expect(blocked.textContent).toMatch({ no_dates: /dates for this season/, uneven_tribes: /equal tribes/, season_too_short: /Too few weeks/ }[reason])
    expect(getByTestId('g30-sg-run-commissioner').getAttribute('aria-pressed')).toBe('true')
    const body = await sent(state)
    expect(body.conceptSetup).not.toHaveProperty('survivorGuillotineEliminationOverrides')
    expect(resolveSGCreateConfig(body).kind).toBe('ok')
  })

  it('🛑 every size it offers for every sport is one the server accepts, whichever choice is made', async () => {
    const seen = { handsOff: 0, commissioner: 0 }
    for (const sport of ['NFL', 'NCAAF', 'NBA', 'NHL', 'MLB'] as const) {
      for (const teamCount of sgCreateTeamCounts(sport)) {
        for (const survivorGuillotineTribeCount of [2, 3, 4]) {
          const season = survivorGuillySeasonForWizard(guilly(sport, { teamCount, survivorGuillotineTribeCount }))
          seen[season.handsOff ? 'handsOff' : 'commissioner'] += 1
          expect(season.tribeOptions, `${sport} ${teamCount}`).toContain(season.tribeCount)
          const saved = resolveSGCreateConfig({ concept: 'survivor_guillotine', sport, teamCount, conceptSetup: {
            survivorGuillotineTribeCount: season.tribeCount, ...(season.handsOff ? { survivorGuillotineEliminationOverrides: {} } : {}) } })
          expect(saved.kind, `${sport} ${teamCount} ${season.tribeCount}`).toBe('ok')
        }
      }
    }
    // Both kinds were really exercised.
    expect(seen.handsOff).toBeGreaterThan(50)
    expect(seen.commissioner).toBeGreaterThan(50)
  })

  it('offers only equal tribe splits while AllFantasy runs it, and changes the note with the choice', () => {
    const onChange = vi.fn()
    const { rerender } = render(<LeagueBasicsStep state={guilly('NBA', { survivorGuillotineTribeCount: 4 })} onChange={onChange} fieldErrors={{}} />)
    // 22 managers split evenly only in two, so a saved 4 shows as 2.
    expect(screen.queryByTestId('g30-sg-tribes-3')).toBeNull()
    expect(screen.getByTestId('g30-sg-tribes-2').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('g30-sg-setup').textContent).toContain('best-scoring tribe is safe')
    fireEvent.click(screen.getByTestId('g30-sg-run-commissioner'))
    expect(onChange).toHaveBeenCalledWith({ survivorGuillotineRunBy: 'commissioner' })
    rerender(<LeagueBasicsStep state={guilly('NBA', { survivorGuillotineRunBy: 'commissioner' })} onChange={onChange} fieldErrors={{}} />)
    expect(screen.getByTestId('g30-sg-tribes-3')).toBeTruthy()
    expect(screen.getByTestId('g30-sg-setup').textContent).toContain('three finalists reach the championship')
  })

  it('plans from the scheduled draft, not from today', () => {
    const later = guilly('NBA', { draftScheduleLater: false, draftDate: '2027-03-20', draftTime: '20:00', timezone: 'America/New_York' })
    expect(survivorGuillySeasonForWizard(guilly('NBA')).unavailable).toBeNull()
    expect(survivorGuillySeasonForWizard(later).unavailable).toBe('season_too_short')
  })

  it('has every line in English and Spanish', () => {
    const keys = ['run', 'run.allfantasy', 'run.allfantasy.hint', 'run.commissioner', 'run.commissioner.hint', 'run.off.no_dates', 'run.off.uneven_tribes', 'run.off.season_too_short', 'tribes', 'noteHandsOff']
    for (const key of keys.map((k) => `createLeague.g30.sg.${k}`)) {
      const en = (translationsEn as Record<string, string>)[key]
      const es = (translations.es as Record<string, string>)[key]
      expect(en, key).toBeTruthy()
      expect(es, key).toBeTruthy()
      expect(es, key).not.toBe(en)
    }
  })
})
