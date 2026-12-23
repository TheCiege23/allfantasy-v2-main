import type { RookieFirsts } from '@/lib/decision-os/trade/leagueAssetRules'

/**
 * What a first-round rookie pick costs, by draft year, on the devy board's own chart (FantasyCalc dynasty, Superflex,
 * 12 teams, PPR). An elite college prospect is priced as one of these (`eliteProspectPick`), so he and the pick a
 * manager would pay for him sit on one scale, and the chart's own price for a later year already holds the wait.
 *
 * The chart splits only the next draft into early, middle and late. A later year's early or middle first is that
 * year's first times the same split.
 *
 * DB-first: the stored chart, never a provider call. Empty when it cannot be read; prospects then keep their cohort price.
 */
type ChartRow = { player: { name?: string | null; position?: string | null }; value: number }

const FIRST = /^(\d{4}) 1st(?: \((Early|Mid|Late)\))?$/i

/** PURE. */
export function rookieFirstsFromChart(players: readonly ChartRow[]): RookieFirsts {
  const years = new Map<number, Partial<Record<'any' | 'early' | 'mid' | 'late', number>>>()
  for (const row of players) {
    if (row.player.position !== 'PICK' || !(row.value > 0)) continue
    const m = FIRST.exec(String(row.player.name ?? '').trim())
    if (!m) continue
    const year = Number(m[1])
    years.set(year, { ...years.get(year), [(m[2] ?? 'any').toLowerCase()]: row.value })
  }
  const split = [...years.entries()].sort(([a], [b]) => a - b).map(([, y]) => y).find((y) => y.any && y.early && y.mid)
  const out = new Map<number, { early: number; mid: number }>()
  for (const [year, y] of years) {
    const early = y.early ?? (y.any && split ? (y.any * split.early!) / split.any! : y.any)
    const mid = y.mid ?? (y.any && split ? (y.any * split.mid!) / split.any! : y.any)
    if (early && mid) out.set(year, { early: Math.round(early), mid: Math.round(mid) })
  }
  return out
}

const KEEP_MS = 10 * 60 * 1000
let kept: { at: number; firsts: Promise<RookieFirsts | undefined> } | null = null

/** Never throws. Undefined when the chart is not on file. Kept ten minutes: a nightly run grades thousands of deals. */
export function loadRookieFirsts(): Promise<RookieFirsts | undefined> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.firsts
  const firsts = (async () => {
    try {
      const { readFantasyCalcValuesFromDb } = await import('@/lib/fantasycalc-db')
      const { players } = await readFantasyCalcValuesFromDb({ isDynasty: true, numQbs: 2, numTeams: 12, ppr: 1 }, { allowStale: true })
      const found = rookieFirstsFromChart(players)
      return found.size ? found : undefined
    } catch {
      return undefined
    }
  })()
  const entry = { at: Date.now(), firsts }
  kept = entry
  // A failed read is not kept, or one bad moment would hide the prices for ten minutes.
  void firsts.then((f) => { if (!f && kept === entry) kept = null })
  return firsts
}
