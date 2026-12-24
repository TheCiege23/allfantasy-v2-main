/**
 * Maps public concept strings (including aliases) to format-engine ids.
 */

import type { LeagueFormatId } from '@/lib/league/format-engine'
import { kothBaseFromSetup } from '@/lib/king-of-the-hill/rules'

const CONCEPT_TO_FORMAT: Record<string, LeagueFormatId> = {
  redraft: 'redraft',
  dynasty: 'dynasty',
  keeper: 'keeper',
  best_ball: 'best_ball',
  guillotine: 'guillotine',
  survivor: 'survivor',
  tournament: 'tournament',
  devy: 'devy',
  c2c: 'c2c',
  zombie: 'zombie',
  salary_cap: 'salary_cap',
  big_brother: 'big_brother',
  pirate: 'pirate',
  // common aliases / uppercase
  REDRAFT: 'redraft',
  DYNASTY: 'dynasty',
  KEEPER: 'keeper',
  BEST_BALL: 'best_ball',
  GUILLOTINE: 'guillotine',
  SURVIVOR: 'survivor',
  TOURNAMENT: 'tournament',
  DEVY: 'devy',
  C2C: 'c2c',
  ZOMBIE: 'zombie',
  SALARY_CAP: 'salary_cap',
  BIG_BROTHER: 'big_brother',
  PIRATE: 'pirate',
  // product aliases → closest supported format (extend FORMAT_REGISTRY when adding first-class formats)
  pirate_vampire: 'dynasty',
  PIRATE_VAMPIRE: 'dynasty',
  royal: 'dynasty',
  ROYAL: 'dynasty',
  // King of the Hill is a Redraft or a Keeper league with a crown on top (lib/king-of-the-hill/rules.ts).
  // Redraft unless the request's `conceptSetup.kingOfTheHill.baseFormat` names keeper (below).
  king_of_the_hill: 'redraft',
  KING_OF_THE_HILL: 'redraft',
  idp: 'redraft',
  IDP: 'redraft',
  // Survivor Guilly is a redraft shell whose season rules live in SurvivorGuillotineLeague; the
  // create transaction writes them alongside the league (lib/survivor-guillotine/createFit.ts).
  survivor_guillotine: 'redraft',
  SURVIVOR_GUILLOTINE: 'redraft',
}

export interface NormalizedConcept {
  formatId: LeagueFormatId
  /** Extra tags merged into conceptRules (e.g. pirate_vampire flavor on dynasty shell). */
  aliasTags: string[]
}

/**
 * `conceptSetup` is the create request's own. It matters for one concept: a King of the Hill league is
 * built on Redraft or on Keeper, and the request says which. A caller with no request (an import, a
 * defaults lookup) leaves it out and gets the Redraft shell.
 */
export function normalizeConceptToFormat(rawConcept: string | null | undefined, conceptSetup?: unknown): NormalizedConcept | null {
  const key = String(rawConcept ?? '').trim()
  if (!key) return null
  const lower = key.toLowerCase()
  const listed = CONCEPT_TO_FORMAT[key] ?? CONCEPT_TO_FORMAT[lower]
  if (!listed) return null
  const formatId: LeagueFormatId = lower === 'king_of_the_hill' ? kothBaseFromSetup(conceptSetup) : listed

  const aliasTags: string[] = []
  if (lower === 'pirate_vampire' || key === 'PIRATE_VAMPIRE') aliasTags.push('pirate_vampire')
  if (lower === 'royal' || key === 'ROYAL') aliasTags.push('royal')
  if (lower === 'king_of_the_hill') aliasTags.push('king_of_the_hill')
  if (lower === 'idp' || key === 'IDP') aliasTags.push('idp')
  if (lower === 'survivor_guillotine') aliasTags.push('survivor_guillotine')

  return { formatId, aliasTags }
}
