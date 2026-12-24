/**
 * Builds visible **`SleeperPoolTable`** column specs from **`buildSleeperPoolStatColumnDefs`**.
 * Keeps RK / PLAYER / ADP / AI ADP / optional BYE fixed; stat section is sport-aware.
 */

import { normalizeToSupportedSport } from '@/lib/sport-scope'
import {
  buildSleeperPoolStatColumnDefs,
  isLikelyIdpFootballPosition,
  type DraftStatColumnDef,
  type DraftStatColumnOptions,
} from '@/lib/draft-room/draftSportStatColumns'

export type SleeperColumnSpec = {
  key: string
  label: string
  width: number
  align: 'left' | 'right'
  title?: string
  statLabel?: string
}

export type SleeperPoolTableLayout = {
  columns: SleeperColumnSpec[]
  statDefs: DraftStatColumnDef[]
  minWidth: number
  showBye: boolean
}

/** Widths match legacy D.2 **`SLEEPER_POOL_TABLE_COLUMNS`** for NFL stat keys. */
const NFL_SLEEPER_STAT_WIDTH: Record<string, number> = {
  pts: 60,
  avg: 56,
  ru_att: 60,
  ru_yds: 64,
  ru_td: 56,
  rec: 52,
  rec_yds: 68,
  rec_td: 60,
  pa_att: 60,
  pa_yds: 68,
  pa_td: 56,
  pa_int: 60,
}

function statColumnWidth(def: DraftStatColumnDef, sport: ReturnType<typeof normalizeToSupportedSport>): number {
  if (sport === 'NFL' || sport === 'NCAAF') {
    return NFL_SLEEPER_STAT_WIDTH[def.key] ?? 58
  }
  return Math.min(78, Math.max(44, 36 + def.label.length * 5))
}

type SleeperPoolTableLayoutExtras = {
  /**
   * Pick label (e.g. "4.16") for the viewer's next pick. When set, a LEFT @ column follows
   * AF ADP with each player's estimated chance of still being on the board there.
   */
  leftAtPickLabel?: string | null
  /**
   * Leave the AF ADP column out. Until AllFantasy has drafts to blend for this pool, every cell is a
   * dash: a whole column of "—" said nothing and cost 66px of the player table.
   */
  hideAfAdp?: boolean
  /**
   * A devy league's college basketball board: NBA DRAFT, RECRUIT and CLASS follow ADP. The board is ordered by
   * the first two, and without them nothing on screen said why one prospect was listed above another.
   */
  prospectColumns?: boolean
}

/** The prospect columns, in the order the board is sorted by. Exported so a test can pin them. */
export const PROSPECT_COLUMNS: readonly SleeperColumnSpec[] = [
  {
    key: 'draftChance',
    label: 'NBA DRAFT',
    width: 86,
    align: 'right',
    title: 'Chance of being picked in the NBA drafts he has left, measured from recruits of his rank and class since 2017. The board is listed in this order.',
    statLabel: 'NBA draft chance',
  },
  {
    key: 'recruitRank',
    label: 'RECRUIT',
    width: 74,
    align: 'right',
    title: 'National recruiting rank in his high-school class (1 is best)',
    statLabel: 'recruiting rank',
  },
  {
    key: 'classYear',
    label: 'CLASS',
    width: 92,
    align: 'right',
    title: 'Year in college',
    statLabel: 'class',
  },
]

