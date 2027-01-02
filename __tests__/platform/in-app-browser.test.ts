/**
 * Which visitors are inside another app's built-in browser. The lines below are the shapes real visitors
 * sent, with version numbers changed. Getting this wrong hides Google from someone it works for, or offers
 * it to someone it cannot work for, so both lists matter equally.
 */
import { describe, expect, it } from 'vitest'

import { inAppBrowserPlatform, openInBrowserUrl } from '@/lib/platform/inAppBrowser'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const ANDROID_WV = 'Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)'

describe('inside another app', () => {
  it.each([
    ['YouTube on iPhone', `${IPHONE} Mobile/15E148 Safari`, 'ios'],
    ['YouTube on iPhone, without Safari', `${IPHONE} Mobile/15E148`, 'ios'],
    ['Reddit on iPhone', `${IPHONE} Version/27.2 Safari/605.1`, 'ios'],
    ['Reddit on iPhone, naming itself', `${IPHONE} Version/27.2 Mobile/15E148 Safari/605.1 Reddit-IAB`, 'ios'],
    ['Instagram on iPhone', `${IPHONE} Mobile/22H20 Instagram 400.0.0.0 (iPhone16,2; iOS 18_7)`, 'ios'],
    ['Facebook on iPhone', `${IPHONE} Mobile/22H20 [FBAN/FBIOS;FBAV/500.0.0.0;FBDV/iPhone16,2]`, 'ios'],
    ['Reddit on Android', `${ANDROID_WV} Reddit/Version 2026.50.0/Build 1/Android 16 IAB`, 'android'],
    ['Reddit on Android, without the wv mark', `${ANDROID} Chrome/140.0.0.0 Mobile Safari/537.36 Reddit/Version 2026.50.0`, 'android'],
    ['any Android app', ANDROID_WV, 'android'],
  ] as const)('%s', (_name, userAgent, platform) => {
    expect(inAppBrowserPlatform(userAgent)).toBe(platform)
  })
})

describe('a real browser, or our own app, is left alone', () => {
  it.each([
    ['Safari on iPhone', `${IPHONE} Version/27.3.1 Mobile/15E148 Safari/604.1`],
    ['Chrome on iPhone', `${IPHONE} CriOS/140.0.7339.101 Mobile/15E148 Safari/604.1`],
    ['the Google app on iPhone', `${IPHONE} GSA/390.0.811331708 Mobile/15E148 Safari/604.1`],
    ['Firefox on iPhone', `${IPHONE} FxiOS/143.0 Mobile/15E148 Safari/605.1.15`],
    ['our iPhone app', `${IPHONE} Mobile/15E148 AllFantasyiOS/1.1 AFIAP/1`],
    ['Chrome on Android', `${ANDROID} Chrome/140.0.0.0 Mobile Safari/537.36`],
    ['Samsung Internet', `${ANDROID} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`],
    ['Edge on Android', `${ANDROID} Chrome/140.0.0.0 Mobile Safari/537.36 EdgA/140.0.0.0`],
    ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15'],
    ['Chrome on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'],
    ['nothing at all', ''],
  ])('%s', (_name, userAgent) => {
    expect(inAppBrowserPlatform(userAgent)).toBeNull()
  })

  it('survives a request with no user agent', () => {
    expect(inAppBrowserPlatform(null)).toBeNull()
    expect(inAppBrowserPlatform(undefined)).toBeNull()
  })
})

describe('the address that leaves the app', () => {
  const page = 'https://allfantasy.ai/signup?from=alerts&utm_source=reddit'

  it('hands an iPhone to Safari with the whole address', () => {
    expect(openInBrowserUrl(page, 'ios')).toBe(`x-safari-${page}`)
  })

  it('hands Android to whichever browser it uses, with the page itself to fall back on', () => {
    const url = openInBrowserUrl(page, 'android')
    expect(url.startsWith('intent://allfantasy.ai/signup?from=alerts&utm_source=reddit#Intent;scheme=https;')).toBe(true)
    expect(url).toContain(`S.browser_fallback_url=${encodeURIComponent(page)};`)
    expect(url.endsWith(';end')).toBe(true)
  })
})
