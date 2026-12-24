'use client'

import type { ReactNode } from 'react'
import { useLeagueSkinsHidden } from '@/hooks/useLeagueSkinsHidden'
import { LEAGUE_CUSTOM_SKIN_COPY, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { resolveShownSkin } from '@/lib/league/personalSkin'
import './league-type-skin.css'
import './league-custom-skin.css'
import './hub-skin.css'

/**
 * Puts a picked skin on the Tournament hub or the Survivor island (lib/league/hubSkin.ts reads which one).
 *
 * It stamps the same two attributes LeagueShell does, so the whole skin kit applies: the league TYPE supplies the
 * accent, the skin supplies the `--lcs-*` world, and hub-skin.css hands that world to each hub's own tokens.
 * With no skin it renders the children inside a bare `display: contents` box and changes nothing.
 */
export function HubSkin({
  hub,
  leagueSkin,
  personalSkin = null,
  children,
}: {
  hub: 'tournament' | 'survivor'
  leagueSkin: LeagueCustomSkin | null
  personalSkin?: LeagueCustomSkin | null
  children: ReactNode
}) {
  const [hidden] = useLeagueSkinsHidden()
  const skin = resolveShownSkin({ hidden, leagueSkin, personalSkin })
  const fontHref = skin ? LEAGUE_CUSTOM_SKIN_COPY[skin].fontHref : null
  return (
    <div
      className="contents"
      data-hub-skin={skin ? hub : undefined}
      data-league-skin={skin ? hub : undefined}
      data-league-custom-skin={skin ?? undefined}
    >
      {fontHref ? <link rel="stylesheet" href={fontHref} /> : null}
      {children}
    </div>
  )
}
