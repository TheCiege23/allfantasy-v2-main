// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/*
 * Settings › Notifications, where the screen has to tell the truth about itself: what a test send
 * tested, which settings it used, how many categories a shortcut switch really covers, and what
 * "off at the top" does to everything below.
 */

const sendTest = vi.hoisted(() => vi.fn())
const save = vi.hoisted(() => vi.fn())

vi.mock('@/components/i18n/LanguageProviderClient', async (original) => {
  const actual = await original<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue, useOptionalLanguage: () => actual.defaultLanguageValue }
})
vi.mock('@/components/chimmy-surfaces/ChimmyAlertPreferencesPanel', () => ({ default: () => null }))
vi.mock('@/components/notifications/EnableWebPushCard', () => ({ EnableWebPushCard: () => null }))
vi.mock('@/components/notifications/IosAppPushCard', () => ({ IosAppPushCard: () => null }))
vi.mock('@/components/settings/TeamFollowsSettingsCard', () => ({ default: () => null }))
vi.mock('@/components/notification-settings/LeagueNotificationOverridesCard', () => ({ LeagueNotificationOverridesCard: () => null }))
vi.mock('@/lib/notification-settings', async (original) => ({
  ...(await original<typeof import('@/lib/notification-settings')>()),
  sendTestNotification: sendTest,
  updateNotificationPreferences: save,
}))

import { NotificationsSettingsSection } from '@/app/settings/components/sections/NotificationsSettingsSection'
import {
  notificationsScreenMessages,
  testResultSentence,
} from '@/app/settings/components/sections/notificationsScreenMessages'
import { hasUnsavedSettings, unsavedGuardMessages } from '@/app/settings/components/unsavedGuard'
import { describeTestNotificationResult } from '@/lib/notification-settings/testResultMessage'
import { describePushTest } from '@/components/notifications/SendTestPushButton'
import { pushTestMessages } from '@/components/notifications/pushTestMessages'
import { chimmyAlertMessages } from '@/components/chimmy-surfaces/chimmyAlertMessages'
import { messagesFor, missingMessages } from '@/lib/i18n/messages'

const en = notificationsScreenMessages.en
const es = messagesFor(notificationsScreenMessages, 'es')

function show(notificationPreferences: Record<string, unknown> = {}) {
  return render(
    <NotificationsSettingsSection
      profile={{ email: 'manager@example.com', notificationPreferences } as never}
      onRefetch={vi.fn()}
    />,
  )
}

beforeEach(() => {
  sendTest.mockReset()
  save.mockReset()
})
afterEach(cleanup)

describe('the test notification says what happened, in words', () => {
  it('names the channels and the reasons instead of the route’s codes', () => {
    const outcome = describeTestNotificationResult({
      sent: { inApp: true, email: false, sms: false },
      blockedReasons: ['sms_unavailable'],
    })
    expect(outcome.kind).toBe('partial')
    const sentence = testResultSentence(en, outcome)
    expect(sentence).toBe('Test sent to your notification bell. Not sent: there is no verified phone number.')
    expect(sentence).not.toMatch(/inApp|sms_unavailable/)
  })

  it('covers every reason the route can send — none falls through as a code', () => {
    // Read from the route itself, so a reason added there without words here fails this test.
    const route = require('node:fs').readFileSync('app/api/user/notifications/test/route.ts', 'utf8') as string
    const codes = [...new Set([...route.matchAll(/"([a-z]+(?:_[a-z]+)+)"/g)].map((match) => match[1]))].filter((code) =>
      /_(disabled|unavailable|failed|missing|configured)$/.test(code),
    )
    expect(codes.length).toBeGreaterThanOrEqual(12)
    for (const code of codes) {
      expect(en.reason(code), code).not.toBe(code)
      expect(es.reason(code), code).not.toBe(code)
    }
    expect(en.reason('some_new_code')).toBe('some_new_code') // an unknown one still says something
  })

  it('says each kind of outcome, and a repeated reason once', () => {
    const blocked = describeTestNotificationResult({ sent: {}, blockedReasons: ['global_disabled', 'global_disabled'] })
    expect(testResultSentence(en, blocked)).toBe('No test was sent: notifications are turned off.')
    const sent = describeTestNotificationResult({ sent: { inApp: true, email: true }, blockedReasons: [] })
    expect(testResultSentence(en, sent)).toBe('Test sent to your notification bell and your email.')
    expect(testResultSentence(en, describeTestNotificationResult({ sent: undefined, blockedReasons: undefined }))).toBe(en.testNone)
    expect(testResultSentence(es, sent)).toBe('Prueba enviada a tu campana de notificaciones y tu email.')
  })

  it('puts the sentence on screen, and never the transport error', async () => {
    sendTest.mockResolvedValueOnce({ ok: true, sent: { inApp: true, email: false, sms: false }, blockedReasons: ['email_disabled'] })
    show()
    fireEvent.click(screen.getByTestId('notifications-send-test'))
    expect((await screen.findByTestId('notifications-test-result')).textContent).toBe(
      'Test sent to your notification bell. Not sent: Email is off for this category.',
    )
    sendTest.mockResolvedValueOnce({ ok: false, error: 'SEND_TEST_FAILED' })
    fireEvent.click(screen.getByTestId('notifications-send-test'))
    await waitFor(() => expect(screen.getByTestId('notifications-test-result').textContent).toBe(en.testFailed))
    expect(document.body.textContent).not.toMatch(/SEND_TEST_FAILED/)
  })

  it('waits for a save: the test uses saved settings, not the switches on screen', () => {
    show()
    const button = screen.getByTestId('notifications-send-test') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(screen.queryByTestId('notifications-test-save-first')).toBeNull()
    fireEvent.click(screen.getByTestId('notifications-global-toggle'))
    expect(button.disabled).toBe(true)
    expect(screen.getByTestId('notifications-test-save-first').textContent).toBe(en.testSaveFirst)
    fireEvent.click(button)
    expect(sendTest).not.toHaveBeenCalled()
  })

  it('says it does not test push', () => {
    show()
    expect(screen.getByTestId('notifications-test-fold').textContent).toMatch(/Push has its own test/)
  })
})

