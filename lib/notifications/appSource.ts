import { isIosAppUserAgent } from "@/lib/platform/iosApp"

/**
 * Where a request came from: the website, the iOS app, or the Android app.
 *
 * Used only to LABEL internal alerts (support@ signup emails). Both signals can be
 * forged, so never use this to grant or gate anything.
 *
 * - iOS app: the WebView appends `AllFantasyiOS` to its User-Agent (lib/platform/iosApp.ts).
 * - Android app: the Trusted Web Activity has no User-Agent marker; it is detectable only
 *   in the browser, from `document.referrer` on the first load (lib/platform/isTrustedWebActivity.ts).
 *   components/platform/AppSourceCookie.tsx turns that into the `af_app=android` cookie, so the
 *   server sees it on the signup request, including an OAuth callback.
 *
 * Pure and client-safe.
 */
export type AppSource = "web" | "ios_app" | "android_app"

export const APP_SOURCE_COOKIE = "af_app"
export const ANDROID_APP_COOKIE_VALUE = "android"

export const APP_SOURCE_LABEL: Record<AppSource, string> = {
  web: "Website",
  ios_app: "iPhone app (App Store)",
  android_app: "Android app (Google Play)",
}

export function appSourceFrom(input: {
  userAgent: string | null | undefined
  appCookie: string | null | undefined
}): AppSource {
  if (isIosAppUserAgent(input.userAgent)) return "ios_app"
  if (input.appCookie === ANDROID_APP_COOKIE_VALUE) return "android_app"
  return "web"
}
