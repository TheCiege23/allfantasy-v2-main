'use client'

import Link from 'next/link'
import { readableApiError } from '@/lib/http/readableApiError'
import { signupSeatReturnPath } from '@/lib/league-join/joinLanding'
import { useRouter, useSearchParams } from 'next/navigation'
import { SignupStartBeacon } from '@/components/auth/SignupStartBeacon'
import { OpenInBrowser } from '@/components/auth/OpenInBrowser'
import { signIn } from 'next-auth/react'
import { Suspense, useEffect, useState } from 'react'
import { isInIosAppClient } from '@/lib/platform/iosApp'
import type { InAppPlatform } from '@/lib/platform/inAppBrowser'
import { useProWeekOffer } from '@/lib/referral/useProWeekOffer'
// af-core.css carries the .af-core token layer (--surface, --surface2, --line2,
// --accent …) for all three modes. AfCoreShell imports it for screens inside the
// shell; these pages render standalone at /login and /signup, so without it every
// token below is undefined. Measured on live /login before this fix: --surface,
// --surface2 and --line2 all computed to "", the card painted transparent with a
// 0px border, and the primary Sign in button had background rgba(0,0,0,0) — an
// invisible CTA. --accent also fell through to the unrelated #2563eb in
// globals.css instead of the design's teal. Must precede af-auth.css.
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-auth.css'
import { trackOnce } from '@/lib/analytics/dataLayer'
import { isSocialProviderEnabled, type SocialProvider } from '@/lib/auth/SocialProviderResolver'
import { resolveAuthRedirectError, resolveLoginErrorMessage } from '@/lib/auth/AuthErrorMessageResolver'
import { safeRedirectPath } from '@/lib/auth/auth-intent-resolver'
import { signupDestination } from '@/lib/auth/postSignupRedirectPolicy'
import AndroidBracketAppOption from '@/components/brackets/AndroidBracketAppOption'
import IosBracketAppOption from '@/components/brackets/IosBracketAppOption'
import AppleNativeSignInButton from '@/components/auth/AppleNativeSignInButton'
import GoogleNativeSignInButton from '@/components/auth/GoogleNativeSignInButton'
import PasskeySignInButton from '@/components/auth/PasskeySignInButton'
import PasskeyOffer, { shouldOfferPasskey } from '@/components/auth/PasskeyOffer'
import { LandingStoreBadges } from '@/components/core-app/screens/LandingStoreBadges'
import { BrandShield } from '@/components/brand/BrandShield'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { enEsLanguage } from '@/lib/i18n/bilingual'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

/**
 * Auth — the "landing, auth & import" handoff, wired to the real endpoints.
 *
 * Sign in goes through next-auth `signIn('credentials')`; sign up POSTs to
 * /api/auth/register and then signs the new account in — the same paths
 * app/login/LoginContent.tsx and app/signup/SignupContent.tsx already use, so
 * this is a new presentation of the existing flow rather than a second flow.
 *
 * ⚠ PROVIDER SET IS THE LIVE ONE, not the handoff's. Production shows Google,
 * Apple, Spotify and Discord; the handoff draws Facebook instead of Spotify.
 * Facebook is in MANUALLY_SUSPENDED_PROVIDERS (Meta platform review) so drawing
 * it would add a button that cannot work, and Spotify is a real, live option the
 * handoff simply did not know about. Availability still comes from
 * isSocialProviderEnabled rather than from this list.
 *
 * ⚠ ONE BOX CARRIES 18+, THE DISCLAIMER AND THE TERMS (2026-12-03; it was two). /api/auth/register
 * rejects the request outright without `ageConfirmed`. The box says "I am 18 or older", that this
 * is fantasy sports only and not available in WA, and names the Terms, Privacy Policy and State
 * Notice in as many words, so the user is agreeing to something stated, not something implied.
 */

type AuthMode = 'signin' | 'signup'

/** Shared with the landing and pricing navs, so all the public surfaces match. */
function Shield() {
  return <BrandShield />
}

/**
 * The three-segment progress bar from handoff 4b.
 *
 * The handoff defines /signup as step 1 of an "auth → connect → choose-leagues" journey
 * (4b → 4c → 4d): /import is the connect screen and league selection follows it. Since 2026-12-29 a
 * sign-up with nowhere else to be goes there next (`signupDestination`). /import draws its own bar.
 *
 * So this is deliberately a static indicator of where the reader is, not a
 * driven stepper. Whoever wires the journey should lift `current` to a prop and
 * render the same component on 4c and 4d — handoff build rule 1 requires the
 * indicator to persist across all three and reflect the true step.
 */
const authOptionsMessages = defineMessages({
  en: {
    step: (current: number, total: number): string => `Step ${current} of ${total}`,
    continueWith: (name: string): string => `Continue with ${name}`,
    opening: 'Opening…',
    moreSignIn: 'More ways to sign in',
    moreSignUp: 'More ways to sign up',
    orEmail: 'Or use your email',
    consent: 'Season-long fantasy for adults 18+ — no gambling or daily fantasy. Not available in WA.',
    stateNotice: 'State notice',
    terms: 'Terms',
    privacy: 'Privacy',
  },
  es: {
    step: (current: number, total: number): string => `Paso ${current} de ${total}`,
    continueWith: (name: string): string => `Continuar con ${name}`,
    opening: 'Abriendo…',
    moreSignIn: 'Más formas de iniciar sesión',
    moreSignUp: 'Más formas de registrarte',
    orEmail: 'O usa tu correo',
    consent: 'Fantasy de temporada para mayores de 18 años. Sin apuestas ni fantasy diario. No disponible en Washington.',
    stateNotice: 'Aviso estatal',
    terms: 'Términos',
    privacy: 'Privacidad',
  },
})

function StepBar({ current, total }: { current: number; total: number }) {
  const copy = messagesFor(authOptionsMessages, useAuthLanguage())
  return (
    <div
      className="af-au-steps"
      role="group"
      aria-label={copy.step(current, total)}
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className="af-au-step"
          data-done={i < current ? 'true' : undefined}
          aria-hidden
        />
      ))}
    </div>
  )
}

/**
 * Password field with a reveal control, per the handoff.
 *
 * ⚠ THE TOGGLE IS A <button type="button">. Inside a <form> a bare <button>
 * defaults to type="submit", so revealing the password would submit the form —
 * on sign-up that means an attempted registration on a half-filled form.
 */
/** The sign-up fields an error can belong to. */
type SignupField = 'email' | 'phone' | 'password' | 'agree' | 'code'

/** A field's own error, under it; `id` is what the field's aria-describedby points at. */
function FieldError({ id, message }: { id: string; message: string | null }) {
  if (!message) return null
  return (
    <span id={id} className="af-au-hint af-au-hint--error" role="alert" data-testid={id}>
      {message}
    </span>
  )
}

const passwordFieldMessages = defineMessages({
  en: {
    show: "Show",
    showPassword: "Show password",
    hidePassword: "Hide password",
    hide: "Hide",
    password: 'password',
  },
  es: {
    show: "Mostrar",
    showPassword: "Mostrar contraseña",
    hidePassword: "Ocultar contraseña",
    hide: "Ocultar",
    password: 'contraseña',
  },
})

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  minLength,
  id,
  invalid,
  describedBy,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete: string
  placeholder: string
  minLength?: number
  /** Set when a visible <label htmlFor> names the field; then it carries the name, not aria-label. */
  id?: string
  invalid?: boolean
  describedBy?: string
}) {
  const copy = messagesFor(passwordFieldMessages, useAuthLanguage())
  const [shown, setShown] = useState(false)
  return (
    <div className="af-au-pw">
      <input
        id={id}
        name="password"
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        minLength={minLength}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={id ? undefined : label}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
      />
      <button
        type="button"
        className="af-au-pw-toggle"
        onClick={() => setShown((s) => !s)}
        // The control's own name has to change with its state, or a screen
        // reader announces "show password" on a field already showing it.
        aria-label={shown ? copy.hidePassword : copy.showPassword}
        aria-pressed={shown}
      >
        {shown ? copy.hide : copy.show}
      </button>
    </div>
  )
}

const PROVIDERS: { id: SocialProvider; label: string }[] = [
  { id: 'google', label: 'Google' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'apple', label: 'Apple' },
  { id: 'spotify', label: 'Spotify' },
  { id: 'discord', label: 'Discord' },
]

