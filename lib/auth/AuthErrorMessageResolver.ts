/** Shown when a suspended or banned account tries to sign in (lib/moderation/accountSuspension). */
export const ACCOUNT_SUSPENDED_MESSAGE =
  'This account has been suspended for violating the AllFantasy Terms of Use. If you think this is a mistake, email support@allfantasy.ai.'

/**
 * What a sign-in that came BACK with `?error=<code>` says. next-auth v4 sends most OAuth failures
 * (OAuthCallback, OAuthAccountNotLinked, OAuthCreateAccount, Callback, …) to `pages.signIn` — /login —
 * and only Configuration / AccessDenied / Verification to `pages.error` (/auth/error). Both read this one
 * map, so the two pages cannot drift apart. Only these strings are ever shown: the code in the URL is
 * a lookup key, never displayed, so a crafted link cannot put its own words on the page.
 */
export const AUTH_REDIRECT_ERROR_MESSAGES: Record<string, string> = {
  Configuration: "There is a problem with the server configuration.",
  AccessDenied: "You do not have permission to sign in.",
  Verification: "The sign-in link has expired or has already been used.",
  // Fires when the PROVIDER rejects the callback, not only on a missing cookie — naming
  // the browser sent users to clear cookies for a failure on our side. Kept in step with
  // the same string in app/login/LoginContent.tsx (the pre-AuthV4 login).
  OAuthCallback:
    "Social sign-in couldn't complete. Please try again — if it keeps failing, sign in with your email and password instead.",
  OAuthAccountNotLinked:
    "This social account is already linked to a different AllFantasy account. Sign in with your original method and connect the social account from your account settings.",
  SOCIAL_ACCOUNT_LINK_FAILED:
    "We couldn't connect that social sign-in to your AllFantasy account. Please try again or sign in with your email first.",
  FACEBOOK_EMAIL_MISSING:
    "Facebook did not share your email address. To fix this: go to Facebook → Settings → Security and Login → Apps and Websites, remove AllFantasy, then try signing in again. This forces Facebook to re-ask for the email permission cleanly.",
  FACEBOOK_TOKEN_INVALID:
    "Facebook authorization failed — your session may have been revoked or expired. Please try signing in with Facebook again. If this keeps happening, remove AllFantasy from your Facebook app settings and re-authorize.",
  DISCORD_EMAIL_MISSING:
    "Discord did not share a verified email address. Please verify your email on Discord, then try signing in again.",
  SOCIAL_PROVIDER_EMAIL_MISSING:
    "That sign-in method didn't share an email address, so we can't create a new AllFantasy account from it. If you already have an account, sign in with your email and password first, then connect this method from Settings.",
  SOCIAL_EMAIL_UNVERIFIED:
    "That sign-in method's email isn't verified, so we can't safely connect it to an existing AllFantasy account. Verify your email with that provider, or sign in with your original method first and connect this one from Settings.",
  ACCOUNT_SUSPENDED: ACCOUNT_SUSPENDED_MESSAGE,
  Default: "An error occurred during sign in.",
}

/**
 * The message for a `?error=` code on /login or /signup, or null when there is none. An unknown code
 * still says something went wrong (the Default line) — a silent page after a failed Google tap is
 * exactly what this exists to stop.
 */
export function resolveAuthRedirectError(code: string | null | undefined): string | null {
  const key = code?.trim()
  if (!key) return null
  return Object.prototype.hasOwnProperty.call(AUTH_REDIRECT_ERROR_MESSAGES, key)
    ? AUTH_REDIRECT_ERROR_MESSAGES[key]!
    : AUTH_REDIRECT_ERROR_MESSAGES.Default!
}

export function resolveLoginErrorMessage(error: string | null | undefined, language: 'en' | 'es' = 'en'): string {
  const es = language === 'es'
  if (!error) return es ? 'No pudimos iniciar sesión. Inténtalo de nuevo.' : 'Unable to sign in. Please try again.'
  if (error.includes('SLEEPER_LOOKUP_UNAVAILABLE')) {
    return es ? 'El acceso con Sleeper no está disponible por ahora. Inténtalo en unos minutos.' : 'Sleeper sign-in is temporarily unavailable. Please try again in a moment.'
  }
  // Only reachable with the right password (lib/auth.ts checks it after bcrypt), so saying so
  // discloses nothing.
  if (error.includes('ACCOUNT_SUSPENDED')) {
    return es ? 'Esta cuenta fue suspendida por infringir los términos de uso de AllFantasy. Si crees que es un error, escribe a support@allfantasy.ai.' : ACCOUNT_SUSPENDED_MESSAGE
  }
  // NOTE: SLEEPER_ONLY_ACCOUNT and PASSWORD_NOT_SET intentionally return the
  // generic message below — revealing account existence or auth method is an
  // info-disclosure risk.  Users without a password can recover via reset.
  return es ? 'El usuario, el correo, el teléfono o la contraseña no son correctos.' : 'Invalid username, email, phone, or password.'
}

export function resolveSocialOAuthErrorMessage(
  error: string | null | undefined
): string {
  if (!error) return 'Unable to complete social sign-in. Please try again.'
  const normalized = error.trim().toLowerCase()

  if (
    normalized.includes('access_denied') ||
    normalized.includes('user denied') ||
    normalized.includes('cancelled')
  ) {
    return 'Social sign-in was cancelled. Please try again when you are ready.'
  }

  if (normalized.includes('provider_not_enabled')) {
    return 'This social sign-in provider is not configured right now.'
  }

  if (normalized.includes('missing oauth callback code')) {
    return 'We could not complete social sign-in from the callback. Please try again.'
  }

  if (normalized.includes('supabase_not_configured')) {
    return 'Social sign-in is not configured right now.'
  }

  return error
}

export function resolvePasswordResetErrorMessage(
  errorCode: string | null | undefined
): string {
  const map: Record<string, string> = {
    INVALID_OR_USED_TOKEN: 'Invalid or expired code. Request a new one.',
    EXPIRED_TOKEN: 'Code expired. Request a new one.',
    TOO_MANY_ATTEMPTS: 'Too many incorrect codes. Wait 15 minutes, then request a new one.',
    WEAK_PASSWORD: 'Password must be at least 8 characters with a letter and number.',
    BREACHED_PASSWORD: 'This password has appeared in a known data breach. Please choose a different one.',
    RESET_FAILED: 'Something went wrong. Please try again.',
    MISSING_FIELDS: 'Please complete all required fields.',
  }
  if (!errorCode) return 'Something went wrong.'
  return map[errorCode] ?? errorCode
}
