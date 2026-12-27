/**
 * The Draft tab's "Merge the pro and college drafts" switch (DraftSettingsCommissionerPanel), for Devy and C2C leagues.
 * Only the create wizard offered it, so a league could not change its mind afterwards. What the server does with it is in
 * __tests__/draft-defaults/startup-draft-length-db.test.ts; this pins what the panel shows and sends.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'

const lang = vi.hoisted(() => ({ code: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict[lang.code][k] ?? k
  return { useLanguage: () => ({ language: lang.code, t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: lang.code, t }) }
})

import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'

type Obj = Record<string, any>

/** Football C2C's default roster: 21 pro spots, 19 college spots, 4 taxi and 3 IR. */
const BOTH = { separate: { rounds: 21, college: 19 }, merged: { rounds: 40, college: 19 } }
const settings = (mode: 'separate' | 'merged', over: Obj = {}): Obj => ({
  isCommissioner: true,
  hasAfCommissionerSub: false,
  config: { draft_type: 'snake', rounds: BOTH[mode].rounds, timer_seconds: 90 },
  teams: [],
  computedRounds: { rounds: BOTH[mode].rounds, rosterSpots: 44, draftedSpots: BOTH[mode].rounds, countsTaxiAndDevy: true, taxi: 'not_drafted' },
  startupDrafts: { mode, ...BOTH },
  ...over,
})

/** A league that takes the switch the way the server does: the draft is resized, and every later read says so. */
function league(start: Obj, opts: { refuses?: boolean; reloadFails?: boolean } = {}) {
  let now = start
  const saves: Obj[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    if (u.includes('rookie-draft-order')) return { ok: false, status: 400, json: async () => ({ error: 'not dynasty' }) }
    if (!u.includes('/draft/settings')) return { ok: true, status: 200, json: async () => ({}) }
    if (init?.method !== 'PATCH') {
      if (saves.length && opts.reloadFails) return { ok: false, status: 500, json: async () => ({ error: 'Failed to load draft settings' }) }
      return { ok: true, status: 200, json: async () => now }
    }
    const body = JSON.parse(init.body!)
    saves.push(body)
    const mode = body.sessionVariant?.startupDraftMode
    if (mode && opts.refuses) now = { ...now, startupDrafts: null, draftStatus: 'in_progress' }
    else if (mode) now = { ...settings(mode), hasAfCommissionerSub: now.hasAfCommissionerSub }
    return { ok: true, status: 200, json: async () => ({ ok: true, config: now.config, variantSettings: { sessionVariant: { startupDraftMode: now.startupDrafts?.mode ?? null } } }) }
  }))
  return saves
}

const open = async () => {
  const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
  await r.findByTestId('draft-rounds')
  return r
}
type Screen = Awaited<ReturnType<typeof open>>
const theSwitch = (r: Screen) => r.queryByRole('switch', { name: 'Merge the pro and college drafts' }) as HTMLButtonElement | null
const save = async (r: Screen, saves: Obj[]) => {
  const before = saves.length
  fireEvent.click(r.getByText('Save Draft Settings'))
  await waitFor(() => expect(saves).toHaveLength(before + 1))
  return saves[before]!
}

afterEach(() => { vi.unstubAllGlobals(); cleanup(); lang.code = 'en' })

