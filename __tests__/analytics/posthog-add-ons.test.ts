// @vitest-environment jsdom
/**
 * lib/analytics/posthogAddOns against the REAL posthog-js (no mock, the same build the app ships): the
 * add-ons stay off at start, and turnOnAddOns brings each one up as PostHog would have at load. It leans
 * on posthog-js details (each add-on's `onRemoteConfig`, the config.js global), so an upgrade that
 * changes them fails here.
 *
 * The project settings are handed to PostHog the way its own preloaded-config path takes them
 * (window._POSTHOG_REMOTE_CONFIG), so nothing is fetched. An add-on "loads" when PostHog adds its script
 * tag; jsdom never runs it. api_host points at a closed local port.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import posthog from 'posthog-js'
import { ADD_ONS_OFF_AT_START, turnOnAddOns } from '@/lib/analytics/posthogAddOns'

const TOKEN = 'phc_addons_test'

/** The live project's switches (2026-12-12): recording, chat and dead clicks on; surveys on here too. */
const PROJECT_SETTINGS = {
  hasFeatureFlags: false,
  autocapture_opt_out: true,
  captureDeadClicks: true,
  surveys: true,
  // Chat loads only with a widget token in its settings, as the live project's have.
  conversations: { enabled: true, widgetEnabled: false, domains: [], token: 'widget-token-for-tests' },
  sessionRecording: { endpoint: '/s/', masking: { maskAllInputs: true } },
}

const loaded = () =>
  [...document.querySelectorAll('script[src]')].map((s) => (s as HTMLScriptElement).src).filter((src) => src.includes('/static/'))
const has = (name: string) => loaded().some((src) => src.includes(name))
const settle = () => new Promise((r) => setTimeout(r, 100))

describe('PostHog add-ons wait, then start as the project settings say', () => {
  beforeAll(async () => {
    ;(window as unknown as { _POSTHOG_REMOTE_CONFIG: unknown })._POSTHOG_REMOTE_CONFIG = {
      [TOKEN]: { config: PROJECT_SETTINGS, siteApps: [] },
    }
    posthog.init(TOKEN, {
      api_host: 'http://127.0.0.1:1',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      ...ADD_ONS_OFF_AT_START,
    })
    await settle()
  })
  afterAll(() => {
    posthog.reset()
  })

  it('the project settings arrived, and no add-on loaded at start', () => {
    // Control for everything below: PostHog really received the settings, so "nothing loaded" means
    // the switches held them back, not that PostHog had no reason to load them. It stored the
    // recording setting from them, which is what lets recording start later.
    expect(JSON.stringify(posthog.get_property('$session_recording_remote_config') ?? null)).toContain('/s/')
    expect(loaded().filter((s) => /recorder|surveys|conversations|dead-clicks/.test(s))).toEqual([])
  })

  it('turnOnAddOns loads recording, surveys, chat and dead clicks', async () => {
    turnOnAddOns(posthog)
    await settle()
    expect(has('recorder')).toBe(true)
    expect(has('surveys')).toBe(true)
    expect(has('conversations')).toBe(true)
    expect(has('dead-clicks')).toBe(true)
    // Dead clicks follow the project setting again, not a local override.
    expect('capture_dead_clicks' in (posthog.config as unknown as Record<string, unknown>)).toBe(false)
  })
})
