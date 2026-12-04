'use client'

import { useEffect, useState } from 'react'

import { hasNativeAppleSignIn } from '@/lib/auth/apple-native-client'
import { hasNativeGoogleSignIn, signInWithGoogleNative } from '@/lib/auth/google-native-client'
import { isInIosAppClient } from '@/lib/platform/iosApp'

/**
 * "Continue with Google" inside the iOS app (lib/auth/google-native-client). Renders NOTHING
 * anywhere else — on the website the web Google button in the social grid does this job.
 *
 * ⚠ ONLY BESIDE APPLE. App Store guideline 4.8: an app that offers a third-party sign-in must also
 * offer Sign in with Apple. So this shows only when the build ALSO carries the native Apple
 * handler (and AppleNativeSignInButton is therefore on the page above it). A build without Apple
 * never gets a lone Google button.
 *
 * Styled to Google's sign-in branding: white button, the four-colour G, "Continue with Google".
 */
export default function GoogleNativeSignInButton({
  callbackUrl,
  onSignedIn,
  beforeSignIn,
}: {
  callbackUrl?: string
  /** Instead of navigating to `callbackUrl`. */
  onSignedIn?: () => void | Promise<void>
  /** Runs first; `false` stops the sign-in (e.g. a Partner Code on /signup that did not check out). */
  beforeSignIn?: () => Promise<boolean>
}) {
  const [available, setAvailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // After mount: the bridges exist only in the app, and server HTML must not differ from the client's.
  useEffect(() => setAvailable(isInIosAppClient() && hasNativeGoogleSignIn() && hasNativeAppleSignIn()), [])
  if (!available) return null

  async function go() {
    if (busy) return
    setBusy(true)
    setError(null)
    if (beforeSignIn && !(await beforeSignIn())) {
      setBusy(false)
      return
    }
    const result = await signInWithGoogleNative()
    if (result.ok) {
      if (onSignedIn) await onSignedIn()
      else window.location.href = callbackUrl || '/core'
      return
    }
    if (!result.cancelled) setError(result.error ?? "Sign in with Google didn't work. Please try again.")
    setBusy(false)
  }

  return (
    <div data-testid="google-native-signin" style={{ display: 'grid', gap: 8 }}>
      <button
        type="button"
        onClick={go}
        disabled={busy}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          width: '100%',
          minHeight: 50,
          borderRadius: 12,
          border: '1px solid #dadce0',
          background: '#fff',
          color: '#1f1f1f',
          fontSize: 17,
          fontWeight: 600,
          fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
          opacity: busy ? 0.6 : 1,
        }}
      >
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </svg>
        {busy ? 'Signing in…' : 'Continue with Google'}
      </button>
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: '#f87171', textAlign: 'center' }}>{error}</p>
      ) : null}
    </div>
  )
}