describe('merge the pro and college drafts, after the league exists', () => {
  it('two drafts: says so, and counts only the spots the pro draft fills', async () => {
    league(settings('separate'))
    const r = await open()
    expect(theSwitch(r)!.getAttribute('aria-checked')).toBe('false')
    expect(r.getByTestId('draft-merge-drafts').textContent).toContain('Two drafts: pro first, then college (19 rounds). The season starts after both.')
    // It used to read "21 rounds · from 44 roster spots", and that taxi and devy spots were included.
    expect(r.getByTestId('draft-rounds-readonly').textContent).toBe('21 rounds · from 21 roster spots')
    expect(r.getByTestId('draft-rounds').textContent).toContain("Taxi and IR spots don't count.")
    expect(r.queryByTestId('draft-rounds-match')).toBeNull()
  })

  it('merging: shows the new length before the save, sends the choice and no round count, then shows the draft as it is', async () => {
    const saves = league(settings('separate'))
    const r = await open()
    fireEvent.click(theSwitch(r)!)
    expect(r.getByTestId('draft-rounds-after-save').textContent).toBe('40 rounds after you save')
    expect(r.getByTestId('draft-merge-drafts').textContent).toContain('One draft for pro and college players. College-only rounds: 19.')
    expect(r.queryByTestId('draft-rounds-readonly')).toBeNull()

    const sent = await save(r, saves)
    expect(sent.sessionVariant).toEqual({ startupDraftMode: 'merged' })
    expect(sent).not.toHaveProperty('rounds')
    await r.findByText('Draft settings saved.')
    expect(theSwitch(r)!.getAttribute('aria-checked')).toBe('true')
    expect(r.getByTestId('draft-rounds-readonly').textContent).toBe('40 rounds · from 40 roster spots')

    // The next save of something else does not send the choice again.
    expect(await save(r, saves)).not.toHaveProperty('sessionVariant')
  })

  it('switched on and off again before saving: nothing about it is sent', async () => {
    const saves = league(settings('separate'))
    const r = await open()
    fireEvent.click(theSwitch(r)!)
    fireEvent.click(theSwitch(r)!)
    expect(r.queryByTestId('draft-rounds-after-save')).toBeNull()
    const sent = await save(r, saves)
    expect(sent).not.toHaveProperty('sessionVariant')
    expect(sent).not.toHaveProperty('rounds')
  })

  it('splitting a merged draft drops a clock change and a reversal its shorter draft has no round for', async () => {
    const saves = league(settings('merged', {
      config: { draft_type: 'snake', rounds: 40, timer_seconds: 90, reversal_round: 30, timer_rules: [{ fromRound: 5, seconds: 60 }, { fromRound: 25, seconds: 30 }] },
    }))
    const r = await open()
    fireEvent.click(theSwitch(r)!)
    expect(r.getByTestId('draft-rounds-after-save').textContent).toBe('21 rounds after you save')
    const sent = await save(r, saves)
    expect(sent).toMatchObject({ sessionVariant: { startupDraftMode: 'separate' }, reversal_round: null, timer_rules: [{ fromRound: 5, seconds: 60 }] })
  })

  it('AF Commissioner: the switch decides the length, so a round count picked but not saved is not sent with it', async () => {
    const saves = league(settings('separate', { hasAfCommissionerSub: true }))
    const r = await open()
    const rounds = () => r.getByTestId('draft-rounds').querySelector('select') as HTMLSelectElement | null
    fireEvent.change(rounds()!, { target: { value: '30' } })
    fireEvent.click(theSwitch(r)!)
    expect(rounds(), 'no second way to set the length while the switch is unsaved').toBeNull()
    const sent = await save(r, saves)
    expect(sent.sessionVariant).toEqual({ startupDraftMode: 'merged' })
    expect(sent).not.toHaveProperty('rounds')
    await r.findByText('Draft settings saved.')
    expect(rounds()!.value).toBe('40')
  })

  it('a draft that started while the screen was open: says it was not changed, and does not say saved', async () => {
    const saves = league(settings('separate'), { refuses: true })
    const r = await open()
    fireEvent.click(theSwitch(r)!)
    await save(r, saves)
    expect((await r.findByRole('alert')).textContent).toMatch(/^The draft has already started/)
    expect(r.queryByText('Draft settings saved.')).toBeNull()
    expect(theSwitch(r)).toBeNull()
  })

  it('the save lands but the refresh after it fails: the screen keeps the settings, with the new choice on', async () => {
    const saves = league(settings('separate'), { reloadFails: true })
    const r = await open()
    fireEvent.click(theSwitch(r)!)
    await save(r, saves)
    await r.findByText('Draft settings saved.')
    expect(theSwitch(r)!.getAttribute('aria-checked')).toBe('true')
    expect(theSwitch(r)!.disabled).toBe(false)
    expect(r.queryByTestId('draft-rounds-after-save')).toBeNull()
  })

  it('a member sees which it is and cannot change it', async () => {
    league(settings('merged', { isCommissioner: false }))
    const r = await open()
    expect(theSwitch(r)!.disabled).toBe(true)
    expect(r.queryByText('Save Draft Settings')).toBeNull()
  })

  it('no switch where there is no choice: any other league, and a roster with no college spots', async () => {
    league(settings('separate', { startupDrafts: null }))
    expect(theSwitch(await open())).toBeNull()
    cleanup()
    league(settings('separate', { startupDrafts: { mode: 'separate', separate: { rounds: 21, college: 0 }, merged: { rounds: 21, college: 0 } } }))
    expect(theSwitch(await open())).toBeNull()
  })

  it('taxi spots that are drafted are said to be, and a roster without any is not told about them', async () => {
    const at = (taxi: string | null) => settings('separate', { startupDrafts: null, computedRounds: { rounds: 21, rosterSpots: 21, draftedSpots: 21, countsTaxiAndDevy: true, taxi } })
    league(at('drafted'))
    expect((await open()).getByTestId('draft-rounds').textContent).toContain('taxi included')
    cleanup()
    league(at(null))
    expect((await open()).getByTestId('draft-rounds').textContent).not.toMatch(/taxi/i)
  })

  it('in Spanish too', async () => {
    lang.code = 'es'
    league(settings('separate'))
    const r = await open()
    fireEvent.click(r.getByRole('switch', { name: 'Unir los drafts pro y universitario' }))
    expect(r.getByTestId('draft-rounds').textContent).toMatch(/Un solo draft .* universitarios: 19\..*40 rondas cuando guardes/)
  })
})
