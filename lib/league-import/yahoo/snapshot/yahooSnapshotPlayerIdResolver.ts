/**
 * The registry read behind `yahooSnapshotPlayerIds.ts`: pasted Yahoo players → our player ids, at
 * import time. Postgres only — no provider is called (the page text was pasted by the commissioner).
 *
 * ⚠ SCOPED TO THE LEAGUE'S OWN PLAYERS, the same two reads the Fantrax NFL linker makes
 * (`linkNflFantraxIdentities.ts`): the exact stored `normalizedName`, then — for names it did not
 * find — the loose read that drops punctuation and a trailing "Jr." on the stored side.
 *
 * ⚠ NEVER THROWS. Resolution improves an import; it is not a condition of it. A failed read leaves
 * every player as pasted (`yahoo-paste:`), which is what an import did before this existed.
 */
import { prisma } from '@/lib/prisma'
import { normalizePlayerName } from '@/lib/team-abbrev'
import { looseNflNameKey, nflNameParts } from '@/lib/player-identity/nflFantraxIdentityPlan'
import { readRowsByLooseName, readRowsBySurname } from '@/lib/player-identity/linkNflFantraxIdentities'
import { declaredSleeperId } from '@/lib/core-app/declaredSleeperId'
import type { YahooImportPayload } from '@/lib/league-import/adapters/yahoo/types'
import {
  applyYahooSnapshotPlayerIds,
  collectYahooConnectedPlayerRefs,
  collectYahooPastePlayerRefs,
  planYahooSnapshotPlayerIds,
  yahooPasteNameKeys,
  type YahooPasteIdentityRow,
  type YahooPastePlayerRef,
  type YahooSnapshotPlayerIdCoverage,
} from './yahooSnapshotPlayerIds'

/**
 * The NFL registry rows these players' names can reach: the exact stored `normalizedName`, then the
 * loose read for names it did not find, then every row with the surname of a name neither found (for
 * the planner's short-name rule). Throws on a failed read; callers decide what that means.
 */
async function readNflIdentityRowsFor(refs: readonly YahooPastePlayerRef[]): Promise<{ rows: YahooPasteIdentityRow[]; surnameRows: YahooPasteIdentityRow[] }> {
  const { exact } = yahooPasteNameKeys(refs)
  const rows: YahooPasteIdentityRow[] = exact.length
    ? await prisma.playerIdentityMap.findMany({
        where: { sport: 'NFL', normalizedName: { in: exact } },
        select: { canonicalName: true, currentTeam: true, position: true, sleeperId: true },
      })
    : []
  const found = new Set(rows.map((r) => looseNflNameKey(normalizePlayerName(r.canonicalName ?? ''))))
  const looseMissing = [...new Set(exact.map((k) => looseNflNameKey(k)).filter((k) => k && !found.has(k)))]
  const looseRows = looseMissing.length ? await readRowsByLooseName(looseMissing) : []
  const foundLoose = new Set(looseRows.map((r) => looseNflNameKey(normalizePlayerName(r.canonicalName ?? ''))))
  const surnames = [...new Set(looseMissing.filter((k) => !foundLoose.has(k)).map((k) => nflNameParts(k).surname).filter(Boolean))]
  const surnameRows = surnames.length ? await readRowsBySurname(surnames) : []
  return { rows: [...rows, ...looseRows], surnameRows }
}

/**
 * NFL players named by name, club and position → their Sleeper ids, by the same rule a pasted Yahoo
 * import uses. For readers holding a roster the import could not resolve (a league pasted before
 * 2026-11-26, or labels in `player_metadata`). Anything not resolved exactly once is absent.
 */
export async function resolveNflPlayerRefs(refs: readonly YahooPastePlayerRef[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (refs.length === 0) return out
  const { rows, surnameRows } = await readNflIdentityRowsFor(refs)
  const { ids } = planYahooSnapshotPlayerIds(refs, rows, surnameRows)
  for (const [id, declared] of ids) {
    const sleeperId = declaredSleeperId(declared)
    if (sleeperId) out.set(id, sleeperId)
  }
  return out
}

type ResolvedPayload = { payload: YahooImportPayload; coverage: YahooSnapshotPlayerIdCoverage | null }

export async function resolveYahooSnapshotPlayerIds(payload: YahooImportPayload): Promise<ResolvedPayload> {
  return resolvePayload('pasted', payload, collectYahooPastePlayerRefs)
}

/** A league read from Yahoo's API: its `470.p.40896` keys → our ids, by the rule a paste uses. */
export async function resolveYahooConnectedPlayerIds(payload: YahooImportPayload): Promise<ResolvedPayload> {
  return resolvePayload('connected', payload, collectYahooConnectedPlayerRefs)
}

async function resolvePayload(
  kind: 'pasted' | 'connected',
  payload: YahooImportPayload,
  collect: (payload: YahooImportPayload) => YahooPastePlayerRef[],
): Promise<ResolvedPayload> {
  try {
    const refs = collect(payload)
    if (refs.length === 0) return { payload, coverage: null }
    const { rows, surnameRows } = await readNflIdentityRowsFor(refs)
    const { ids, coverage } = planYahooSnapshotPlayerIds(refs, rows, surnameRows)
    console.info(
      '[YahooImport] %s player ids: %d seen, %d resolved, %d defences, %d unmatched, %d ambiguous',
      kind,
      coverage.provided,
      coverage.resolved,
      coverage.defenses,
      coverage.unmatched,
      coverage.ambiguous,
    )
    return { payload: applyYahooSnapshotPlayerIds(payload, ids), coverage }
  } catch (error) {
    console.warn('[YahooImport] %s player id resolution skipped:', kind, error instanceof Error ? error.message : 'unknown error')
    return { payload, coverage: null }
  }
}