/** Which way someone chose to sign up — counted so the Google-first layout can be judged. */
function trackSignupMethod(method: SocialProvider | 'email' | 'phone' | 'open_browser'): void {
  if (typeof window === 'undefined') return
  void fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'signup_method_chosen', toolKey: 'signup', path: window.location?.pathname ?? null, meta: { method } }),
  }).catch(() => {})
}

/*
 * ⚠ ON SIGN-UP THE SOCIAL BUTTONS LEAD, BELOW THE FORM THEY DID NOT (2026-10-11).
 * Measured in production over 60 days: sign-ups through Google confirmed their email 32 of 32;
 * email-and-password sign-ups 33 of 71, and the 30 still stuck on 09-26 never came back. The
 * buttons sat under the whole form — name, email, password, Sleeper, two checkboxes, Create —
 * behind "Or continue with". `lead` puts them first. Sign-in keeps them below its two fields.
 *
 * ⚠ AND THE 18+ / NOT-IN-WA NOTICE GOES WITH THEM. It lived only in the form's checkbox, so a
 * person who now presses Google first would never pass it. The line under the buttons states the
 * same facts with the same links; it records nothing — the buttons' consent handling is
 * unchanged by this (see signupConsentCookie.ts for the separate, pre-existing gap there).
 */
/*
 * ⚠ AND LEADING, ONLY GOOGLE AND APPLE ARE FULL-WIDTH (2026-12-03, docs/simplify/PLAN.md Phase 1).
 * The owner approved a sign-up page that is two buttons and a link: "Continue with Google",
 * "Continue with Apple", "Use email instead". Every other working provider is still one tap away
 * under "More ways to sign up" — folded, not removed, so nobody who signs in with Discord is
 * stranded.
 *
 * ⚠ SIGN-IN NOW LEADS THE SAME WAY (2026-12-03). It kept the old grid — Windows Hello, then the
 * fields, then "Or continue with" over five tiles, two of them dimmed "SOON" — and the owner, looking
 * at it on a PC, asked for the same cleaner page. "Continue with Google / Apple", the rest under "More
 * ways to sign in", then "Or use your email" over the fields. No "soon" tile on either page.
 */
const LEAD_PROVIDERS: readonly SocialProvider[] = ['google', 'apple']

/*
 * 🛑 PUBLIC FLAGS ONLY, BECAUSE THIS FORM IS SERVER-RENDERED (2026-12-11). The server can see the
 * providers' secret credentials and the browser cannot, so the full check drew a button on the
 * server that the browser then removed — a hydration mismatch. The browser's answer is the one
 * visitors always saw (the form used to render in the browser only), so it is the one both use.
 */
function providerShown(id: SocialProvider): boolean {
  return isSocialProviderEnabled(id, { publicOnly: true })
}

function OAuthGrid({
  callbackUrl,
  lead = false,
  beforeSignIn,
  insideApp = false,
}: {
  callbackUrl: string
  /** Which page it leads: sign-up counts the choice and carries the 18+ note; sign-in ends in "Or use your email". */
  lead?: boolean | 'signin'
  /** Runs before the provider opens; `false` stays on the page (a Partner Code that did not check out). */
  beforeSignIn?: () => Promise<boolean>
  /** Inside another app Google always refuses, so it is not offered and nothing leads: the email form does. */
  insideApp?: boolean
}) {
  const [pending, setPending] = useState<SocialProvider | null>(null)
  const copy = messagesFor(authOptionsMessages, useAuthLanguage())

  function providerButton(p: { id: SocialProvider; label: string }, fullLabel: boolean) {
    const enabled = providerShown(p.id)
    const busy = pending === p.id
    const continueLabel = copy.continueWith(p.label)
    return (
      <button
        key={p.id}
        type="button"
        data-provider={p.id}
        className={fullLabel ? 'af-au-oauth-btn af-au-oauth-btn--wide' : 'af-au-oauth-btn'}
        disabled={!enabled || pending !== null}
        aria-disabled={!enabled}
        title={enabled ? continueLabel : p.label}
        onClick={async () => {
          if (!enabled) return
          if (lead === true) trackSignupMethod(p.id)
          setPending(p.id)
          try {
            if (beforeSignIn && !(await beforeSignIn())) return
            await signIn(p.id, { callbackUrl })
          } finally {
            setPending(null)
          }
        }}
      >
        <span className="af-au-oauth-label">{busy ? copy.opening : fullLabel ? continueLabel : p.label}</span>
        {/* Naming the state matters: a dimmed button with no label reads as
            loading rather than as an unavailable provider. */}
        {!enabled ? <span className="af-au-soon af-num">soon</span> : null}
      </button>
    )
  }

  /* Leading the page, a "soon" tile is clutter between the visitor and the form. */
  const working = PROVIDERS.filter((p) => providerShown(p.id) && !(insideApp && p.id === 'google'))
  const signin = lead === 'signin'
  // Nothing working on sign-in: no buttons, and no "Or use your email" over nothing.
  if (signin && working.length === 0) return null
  // Inside an app the form above already carries the 18+ line, so an empty list needs nothing here.
  if (insideApp && working.length === 0) return null
  const first = insideApp ? [] : working.filter((p) => LEAD_PROVIDERS.includes(p.id))
  const more = working.filter((p) => !first.includes(p))
  return (
    /*
     * Hidden inside the iOS app (globals.css, html[data-ios-app]): App Store guideline 4.8
     * requires Sign in with Apple beside any third-party sign-in, and Google refuses OAuth in
     * an embedded WebView anyway. /login and /signup render THIS block, not NocturneOAuthGrid —
     * marking only the older components let every social button through to App Review.
     */
    <div className="af-au-oauth af-au-oauth--lead" data-hide-in-ios-app data-testid={signin ? 'signin-oauth-lead' : 'signup-oauth-lead'}>
      {insideApp ? null : <div className="af-au-oauth-stack">{first.map((p) => providerButton(p, true))}</div>}
      {more.length > 0 ? (
        <details className="af-au-more" data-testid={signin ? 'signin-oauth-more' : 'signup-oauth-more'}>
          <summary>{signin ? copy.moreSignIn : copy.moreSignUp}</summary>
          <div className="af-au-oauth-grid">{more.map((p) => providerButton(p, false))}</div>
        </details>
      ) : null}
      {signin ? (
        <div className="af-au-divider">
          <span className="af-label">{copy.orEmail}</span>
        </div>
      ) : (
        <p className="af-au-oauth-note">
          {copy.consent}{' '}
          <Link href="/disclaimer?from=signup">{copy.stateNotice}</Link> · <Link href="/terms">{copy.terms}</Link> ·{' '}
          <Link href="/privacy">{copy.privacy}</Link>
        </p>
      )}
    </div>
  )
}

/*
 * Sign in with a text code — no password. Step one asks /api/auth/phone/login/start to
 * text a code (it only does so for a number on a verified account, and answers the same
 * either way); step two hands the code to the `phone-code` next-auth provider.
 */
const phoneSignInMessages = defineMessages({
  en: {
    phoneLabel: 'Phone number',
    phoneHint: 'We’ll text you a 6-digit code. Use the number saved on your account.',
    phoneRequired: 'Enter your phone number.',
    areaCodeRequired: 'Enter your phone number, including the area code.',
    invalidPhone: 'Enter a valid phone number, including the area code.',
    waitToResend: 'Please wait a couple of minutes before asking for another code.',
    serviceUnavailable: 'Text codes aren’t available right now. Sign in with your password instead.',
    sendFailure: 'We could not send a code. Please try again.',
    sending: 'Sending…',
    send: 'Text me a code',
    sent: (phone: string) => `If ${phone} is on an AllFantasy account, we’ve texted it a code. It may take a minute.`,
    codeLabel: 'Code',
    codeRequired: 'Enter the 6-digit code from the text.',
    incorrectCode: 'That code didn’t work. Check it, or send a new one.',
    signingIn: 'Signing in…',
    signIn: 'Sign in',
    resend: 'Send a new code',
    anotherNumber: 'Use a different number',
    usePassword: 'Sign in with a password instead',
  },
  es: {
    phoneLabel: 'Número de teléfono',
    phoneHint: 'Usa el número asociado a tu cuenta. Te enviaremos un código de 6 dígitos.',
    phoneRequired: 'Ingresa tu número de teléfono.',
    areaCodeRequired: 'Ingresa tu número de teléfono. Incluye el código de área.',
    invalidPhone: 'Ingresa un número válido con código de área.',
    waitToResend: 'Espera unos minutos antes de pedir otro código.',
    serviceUnavailable: 'Por ahora no podemos enviar códigos. Usa tu contraseña.',
    sendFailure: 'No pudimos enviar el código. Inténtalo de nuevo.',
    sending: 'Enviando…',
    send: 'Enviar código por SMS',
    sent: (phone: string) => `Si el número ${phone} está asociado a una cuenta de AllFantasy, te enviamos un código. Puede tardar un minuto.`,
    codeLabel: 'Código',
    codeRequired: 'Ingresa el código de 6 dígitos que recibiste por SMS.',
    incorrectCode: 'Ese código no funcionó. Revísalo o pide uno nuevo.',
    signingIn: 'Iniciando sesión…',
    signIn: 'Iniciar sesión',
    resend: 'Enviar otro código',
    anotherNumber: 'Usar otro número',
    usePassword: 'Usar contraseña',
  },
})

