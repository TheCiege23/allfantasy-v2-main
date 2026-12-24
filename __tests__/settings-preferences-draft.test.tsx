// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * Settings › Preferences: four settings that wait for Save, beside three cards that do not. Save was
 * lit whether or not there was anything to save, sat below the cards it had nothing to do with, and
 * leaving the tab dropped the edits.
 */

vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})
vi.mock('@/components/theme/ThemeProvider', () => ({ useThemeMode: () => ({ setMode: vi.fn() }) }))
vi.mock('@/components/settings/ChimmyVoiceSettingsCard', () => ({ default: () => null }))
vi.mock('@/components/settings/ChimmyPreferencesCard', () => ({ default: () => <input aria-label="chimmy note" /> }))
vi.mock('@/components/settings/AutoCoachSettingsCard', () => ({ default: () => null }))
vi.mock('@/components/settings/LeagueListPreferencesCard', () => ({ default: () => <p>league list</p> }))

import { PreferencesSettingsSection } from '@/app/settings/components/sections/PreferencesSettingsSection'
import { hasUnsavedSettings } from '@/app/settings/components/unsavedGuard'

const PROFILE = { timezone: 'America/New_York', preferredLanguage: 'en', themePreference: 'dark', preferredSports: ['NFL', 'NBA'] }
const onSave = vi.fn()
const show = (over: Record<string, unknown> = {}) =>
  render(<PreferencesSettingsSection profile={{ ...PROFILE, ...over } as never} saving={false} onSave={onSave} />)
const save = () => screen.getByTestId('settings-preferences-save') as HTMLButtonElement

beforeEach(() => {
  onSave.mockReset()
})
afterEach(cleanup)

describe('Preferences draft', () => {
  it('lights Save only while something changed, and Cancel puts it back', () => {
    show()
    expect(save().disabled).toBe(true)
    expect(hasUnsavedSettings()).toBe(false)
    fireEvent.change(screen.getByLabelText('Timezone'), { target: { value: 'America/Chicago' } })
    expect(save().disabled).toBe(false)
    expect(hasUnsavedSettings()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel changes' }))
    expect((screen.getByLabelText('Timezone') as HTMLSelectElement).value).toBe('America/New_York')
    expect(save().disabled).toBe(true)
    expect(hasUnsavedSettings()).toBe(false)
  })

  it('keeps every other sport behind the new default', async () => {
    onSave.mockResolvedValue(true)
    show()
    fireEvent.change(screen.getByLabelText('Default sport'), { target: { value: 'NBA' } })
    await act(async () => {
      fireEvent.click(save())
    })
    expect(onSave.mock.calls[0]![0]).toMatchObject({ preferredSports: ['NBA', 'NFL'] })
  })

  it('does not claim a default sport nobody chose, or save one', async () => {
    onSave.mockResolvedValue(true)
    show({ preferredSports: [] })
    expect((screen.getByLabelText('Default sport') as HTMLSelectElement).value).toBe('')
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    await act(async () => {
      fireEvent.click(save())
    })
    expect(onSave.mock.calls[0]![0]).not.toHaveProperty('preferredSports')
  })

  it('says a failed save failed, and keeps the draft', async () => {
    onSave.mockResolvedValue(false)
    show()
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    await act(async () => {
      fireEvent.click(save())
    })
    await waitFor(() => expect(screen.getByTestId('settings-preferences-savebar').textContent).toMatch(/Couldn’t save/))
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true')
  })

  it('the cards that save themselves are outside the form, so Enter in one cannot submit it', () => {
    show()
    const form = save().closest('form')!
    expect(form.contains(screen.getByLabelText('chimmy note'))).toBe(false)
    expect(form.contains(screen.getByText('league list'))).toBe(false)
  })
})
