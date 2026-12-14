import { declaredSleeperId } from '@/lib/core-app/declaredSleeperId'
import { teamDefenseSleeperId } from '@/lib/core-app/teamDefenseCrosswalk'
import { espnDefenseTeamAbbreviation } from '@/lib/league-import/espn/espnTeamDefenseIds'
import { resolveNflPlayerRefs } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver'
import { resolvePlayers } from '@/lib/shared-services/player-identity/PlayerIdentityResolver'
import { InMemoryResolutionCache } from '@/lib/shared-services/player-identity/ResolutionCache'
import type { ProviderPlayerRef, ResolutionResult } from '@/lib/shared-services/player-identity/types'

function bridge(ref: ProviderPlayerRef) {
  const id = ref.sourceId
  if (ref.sport !== 'NFL' || !id) return null
  const declared = ref.provider === 'yahoo' ? declaredSleeperId(id) : null
  if (declared && /^\d+$/.test(declared)) return { sid: declared, kind: 'declared' } as const
  if (ref.provider === 'espn') {
    if (!/^-160\d\d$/.test(id) || !espnDefenseTeamAbbreviation(id)) return null
  } else if (ref.provider === 'yahoo') {
    if (!declared && !id.startsWith('yahoo-paste:')) return null
  } else if (ref.provider !== 'fleaflicker') return null
  const sid = teamDefenseSleeperId(ref.provider, {
    playerId: id, playerName: ref.nameHint, position: ref.positionHint, team: ref.teamHint,
  })
  return sid && (!declared || declared === sid) ? { sid, kind: 'defense' } as const : null
}

/** Only accept a bridge to a unique NFL registry row. Keep the original provider and
 * ID for replay. Two different source IDs cannot claim the same player in an import. */
export async function resolveImportPlayers(refs: ProviderPlayerRef[]): Promise<ResolutionResult[]> {
  const cache = new InMemoryResolutionCache()
  const links = refs.map(bridge)
  if (!links.some(Boolean)) return resolvePlayers(refs, { cache })
  const ids = [...new Set(links.flatMap(link => link ? [link.sid] : []))]
  const declared = refs.flatMap((ref, i) => links[i]?.kind === 'declared' && ref.sourceId ? [{
    id: ref.sourceId, name: ref.nameHint ?? '', position: ref.positionHint ?? '', team: ref.teamHint ?? '',
  }] : [])
  const [original, linked, confirmed] = await Promise.all([
    resolvePlayers(refs, { cache }),
    resolvePlayers(ids.map(sourceId => ({ provider: 'sleeper', sport: 'NFL', sourceId })), { cache }),
    declared.length ? resolveNflPlayerRefs(declared) : Promise.resolve(new Map<string, string>()),
  ])
  const registry = new Map(linked.map(r => [r.input.sourceId, r]))
  const refuse = (r: ResolutionResult): ResolutionResult => ({
    ...r, player: null, source: 'unresolved', confidence: 'unresolved',
    diagnostics: { ...r.diagnostics, matchedField: null, reason: 'Conflicting or unverified imported ID.' },
  })
  const results = original.map((r, i): ResolutionResult => {
    const link = links[i]
    if (!link) return r
    const match = registry.get(link.sid)
    const p = match?.player
    if (!p || match?.source !== 'player_identity_map_direct' || p.sport !== 'NFL' ||
        p.providerIds.sleeper !== link.sid || r.diagnostics.tiedCandidates > 1 ||
        (r.confidence === 'direct' && r.player?.canonicalPlayerId !== p.canonicalPlayerId)) return refuse(r)
    if (link.kind === 'defense') {
      if (p.position !== 'DEF' || p.team !== link.sid) return refuse(r)
    } else {
      // Recheck the declared namespace against the same club, name and role rule as the paste importer.
      if (p.position === 'DEF' || confirmed.get(r.input.sourceId ?? '') !== link.sid ||
          (r.player && r.player.canonicalPlayerId !== p.canonicalPlayerId)) return refuse(r)
    }
    return { ...match, input: r.input, source: link.kind === 'defense' ? 'nfl_team_defense' : 'yahoo_declared_sleeper' }
  })
  const claims = new Map<string, Set<string>>()
  for (const r of results) {
    if (!r.player || r.confidence !== 'direct' || !r.input.sourceId) continue
    const key = r.player.canonicalPlayerId
    const set = claims.get(key) ?? new Set<string>()
    set.add(r.input.sourceId)
    claims.set(key, set)
  }
  return results.map(r => r.player && (claims.get(r.player.canonicalPlayerId)?.size ?? 0) > 1 ? refuse(r) : r)
}