function PhoneCodeSignIn({ callbackUrl, onUsePassword, onSignedIn }: { callbackUrl: string; onUsePassword: () => void; onSignedIn: () => Promise<void> }) {
  const language = useAuthLanguage()
  const m = messagesFor(phoneSignInMessages, language)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault()
    setError(null)
    if (phone.replace(/\D/g, '').length < 10) {
      setError(m.areaCodeRequired)
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/auth/phone/login/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone.trim() }),
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok) {
        const message = new Map([
          ['MISSING_PHONE', m.phoneRequired],
          ['INVALID_PHONE', m.invalidPhone],
          ['RATE_LIMITED', m.waitToResend],
        ]).get(String(data.error))
        setError(message ?? (res.status === 503 ? m.serviceUnavailable : m.sendFailure))
        return
      }
      setSentTo(phone.trim())
      setCode('')
    } catch {
      setError(m.sendFailure)
    } finally {
      setLoading(false)
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!/^\d{4,10}$/.test(code.replace(/\s/g, ''))) {
      setError(m.codeRequired)
      return
    }
    setLoading(true)
    try {
      const result = await signIn('phone-code', {
        phone: sentTo ?? phone.trim(),
        code: code.replace(/\s/g, ''),
        redirect: false,
        callbackUrl,
      })
      if (result?.error) {
        setError(
          result.error === 'CredentialsSignin'
            ? m.incorrectCode
            : resolveLoginErrorMessage(result.error, language),
        )
      } else {
        await onSignedIn()
      }
    } catch {
      setError(resolveLoginErrorMessage(null, language))
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      {sentTo === null ? (
        <form className="af-au-form" onSubmit={sendCode} data-testid="signin-phone-form">
          <div className="af-au-field">
            <label htmlFor="signin-phone" className="af-label">{m.phoneLabel}</label>
            <input
              id="signin-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="(555) 123-4567"
              aria-describedby="signin-phone-hint"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <span id="signin-phone-hint" className="af-au-hint">
              {m.phoneHint}
            </span>
          </div>
          {error ? (
            <p className="af-au-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="af-btn af-au-submit" disabled={loading}>
            {loading ? m.sending : m.send}
          </button>
        </form>
      ) : (
        <form className="af-au-form" onSubmit={verify} data-testid="signin-code-form">
          <p className="af-au-hint" role="status">
            {m.sent(sentTo)}
          </p>
          <label className="af-au-field">
            <span className="af-label">{m.codeLabel}</span>
            <input
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              maxLength={10}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          {error ? (
            <p className="af-au-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="af-btn af-au-submit" disabled={loading}>
            {loading ? m.signingIn : m.signIn}
          </button>
          <p className="af-au-alt">
            <button type="button" className="af-au-linkbtn" onClick={() => void sendCode()} disabled={loading}>
              {m.resend}
            </button>
            {' · '}
            <button
              type="button"
              className="af-au-linkbtn"
              onClick={() => {
                setSentTo(null)
                setError(null)
              }}
            >
              {m.anotherNumber}
            </button>
          </p>
        </form>
      )}
      <p className="af-au-alt">
        <button type="button" className="af-au-linkbtn" onClick={onUsePassword} data-testid="signin-use-password">
          {m.usePassword}
        </button>
      </p>
    </>
  )
}

function RedirectError() {
  const params = useSearchParams()
  const message = resolveAuthRedirectError(params?.get('error'))
  if (!message) return null
  return (
    <p className="af-au-error af-au-redirect-error" role="alert" data-testid="auth-redirect-error">
      {message}
    </p>
  )
}

function SignIn({ callbackUrl }: { callbackUrl: string }) {
  const language = useAuthLanguage()
  const copy = messagesFor(passwordSignInMessages, language)
  useReferralClickFromUrl()
  const router = useRouter()
  const [method, setMethod] = useState<'password' | 'code'>('password')
  const [offerPasskey, setOfferPasskey] = useState(false)

  // After a password or text-code sign-in: offer Face ID / a fingerprint for next time, once, on a
  // device that can do it (components/auth/PasskeyOffer). Otherwise straight on.
  async function afterSignIn() {
    if (await shouldOfferPasskey()) setOfferPasskey(true)
    else router.replace(callbackUrl)
  }

  if (offerPasskey) {
    return (
      <div className="af-au-card">
        <PasskeyOffer language={language} onDone={() => router.replace(callbackUrl)} />
      </div>
    )
  }

  return (
    <div className="af-au-card">
      <header className="af-au-head">
        <div>
          <h1 className="af-au-title">{copy.title}</h1>
          <p className="af-au-sub">{copy.subtitle}</p>
        </div>
      </header>

      <RedirectError />

      {/* iOS app only: the social grid is hidden there, so this is the one-tap way in. */}
      {/* iOS app only, and only beside Apple (guideline 4.8): accounts made with Google on the website. */}
      <GoogleNativeSignInButton callbackUrl={callbackUrl} />
      <AppleNativeSignInButton callbackUrl={callbackUrl} />

      {/* The website: Google and Apple first, as on sign-up, then "Or use your email". */}
      <OAuthGrid callbackUrl={callbackUrl} lead="signin" />

      {method === 'code' ? (
        <PhoneCodeSignIn callbackUrl={callbackUrl} onUsePassword={() => setMethod('password')} onSignedIn={afterSignIn} />
      ) : (
        <PasswordSignIn callbackUrl={callbackUrl} onUseCode={() => setMethod('code')} onSignedIn={afterSignIn} />
      )}

      {/*
        iOS app only (globals.css `data-only-in-ios-app`). The Google button is hidden in the app (see
        OAuthGrid), and a Google-created account carries a random password nobody knows — half of new
        sign-ups as of 2026-12-02. "Forgot password?" works for those accounts and sets a real one.
        Remove when the app has its own Google sign-in.
      */}
      <p className="af-au-oauth-note" data-only-in-ios-app data-testid="signin-google-ios-hint">
        Signed up with Google? <Link href="/forgot-password">Set a password</Link> with the same email, then sign in here.
      </p>

      {/* Face ID / fingerprint / Windows Hello, on a device that can (not the iOS app yet). Under the
          form: it is for a returning device, and at the top it was the first thing every PC saw. */}
      <PasskeySignInButton callbackUrl={callbackUrl} language={language} />

      <DevBypassSignIn callbackUrl={callbackUrl} />
    </div>
  )
}

const passwordSignInMessages = defineMessages({
  en: {
    title: "Sign in",
    subtitle: "Sign in to your leagues.",
    required: "Enter your email, username or phone and your password.",
    loginFailure: "Something went wrong signing in. Please try again.",
    loginLabel: "Email, username or phone",
    password: "Password",
    reset: "Forgot password?",
    signingIn: "Signing in…",
    signIn: "Sign in",
    useCode: "Text me a code instead",
  },
  es: {
    title: "Inicia sesión",
    subtitle: "Entra a tus ligas.",
    required: "Ingresa tu correo, usuario o teléfono y tu contraseña.",
    loginFailure: "No pudimos iniciar sesión. Inténtalo de nuevo.",
    loginLabel: "Correo, usuario o teléfono",
    password: "Contraseña",
    reset: "¿Olvidaste tu contraseña?",
    signingIn: "Iniciando sesión…",
    signIn: "Iniciar sesión",
    useCode: "Usar un código por SMS",
  },
})

function PasswordSignIn({
  callbackUrl,
  onUseCode,
  onSignedIn,
}: {
  callbackUrl: string
  onUseCode: () => void
  onSignedIn: () => Promise<void>
}) {
  const language = useAuthLanguage()
  const copy = messagesFor(passwordSignInMessages, language)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!login.trim() || !password) {
      setError(copy.required)
      return
    }
    setLoading(true)
    /*
     * The button stays busy once sign-in succeeded: router.replace returns at once, and a `finally`
     * reset handed the button back while the next page loaded, so a second tap signed in twice.
     */
    let leaving = false
    try {
      const result = await signIn('credentials', {
        login: login.trim(),
        password,
        redirect: false,
        callbackUrl,
      })
      if (result?.error) {
        // Shared resolver, so this page reports the same failure wording as the
        // live login rather than inventing its own.
        setError(resolveLoginErrorMessage(result.error, language))
      } else {
        await onSignedIn()
        leaving = true
      }
    } catch {
      setError(copy.loginFailure)
    } finally {
      if (!leaving) setLoading(false)
    }
  }

  return (
    <>
      <form className="af-au-form" onSubmit={onSubmit}>
        <label className="af-au-field">
          <span className="af-label">{copy.loginLabel}</span>
          <input
            name="login"
            type="text"
            autoComplete="username"
            placeholder="you@email.com"
            value={login}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'signin-error' : undefined}
            onChange={(e) => setLogin(e.target.value)}
          />
        </label>

        <div className="af-au-field">
          <span className="af-au-field-head">
            {/* A real label: tapping "Password" focuses the box. */}
            <label className="af-label" htmlFor="signin-password">{copy.password}</label>
            <Link href="/forgot-password" className="af-au-forgot">
              {copy.reset}
            </Link>
          </span>
          <PasswordField
            id="signin-password"
            label={copy.password}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            placeholder="••••••••••"
            invalid={Boolean(error)}
            describedBy={error ? 'signin-error' : undefined}
          />
        </div>

        {/* A sign-in error is about the pair (we never say which was wrong), so both fields point here. */}
        {error ? (
          <p className="af-au-error" role="alert" id="signin-error">
            {error}
          </p>
        ) : null}

        <button type="submit" className="af-btn af-au-submit" disabled={loading}>
          {loading ? copy.signingIn : copy.signIn}
        </button>
      </form>
      <p className="af-au-alt">
        <button type="button" className="af-au-linkbtn" onClick={onUseCode} data-testid="signin-use-code">
          {copy.useCode}
        </button>
      </p>
    </>
  )
}

