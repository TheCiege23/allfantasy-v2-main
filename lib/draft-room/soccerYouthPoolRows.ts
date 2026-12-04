import type { SoccerYouthProspect } from '@/lib/player-identity/soccerYouthProspects'
import { NHL_PROSPECT_SOURCE } from '@/lib/draft-room/nhlProspectPoolRows'

/**
 * Where the soccer youth prospect layer (`lib/player-identity/soccerYouthProspects.ts`) joins a draft board — the
 * soccer twin of `mlbProspectPoolRows.ts`, with the same gate: ONLY A SOCCER ROOKIE DRAFT (`draftModeLabel:
 * 'rookie'` or a `rookies_only` pool, never `veterans_only`). Startup and redraft boards are built as before.
 *
 * ⚠ THE `prospectSource` MARKER IS THE FANTRAX ONE ON PURPOSE. Every surface that badges a prospect
 * (`SleeperPoolTable`, `normalize-draft-player`, `DraftRoomPageClient`) keys on that one literal, so reusing it
 * gives these rows the same "Prospect" badge with no new type threaded through eight files. It means "a
 * prospect from outside our pro pool"; the id prefix (`apifootball:`) says which source. A soccer youth always
 * has a club, so the "Unsigned" label never shows for him.
 */
export function shouldOfferSoccerYouthProspects(input: {
  sport: string | null | undefined
  playerPool: string | null | undefined
  draftModeLabel: string | null | undefined
}): boolean {
  if (String(input.sport ?? '').trim().toUpperCase() !== 'SOCCER') return false
  const pool = String(input.playerPool ?? '').trim().toLowerCase()
  if (pool === 'veterans_only') return false
  return pool === 'rookies_only' || String(input.draftModeLabel ?? '').trim().toLowerCase() === 'rookie'
}

type SoccerYouthRawRow = {
  name: string
  position: string
  team: string | null
  playerId: string
  adp: null
  bye: null
  sport: 'SOCCER'
  yearsExp: 0
  isRookie: true
  prospectSource: typeof NHL_PROSPECT_SOURCE
  poolType?: 'pro'
}

export function soccerYouthRawRows(prospects: readonly SoccerYouthProspect[], useMixedPoolTypeMarkers = false): SoccerYouthRawRow[] {
  return prospects.map((p) => ({
    name: p.name,
    position: p.position,
    team: p.club || null,
    playerId: p.playerId,
    adp: null,
    bye: null,
    sport: 'SOCCER',
    yearsExp: 0,
    isRookie: true,
    prospectSource: NHL_PROSPECT_SOURCE,
    ...(useMixedPoolTypeMarkers ? { poolType: 'pro' as const } : {}),
  }))
}
