import type { NflMarketBoard } from './adp/nflMarketBoard'
import { normalizePlayerName } from './team-abbrev'

export interface MultiPlatformADP {
  rank: number
  name: string
  team: string
  position: string
  redraft: {
    fantrax: number | null
    sleeper: number | null
    espn: number | null
    mfl: number | null
    nffc: number | null
  }
  twoQB: {
    sleeper: number | null
  }
  dynasty: {
    sleeper: number | null
  }
  dynasty2QB: {
    sleeper: number | null
  }
  aav: {
    mfl: number | null
    espn: number | null
  }
  health: {
    status: string | null
    injury: string | null
  }
  consensus: number | null
  platformCount: number
  adpSpread: number | null
}

export type ADPFormat = 'redraft' | 'dynasty' | 'dynasty-2qb' | '2qb'

export interface ADPConsensus {
  rank: number
  name: string
  team: string
  position: string
  format: ADPFormat
  consensusADP: number
  platformCount: number
  spread: number
  tier: string
  bestPlatformADP: number
  worstPlatformADP: number
  dynastyADP: number | null
  dynasty2QBADP: number | null
  aav: number | null
  healthStatus: string | null
  injury: string | null
}

/*
 * The board is the live Sleeper market saved in our database (`lib/adp/nflMarketBoard.ts`), not a file.
 * The lookups below are synchronous, so an async caller loads it first with `primeMultiPlatformADP()`.
 * Unloaded, every lookup answers "not ranked", which each caller already handles.
 *
 * The feed is one market, so `fantrax`, `espn`, `mfl` and `nffc` stay null, `platformCount` is 1 and
 * there is no spread. It carries no auction values and no health: injuries come from the injury feed.
 */
let cache: MultiPlatformADP[] = []
let loadedAt = 0
let nextTryAt = 0
let loading: Promise<void> | null = null
const BOARD_TTL_MS = 60 * 60 * 1000
const RETRY_MS = 60 * 1000

export function toMultiPlatformADP(board: NflMarketBoard): MultiPlatformADP[] {
  const priced = board.players.map((p) => {
    const redraft = p.adp.ppr ?? p.adp.halfPPR ?? p.adp.standard
    return { p, redraft }
  })
  priced.sort((a, b) => (a.redraft ?? Infinity) - (b.redraft ?? Infinity) || a.p.name.localeCompare(b.p.name))
  return priced.map(({ p, redraft }, index) => ({
    rank: redraft === null ? 9999 : index + 1,
    name: p.name,
    team: p.team,
    position: p.position,
    redraft: { fantrax: null, sleeper: redraft, espn: null, mfl: null, nffc: null },
    twoQB: { sleeper: p.adp.twoQB },
    dynasty: { sleeper: p.adp.dynastyPPR ?? p.adp.dynastyStandard },
    dynasty2QB: { sleeper: p.adp.dynasty2QB },
    aav: { mfl: null, espn: null },
    health: { status: null, injury: null },
    consensus: redraft,
    platformCount: redraft === null ? 0 : 1,
    adpSpread: null,
  }))
}

/** Loads the board, at most once an hour per process. Never throws: a failed load keeps the last one. */
export async function primeMultiPlatformADP(): Promise<void> {
  const now = Date.now()
  if (now - loadedAt < BOARD_TTL_MS || now < nextTryAt) return
  loading ??= (async () => {
    try {
      const { loadNflMarketBoard } = await import('./adp/nflMarketBoard')
      const board = await loadNflMarketBoard()
      if (!board) throw new Error('no saved board')
      cache = toMultiPlatformADP(board)
      nameIndex.clear()
      loadedAt = Date.now()
    } catch (err) {
      nextTryAt = Date.now() + RETRY_MS
      console.warn('[MULTI-ADP] market board not loaded:', err instanceof Error ? err.message : err)
    } finally {
      loading = null
    }
  })()
  await loading
}

export function loadMultiPlatformADP(): MultiPlatformADP[] {
  return cache
}

const nameIndex = new Map<string, MultiPlatformADP[]>()

function ensureNameIndex() {
  if (nameIndex.size > 0) return
  const players = loadMultiPlatformADP()
  for (const p of players) {
    const key = normalizePlayerName(p.name)
    const existing = nameIndex.get(key) || []
    existing.push(p)
    nameIndex.set(key, existing)
  }
}

/**
 * The board's entry for a name ONLY when the board holds exactly one player by that name.
 *
 * `findMultiADP(name)` falls back to the first candidate, which is a guess the moment the board
 * carries namesakes (it lists Byron Young LB/LAR and DT/PHI, and Lamar Jackson QB/BAL and CB).
 * Use this where the entry is evidence of WHO the name means rather than a value lookup.
 */
export function findUniqueMultiADP(name: string): MultiPlatformADP | null {
  ensureNameIndex()
  const candidates = nameIndex.get(normalizePlayerName(name))
  return candidates && candidates.length === 1 ? candidates[0] : null
}

