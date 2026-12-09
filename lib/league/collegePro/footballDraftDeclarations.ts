export const FOOTBALL_DRAFT_DECLARATIONS = 'collegeProFootballDraftDeclarations'

export function nflDeclarationDraftYear(now: Date): number {
  return now.getUTCFullYear() + (now.getUTCMonth() >= 10 ? 1 : 0)
}

export type FootballDraftDeclaration = {
  year: number
  name: string
  position: string
  status: 'declared' | 'undrafted' | 'promoted'
  updatedBy?: string
  updatedAt?: string
  collegeRosterId?: string
  proPlayerId?: string
  source?: string
}

export function readFootballDraftDeclarations(settings: unknown): Record<string, FootballDraftDeclaration> {
  const raw = (settings as Record<string, unknown> | null)?.[FOOTBALL_DRAFT_DECLARATIONS]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const declarations = raw as Record<string, FootballDraftDeclaration>
  return Object.fromEntries(Object.entries(declarations).filter(([id, row]) =>
    /^\d+$/.test(id) && row && Number.isInteger(row.year) &&
    typeof row.name === 'string' && typeof row.position === 'string' &&
    ['declared', 'undrafted', 'promoted'].includes(row.status)
  ))
}

export function pendingFootballDraftDeclarations(sport: unknown, settings: unknown): Set<string> {
  if (sport !== 'NCAAF') return new Set()
  return new Set(Object.entries(readFootballDraftDeclarations(settings)).flatMap(([id, row]) =>
    row.status === 'declared' || row.status === 'undrafted' ? [id] : []
  ))
}
