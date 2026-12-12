'use client'

import dynamic from 'next/dynamic'

/*
 * ⚡ ROOT-LAYOUT WIDGETS THAT DRAW NOTHING ON THE FIRST PAINT, LOADED AFTER THE PAGE IS INTERACTIVE.
 *
 * Every component the root layout imports is in the first JavaScript of EVERY page — /signup, /login
 * and a 404 included — and is parsed and run before the page responds to a tap. These three render
 * nothing until later (a push sheet after sign-in, the music dock once music plays, the iOS app's
 * push registrar inside the app only), so none of them needs to be in that first load. Measured
 * 2026-12-11 (PageSpeed, mobile): a near-empty 404 spent 760 ms blocked, all of it global code.
 *
 * `ssr: false` is safe for exactly this reason: the server and the first client render both draw
 * nothing, so there is no hydration difference. A widget that draws something on the first paint
 * must NOT move here — it would pop in after the page loads.
 *
 * The names match the components they stand for, so the layout still mounts `<IosAppPushRegistrar />`
 * (and __tests__/push/ios-push-registrar-mount.test.ts still finds that mount).
 */
export const IosAppPushRegistrar = dynamic(
  () => import('@/components/notifications/IosAppPushRegistrar').then((m) => m.IosAppPushRegistrar),
  { ssr: false },
)

export const SignInPushSheet = dynamic(
  () => import('@/components/notifications/SignInPushSheet').then((m) => m.SignInPushSheet),
  { ssr: false },
)

export const AppMusicDock = dynamic(
  () => import('@/components/app-music/AppMusicDock').then((m) => m.AppMusicDock),
  { ssr: false },
)
