'use client'

import type { CSSProperties, ReactNode } from 'react'
import type { CoreShellLeagueLook } from '@/lib/core-app/coreShellLeagueLook'
import { LEAGUE_CUSTOM_SKIN_COPY, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import '@/components/league/league-type-skin.css'
import '@/components/league/league-custom-skin.css'
import './af-core-league-skin.css'

/**
 * A league's skin around the /core shell: the same attributes and art LeagueShell stamps on /league/[id],
 * on a wrapper OUTSIDE `.af-core`, which is where the skin kit's rules expect them.
 *
 * The box is always there (`display: contents`, so it changes no layout) and only its attributes come
 * and go: adding it on the fly would remount the whole shell each time the viewer flips "Show league skins".
 */
export function CoreLeagueSkinFrame({
  look,
  skin,
  children,
}: {
  look: CoreShellLeagueLook | null | undefined
  skin: LeagueCustomSkin | null
  children: ReactNode
}) {
  const on = look && skin ? look : null
  const fontHref = on && skin ? LEAGUE_CUSTOM_SKIN_COPY[skin].fontHref : null
  return (
    <div
      className="contents"
      style={on ? ({ '--lcs-art': `url('${on.artUrl}')` } as CSSProperties) : undefined}
      data-core-league-skin={on ? 'true' : undefined}
      data-league-skin={on?.type}
      data-league-sport={on?.sport ?? undefined}
      data-league-custom-skin={on ? (skin ?? undefined) : undefined}
    >
      {fontHref ? <link rel="stylesheet" href={fontHref} /> : null}
      {children}
    </div>
  )
}

/** The league's own art under the skin's finish, over the league overview. Only while a skin is showing. */
export function CoreLeagueSkinBanner({ look }: { look: CoreShellLeagueLook }) {
  return (
    <div className="af-lsk-hero af-core-skin-banner" data-testid="core-league-skin-banner">
      <div className="af-lsk-hero-copy">
        <span className="af-lsk-hero-kicker">{look.typeLabel}</span>
        <p className="af-lsk-hero-title">{look.name}</p>
      </div>
    </div>
  )
}
