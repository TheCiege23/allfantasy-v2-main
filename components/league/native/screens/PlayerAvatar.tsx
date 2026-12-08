'use client'

import { useState } from 'react'
import { teamLogoUrl as teamCrestUrl } from '@/lib/core-app/teamLogo'
import { liveLogoOrNull } from '@/lib/sport-teams/knownDeadLogoGuess'
import './native-screens.css'

/**
 * Headshot with the club crest on its corner, for every sport.
 *
 * Headshot falls back to initials. The crest is the passed `teamLogoUrl`, else the registry crest for
 * `sport` + `team` (`lib/core-app/teamLogo` — a known club only, never a guess), else — and also when
 * the crest image fails to load — the team's abbreviation in the same corner chip. So a row always
 * carries its club: a missing image never leaves the corner blank while the team is known.
 */
export function PlayerAvatar({ name, headshotUrl, teamLogoUrl, team, sport, empty }: { name?: string | null; headshotUrl?: string | null; teamLogoUrl?: string | null; team?: string | null; sport?: string | null; empty?: boolean }) {
  // The failed src is remembered, not a boolean, so a different player in the same slot gets a fresh try.
  const [brokenHead, setBrokenHead] = useState<string | null>(null)
  const [brokenCrest, setBrokenCrest] = useState<string | null>(null)
  const initials = (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')
  const teamCode = team?.trim() || null
  const crest = liveLogoOrNull(teamLogoUrl) ?? liveLogoOrNull(registryCrest(sport, teamCode))
  const head = headshotUrl?.trim() || null
  return (
    <span className="nls-pavatar" aria-hidden data-empty={empty || undefined} data-testid="nls-pavatar">
      {head && head !== brokenHead ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={head} alt="" loading="lazy" decoding="async" onError={() => setBrokenHead(head)} />
      ) : (
        <span data-testid="nls-pavatar-initials">{initials}</span>
      )}
      {crest && crest !== brokenCrest ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="nls-pavatar-crest" src={crest} alt="" loading="lazy" decoding="async" onError={() => setBrokenCrest(crest)} data-testid="nls-pavatar-crest" />
      ) : teamCode && !isNoTeamCode(teamCode) ? (
        <span className="nls-pavatar-crest nls-pavatar-crest-text" data-testid="nls-pavatar-crest-abbr">{teamCode.slice(0, 3).toUpperCase()}</span>
      ) : null}
    </span>
  )
}

function registryCrest(sport: string | null | undefined, team: string | null): string | null {
  if (!team || !sport) return null
  try {
    return teamCrestUrl(sport, team)
  } catch {
    return null
  }
}

/** "FA" / "Free Agent" carry no club, so they get no corner chip. */
function isNoTeamCode(team: string): boolean {
  const t = team.trim().toUpperCase()
  return t === 'FA' || t === 'FREE AGENT' || t === 'NONE' || t === '-' || t === '—'
}