/*
 * Local-dev sign-in, restored here because the AuthV4 cutover orphaned it.
 *
 * `app/login/page.tsx` used to render `LoginContent`, which carried this button;
 * the cutover swapped in AuthV4 and did not bring it across, so on a dev box the
 * `dev-bypass` credentials provider registered in `lib/auth.ts` had no way to be
 * reached from the UI at all.
 *
 * ⚠ DOUBLE-GATED, AND THE `NODE_ENV` HALF IS THE ONE THAT MATTERS. Next inlines
 * `process.env.NODE_ENV` at build time, so in a production bundle this whole
 * subtree is dead code the minifier removes — the button cannot be rendered by
 * setting an env var on the host. The public flag is the second gate so a dev
 * box that has not opted in does not show it either.
 *
 * Even if both gates were somehow satisfied in production the call would fail
 * closed: `lib/auth.ts` only registers the `dev-bypass` provider when
 * `NODE_ENV !== "production"`, so there would be no provider to sign in with.
 */
function DevBypassSignIn({ callbackUrl }: { callbackUrl: string }) {
  const [busy, setBusy] = useState(false)

  if (process.env.NODE_ENV === 'production') return null
  if (process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED !== 'true') return null

  return (
    <button
      type="button"
      className="af-btn af-au-submit"
      style={{ marginTop: 12, opacity: 0.85 }}
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await signIn('dev-bypass', { callbackUrl })
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? 'Signing in…' : 'Continue as Local Dev User'}
    </button>
  )
}

/** `?ref=CODE` on the sign-up page itself — a short token, or nothing. */
function referralFromUrl(): string | null {
  if (typeof window === 'undefined') return null
  const ref = new URLSearchParams(window.location.search).get('ref')?.trim() ?? ''
  return /^[A-Za-z0-9]{4,16}$/.test(ref) ? ref : null
}

/**
 * A visitor who arrived on a friend's referral link (`/signup?ref=`) is told what bringing a league earns
 * them both (lib/referral/proWeek.ts). Read after mount — the URL is not known on the server — and never
 * inside the iOS app, which does not advertise the offer (App Store 3.1.1 / 3.1.3).
 */
function useReferralProWeekLine(): number {
  const [referred, setReferred] = useState(false)
  useEffect(() => {
    setReferred(Boolean(referralFromUrl()) && !isInIosAppClient())
  }, [])
  useReferralClickFromUrl()
  const offer = useProWeekOffer(referred)
  return referred ? offer.days : 0
}

/**
 * A `?ref=` code on the sign-in or sign-up page itself (a leaguemate invite sends signed-out visitors
 * here with one, 2026-11-15) is recorded as a click — the same POST the landing page's ReferralTracker
 * makes, which the auth pages do not mount. That sets the `af_ref` cookie, which is what credits a
 * Google / Apple / Spotify / Discord sign-up (SocialAccountLinkingService); the email form also sends the
 * code in its body. Once per page view; a failure changes nothing on screen.
 */
function useReferralClickFromUrl(): void {
  useEffect(() => {
    const ref = referralFromUrl()
    if (!ref) return
    void fetch('/api/referral/track-click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref }),
      credentials: 'same-origin',
    }).catch(() => undefined)
  }, [])
}

/**
 * The sign-up headline matches what the visitor clicked (docs/simplify/PLAN.md, Phase 1). Ads and
 * the landing page tag the link `?from=alerts` or `?from=commish`; a league invite arrives with a
 * `/join/…` callback. Anything else gets the plain version. People were leaving on this page
 * because it did not say the thing the ad had just said.
 */
type SignupVariant = { key: 'alerts' | 'commish' | 'import' | 'join' | 'report' | 'plain'; title: string; sub: string; strip: string | null }

const signupHeadingMessages = defineMessages({
  en: {
    joinTitle: 'Create your account to join',
    joinSubtitle: 'Free. Then claim your team.',
    reportTitle: 'Save your League Health report',
    reportSubtitle: 'Free. Your league comes in with you, so there’s nothing to type again.',
    alertsTitle: 'Every lineup alert, one place.',
    alertsSubtitle: 'Free. Takes 10 seconds. Then pick the leagues you want alerts for.',
    alertsStrip: 'When a starter is ruled out, you hear which leagues he starts in and who to swap in.',
    commishTitle: 'Your league runs itself.',
    commishSubtitle: 'Free to start. Bring your league or start a new one right after.',
    commishStrip: 'Built by a long-time commissioner, for commissioners.',
    importTitle: 'Bring in your league',
    importSubtitle: 'Create your free account, then pick the league to bring in.',
    plainTitle: 'Create your free account',
    plainSubtitle: 'Free to create or connect leagues.',
    signIn: 'Sign in',
    signUp: 'Sign up',
  },
  es: {
    joinTitle: 'Crea tu cuenta para unirte',
    joinSubtitle: 'Es gratis. Luego reclama tu equipo.',
    reportTitle: 'Guarda tu informe de Salud de la Liga',
    reportSubtitle: 'Es gratis. Tu liga viene contigo, así que no tienes que escribir nada otra vez.',
    alertsTitle: 'Todas tus alertas de alineación en un solo lugar.',
    alertsSubtitle: 'Es gratis. Luego elige de qué ligas quieres recibir alertas.',
    alertsStrip: 'Si un titular no juega, te avisamos en qué ligas lo tienes y a quién puedes poner en su lugar.',
    commishTitle: 'Administra tu liga con menos trabajo.',
    commishSubtitle: 'Empieza gratis. Importa tu liga o crea una nueva.',
    commishStrip: 'Creado por un comisionado con años de experiencia, para comisionados.',
    importTitle: 'Trae tu liga',
    importSubtitle: 'Crea tu cuenta gratis y luego elige la liga que quieres traer.',
    plainTitle: 'Crea tu cuenta gratis',
    plainSubtitle: 'Crea o conecta ligas gratis.',
    signIn: 'Iniciar sesión',
    signUp: 'Registrarse',
  },
})

