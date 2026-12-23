'use client'

/**
 * Preview pages only: wraps a harness in the two attributes LeagueShell stamps on a league page, so
 * a commissioner-picked skin (`?custom=<skin>`) can be seen on harnesses that mount a piece of the
 * league page without LeagueShell (the native Pirate and Zombie workspaces, the chat panel).
 *
 * With no `?custom=` it renders its children untouched, so the harness's own tests are unaffected.
 */
import type { CSSProperties, ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import '@/components/league/league-type-skin.css'
import '@/components/league/league-custom-skin.css'
import { LEAGUE_CUSTOM_SKIN_COPY, isLeagueCustomSkin, leagueConceptArtUrl } from '@/lib/league/leagueCustomSkin'

type ArtLeague = Parameters<typeof leagueConceptArtUrl>[0]

export default function SkinPreviewFrame({ type, league, children }: { type: string; league: ArtLeague; children: ReactNode }) {
  const raw = useSearchParams()?.get('custom')
  if (!isLeagueCustomSkin(raw)) return <>{children}</>
  const font = LEAGUE_CUSTOM_SKIN_COPY[raw].fontHref
  return (
    <div
      data-league-skin={type}
      data-league-custom-skin={raw}
      data-testid="skin-preview-frame"
      style={{ '--lcs-art': `url('${leagueConceptArtUrl(league)}')` } as CSSProperties}
    >
      {font ? <link rel="stylesheet" href={font} /> : null}
      {children}
    </div>
  )
}