describe('the "every category" shortcuts say how much they cover', () => {
  it('counts a mix instead of reading as off', () => {
    show()
    const state = screen.getByTestId('notifications-all-email-state').textContent ?? ''
    const match = state.match(/^On for (\d+) of (\d+) categories$/)
    expect(match, state).not.toBeNull()
    expect(Number(match![1])).toBeGreaterThan(0)
    expect(Number(match![1])).toBeLessThan(Number(match![2]))
    expect((screen.getByTestId('notifications-all-email') as HTMLInputElement).checked).toBe(false)
  })

  it('reads "every category" once the switch is flipped', () => {
    show()
    fireEvent.click(screen.getByTestId('notifications-all-email'))
    expect(screen.getByTestId('notifications-all-email-state').textContent).toBe('On for every category')
    fireEvent.click(screen.getByTestId('notifications-all-email'))
    expect(screen.getByTestId('notifications-all-email-state').textContent).toBe('Off for every category')
  })
})

describe('the rest of the screen', () => {
  it('says what "off" means for the switches below it', () => {
    show({ globalEnabled: false })
    expect(screen.getByTestId('notifications-paused').textContent).toBe(en.paused)
    cleanup()
    show()
    expect(screen.queryByTestId('notifications-paused')).toBeNull()
  })

  it('labels the two device switches, in the reader’s language', () => {
    show()
    const card = screen.getByTestId('notifications-webpush-card')
    expect(within(card).getByRole('switch', { name: 'Phones and tablets' })).toBeTruthy()
    expect(within(card).getByRole('switch', { name: 'Desktop browsers' })).toBeTruthy()
    expect(es.pushMobile).toBe('Teléfonos y tabletas')
  })

  it('groups the cards under four labels', () => {
    show()
    for (const id of ['what', 'where', 'fine', 'tools']) expect(screen.getByTestId(`notifications-group-${id}`)).toBeTruthy()
    expect(within(screen.getByTestId('notifications-group-fine')).getByTestId('notifications-categories')).toBeTruthy()
    expect(within(screen.getByTestId('notifications-group-tools')).getByTestId('notifications-test-fold')).toBeTruthy()
  })

  it('registers a draft with the unsaved-changes guard, and clears it on save', async () => {
    save.mockResolvedValue({ ok: true })
    show()
    expect(hasUnsavedSettings()).toBe(false)
    fireEvent.click(screen.getByTestId('notifications-global-toggle'))
    expect(hasUnsavedSettings()).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByTestId('notifications-save-button'))
    })
    await waitFor(() => expect(hasUnsavedSettings()).toBe(false))
  })

  it('forgets the draft when the tab is closed', () => {
    const view = show()
    fireEvent.click(screen.getByTestId('notifications-global-toggle'))
    expect(hasUnsavedSettings()).toBe(true)
    view.unmount()
    expect(hasUnsavedSettings()).toBe(false)
  })
})

describe('the push test button', () => {
  const m = pushTestMessages.en
  it('says why nothing was sent when push is off for this kind of device', () => {
    expect(describePushTest(m, { error: 'DEVICE_SWITCHED_OFF' }, 409).text).toBe(m.deviceOff)
    expect(describePushTest(m, { error: 'NO_DEVICES' }, 409).text).toBe(m.noDevices)
  })
  it('keeps the device’s own reason and its code on a refusal', () => {
    const out = describePushTest(m, { sent: 0, devices: [{ kind: 'iphone', ok: false, code: 'APNs 403', hint: 'Apple refused it.' }] }, 200)
    expect(out).toEqual({ tone: 'error', text: 'Apple refused it.', code: 'APNs 403' })
  })
  it('counts the devices it reached', () => {
    expect(describePushTest(m, { sent: 1, devices: [{ kind: 'browser', ok: true }] }, 200).text).toBe(m.sentOne)
    expect(describePushTest(m, { sent: 3, devices: [] }, 200).text).toBe('Sent to 3 devices. It should pop up within a few seconds.')
    expect(describePushTest(m, {}, 429).text).toBe(m.rateLimited)
    expect(describePushTest(m, {}, 401).text).toBe(m.signIn)
  })
})

describe('the new copy is complete in Spanish', () => {
  it.each([
    ['notifications screen', notificationsScreenMessages],
    ['unsaved guard', unsavedGuardMessages],
    ['push test', pushTestMessages],
    ['Chimmy alerts', chimmyAlertMessages],
  ])('%s', (_name, catalog) => {
    expect(missingMessages(catalog as never, 'es')).toEqual([])
  })
})