export function signupVariant(from: string | null | undefined, callbackUrl: string, language: 'en' | 'es' = 'en'): SignupVariant {
  const copy = messagesFor(signupHeadingMessages, language)
  // `then=team` is a leaguemate claiming their team from a shared League Health report.
  const claimsTeam = callbackUrl.startsWith('/league-health/save') && /[?&]then=team(?:&|$)/.test(callbackUrl)
  if (claimsTeam || callbackUrl.startsWith('/join/') || callbackUrl.startsWith('/invite/accept') || signupSeatReturnPath(callbackUrl)) {
    return { key: 'join', title: copy.joinTitle, sub: copy.joinSubtitle, strip: null }
  }
  if (callbackUrl.startsWith('/league-health/save')) {
    return { key: 'report', title: copy.reportTitle, sub: copy.reportSubtitle, strip: null }
  }
  if (from === 'alerts') {
    return { key: 'alerts', title: copy.alertsTitle, sub: copy.alertsSubtitle, strip: copy.alertsStrip }
  }
  if (from === 'commish') {
    return { key: 'commish', title: copy.commishTitle, sub: copy.commishSubtitle, strip: copy.commishStrip }
  }
  // The home page's import buttons: `import-hero`, `import-bar`, `import-section`.
  if (from?.startsWith('import-')) {
    return { key: 'import', title: copy.importTitle, sub: copy.importSubtitle, strip: null }
  }
  return { key: 'plain', title: copy.plainTitle, sub: copy.plainSubtitle, strip: null }
}

const signupFormMessages = defineMessages({
  en: {
    joinLeague: (name: string): string => `Create your account to join ${name}`,
    agePrefix: 'I am',
    age: '18 or older',
    termsPrefix: ', AllFantasy is season-long fantasy sports only (no gambling, not available in WA), and I agree to the ',
    terms: 'Terms',
    privacyPrefix: '',
    privacy: 'Privacy Policy',
    statePrefix: ' and ',
    stateNotice: 'State Notice',
    enterPhone: 'Enter your phone number, including the area code.',
    enterEmail: 'Enter your email.',
    checkEmail: 'Enter a full email address, like you@email.com.',
    choosePassword: 'Choose a password.',
    shortPassword: 'Passwords need at least 8 characters.',
    confirmAge: 'Please confirm you are 18 or older and agree to the Terms to continue.',
    smsFailed: 'We could not text a code. Please try again.',
    enterCode: 'Enter the 6-digit code from the text.',
    createFailed: 'We could not create your account. Please try again.',
    duplicate: 'An account already uses these details. Sign in with that account.',
    phoneTaken: 'An account already uses this number. Sign in with a text code.',
    smsWait: 'Wait a few minutes before requesting another code.',
    vpnBlocked: 'Turn off your VPN, proxy, or Private Relay, then try again.',
    geoBlocked: 'Account creation is unavailable in your state.',
    partCode: 'Partner code (optional)',
    codePlaceholder: 'Their code',
    codeHint: 'From the commissioner who invited you. Works with every way to sign up below.',
    havePartnerCode: 'Have a partner code?',
    useEmail: 'Use email instead',
    phoneHint: 'We’ll text you a code to confirm your number.',
    emailHint: 'Next: bring in your league. We’ll email you a link to confirm your address.',
    phone: 'Phone number',
    email: 'Email',
    optionalEmail: 'Email (optional)',
    password: 'Password',
    passwordRule: 'At least 8 characters.',
    code: 'Code',
    sentCode: (phone: string) => `We texted a code to ${phone}. It may take a minute.`,
    changeNumber: 'Change number',
    accountReady: 'Your account is ready, but we couldn’t sign you in.',
    signIn: 'Sign in',
    sending: 'Sending…',
    creating: 'Creating account…',
    send: 'Text me a code',
    create: 'Create account',
    useEmailInstead: 'Sign up with email instead',
    usePhoneInstead: 'Sign up with your phone number instead',
  },
  es: {
    joinLeague: (name: string): string => `Crea tu cuenta para unirte a ${name}`,
    agePrefix: 'Tengo',
    age: '18 años o más',
    termsPrefix: '. AllFantasy es fantasy de temporada sin apuestas y no está disponible en Washington. Acepto los ',
    terms: 'Términos',
    privacyPrefix: 'la ',
    privacy: 'Política de privacidad',
    statePrefix: ' y el ',
    stateNotice: 'Aviso estatal',
    enterPhone: 'Incluye el código de área de tu número de teléfono.',
    enterEmail: 'Escribe tu correo electrónico.',
    checkEmail: 'Escribe un correo completo, como tu@correo.com.',
    choosePassword: 'Elige una contraseña.',
    shortPassword: 'La contraseña debe tener al menos 8 caracteres.',
    confirmAge: 'Confirma que tienes 18 años o más y que aceptas los Términos para continuar.',
    smsFailed: 'No pudimos enviarte el código por SMS. Inténtalo de nuevo.',
    enterCode: 'Escribe el código de 6 dígitos del SMS.',
    createFailed: 'No pudimos crear tu cuenta. Inténtalo de nuevo.',
    duplicate: 'Ya hay una cuenta con estos datos. Inicia sesión con esa cuenta.',
    phoneTaken: 'Ya hay una cuenta con este número. Inicia sesión con un código por SMS.',
    smsWait: 'Espera unos minutos antes de pedir otro código.',
    vpnBlocked: 'Desactiva tu VPN, proxy o retransmisión privada y vuelve a intentarlo.',
    geoBlocked: 'No puedes crear una cuenta en tu estado.',
    partCode: 'Código de socio (opcional)',
    codePlaceholder: 'Código',
    codeHint: 'Pídeselo al comisionado que te invitó. Puedes usarlo con cualquier forma de registro.',
    havePartnerCode: '¿Tienes un código de socio?',
    useEmail: 'Usar correo electrónico',
    phoneHint: 'Te enviaremos un código por SMS para confirmar tu número.',
    emailHint: 'Te enviaremos un enlace para confirmar tu correo.',
    phone: 'Número de teléfono',
    email: 'Correo electrónico',
    optionalEmail: 'Correo electrónico (opcional)',
    password: 'Contraseña',
    passwordRule: 'Al menos 8 caracteres.',
    code: 'Código',
    sentCode: (phone: string) => `Enviamos un código por SMS a ${phone}. Puede tardar un minuto.`,
    changeNumber: 'Cambiar número',
    accountReady: 'Tu cuenta está lista. Vuelve a iniciar sesión para continuar.',
    signIn: 'Iniciar sesión',
    sending: 'Enviando…',
    creating: 'Creando cuenta…',
    send: 'Enviarme un código por SMS',
    create: 'Crear cuenta',
    useEmailInstead: 'Registrarme con correo electrónico',
    usePhoneInstead: 'Registrarme con mi número de teléfono',
  },
})

function useInviteLeagueName(callbackUrl: string): string | null {
  const [preview, setPreview] = useState<{ callbackUrl: string; name: string } | null>(null)

  useEffect(() => {
    const [path, query] = callbackUrl.split('?')
    const code = new URLSearchParams(query).get('code')
    const tokens = /^\/join\/([^/]+)\/?$/.exec(path)
    const seatInvite = signupSeatReturnPath(callbackUrl)
    const endpoint = seatInvite && code
      ? '/api/leagues/join/preview?' + new URLSearchParams({ code })
      : path === '/invite/accept' && code
        ? '/api/invite/preview?' + new URLSearchParams({ code, recordView: 'false' })
        : tokens
          ? '/api/league/invite?' + new URLSearchParams({ token: tokens[1] })
          : null
    if (!endpoint) return
    const request = new AbortController()

    void fetch(endpoint, { signal: request.signal })
      .then(async (response) => {
        if (!response.ok) return
        const data = await response.json()
        const name = seatInvite
          ? data?.leagueId && !data.error ? data.name : null
          : tokens
            ? data?.leagueName
            : data?.preview?.status === 'valid' && data.preview.inviteType === 'league'
              ? data.preview.targetName
              : null
        if (!request.signal.aborted && typeof name === 'string' && name.trim()) {
          setPreview({ callbackUrl, name })
        }
      })
      .catch(() => undefined)
    return () => request.abort()
  }, [callbackUrl])

  return preview?.callbackUrl === callbackUrl ? preview.name : null
}

/** Saved to the home screen, an iPhone page reads like an in-app browser, but Google works there. */
function useInsideApp(fromServer: InAppPlatform | null): InAppPlatform | null {
  const [insideApp, setInsideApp] = useState(fromServer)
  useEffect(() => {
    if ((navigator as Navigator & { standalone?: boolean }).standalone === true) setInsideApp(null)
  }, [])
  return insideApp
}

