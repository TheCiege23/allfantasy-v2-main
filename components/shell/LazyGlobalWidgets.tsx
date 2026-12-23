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

/** The page's half of a tapped web push: opens the alert's link in place (see the component). */
export const NotificationTapRouter = dynamic(
  () => import('@/components/notifications/NotificationTapRouter').then((m) => m.NotificationTapRouter),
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

/*
 * Added 2026-12-12 (work order §3.2), same rule: each renders null. The page-view tracker only calls
 * fbq on navigation (fbq itself queues from the inline bootstrap), the partner beacon writes once a
 * day, and the two Spotify widgets are behind NEXT_PUBLIC_MUSIC_WIDGET_ENABLED, which is off — as
 * static imports they were in every page's first download anyway.
 */
export const MetaPixelPageViewTracker = dynamic(
  () => import('@/components/meta/MetaPixelPageViewTracker').then((m) => m.MetaPixelPageViewTracker),
  { ssr: false },
)

export const PartnerActivityBeacon = dynamic(
  () => import('@/components/partner-codes/PartnerActivityBeacon').then((m) => m.PartnerActivityBeacon),
  { ssr: false },
)

export const SpotifyMiniPlayer = dynamic(
  () => import('@/components/spotify/SpotifyMiniPlayer').then((m) => m.SpotifyMiniPlayer),
  { ssr: false },
)

export const FloatingMusicWidget = dynamic(
  () => import('@/components/MusicWidget').then((m) => m.FloatingMusicWidget),
  { ssr: false },
)
