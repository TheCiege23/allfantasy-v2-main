/**
 * Who counts as a person in the admin funnels. The robot user agents are ones production stored as visits
 * and sign-up starts in December 2026; the people are ones it stored beside them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isInternalAccount, loadInternalUserIds, NOT_A_BOT_SQL } from '@/lib/analytics/realPeople'
import { BOT_USER_AGENT_PATTERN, classifyDevice } from '@/lib/observability/requestContext'

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'

describe('robots', () => {
  it.each([
    ['Mozilla/5.0 AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36 Google-Ads-Conversions'],
    [`${CHROME} (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))`],
    [`${CHROME} (compatible; meta-externalads/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))`],
    ['AdsBot-Google (+http://www.google.com/adsbot.html)'],
    ['Google'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36 PlayStore-Google'],
    ['Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Claude/1.9 Chrome/146.0 Safari/537.36 MSIX'],
  ])('%s', (ua) => {
    expect(classifyDevice(ua)).toBe('bot')
  })

  it.each([
    [CHROME, 'desktop'],
    // The YouTube app's own browser on an iPhone: most of the ad visits.
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari', 'mobile'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 AllFantasyiOS/1.4 AFIAP/2', 'mobile'],
    // The Google app is a person searching; "Google" on its own is not.
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/399.2 Mobile/15E148 Safari/604.1', 'mobile'],
    // A real Moto G inside another app names its build.
    ['Mozilla/5.0 (Linux; Android 12; moto g power (2022) Build/S3RQS32.20-42; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0 Mobile Safari/537.36', 'mobile'],
  ])('a person: %s', (ua, device) => {
    expect(classifyDevice(ua)).toBe(device)
  })

  it('the same rule runs in Postgres, where \\b would mean backspace', () => {
    expect(NOT_A_BOT_SQL.values).toEqual([BOT_USER_AGENT_PATTERN])
    expect(BOT_USER_AGENT_PATTERN).not.toMatch(/\\[bBwW]/)
  })
})

describe('our own and test accounts', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['an admin', { email: 'boss@gmail.com', username: 'x' }],
    ['an admin, with a +tag', { email: 'Boss+qa2@gmail.com', username: 'x' }],
    ['an admin by username', { email: 'someone@gmail.com', username: 'The_Boss' }],
    ['the App Store reviewer', { email: 'support+appreview@allfantasy.ai', username: 'reviewer' }],
    ['a reserved address', { email: 'survivor-reserve-4@allfantasy-reserved.invalid', username: 'reserve4' }],
    ['a local test run', { email: 'E2E-NFL-1@e2e.local', username: 'E2E-NFL-1' }],
    ['a test run with no email', { email: null, username: 'afqa_lottery180_c13a' }],
  ])('%s', (_name, account) => {
    vi.stubEnv('ADMIN_EMAILS', 'boss@gmail.com')
    vi.stubEnv('ALL_ACCESS_USERNAMES', 'the_boss')
    expect(isInternalAccount(account)).toBe(true)
  })

  it.each([
    ['a customer', { email: 'pat@gmail.com', username: 'pat' }],
    ['someone who signed up by phone', { email: null, username: 'pat' }],
    // Their address is replaced when they close the account, but they did sign up.
    ['someone who closed their account', { email: 'deleted+4f1c@deleted.invalid', username: 'deleted_4f1c' }],
    ['someone hiding their address with Apple', { email: 'k2j9@privaterelay.appleid.com', username: 'k2j9' }],
    ['a name that only looks like a test', { email: 'afqari@gmail.com', username: 'afqari' }],
  ])('keeps %s', (_name, account) => {
    expect(isInternalAccount(account)).toBe(false)
  })

  it('leaves out the emails and usernames named in ANALYTICS_EXCLUDED_ACCOUNTS', async () => {
    vi.stubEnv('ANALYTICS_EXCLUDED_ACCOUNTS', 'Family@hotmail.com, second_account')
    const users = [
      { id: '1', email: 'family@hotmail.com', username: 'a' },
      { id: '2', email: 'b@gmail.com', username: 'Second_Account' },
      { id: '3', email: 'c@gmail.com', username: 'c' },
    ]
    expect(await loadInternalUserIds({ appUser: { findMany: async () => users } })).toEqual(['1', '2'])
  })
})
