/**
 * The removal record (./dynastyContraction.ts), with no server imports: read by the team count window
 * (./dynastyExpansion.ts), which the removal itself imports.
 */
/** `League.settings` key: every removal, oldest first. */
export const DYNASTY_CONTRACTION_KEY = 'dynasty_contraction'

export type DynastyContractionRecord = {
  /** The season the teams were removed before. */
  season: number
  rosterIds: string[]
  /** Each removed team's slot in a rookie draft, from where it finished its last season (1 = first pick). */
  ghostSlots: Record<string, number>
  dispersalDraftId: string | null
  finalizedAt: string | null
  /** A not-started rookie draft this removal undid (./redoRookieDraft.ts): created again, by this user, once it is finished. */
  recreateDraftBy?: string | null
}

/** Every removal recorded on the league, oldest first. Pure; malformed entries are dropped. */
export function readDynastyContractions(settings: unknown): DynastyContractionRecord[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const raw = (settings as Record<string, unknown>)[DYNASTY_CONTRACTION_KEY]
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => {
    if (!r || typeof r !== 'object') return []
    const o = r as Record<string, unknown>
    const rosterIds = Array.isArray(o.rosterIds) ? o.rosterIds.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
    if (!Number.isInteger(Number(o.season)) || !rosterIds.length) return []
    const slots: Record<string, number> = {}
    if (o.ghostSlots && typeof o.ghostSlots === 'object' && !Array.isArray(o.ghostSlots)) {
      for (const [id, n] of Object.entries(o.ghostSlots as Record<string, unknown>)) {
        if (Number.isInteger(Number(n)) && Number(n) >= 1) slots[id] = Number(n)
      }
    }
    return [{
      season: Number(o.season),
      rosterIds,
      ghostSlots: slots,
      dispersalDraftId: typeof o.dispersalDraftId === 'string' ? o.dispersalDraftId : null,
      finalizedAt: typeof o.finalizedAt === 'string' ? o.finalizedAt : null,
      recreateDraftBy: typeof o.recreateDraftBy === 'string' ? o.recreateDraftBy : null,
    }]
  })
}

/** Every team ever removed from the league. Pure. */
export function contractedRosterIds(settings: unknown): Set<string> {
  return new Set(readDynastyContractions(settings).flatMap((r) => r.rosterIds))
}

/** The removal still waiting on its dispersal draft, if any. Pure. */
export function pendingContraction(settings: unknown): DynastyContractionRecord | null {
  return readDynastyContractions(settings).find((r) => !r.finalizedAt) ?? null
}
