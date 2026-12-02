/**
 * The order next season's teams are handed to the schedule generator. Pure.
 *
 * 🛑 EVERY SEASON PLAYED THE SAME SCHEDULE. `generateSchedule` is a round-robin with no randomness, and the next
 * season's shell cloned last season's teams in the same (id) order — the order year one was built from too. So a
 * dynasty or keeper league met the same opponent in the same week every year (dynasty walkthrough, 2026-12-01).
 * Sleeper reshuffles each season.
 *
 * The order is shuffled with a seed made of the league and the season, so each season gets its own schedule
 * while building the same season twice (a retried rollover) gives the same one. xmur3 → mulberry32, the pair the
 * draft lottery uses (lib/draft-lottery/WeightedDraftLotteryEngine.ts), copied here so this stays free of the
 * database client.
 */
function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return h >>> 0
  }
}

function seeded(seed: string): () => number {
  const next = xmur3(seed)
  next()
  let a = next()
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `items` in this season's schedule order: a Fisher–Yates shuffle seeded by league and season. */
export function seasonScheduleOrder<T>(items: readonly T[], leagueId: string, season: number): T[] {
  const out = [...items]
  const random = seeded(`schedule:${leagueId}:${season}`)
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}
