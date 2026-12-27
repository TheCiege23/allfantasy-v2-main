import { normalizePlayerName } from '@/lib/team-abbrev'
import type { SeasonBoard } from '@/lib/sports-data/sleeperMarketService'

/**
 * The NFL draft market as Sleeper publishes it (RotoWire's ADP), read from OUR database.
 *
 * WHY THIS EXISTS. Until 2026-12-27 four of the NFL's ADP "sources" were columns of one committed
 * file, `data/nfl-adp-multiplatform.csv`: a hand-placed export with no 2026 rookie in it, republished
 * every day under that day's date. Chimmy also quoted its Injury column, last filled in March. The app
 * already keeps the live board under `projections:season:v1:<season>`; this reads that instead.
 *
 * `refresh` is for the scheduled importer only. It goes through the board's own reader, which fetches
 * when the saved copy has expired. Every other caller reads the saved row, expired or not, and never
 * reaches the provider.
 *
 * ⚠ WHO IS LEFT OUT, AND WHY. The feed ranks everyone it has ever listed, so men who retired years ago
 * sit inside the top 300 (Colton Dowell, Jarius Wright). They have no team; a player worth drafting
 * does. Defenders are priced only in the separate IDP columns, so they are not on this board either,
 * but their names count as listed for `measureAdpClassCoverage`.
 */

const KEY_PREFIX = 'projections:season:v1:'
const BOARD_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF'])
/** A new season's board starts empty. Below this many priced players last season's is the market. */
const MIN_PRICED_PLAYERS = 150

export type NflMarketAdp = {
  standard: number | null
  halfPPR: number | null
  ppr: number | null
  twoQB: number | null
  dynastyStandard: number | null
  dynastyPPR: number | null
  dynasty2QB: number | null
}
export type NflMarketPlayer = { sleeperId: string; name: string; position: string; team: string; adp: NflMarketAdp }
export type NflMarketBoard = {
  /** The season the feed priced, which is last season's until the new one has a market. */
  season: number
  players: NflMarketPlayer[]
  /** Everyone the feed prices in any column, defenders included. Dates the board; never ranks it. */
  listedNames: string[]
}

export function toNflMarketBoard(raw: unknown): NflMarketBoard | null {
  const board = raw as SeasonBoard | null
  const season = Number(board?.season)
  if (!board?.players || typeof board.players !== 'object' || !Number.isInteger(season)) return null
  const players: NflMarketPlayer[] = []
  const listedNames: string[] = []
  for (const p of Object.values(board.players)) {
    if (!p?.name || !p.adp) continue
    const at = (key: string) => {
      const v = p.adp[key]
      return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
    }
    if (Object.keys(p.adp).some((key) => at(key) !== null)) listedNames.push(p.name)
    if (!p.team || !p.position || !BOARD_POSITIONS.has(p.position)) continue
    const adp: NflMarketAdp = {
      standard: at('adp_std'),
      halfPPR: at('adp_half_ppr'),
      ppr: at('adp_ppr'),
      twoQB: at('adp_2qb'),
      dynastyStandard: at('adp_dynasty_std'),
      dynastyPPR: at('adp_dynasty_ppr'),
      dynasty2QB: at('adp_dynasty_2qb'),
    }
    if (Object.values(adp).every((v) => v === null)) continue
    players.push({ sleeperId: p.playerId, name: p.name, position: p.position, team: p.team, adp })
  }
  return players.length >= MIN_PRICED_PLAYERS ? { season, players, listedNames } : null
}

export async function loadNflMarketBoard(
  options: { refresh?: boolean; now?: Date } = {},
): Promise<NflMarketBoard | null> {
  const year = (options.now ?? new Date()).getFullYear()
  if (options.refresh) {
    const { getSeasonBoard } = await import('@/lib/sports-data/sleeperMarketService')
    const fresh = toNflMarketBoard(await getSeasonBoard(String(year)))
    if (fresh) return fresh
  }
  const { prisma } = await import('@/lib/prisma')
  for (const season of [year, year - 1]) {
    const row = await prisma.sportsDataCache.findUnique({
      where: { cacheKey: `${KEY_PREFIX}${season}` },
      select: { data: true },
    })
    const board = toNflMarketBoard(row?.data)
    if (board) return board
  }
  // Nothing saved for last season (rows are purged a week after they expire): ask for it once.
  if (options.refresh) {
    const { getSeasonBoard } = await import('@/lib/sports-data/sleeperMarketService')
    return toNflMarketBoard(await getSeasonBoard(String(year - 1)))
  }
  return null
}

/** One key per person: name and position, because two feeds can disagree on a traded player's team. */
export const marketPlayerKey = (name: string, position: string | null | undefined) =>
  `${normalizePlayerName(name)}|${String(position ?? '').toUpperCase()}`
