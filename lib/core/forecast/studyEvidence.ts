import { normalizeNflTeam } from '@/lib/redraft/lineupLock'
import {
  canonicalTeamDefenseId, normalizeNflTeamDefenseWeeklyStats, normalizeNflWeeklyStats,
  teamAbbrevFromDefPlayerId,
} from '@/lib/scoring-runtime/nflStatNormalization'
import { object } from './scoringDifferences'

type Member = { playerId: string; team: string | null; position: string; playerName: string }
type Identity = { sleeperId: string | null; canonicalName: string; currentTeam: string | null; position: string | null }
type Catalog = { externalId: string; team: string | null; position: string | null; name: string; status?: string | null }

const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// The roster can hold either form. Only weekly scores use the synthetic defense key.
export function studyKeys(p: Member) {
  const defense = p.position === 'DEF' ? canonicalTeamDefenseId(p.playerId, p.position) : null
  const id = teamAbbrevFromDefPlayerId(defense) ?? p.playerId
  return { id, scoreId: defense ?? id }
}

export function verifyStudyIdentity(p: Member, people: Identity[], catalog: Catalog[]) {
  const { id } = studyKeys(p)
  const person = people[0]
  const name = normalized(p.playerName)
  const team = normalizeNflTeam(p.team)
  if (!name || !team || people.length !== 1 || person.sleeperId !== id ||
    person.position !== p.position || normalizeNflTeam(person.currentTeam) !== team ||
    (p.position === 'DEF' && (!/^[A-Z]{2,3}$/.test(id) || normalizeNflTeam(id) !== team))) return false
  if (normalized(person.canonicalName) === name) return true

  // A shortened first name needs an exact fresh Sleeper catalog match for the same
  // ID, name, team and position. A shared surname or prefix alone never suffices.
  const entry = catalog[0]
  const parts = (s: string) => s.trim().split(/\s+/).map(normalized)
  const [first, ...last] = parts(p.playerName)
  const [full, ...surname] = parts(person.canonicalName)
  return catalog.length === 1 && entry.externalId === id && entry.position === p.position &&
    normalizeNflTeam(entry.team) === team && normalized(entry.name) === name &&
    first.length >= 3 && full.startsWith(first) && !!last.join('') && last.join('') === surname.join('')
}

export type Candidate = {
  id: string; week: number; stats: unknown; archive: unknown
}

// A later redraft sync can reopen an individual weekly row after the provider's
// correction window. Compare two stored observations of the same provider line.
// These samples belong only to a separate sensitivity check, never to league scores.
export function corroboratedStats(row: Candidate, position: string) {
  const entry = object(row.archive)
  const archived = object(entry.stats)
  const stored = object(row.stats)
  if (entry.playerId !== row.id || entry.position !== position || archived.gp !== 1 ||
    'provider_stat_row' in stored || 'provider_stat_row' in archived ||
    !Object.values(stored).every(Number.isFinite) || !Object.values(archived).every(Number.isFinite)) return null
  const normalize = position === 'DEF' ? normalizeNflTeamDefenseWeeklyStats : normalizeNflWeeklyStats
  const a = normalize(stored)
  const b = normalize(archived)
  const keys = Object.keys(a)
  if (!keys.length || keys.length !== Object.keys(b).length || keys.some(k => a[k] !== b[k])) return null
  return a
}

type Injury = {
  playerId: string | null; playerName: string; team: string | null; position: string | null; status: string | null
}

// Context for missing next-week lines only. A current designation is not a
// next-week scratch. Neither a zero projection nor a lineup change follows.
export function missingLineContext(missing: Member[], catalog: Catalog[], reports: Injury[]) {
  const counts = { currentlyOut: 0, catalogInactive: 0, unknown: 0 }
  for (const p of missing) {
    const { id } = studyKeys(p)
    const matches = (team: string | null, name: string, position: string | null) =>
      position === p.position && normalizeNflTeam(team) === normalizeNflTeam(p.team) &&
      normalized(name) === normalized(p.playerName)
    const injuries = reports.filter(r => r.playerId === id && matches(r.team, r.playerName, r.position))
    const players = catalog.filter(c => c.externalId === id && matches(c.team, c.name, c.position))
    if (injuries.length === 1 && ['IR', 'OUT'].includes(injuries[0].status?.toUpperCase() ?? '')) {
      counts.currentlyOut++
    } else if (!injuries.length && players.length === 1 && players[0].status?.toUpperCase() === 'INACTIVE') {
      counts.catalogInactive++
    } else counts.unknown++
  }
  return counts
}
