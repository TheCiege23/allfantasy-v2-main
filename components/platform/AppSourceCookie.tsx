'use client'

import { useEffect } from 'react'
import { ANDROID_APP_COOKIE_VALUE, APP_SOURCE_COOKIE } from '@/lib/notifications/appSource'
import { isTrustedWebActivity } from '@/lib/platform/isTrustedWebActivity'

/**
 * Tells the server a page is running in the Android app (Google Play), so the support@ signup
 * email can say where the account came from. The Android app is only detectable in the browser
 * (lib/platform/isTrustedWebActivity.ts), so the answer goes into a session cookie.
 *
 * A label only: nothing reads this cookie to grant or gate anything. Set when in the app, cleared
 * when not, because the Android app shares Chrome's cookie jar. Renders nothing.
 */
export function AppSourceCookie() {
  useEffect(() => {
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : ''
      if (isTrustedWebActivity()) {
        document.cookie = `${APP_SOURCE_COOKIE}=${ANDROID_APP_COOKIE_VALUE}; Path=/; SameSite=Lax${secure}`
      } else if (document.cookie.includes(`${APP_SOURCE_COOKIE}=`)) {
        document.cookie = `${APP_SOURCE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      }
    } catch {
      /* Cookies blocked: the email just says "Website". */
    }
  }, [])
  return null
}
