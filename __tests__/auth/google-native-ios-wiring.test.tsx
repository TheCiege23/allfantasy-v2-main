// @vitest-environment jsdom
/**
 * Native Sign in with Google in the iOS app: the page button and the app wiring.
 *
 * App Store guideline 4.8 is the rule that matters here: an app offering a third-party sign-in must
 * also offer Sign in with Apple. So the Google button may appear ONLY when the Apple button can, and
 * the app registers its Google handler only inside the Apple block. Google itself refuses OAuth in
 * the embedded WebView, so the app must use the system sheet (ASWebAuthenticationSession).
 */
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

const inApp = vi.hoisted(() => ({ value: true }))
vi.mock('@/lib/platform/iosApp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/iosApp')>()),
  isInIosAppClient: () => inApp.value,
}))
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))

import GoogleNativeSignInButton from '@/components/auth/GoogleNativeSignInButton'

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
type Handlers = Record<string, { postMessage: () => void }>

function installHandlers(names: string[]) {
  const messageHandlers: Handlers = {}
  for (const n of names) messageHandlers[n] = { postMessage: vi.fn() }
  ;(window as unknown as { webkit?: { messageHandlers: Handlers } }).webkit = { messageHandlers }
}

async function mount() {
  await act(async () => {
    render(<GoogleNativeSignInButton callbackUrl="/core" />)
  })
}

beforeEach(() => {
  inApp.value = true
})
afterEach(() => {
  cleanup()
  delete (window as unknown as { webkit?: unknown }).webkit
})

describe('GoogleNativeSignInButton', () => {
  it('shows in an app build that has BOTH the Google and the Apple handler', async () => {
    installHandlers(['google-signin', 'apple-signin'])
    await mount()
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeTruthy()
  })

  it('never shows without the Apple handler (guideline 4.8)', async () => {
    installHandlers(['google-signin'])
    await mount()
    expect(screen.queryByTestId('google-native-signin')).toBeNull()
  })

  it('never shows in a build without the Google handler', async () => {
    installHandlers(['apple-signin'])
    await mount()
    expect(screen.queryByTestId('google-native-signin')).toBeNull()
  })

  it('never shows outside the iOS app, even if a page fakes the handlers', async () => {
    inApp.value = false
    installHandlers(['google-signin', 'apple-signin'])
    await mount()
    expect(screen.queryByTestId('google-native-signin')).toBeNull()
  })
})

describe('the iOS app wiring', () => {
  it('registers the Google handler only inside the Sign in with Apple block', () => {
    const swift = read('ios-app/ios/App/App/AppBridgeViewController.swift')
    const appleBlock = swift.indexOf('if AppleSignInHandler.isEnabledInThisBuild {')
    const google = swift.indexOf('GoogleSignInHandler.clientIdInThisBuild')
    const passkeys = swift.indexOf('// Face ID passkeys')
    expect(appleBlock).toBeGreaterThan(-1)
    expect(google).toBeGreaterThan(appleBlock)
    expect(google).toBeLessThan(passkeys)
  })

  it('signs in through the system sheet with PKCE, state and the page nonce — never the WebView', () => {
    const swift = read('ios-app/ios/App/App/GoogleSignInHandler.swift')
    expect(swift).toContain('ASWebAuthenticationSession(url:')
    expect(swift).toContain('URLQueryItem(name: "code_challenge_method", value: "S256")')
    expect(swift).toContain('URLQueryItem(name: "nonce", value: nonce)')
    expect(swift).toContain('guard item("state") == expectedState')
    expect(swift).toContain('forInfoDictionaryKey: "AFGoogleIOSClientID"')
    expect(swift).toContain('static let messageName = "google-signin"')
    expect(swift).toContain("allfantasy:google-signin")
    expect(read('ios-app/ios/App/App.xcodeproj/project.pbxproj')).toContain('GoogleSignInHandler.swift in Sources')
  })

  it('the TestFlight workflow writes the client id only beside Apple, and checks the signed build', () => {
    const wf = read('.github/workflows/ios-testflight.yml')
    expect(wf).toMatch(/google_sign_in:\s*\n\s*description:/)
    expect(wf).toMatch(/if \[ "\$SIWA" != "true" \]; then\s*\n\s*echo "::error::google_sign_in needs sign_in_with_apple/)
    expect(wf).toContain('GOOGLE_IOS_CLIENT_ID: ${{ vars.GOOGLE_IOS_CLIENT_ID || secrets.GOOGLE_IOS_CLIENT_ID }}')
    expect(wf).toContain('Add :AFGoogleIOSClientID string $GOOGLE_IOS_CLIENT_ID')
    expect(wf).toMatch(/Print :AFGoogleIOSClientID/)
  })
})
