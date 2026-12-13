import { prisma } from '@/lib/prisma'
import { pickRegistryId } from '@/lib/draft/resolveMissingPickPlayerId'
import { getAllCanonicalTeams } from '@/lib/team-abbrev'
import type { AssignedPlayer } from './RosterAssignmentService'

const clubs = new Map(getAllCanonicalTeams().flatMap(t => [
  [t.abbrev, t.abbrev] as const, [t.fullName.toUpperCase(), t.abbrev] as const,
]))
const token = (value?: string | null) => value?.trim().toUpperCase() ?? ''

type RegistryRow = { sleeperId: string | null; name: string; position: string | null; team: string | null }

/** Only fill an unambiguous, unclaimed player in a newly materialized NFL lineup.
 * The original pick is retained for the audit trail. Existing and eliminated lineups never enter here. */
export function matchDraftLineupIds(picks: AssignedPlayer[], rows: RegistryRow[]) {
  const matches = new Map<AssignedPlayer, string>()
  const claimed = new Set(picks.map(p => p.playerId?.trim()).filter(Boolean))
  const pending = new Map<string, AssignedPlayer[]>()
  for (const p of picks) {
    if (p.playerId?.trim() || (p.assetType && p.assetType !== 'player')) continue
    const team = clubs.get(token(p.team))
    if (!team || !token(p.position) || !token(p.playerName)) continue
    const id = pickRegistryId(p, rows)
    if (!id || claimed.has(id) || !/^\d+$/.test(id)) continue
    // Match the scoring resolver AND require an exact name, position and NFL team.
    if (!rows.some(r => r.sleeperId === id && token(r.name) === token(p.playerName) &&
        token(r.position) === token(p.position) && clubs.get(token(r.team)) === team)) continue
    const group = pending.get(id) ?? []
    group.push(p)
    pending.set(id, group)
  }
  for (const [id, group] of pending) if (group.length === 1) matches.set(group[0]!, id)
  return matches
}

export async function resolveDraftLineupIds(sport: string | null | undefined, picks: AssignedPlayer[]) {
  // This registry uses Sleeper IDs. Other sports use their own ID namespaces.
  if (sport !== 'NFL') return new Map<AssignedPlayer, string>()
  const missing = picks.filter(p => !p.playerId?.trim() && (!p.assetType || p.assetType === 'player'))
  if (!missing.length) return new Map<AssignedPlayer, string>()
  // Include suffix variants in the same read as the exact names, so a namesake
  // cannot disappear from the ambiguity check used by the scoring roster.
  const names = [...new Set(missing.map(p => p.playerName.trim().replace(/\s+(jr\.?|sr\.?|ii|iii|iv|v)$/i, '')).filter(Boolean))]
  if (!names.length) return new Map<AssignedPlayer, string>()
  const rows = await prisma.sportsPlayer.findMany({
    where: { sport: 'NFL', sleeperId: { not: null }, OR: [
      { name: { in: names, mode: 'insensitive' } },
      ...names.map(name => ({ name: { startsWith: name + ' ', mode: 'insensitive' as const } })),
    ] },
    select: { sleeperId: true, name: true, position: true, team: true },
  }).catch(() => {
    // A registry outage must not lose the picks that already have an ID.
    console.warn('[draft] NFL lineup identity lookup unavailable')
    return []
  })
  return matchDraftLineupIds(picks, rows)
}
