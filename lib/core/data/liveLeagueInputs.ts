import { prisma } from '@/lib/prisma'
import { resolveNormalizedLeagueContext } from '@/lib/league-context-engine/resolveNormalizedLeagueContext'
import type { ResolveLeagueContextOptions } from '@/lib/league-context-engine/types'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { loadImportAt } from './archive'

function asRecord(value: unknown): Record<string, unknown> {
  return value && !Array.isArray(value) && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(v => typeof v === 'object' ? asRecord(v).id ?? asRecord(v).playerId : v)
    .filter(v => typeof v === 'string' || typeof v === 'number').map(v => String(v).trim()).filter(v => !!v && v !== '0')
}

export function rosterMembership(value: unknown) {
  const data = asRecord(value)
  const sections = getNormalizedLineupSections(data)
  const listed = [...ids(data.players), ...ids(data.starters), ...ids(data.bench),
    ...ids(data.reserve), ...ids(data.taxi), ...ids(data.ir), ...ids(data.devy),
    ...Object.values(sections).flatMap(ids)]
  const priority = data.waiver_priority ?? data.waiverPriority
  return {
    team: typeof data.source_team_id === 'string' ? data.source_team_id : null,
    players: [...new Set(listed)],
    priority: typeof priority === 'number' ? priority : null,
  }
}

/** The caller must supply a complete eligible pool in the league's ID space.
 * Never report free agents from a partial roster or an unrelated provider. */
export function availablePlayers(rosters: { players: string[] }[], count: number | null | undefined,
  pool?: { platform: string; sport: string; ids: string[] }, platform?: string, sport?: string) {
  if (!count || rosters.length !== count || rosters.some(r => !r.players.length) || !pool ||
    pool.platform !== platform || pool.sport !== sport) return null
  const taken = new Set(rosters.flatMap(r => r.players))
  const eligible = new Set(pool.ids)
  if ([...taken].some(id => !eligible.has(id))) return null
  return [...eligible].filter(id => !taken.has(id))
}

/** Member-only engine input. A historical request goes exclusively through loadImportAt. */
export async function liveLeagueInputs(opts: ResolveLeagueContextOptions,
  pool?: { platform: string; sport: string; ids: string[] }) {
  const access = await resolveNormalizedLeagueContext(opts)
  if (!access.ok) return access
  const { context } = access
  const { leagueId, season, platform, sport } = context
  const [rows, matchups, imported, snapshot] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, orderBy: { id: 'asc' },
      select: { id: true, playerData: true, redraftRosterId: true, faabRemaining: true } }),
    prisma.redraftMatchup.findMany({ where: { leagueId, season: { season } },
      select: { week: true, homeRosterId: true, awayRosterId: true, isMedianMatchup: true },
      orderBy: [{ week: 'asc' }, { id: 'asc' }] }),
    prisma.weeklyMatchup.findMany({ where: { leagueId, seasonYear: season },
      select: { week: true, rosterId: true, matchupId: true, game: true },
      orderBy: [{ week: 'asc' }, { game: 'asc' }, { rosterId: 'asc' }] }),
    loadImportAt({ leagueId, userId: opts.userId, season, asOf: new Date() }),
  ])
  const rosters = rows.map(r => ({
    ...rosterMembership(r.playerData), id: r.id, redraftId: r.redraftRosterId, faab: r.faabRemaining,
  }))
  return { ok: true as const, context, rosters,
    freeAgents: availablePlayers(rosters, context.teamCount, pool, platform, sport),
    schedule: { redraft: matchups, imported, source: snapshot?.schedule ?? [] },
    observedAt: new Date().toISOString(),
  }
}
