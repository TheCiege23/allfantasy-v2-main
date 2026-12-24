/**
 * School crests for DRAFTED college prospects.
 *
 * The player pool gives an undrafted prospect his school's stored crest (see the end of
 * `draftPoolTeamLogos.ts`). Once he is drafted, every surface draws him from the PICK: the board
 * tile, the "picked" banner, the chat card and the roster lists. The pick carried no crest, so each
 * of those fell back to the static registry's guess — an address built from the school's name
 * (`.../teamlogos/nba/500/tennessee volunteers.png`, a real 404) — and then to three letters cut
 * from that name ("TEN", "UCO", "ST."). This module puts the same stored crest on the pick.
 *
 * 🛑 A PRO pick is never looked up under the college sport. A club's abbreviation can equal a
 * school's short name ("MIA"), and a wrong crest is worse than the letters. So the lookup is gated
 * on the pick being a college pick, which the server already knows three ways:
 *
 *   1. how the pick was stored — `assetType` `devy_pick` / `c2c_college`, written by
 *      `PickSubmissionService` for a verified college player;
 *   2. the player's id — an ESPN college basketball id carries its own prefix;
 *   3. the round — a devy round and a C2C college round accept college players only, and a draft
 *      labelled `college` is nothing but those. This is the one that covers a clock auto-pick in a
 *      football devy league, which is stored with the default `assetType` of `player`.
 *
 * A promoted prospect (`source: 'promoted_devy'`) is on a pro club by then and is never asked about.
 */
import { ESPN_NCAAB_DEVY_ID_PREFIX } from '@/lib/devy/ncaabRosterEvidence'
import { loadCollegeSchoolLogoResolver } from '@/lib/draft-room/draftPoolTeamLogos'
import { devyPoolSportForDraftSport } from '@/lib/draft-room/nonNflRookieFields'

/** The fields of a stored pick this module reads. A `DraftPick` row satisfies it as it is. */
export type SchoolCrestPick = {
  round: number
  team: string | null
  playerId?: string | null
  assetType?: string | null
  source?: string | null
}

/** Which rounds of a draft take college players only. */
export type CollegeRounds = {
  /** Every round: the draft itself is a college draft. */
  all: boolean
  rounds: ReadonlySet<number>
}

const NO_COLLEGE_ROUNDS: CollegeRounds = { all: false, rounds: new Set<number>() }

/** Draft labels whose every pick is a college player. */
const ALL_COLLEGE_LABELS = new Set(['college', 'startup_college'])

function enabledRounds(config: unknown, key: 'devyRounds' | 'collegeRounds'): number[] {
  if (!config || typeof config !== 'object') return []
  const cfg = config as Record<string, unknown>
  if (cfg.enabled !== true) return []
  const rounds = cfg[key]
  return Array.isArray(rounds) ? rounds.filter((r): r is number => typeof r === 'number' && Number.isFinite(r)) : []
}

/** The college-only rounds of a draft session, from its label and its devy / C2C settings. */
export function collegeRoundsOfSession(session: {
  draftModeLabel?: string | null
  devyConfig?: unknown
  c2cConfig?: unknown
}): CollegeRounds {
  return {
    all: ALL_COLLEGE_LABELS.has(String(session.draftModeLabel ?? '').trim().toLowerCase()),
    rounds: new Set<number>([
      ...enabledRounds(session.devyConfig, 'devyRounds'),
      ...enabledRounds(session.c2cConfig, 'collegeRounds'),
    ]),
  }
}

/** True when a stored pick is a college player still at his school. */
export function isCollegeDraftPick(pick: SchoolCrestPick, collegeRounds: CollegeRounds = NO_COLLEGE_ROUNDS): boolean {
  if (pick.source === 'promoted_devy') return false
  if (pick.assetType === 'devy_pick' || pick.assetType === 'c2c_college') return true
  if (String(pick.playerId ?? '').startsWith(ESPN_NCAAB_DEVY_ID_PREFIX)) return true
  // Only a player pick: a round can also hold a traded slot or a dispersal asset, which has no school.
  if (pick.assetType && pick.assetType !== 'player') return false
  return collegeRounds.all || collegeRounds.rounds.has(pick.round)
}

/** A pick → its school's stored crest, or null. Null for every pro pick, without a lookup. */
export type SchoolCrestForPick = (pick: SchoolCrestPick) => string | null

const NO_CREST: SchoolCrestForPick = () => null

/**
 * The crest lookup for one draft's picks.
 *
 * Reads nothing unless the draft's sport has a college layer AND at least one pick is a college
 * pick, so a redraft room's snapshot pays for none of this. The crests themselves come from
 * `loadCollegeSchoolLogoResolver`, which is cached per sport for ten minutes — this runs on every
 * snapshot, and a snapshot is built on every poll. Never throws: a draft room must open without crests.
 */
export async function loadSchoolCrestForPicks(input: {
  sport: string | null | undefined
  picks: readonly SchoolCrestPick[]
  collegeRounds: CollegeRounds
}): Promise<SchoolCrestForPick> {
  const collegeSport = devyPoolSportForDraftSport(String(input.sport ?? ''))
  if (!collegeSport) return NO_CREST
  const { collegeRounds } = input
  if (!input.picks.some((p) => isCollegeDraftPick(p, collegeRounds))) return NO_CREST
  let resolveSchool: (team: string | null | undefined) => string | null
  try {
    resolveSchool = await loadCollegeSchoolLogoResolver(collegeSport)
  } catch {
    return NO_CREST
  }
  return (pick) => (isCollegeDraftPick(pick, collegeRounds) ? resolveSchool(pick.team) : null)
}
