'use client'

/**
 * The league skin on an imported league's settings (Sleeper, Yahoo, ESPN, Fantrax…).
 *
 * Everything else on those screens mirrors the host and is read-only. A skin is AllFantasy's own, so its
 * commissioner picks one here. Same tiles, same save and same plan rule as an AllFantasy league's picker
 * (tabs/SkinTab.tsx). A member is shown it too in the league page's window: "Show league skins" on it is theirs, and free.
 */
import { useEffect, useState } from 'react'
import '@/components/league/league-admin.css' // turns the card's dark-only colours into the page's own, light mode included
import { LeagueSkinCard } from '@/components/league-settings/LeagueSkinCard'
import { useLeagueSettingsSectionAutosave } from '@/hooks/useLeagueSettingsSectionAutosave'
import { savedOr } from '@/lib/league-settings/savedLeagueOverrides'
import { isLeagueCustomSkin, readLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'

export function ImportedLeagueSkin({
  leagueId,
  league,
  canEdit,
  hasAfCommissionerSub,
  cardClassName = '',
  headingHidden,
}: {
  leagueId: string
  /** The league's type fields and its `settings`: the art on the tiles, and the skin that is on now. */
  league: Parameters<typeof LeagueSkinCard>[0]['league'] & { settings?: unknown }
  canEdit: boolean
  hasAfCommissionerSub: boolean
  cardClassName?: string
  headingHidden?: boolean
}) {
  // The page around the card wears the skin. Both pages it sits on read themselves again on this save's
  // `af:league-settings-saved` (LeagueShell; screens/LeagueSettingsScreen on /core).
  const { queuePatch, lastError } = useLeagueSettingsSectionAutosave(leagueId, 'general', { enabled: canEdit })

  // A refused save goes back to the skin the league still has: the card keeps its own pick, so it is mounted again.
  const [refused, setRefused] = useState(0)
  useEffect(() => {
    if (lastError) setRefused((n) => n + 1)
  }, [lastError])

  const saved = savedOr<unknown>(leagueId, 'leagueSkin', readLeagueCustomSkin(league.settings))
  return (
    <LeagueSkinCard
      key={`${leagueId}:${refused}`}
      league={league}
      initial={isLeagueCustomSkin(saved) ? saved : null}
      canEdit={canEdit}
      hasAfCommissionerSub={hasAfCommissionerSub}
      cardClassName={cardClassName}
      headingHidden={headingHidden}
      onSave={(skin) => queuePatch({ leagueSkin: skin ?? 'standard' })}
    />
  )
}
