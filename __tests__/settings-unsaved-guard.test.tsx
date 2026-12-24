// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * Leaving a Settings tab that holds unsaved edits. Opening another tab unmounts the section, and
 * its draft went with it without a word; the chrome now asks first, on every way out of a tab.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({
    loading: false,
    error: null,
    hasAnyPaid: false,
    hasSupreme: false,
    hasCommissioner: false,
    hasPro: false,
    hasWarRoom: false,
    isAdminBypassAccount: false,
    snapshot: { plans: [], status: 'none', currentPeriodEnd: null, gracePeriodEnd: null },
  }),
}))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

import { SettingsChrome } from '@/app/settings/components/SettingsChrome'
import { hasUnsavedSettings, useUnsavedGuard } from '@/app/settings/components/unsavedGuard'

/** A tab body that is, or is not, holding a draft. */
function Draft({ dirty }: { dirty: boolean }) {
  useUnsavedGuard(dirty)
  return <p>draft body</p>
}

const onTabChange = vi.fn()
const onShowHub = vi.fn()

function show(dirty: boolean) {
  return render(
    <SettingsChrome activeTab="profile" onTabChange={onTabChange} onShowHub={onShowHub} profile={{ userId: 'u1', username: 'guap' } as never}>
      <Draft dirty={dirty} />
    </SettingsChrome>,
  )
}
const navItem = (name: string) => screen.getByRole('button', { name })

beforeEach(() => {
  onTabChange.mockReset()
  onShowHub.mockReset()
  router.push.mockReset()
})
afterEach(() => {
  cleanup()
  document.body.style.overflow = ''
})

describe('leaving a Settings tab with unsaved edits', () => {
  it('asks before opening another tab, and stays put on "Keep editing"', async () => {
    show(true)
    fireEvent.click(navItem('Security'))
    const dialog = await screen.findByTestId('settings-confirm-dialog')
    expect(dialog.textContent).toMatch(/Leave without saving\?/)
    expect(onTabChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('settings-confirm-cancel'))
    await waitFor(() => expect(screen.queryByTestId('settings-confirm-dialog')).toBeNull())
    expect(onTabChange).not.toHaveBeenCalled()
    expect(screen.getByText('draft body')).toBeTruthy()
  })

  it('opens the tab once the member chooses to discard', async () => {
    show(true)
    fireEvent.click(navItem('Security'))
    await screen.findByTestId('settings-confirm-dialog')
    fireEvent.click(screen.getByTestId('settings-confirm-accept'))
    await waitFor(() => expect(onTabChange).toHaveBeenCalledWith('security'))
  })

  it('asks on the way to the hub and on Home as well', async () => {
    show(true)
    fireEvent.click(screen.getByTestId('settings-show-hub'))
    await screen.findByTestId('settings-confirm-dialog')
    expect(onShowHub).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('settings-confirm-cancel'))
    await waitFor(() => expect(screen.queryByTestId('settings-confirm-dialog')).toBeNull())

    fireEvent.click(screen.getByTestId('settings-home'))
    await screen.findByTestId('settings-confirm-dialog')
    expect(router.push).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('settings-confirm-accept'))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/core'))
  })

  it('asks nothing when nothing is unsaved (control)', async () => {
    show(false)
    expect(hasUnsavedSettings()).toBe(false)
    fireEvent.click(navItem('Security'))
    await waitFor(() => expect(onTabChange).toHaveBeenCalledWith('security'))
    expect(screen.queryByTestId('settings-confirm-dialog')).toBeNull()
    fireEvent.click(screen.getByTestId('settings-show-hub'))
    await waitFor(() => expect(onShowHub).toHaveBeenCalled())
  })

  it('asks the browser to confirm a reload or a closed tab, only while there is a draft', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const view = show(true)
    expect(add.mock.calls.some(([type]) => type === 'beforeunload')).toBe(true)
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    view.unmount()
    expect(remove.mock.calls.some(([type]) => type === 'beforeunload')).toBe(true)
    expect(hasUnsavedSettings()).toBe(false)
    add.mockRestore()
    remove.mockRestore()
  })
})