function SignUp({ callbackUrl, from, inApp, campaign }: { callbackUrl: string; from: string | null; inApp: InAppPlatform | null; campaign: string }) {
  const router = useRouter()
  const proWeekDays = useReferralProWeekLine()
  const language = useAuthLanguage()
  const variant = signupVariant(from, callbackUrl, language)
  const copy = messagesFor(signupFormMessages, language)
  const leagueName = useInviteLeagueName(callbackUrl)
  const title = leagueName ? copy.joinLeague(leagueName) : variant.title
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  /*
   * ⚠ NO NAME AND NO SLEEPER HANDLE AT THE DOOR (2026-12-03). /api/auth/register generates a handle
   * when no display name is sent (lib/signup/AutoUsernameGenerator — "manager" plus digits) and
   * onboarding collects the real one. The Sleeper handle was collected here because once nothing else
   * wrote it; the import routes now save it themselves (app/api/leagues/import/discover, /import,
   * app/api/import-sleeper), and the import screen asks for it at the moment it is needed.
   */
  /*
   * A commissioner's Partner Code, typed (2026-11-24). /with/CODE lands here as ?code=CODE and also
   * sets a cookie, but someone who saw the code on a share image and installed the app has neither —
   * typing it is how they count for the commissioner. Folded behind a link unless the URL carries one,
   * so most people never see an extra box. /api/auth/register checks it before creating anything.
   *
   * It sits ABOVE the Apple and Google buttons, and those buttons first send a typed code to
   * /api/partner-codes/remember, which checks it and sets the same cookie /with/CODE sets; the
   * social account is created in lib/auth/SocialAccountLinkingService, which reads that cookie.
   * A code that does not check out stops the button with the reason, rather than signing up
   * someone who will never count for the commissioner they meant.
   */
  const [partnerCode, setPartnerCode] = useState('')
  const [partnerOpen, setPartnerOpen] = useState(false)
  const [partnerError, setPartnerError] = useState<string | null>(null)
  async function rememberPartnerCode(): Promise<boolean> {
    setPartnerError(null)
    if (!partnerCode) return true
    try {
      const res = await fetch('/api/partner-codes/remember', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: partnerCode }),
      })
      // 404: the program is off, so there is nothing to remember and nothing to block.
      if (res.ok || res.status === 404) return true
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      setPartnerError(readableApiError(data, 'We could not check that partner code. Please try again.'))
      return false
    } catch {
      setPartnerError('We could not check that partner code. Please try again.')
      return false
    }
  }
  useEffect(() => {
    const fromUrl = (new URLSearchParams(window.location.search).get('code') ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20)
    if (fromUrl) {
      setPartnerCode(fromUrl)
      setPartnerOpen(true)
    }
  }, [])
  /*
   * ONE box carries all three agreement flags (age, fantasy-sports disclaimer, terms) — the same
   * contract the previous sign-up page used (lib/signup/AgreementAcceptanceService). Two boxes made
   * "which one did I miss?" the commonest error on a form that should take ten seconds.
   */
  const [agree, setAgree] = useState(false)
  /*
   * The email form is folded behind "Use email instead" while a social button leads the page —
   * Google sign-ups confirmed their email 32 of 32, email sign-ups 33 of 71 (the measurement
   * beside OAuthGrid). With no working provider (a local build) it is simply open.
   *
   * It is also open, and first, inside another app's built-in browser (2027-01-02): Google refuses to
   * sign anyone in there, so leading with it sent people who tapped an ad into a dead end.
   */
  const insideApp = useInsideApp(inApp)
  const [emailOpen, setEmailOpen] = useState(() => inApp !== null || !PROVIDERS.some((p) => providerShown(p.id)))
  const [error, setError] = useState<string | null>(null)
  /*
   * Which field the error is about (UX audit, 2026-12-04). It used to be one box above Create account,
   * tied to nothing; now a field's error sits under that field and the field says it is invalid. A
   * server reason that is about no one field (a taken email aside) still uses the box.
   */
  const [errorField, setErrorField] = useState<SignupField | null>(null)
  /*
   * The account exists but the automatic sign-in after it failed. The form is done — submitting again
   * would only say "already registered" — so it locks and offers Sign in instead.
   */
  const [accountCreated, setAccountCreated] = useState(false)
  const [loading, setLoading] = useState(false)
  /*
   * Sign up with a phone number instead of an email (2026-11-14). The number is proven by a
   * texted code BEFORE the account exists (/api/auth/phone/signup/start, then the code goes to
   * /api/auth/register as phoneVerificationCode), so a phone account is born verified and can
   * sign in later with a text code. Email becomes optional on this path.
   */
  const [method, setMethod] = useState<'email' | 'phone'>('email')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null)

  function switchMethod(next: 'email' | 'phone') {
    setMethod(next)
    setCodeSentTo(null)
    setCode('')
    setError(null)
    setErrorField(null)
  }

  /** Show `message` under `field`. */
  function fieldError(field: SignupField, message: string) {
    setError(message)
    setErrorField(field)
  }
  /** Typing in the field an error is about clears it. */
  function clearFieldError(field: SignupField) {
    if (errorField === field) {
      setError(null)
      setErrorField(null)
    }
  }
  const errorFor = (field: SignupField) => (errorField === field ? error : null)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (accountCreated) return
    setError(null)
    setErrorField(null)

    if (method === 'phone') {
      if (phone.replace(/\D/g, '').length < 10) {
        fieldError('phone', copy.enterPhone)
        return
      }
    } else if (!email.trim()) {
      fieldError('email', copy.enterEmail)
      return
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      fieldError('email', copy.checkEmail)
      return
    }
    if (!password) {
      fieldError('password', copy.choosePassword)
      return
    }
    if (password.length < 8) {
      fieldError('password', copy.shortPassword)
      return
    }
    if (!agree) {
      fieldError('agree', copy.confirmAge)
      return
    }

    // Phone, step one: text the code. The account is created only once the code comes back.
    if (method === 'phone' && codeSentTo === null) {
      setLoading(true)
      try {
        const res = await fetch('/api/auth/phone/signup/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: phone.trim() }),
        })
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
        if (!res.ok) {
          if (language === 'en') {
            setError(readableApiError(data, copy.smsFailed))
          } else {
            setError(res.status === 429 ? copy.smsWait : copy.smsFailed)
          }
          return
        }
        setCodeSentTo(phone.trim())
      } catch {
        setError(copy.smsFailed)
      } finally {
        setLoading(false)
      }
      return
    }
    if (method === 'phone' && !/^\d{4,10}$/.test(code.replace(/\s/g, ''))) {
      fieldError('code', copy.enterCode)
      return
    }

    trackSignupMethod(method)
    setLoading(true)
    // Busy until the next page is up: a reset in `finally` re-enabled Create account mid-navigation,
    // and a second tap re-posted the registration ("already registered" flashed).
    let leaving = false
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(email.trim() ? { email: email.trim() } : {}),
          password,
          // The one box states 18+, the fantasy-sports disclaimer and the terms, so it carries all three.
          // register() rejects outright without ageConfirmed.
          ageConfirmed: agree,
          disclaimerAgreed: agree,
          ...(method === 'email' && signupSeatReturnPath(callbackUrl) ? { seatInvite: signupSeatReturnPath(callbackUrl) } : {}),
          termsAgreed: agree,
          verificationMethod: method === 'phone' ? 'PHONE' : 'EMAIL',
          ...(method === 'phone'
            ? { phone: codeSentTo ?? phone.trim(), phoneVerificationCode: code.replace(/\s/g, '') }
            : {}),
          ...(partnerCode ? { partnerCode } : {}),
          /*
           * A friend's code in this page's own URL (`/signup?ref=CODE`, 2026-11-15). The auth pages do not
           * mount ReferralTracker, so the `af_ref` cookie is only there when the visitor came through the
           * landing; the register route prefers this and falls back to the cookie.
           */
          ...(referralFromUrl() ? { referralCode: referralFromUrl() } : {}),
        }),
      })

      const text = await res.text()
      let data: Record<string, unknown> = {}
      try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      } catch {
        data = {}
      }

      if (!res.ok) {
        // Surface the server's own reason where it gives one — it knows about
        // duplicate emails and unavailable databases, and a generic message here
        // would hide both.
        // `readableApiError` prefers the readable `message` (GEO_BLOCKED / VPN_BLOCKED carry one) and
        // never shows a bare code such as PHONE_VERIFY_NOT_CONFIGURED.
        if (language === 'en') {
          setError(readableApiError(data, copy.createFailed))
        } else if (data.error === 'VPN_BLOCKED') {
          setError(copy.vpnBlocked)
        } else if (data.error === 'GEO_BLOCKED') {
          setError(copy.geoBlocked)
        } else if (data.code === 'PHONE_TAKEN') {
          setError(copy.phoneTaken)
        } else {
          setError(res.status === 409 ? copy.duplicate : copy.createFailed)
        }
        return
      }

      /*
       * The account is committed at this point — /api/auth/register has returned
       * ok:true with the created id. Fired here rather than after signIn because
       * the branch below is explicit that a failed sign-in does NOT mean signup
       * failed; hanging the conversion off signIn would drop a real account.
       *
       * Keyed on the server's own userId. This handler is an onSubmit, so a
       * refresh cannot replay it — the once-guard is here for a double-submit and
       * for React's StrictMode double-invoke in dev.
       */
      const createdUserId = typeof data.userId === 'string' ? data.userId : null
      if (createdUserId) {
        trackOnce(`sign_up:${createdUserId}`, { event: 'sign_up', method })
      }

      const signedIn = await signIn('credentials', {
        login: method === 'phone' ? (codeSentTo ?? phone.trim()) : email.trim(),
        password,
        redirect: false,
        callbackUrl,
      })
      if (signedIn?.error) {
        // The account DOES exist at this point — say so, rather than implying
        // signup failed and inviting a duplicate attempt. The form locks; the way on is Sign in.
        setAccountCreated(true)
        return
      }
      leaving = true
      router.replace(callbackUrl)
    } catch {
      setError(copy.createFailed)
    } finally {
      if (!leaving) setLoading(false)
    }
  }
  const signInAfterCreate = `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`

  return (
    <div className="af-au-card">
      {/* Sign-in has no step bar — it is not part of the 3-step journey. */}
      <StepBar current={1} total={3} />
      <header className="af-au-head">
        <div>
          {variant.strip ? (
            <p className="af-au-strip" data-testid="signup-ad-strip" data-variant={variant.key}>
              {variant.strip}
            </p>
          ) : null}
          <h1 className="af-au-title" data-testid="signup-title">{title}</h1>
          <p className="af-au-sub">{variant.sub}</p>
          {proWeekDays > 0 ? (
            <p className="af-au-sub" data-testid="signup-pro-week-offer">
              <strong>You were invited.</strong> Bring your league and you and your friend both get {proWeekDays} days of AF Pro, free.
            </p>
          ) : null}
        </div>
      </header>

      {partnerOpen ? (
        <label className="af-au-field" data-testid="signup-partner-code">
          <span className="af-label">{copy.partCode}</span>
          <input
            type="text"
            name="partnerCode"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={copy.codePlaceholder}
            maxLength={20}
            value={partnerCode}
            aria-invalid={partnerError ? true : undefined}
            aria-describedby="signup-partner-code-hint"
            onChange={(e) => {
              setPartnerCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 20))
              setPartnerError(null)
            }}
          />
          {partnerError ? (
            <span id="signup-partner-code-hint" className="af-au-hint af-au-hint--error" role="alert">{partnerError}</span>
          ) : (
            <span id="signup-partner-code-hint" className="af-au-hint">{copy.codeHint}</span>
          )}
        </label>
      ) : (
        <button
          type="button"
          className="af-au-link-btn"
          data-testid="signup-partner-code-open"
          onClick={() => setPartnerOpen(true)}
        >
          {copy.havePartnerCode}
        </button>
      )}

      {/* iOS app only: one tap, no username or password (the social grid is hidden there). */}
      <GoogleNativeSignInButton callbackUrl={callbackUrl} beforeSignIn={rememberPartnerCode} />
      <AppleNativeSignInButton callbackUrl={callbackUrl} showTerms beforeSignIn={rememberPartnerCode} />

      {insideApp ? null : <OAuthGrid callbackUrl={callbackUrl} lead beforeSignIn={rememberPartnerCode} />}

      {emailOpen ? null : (
        <button
          type="button"
          className="af-au-link-btn af-au-email-open"
          data-testid="signup-use-email-open"
          onClick={() => setEmailOpen(true)}
        >
          {copy.useEmail}
        </button>
      )}

      {emailOpen ? (
      <form className="af-au-form" onSubmit={onSubmit} data-testid="signup-email-form" noValidate>
        {/*
          noValidate: the browser's own bubbles (minLength, type=email) fired BEFORE onSubmit, so a short
          password got a tooltip that vanishes instead of the message under the field. The same rules run
          in onSubmit, and each error stays under its field.
        */}
        <p className="af-au-hint">
          {method === 'phone' ? copy.phoneHint : copy.emailHint}
        </p>

        {method === 'phone' ? (
          <label className="af-au-field">
            <span className="af-label">{copy.phone}</span>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="(555) 123-4567"
              value={phone}
              readOnly={codeSentTo !== null}
              aria-invalid={errorFor('phone') ? true : undefined}
              aria-describedby={errorFor('phone') ? 'signup-phone-error' : undefined}
              onChange={(e) => {
                setPhone(e.target.value)
                clearFieldError('phone')
              }}
            />
            <FieldError id="signup-phone-error" message={errorFor('phone')} />
          </label>
        ) : null}

        <label className="af-au-field">
          <span className="af-label">{method === 'phone' ? copy.optionalEmail : copy.email}</span>
          <input
            type="email"
            autoComplete="email"
            placeholder="you@email.com"
            value={email}
            aria-invalid={errorFor('email') ? true : undefined}
            aria-describedby={errorFor('email') ? 'signup-email-error' : undefined}
            onChange={(e) => {
              setEmail(e.target.value)
              clearFieldError('email')
            }}
          />
          <FieldError id="signup-email-error" message={errorFor('email')} />
        </label>

        <div className="af-au-field">
          <label className="af-label" htmlFor="signup-password">{copy.password}</label>
          <PasswordField
            id="signup-password"
            label={copy.password}
            value={password}
            onChange={(v) => {
              setPassword(v)
              clearFieldError('password')
            }}
            autoComplete="new-password"
            minLength={8}
            placeholder="8+ characters"
            invalid={Boolean(errorFor('password'))}
            describedBy={errorFor('password') ? 'signup-password-error signup-password-hint' : 'signup-password-hint'}
          />
          {/* The rule stays on screen: as a placeholder it vanished at the first keystroke. */}
          <span id="signup-password-hint" className="af-au-hint" data-testid="signup-password-hint">
            {copy.passwordRule}
          </span>
          <FieldError id="signup-password-error" message={errorFor('password')} />
        </div>

        <label className="af-au-check">
          <input
            type="checkbox"
            checked={agree}
            aria-invalid={errorFor('agree') ? true : undefined}
            aria-describedby={errorFor('agree') ? 'signup-agree-error' : undefined}
            onChange={(e) => {
              setAgree(e.target.checked)
              clearFieldError('agree')
            }}
          />
          <span>
            {copy.agePrefix} <strong>{copy.age}</strong>{copy.termsPrefix}
            <Link href="/terms">{copy.terms}</Link>, {copy.privacyPrefix}
            <Link href="/privacy">{copy.privacy}</Link>{copy.statePrefix}
            <Link href="/disclaimer?from=signup">{copy.stateNotice}</Link>.
          </span>
        </label>
        <FieldError id="signup-agree-error" message={errorFor('agree')} />

        {method === 'phone' && codeSentTo !== null ? (
          <div className="af-au-field" data-testid="signup-code-step">
            <p className="af-au-hint" role="status">
              {copy.sentCode(codeSentTo)}{' '}
              <button type="button" className="af-au-linkbtn" onClick={() => switchMethod('phone')}>
                {copy.changeNumber}
              </button>
            </p>
            <label htmlFor="signup-code" className="af-label">
              {copy.code}
            </label>
            <input
              id="signup-code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              maxLength={10}
              value={code}
              aria-invalid={errorFor('code') ? true : undefined}
              aria-describedby={errorFor('code') ? 'signup-code-error' : undefined}
              onChange={(e) => {
                setCode(e.target.value)
                clearFieldError('code')
              }}
            />
            <FieldError id="signup-code-error" message={errorFor('code')} />
          </div>
        ) : null}

        {accountCreated ? (
          <p className="af-au-error" role="alert" data-testid="signup-created-signin-failed">
            {copy.accountReady} <Link href={signInAfterCreate}>{copy.signIn}</Link>
          </p>
        ) : error && !errorField ? (
          <p className="af-au-error" role="alert">
            {error}
          </p>
        ) : null}

        <button type="submit" className="af-btn af-au-submit" disabled={loading || accountCreated}>
          {loading
            ? method === 'phone' && codeSentTo === null
              ? copy.sending
              : copy.creating
            : method === 'phone' && codeSentTo === null
              ? copy.send
              : copy.create}
        </button>
        <p className="af-au-alt">
          {method === 'phone' ? (
            <button type="button" className="af-au-linkbtn" onClick={() => switchMethod('email')} data-testid="signup-use-email">
              {copy.useEmailInstead}
            </button>
          ) : (
            <button type="button" className="af-au-linkbtn" onClick={() => switchMethod('phone')} data-testid="signup-use-phone">
              {copy.usePhoneInstead}
            </button>
          )}
        </p>
      </form>
      ) : null}

      {insideApp ? (
        <>
          {providerShown('google') ? (
            <OpenInBrowser platform={insideApp} campaign={campaign} lang={language} onOpen={() => trackSignupMethod('open_browser')} />
          ) : null}
          <OAuthGrid callbackUrl={callbackUrl} lead insideApp beforeSignIn={rememberPartnerCode} />
        </>
      ) : null}
    </div>
  )
}

