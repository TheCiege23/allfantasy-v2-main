/**
 * C2C multi-source merge: stitches a pro-side and a college-side canonical
 * import bundle into a single unified roster set by manager identity.
 *
 * Match order:
 * Reserve unambiguous commissioner overrides first, then match a name only
 * when exactly one team remains on either side for that name.
 *
 * Unmatched managers are returned in `unmatched` for the commissioner UI
 * to reconcile before commit.
 */

import type { NormalizedRoster, NormalizedImportResult, C2CImportSource } from './types'

interface MergedPlayerInfo {
  playerId: string
  name: string
  position: string
  team: string
}

export interface MergedC2CRoster {
  mergedKey: string
  displayName: string
  proTeamName: string | null
  collegeTeamName: string | null
  proPlayers: MergedPlayerInfo[]
  collegePlayers: MergedPlayerInfo[]
  proSource: { provider: string; teamId: string }
  collegeSource: { provider: string; teamId: string }
}

interface MergeResult {
  merged: MergedC2CRoster[]
  unmatched: {
    pro: NormalizedRoster[]
    college: NormalizedRoster[]
  }
}

function normalizeName(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim()
}

function applyDepthCap(ids: string[], depth: number | 'all'): string[] {
  if (depth === 'all') return ids
  if (!Number.isFinite(depth) || depth <= 0) return []
  return ids.slice(0, depth)
}

function hydratePlayers(
  ids: string[],
  map: Record<string, { name: string; position: string; team: string }>,
): MergedPlayerInfo[] {
  return ids.map((id) => {
    const info = map[id]
    return {
      playerId: id,
      name: info?.name ?? id,
      position: info?.position ?? 'UNK',
      team: info?.team ?? '',
    }
  })
}

export function mergeC2CSources(args: {
  pro: NormalizedImportResult
  proSource: C2CImportSource
  college: NormalizedImportResult
  collegeSource: C2CImportSource
  /** Optional commissioner override: `${pro.source_team_id}` → `${college.source_team_id}`. */
  manualManagerMap?: Record<string, string>
}): MergeResult {
  const { pro, college, proSource, collegeSource, manualManagerMap = {} } = args

  const collegeByTeamId = new Map(college.rosters.map((r) => [r.source_team_id, r]))
  const nameOf = (r: NormalizedRoster) => normalizeName(r.owner_name) || normalizeName(r.team_name)
  const overrides = new Map<string, number>()
  for (const roster of pro.rosters) {
    const id = manualManagerMap[roster.source_team_id]
    if (id) overrides.set(id, (overrides.get(id) ?? 0) + 1)
  }
  const collegeByName = new Map<string, NormalizedRoster[]>()
  for (const r of college.rosters) {
    const key = nameOf(r)
    if (key && !overrides.has(r.source_team_id)) collegeByName.set(key, [...(collegeByName.get(key) ?? []), r])
  }
  const proNameCount = new Map<string, number>()
  for (const roster of pro.rosters) {
    const key = nameOf(roster)
    if (!manualManagerMap[roster.source_team_id] && key) proNameCount.set(key, (proNameCount.get(key) ?? 0) + 1)
  }

  const merged: MergedC2CRoster[] = []
  const usedProTeamIds = new Set<string>()
  const usedCollegeTeamIds = new Set<string>()

  for (const proRoster of pro.rosters) {
    const overrideId = manualManagerMap[proRoster.source_team_id]
    const candidates = collegeByName.get(nameOf(proRoster))
    const match = overrideId
      ? overrides.get(overrideId) === 1 ? collegeByTeamId.get(overrideId) : undefined
      : candidates?.length === 1 && proNameCount.get(nameOf(proRoster)) === 1 ? candidates[0] : undefined
    if (!match || usedCollegeTeamIds.has(match.source_team_id)) continue
    usedProTeamIds.add(proRoster.source_team_id)
    usedCollegeTeamIds.add(match.source_team_id)

    const proIds = applyDepthCap(proRoster.player_ids, proSource.rosterDepth)
    const collegeIds = applyDepthCap(match.player_ids, collegeSource.rosterDepth)
    merged.push({
      mergedKey: `${proRoster.source_team_id}::${match.source_team_id}`,
      displayName: proRoster.owner_name || proRoster.team_name,
      proTeamName: proRoster.team_name,
      collegeTeamName: match.team_name,
      proPlayers: hydratePlayers(proIds, pro.player_map),
      collegePlayers: hydratePlayers(collegeIds, college.player_map),
      proSource: { provider: proSource.provider, teamId: proRoster.source_team_id },
      collegeSource: { provider: collegeSource.provider, teamId: match.source_team_id },
    })
  }

  return {
    merged,
    unmatched: {
      pro: pro.rosters.filter((r) => !usedProTeamIds.has(r.source_team_id)),
      college: college.rosters.filter((r) => !usedCollegeTeamIds.has(r.source_team_id)),
    },
  }
}