export function buildSleeperPoolTableLayout(
  draftSport: string,
  statOpts?: DraftStatColumnOptions,
  extras?: SleeperPoolTableLayoutExtras,
): SleeperPoolTableLayout {
  const sport = normalizeToSupportedSport(draftSport)
  const statDefs = buildSleeperPoolStatColumnDefs(draftSport, statOpts)
  const showBye = sport === 'NFL' || sport === 'NCAAF'

  const base: SleeperColumnSpec[] = [
    {
      key: 'rk',
      label: 'RK',
      width: 44,
      align: 'right',
      title: 'Current rank by selected sort (defaults to ADP rank)',
      statLabel: 'rank',
    },
    {
      key: 'player',
      label: 'PLAYER',
      width: 240,
      align: 'left',
      title: 'Player — click to sort alphabetically',
    },
    {
      key: 'adp',
      label: 'ADP',
      width: 60,
      align: 'right',
      title: 'Average Draft Position',
      statLabel: 'ADP',
    },
    /*
     * TWO ADPs, by design: the market's, and AllFantasy's. AF ADP replaced the AI ADP column — it
     * already contains our own drafts, plus imported-league drafts and the market, so showing both
     * would be the same evidence twice. `aiAdp` stays on the row for Chimmy, Intel and sorting.
     */
  ]

  if (!extras?.hideAfAdp) {
    base.push(
      {
        key: 'afAdp',
        label: 'AF ADP',
        width: 66,
        align: 'right',
        title: 'AllFantasy ADP — market ADP blended with imported-league and AllFantasy drafts',
        statLabel: 'AF ADP',
      },
    )
  }

  if (extras?.leftAtPickLabel) {
    base.push({
      key: 'leftAt',
      label: `LEFT @ ${extras.leftAtPickLabel}`,
      width: 76,
      align: 'right',
      title: `Estimated chance this player is still available at your next pick (${extras.leftAtPickLabel}), from market ADP`,
      statLabel: 'chance available at your next pick',
    })
  }

  if (extras?.prospectColumns) base.push(...PROSPECT_COLUMNS)

  if (showBye) {
    base.push({
      key: 'bye',
      label: 'BYE',
      width: 44,
      align: 'right',
      title: 'NFL bye week',
      statLabel: 'bye week',
    })
  }

  const statCols: SleeperColumnSpec[] = statDefs.map((def) => ({
    key: def.key,
    label: def.label,
    width: statColumnWidth(def, sport),
    align: 'right',
    title: sport === 'NBA' && ['pts', 'reb', 'mpg'].includes(def.key)
      ? `Cached season ${def.key === 'pts' ? 'points' : def.key === 'reb' ? 'rebounds' : 'minutes'} per game`
      : def.label,
    statLabel: sport === 'NBA' && ['pts', 'reb', 'mpg'].includes(def.key)
      ? `${def.key === 'pts' ? 'points' : def.key === 'reb' ? 'rebounds' : 'minutes'} per game`
      : def.label,
  }))

  /*
   * Room v2 (2026-11): the actions come FIRST. At the end of a row they sat past every stat column,
   * so on a laptop or tablet Draft was scrolled off the right edge; the left edge is always on
   * screen, and the stat columns are what scroll.
   */
  const actions: SleeperColumnSpec = {
    key: 'actions',
    label: '',
    width: 160,
    align: 'left',
  }

  const columns = [actions, ...base, ...statCols]
  const minWidth = columns.reduce((sum, c) => sum + c.width, 0)

  return { columns, statDefs, minWidth, showBye }
}

/**
 * Maps PlayerPanel position pills → **`getDraftStatColumnsForSport`** options so the table
 * shows LB/DL defensive columns, MLB pitcher columns, or NHL goalie columns when filtered.
 */
export function sleeperPoolStatOptionsFromPositionFilter(
  draftSport: string,
  positionFilter: string,
): DraftStatColumnOptions {
  const pf = positionFilter.trim()
  if (!pf || pf.toUpperCase() === 'ALL') return {}
  const u = pf.toUpperCase()
  if (['FLEX', 'IDP FLEX', 'OFFENSE', 'SUPER_FLEX', 'SF', 'FLX'].includes(u)) return {}
  const sport = normalizeToSupportedSport(draftSport)
  if (sport === 'MLB' && (u === 'SP' || u === 'RP' || u === 'P')) return { position: pf }
  if (sport === 'NHL' && u === 'G') return { position: 'G' }
  if ((sport === 'NFL' || sport === 'NCAAF') && isLikelyIdpFootballPosition(pf)) return { position: pf }
  return {}
}