function AuthInner({ mode, inApp, campaign }: { mode: AuthMode; inApp: InAppPlatform | null; campaign: string }) {
  const params = useSearchParams()
  // Honour the callbackUrl the rest of the app already passes around, so a
  // deep link that bounced through sign-in returns where it started.
  // ⚠ It reaches router.replace after a credentials sign-in with redirect: false, so next-auth's
  // redirect callback never sees it — this is the only guard between the query string and navigation.
  // A sign-up that was not on its way anywhere goes to the import, not the home (2026-12-29).
  const callbackUrl = mode === 'signup'
    ? signupDestination(params?.get('callbackUrl'), params?.get('next'))
    : safeRedirectPath(params?.get('callbackUrl'))
  const from = params?.get('from') ?? null

  return <>
    {callbackUrl.startsWith('/brackets/leagues/') ? <><AndroidBracketAppOption /><IosBracketAppOption /></> : null}
    {mode === 'signin' ? <SignIn callbackUrl={callbackUrl} /> : <SignUp callbackUrl={callbackUrl} from={from} inApp={inApp} campaign={campaign} />}
  </>
}

function useAuthLanguage() {
  const query = useSearchParams()?.get('lang')
  const { language } = useOptionalLanguage()
  return query === 'en' || query === 'es' ? query : enEsLanguage(language)
}