export function findMultiADP(name: string, position?: string, team?: string): MultiPlatformADP | null {
  ensureNameIndex()
  const key = normalizePlayerName(name)
  const candidates = nameIndex.get(key)
  if (!candidates || candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0]

  if (position) {
    const posMatch = candidates.find(c => c.position === position)
    if (posMatch) return posMatch
  }
  if (team) {
    const teamMatch = candidates.find(c => c.team === team)
    if (teamMatch) return teamMatch
  }
  return candidates[0]
}

export function getConsensusADP(name: string, position?: string, team?: string, format: ADPFormat = 'redraft'): ADPConsensus | null {
  const entry = findMultiADP(name, position, team)
  if (!entry) return null

  let primaryADP: number | null
  let values: number[]
  let platformCount: number
  let spread: number

  if (format === 'dynasty') {
    primaryADP = entry.dynasty.sleeper
    values = primaryADP !== null ? [primaryADP] : []
    platformCount = primaryADP !== null ? 1 : 0
    spread = 0
  } else if (format === 'dynasty-2qb') {
    primaryADP = entry.dynasty2QB.sleeper
    values = primaryADP !== null ? [primaryADP] : []
    platformCount = primaryADP !== null ? 1 : 0
    spread = 0
  } else if (format === '2qb') {
    primaryADP = entry.twoQB.sleeper
    values = primaryADP !== null ? [primaryADP] : []
    platformCount = primaryADP !== null ? 1 : 0
    spread = 0
  } else {
    values = [
      entry.redraft.fantrax,
      entry.redraft.sleeper,
      entry.redraft.espn,
      entry.redraft.mfl,
      entry.redraft.nffc,
    ].filter(v => v !== null) as number[]
    platformCount = values.length
    primaryADP = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null
    spread = values.length >= 2 ? Math.max(...values) - Math.min(...values) : 0
  }

  const bestADP = values.length > 0 ? Math.min(...values) : 9999
  const worstADP = values.length > 0 ? Math.max(...values) : 9999
  const consensusValue = primaryADP ?? entry.consensus ?? 9999

  let tier = 'Undrafted'
  if (consensusValue < 9999) {
    if (consensusValue <= 12) tier = 'Elite (Round 1)'
    else if (consensusValue <= 24) tier = 'Tier 1 (Round 2)'
    else if (consensusValue <= 48) tier = 'Tier 2 (Rounds 3-4)'
    else if (consensusValue <= 72) tier = 'Tier 3 (Rounds 5-6)'
    else if (consensusValue <= 120) tier = 'Tier 4 (Rounds 7-10)'
    else if (consensusValue <= 180) tier = 'Tier 5 (Rounds 11-15)'
    else tier = 'Late Round / Bench'
  }

  const aav = entry.aav.mfl ?? entry.aav.espn ?? null

  return {
    rank: entry.rank,
    name: entry.name,
    team: entry.team,
    position: entry.position,
    format,
    consensusADP: consensusValue,
    platformCount,
    spread,
    tier,
    bestPlatformADP: bestADP,
    worstPlatformADP: worstADP,
    dynastyADP: entry.dynasty.sleeper,
    dynasty2QBADP: entry.dynasty2QB.sleeper,
    aav,
    healthStatus: entry.health.status,
    injury: entry.health.injury,
  }
}

export function getMultiPlatformADPForPlatform(
  name: string,
  platform: 'fantrax' | 'sleeper' | 'espn' | 'mfl' | 'nffc',
  position?: string,
  team?: string
): number | null {
  const entry = findMultiADP(name, position, team)
  if (!entry) return null
  return entry.redraft[platform]
}

export function getDynastyADP(
  name: string,
  is2QB: boolean = false,
  position?: string,
  team?: string
): number | null {
  const entry = findMultiADP(name, position, team)
  if (!entry) return null
  return is2QB ? entry.dynasty2QB.sleeper : entry.dynasty.sleeper
}

export function getHealthReport(name: string, position?: string, team?: string): { status: string | null; injury: string | null } | null {
  const entry = findMultiADP(name, position, team)
  if (!entry) return null
  if (!entry.health.status && !entry.health.injury) return null
  return entry.health
}

export function getTopPlayers(limit: number = 100, position?: string): ADPConsensus[] {
  const players = loadMultiPlatformADP()
  let filtered = players.filter(p => p.consensus !== null)
  if (position) {
    filtered = filtered.filter(p => p.position === position)
  }
  filtered.sort((a, b) => (a.consensus ?? 9999) - (b.consensus ?? 9999))
  return filtered.slice(0, limit).map(p => getConsensusADP(p.name, p.position, p.team)!)
}

export function getADPDisagreements(minSpread: number = 30): ADPConsensus[] {
  const players = loadMultiPlatformADP()
  return players
    .filter(p => (p.adpSpread ?? 0) >= minSpread && p.platformCount >= 3)
    .sort((a, b) => (b.adpSpread ?? 0) - (a.adpSpread ?? 0))
    .map(p => getConsensusADP(p.name, p.position, p.team)!)
}

export function clearMultiADPCache(): void {
  cache = []
  loadedAt = 0
  nextTryAt = 0
  nameIndex.clear()
}
