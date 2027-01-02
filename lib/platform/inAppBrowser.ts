/**
 * Is this page open INSIDE another app (YouTube, Reddit, Instagram…) rather than in a browser?
 *
 * WHY IT MATTERS: Google refuses its sign-in inside another app's built-in browser. Sign-up leads with
 * "Continue with Google", so for most people who tapped an ad the first button on the screen could only
 * fail. Inside an app the sign-up screen opens on the email form instead and offers the real browser.
 *
 * HOW IT IS READ: a real iPhone browser (Safari, Chrome, the Google app, Firefox, DuckDuckGo) always
 * sends BOTH `Mobile/<build>` and `Safari/<number>`. An app's built-in browser drops one of them. Android
 * says it outright with `; wv)`. The names below catch the apps that copy a browser's full line.
 *
 * ⚠ ONLY EVER USE THIS TO REARRANGE A SCREEN. It is a guess from a line the app writes about itself.
 * Nothing may be refused because of it, and the other ways in stay one tap away.
 */
import { isIosAppUserAgent } from "@/lib/platform/iosApp"

export type InAppPlatform = "ios" | "android"

const APP_NAMES =
  /\b(?:FBAN|FBAV|FB_IAB|FBIOS|Instagram|Reddit\/|Reddit-IAB|TikTok|musical_ly|BytedanceWebview|Snapchat|Pinterest\/|LinkedInApp|Twitter for|Line\/|MicroMessenger)/i

export function inAppBrowserPlatform(userAgent: string | null | undefined): InAppPlatform | null {
  const ua = typeof userAgent === "string" ? userAgent : ""
  // Our own iPhone app is a built-in browser too, and has its own sign-in buttons.
  if (!ua || isIosAppUserAgent(ua)) return null
  if (/\b(?:iPhone|iPad|iPod)\b/.test(ua)) {
    const realBrowser = /\bMobile\/\w/.test(ua) && /\bSafari\/\d/.test(ua)
    return !realBrowser || APP_NAMES.test(ua) ? "ios" : null
  }
  if (/\bAndroid\b/.test(ua)) return /; wv\)/.test(ua) || APP_NAMES.test(ua) ? "android" : null
  return null
}

/**
 * The address that asks the phone to open `url` in its own browser.
 *
 * ⚠ NEITHER IS GUARANTEED. Apple does not document the iPhone one, and any app may refuse either, so a
 * button that uses this must also show how to do it by hand.
 */
export function openInBrowserUrl(url: string, platform: InAppPlatform): string {
  if (platform === "ios") return `x-safari-${url}`
  const target = new URL(url)
  const scheme = target.protocol.replace(":", "")
  return `intent://${target.host}${target.pathname}${target.search}#Intent;scheme=${scheme};action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(url)};end`
}