function AuthModeSwitch({ mode }: { mode: AuthMode }) {
  const language = useAuthLanguage()
  const copy = messagesFor(signupHeadingMessages, language)
  const params = useSearchParams()
  // The sign-up screen reads `next` when there is no `callbackUrl`; "Sign in" keeps the same destination.
  const requested = params?.get('callbackUrl') ?? (mode === 'signup' ? params?.get('next') : null)
  const callback = requested ? safeRedirectPath(requested) : null
  const destination = mode === 'signup' ? '/login' : '/signup'
  // A leaguemate invite's referral code survives the switch between the two (2026-11-15).
  const ref = params?.get('ref')?.trim() ?? ''
  // So do the ad's headline match (`from`) and a commissioner's partner code (`code`), 2026-12-04:
  // sign in → sign up dropped both, and the partner code is what credits the commissioner.
  const from = params?.get('from')?.trim() ?? ''
  const code = params?.get('code')?.trim() ?? ''
  const qs = new URLSearchParams()
  if (callback) qs.set('callbackUrl', callback)
  if (params?.has('lang')) qs.set('lang', language)
  if (/^[A-Za-z0-9]{4,16}$/.test(ref)) qs.set('ref', ref)
  if (/^[A-Za-z0-9_-]{1,40}$/.test(from)) qs.set('from', from)
  if (/^[A-Za-z0-9]{1,20}$/.test(code)) qs.set('code', code)
  const href = qs.toString() ? `${destination}?${qs.toString()}` : destination
  /*
   * The other mode, as one small outlined button (2026-12-03). It was a filled "Sign up" beside a
   * menu button: on /login the brightest thing above the card was the way OUT of signing in, and the
   * pair ran past the card's right edge. The menu's only way back, Home, is now its own link on the left.
   */
  return <div className="af-au-nav">
    <Link href={href} className="af-btn af-btn--ghost af-au-switch" data-testid="auth-switch">
      {mode === 'signup' ? copy.signIn : copy.signUp}
    </Link>
  </div>
}

/**
 * The store badges under the sign-up form, EXCEPT for a friend who came through a commissioner's
 * Partner Code link (/with/CODE redirects here with ?code=CODE). That code attaches only at a WEB
 * signup — the /with cookie read by /api/auth/register — so a badge tap that moved the signup into
 * the app would silently cost the commissioner the referral. Sign up here first; the app comes after.
 */
function SignupStoreBadges() {
  const params = useSearchParams()
  if (params?.get('code')?.trim()) return null
  return <LandingStoreBadges page="signup" className="af-lp-stores--center" testId="signup-store-badges" />
}

export function AuthV4({
  mode,
  inApp = null,
  campaign = '',
}: {
  mode: AuthMode
  /** Sign-up only: the phone, when this is another app's built-in browser. Read from the request, so the first paint is right. */
  inApp?: InAppPlatform | null
  /** Sign-up only: the visit's campaign tags, for the link that leaves the in-app browser. */
  campaign?: string
}) {
  return (
    <div className="af-core af-au">
      {/*
        The wordmark is the way home. It was a plain <span>, so /login and
        /signup were dead ends — no link back to the marketing site anywhere on
        the page (verified: no a[href="/"] in the DOM). The handoff's top bar is
        brand-left, cross-link-right, and the brand is the home affordance.
      */}
      {/*
        Top bar: brand left, the opposite-mode cross-link right. The handoff puts
        the cross-link here rather than inside the card, and that is the better
        place for it — it is reachable before the reader has scrolled or started
        filling anything in, and it stays put as the card grows.
      */}
      {/*
        2026-12-03: three columns, the card's width. "Home" on the left says in words how to get back —
        the owner found no way back, though the crest was a link — the brand in the middle, the other
        mode on the right. It was brand + filled button + menu, 20px wider than the card.
      */}
      <div className="af-au-brand">
        <Link href="/" className="af-au-back" data-testid="auth-home">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden focusable="false">
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Home
        </Link>
        <Link href="/" className="af-au-home" aria-label="AllFantasy — back to home">
          <Shield />
          <span className="af-au-wordmark">AllFantasy</span>
        </Link>
        <Suspense fallback={<span />}><AuthModeSwitch mode={mode} /></Suspense>
      </div>
      {/*
        ⚠ THE SUSPENSE BOUNDARY IS NOT DECORATION — IT KEEPS THE FORM USABLE.
        useSearchParams() in a client component without one makes Next bail the
        whole root to client rendering on any hydration mismatch. This app has a
        pre-existing mismatch (the language provider resolves a different locale
        on the client than the server rendered — the theme control was observed
        flipping between "Light" and "Claro"), so the root remounted mid-typing
        and WIPED whatever had been entered. Caught by filling the form in a real
        browser and watching the fields empty themselves; it would never have
        shown up in a typecheck or a server-rendered HTML assertion.
      */}
      <Suspense fallback={<div className="af-au-card" aria-busy="true" />}>
        <AuthInner mode={mode} inApp={inApp} campaign={campaign} />
      </Suspense>
      {/* Sign-up only: someone arriving to create an account may rather do it in the app. */}
      {mode === 'signup' ? (
        <Suspense fallback={null}><SignupStoreBadges /></Suspense>
      ) : null}
      {/* Sign-up only: counts the screen being shown (acquisition.signup_started). Renders nothing. */}
      {mode === 'signup' ? (
        <Suspense fallback={null}><SignupStartBeacon /></Suspense>
      ) : null}
      <p className="af-au-legal">
        100% fantasy sports — no gambling, no DFS. Not available in WA.
      </p>
    </div>
  )
}

export default AuthV4
