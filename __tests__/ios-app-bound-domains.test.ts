import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Work order 2026-12-12 §3.1. With `limitsNavigationsToAppBoundDomains` on, WKWebView refuses scripts,
 * cookies and the Capacitor bridge on any host missing from Info.plist's WKAppBoundDomains. Leaving out
 * the host the app loads (`server.url`) would open the app to a page with no bridge: no push, no
 * sign-in, no purchases. Apple caps the list at 10.
 */
const config = JSON.parse(readFileSync(join(process.cwd(), 'ios-app/capacitor.config.json'), 'utf8'))
const plist = readFileSync(join(process.cwd(), 'ios-app/ios/App/App/Info.plist'), 'utf8')

function appBoundDomains(): string[] {
  const block = plist.match(/<key>WKAppBoundDomains<\/key>\s*<array>([\s\S]*?)<\/array>/)
  if (!block) return []
  return [...block[1].matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1].trim())
}

describe('iOS app-bound domains', () => {
  it('limits navigation to app-bound domains', () => {
    expect(config.ios.limitsNavigationsToAppBoundDomains).toBe(true)
  })

  it('lists the host the app loads and every allowed navigation host, at most 10', () => {
    const domains = appBoundDomains()
    expect(domains).toContain(new URL(config.server.url).hostname)
    for (const host of config.server.allowNavigation as string[]) expect(domains).toContain(host)
    expect(domains.length).toBeLessThanOrEqual(10)
  })
})
