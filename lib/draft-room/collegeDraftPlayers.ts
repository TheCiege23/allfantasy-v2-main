/**
 * Which college players a Devy or C2C league can draft: the league's college sport, the conferences it chose, and
 * enough of them for every college round. One query for the draft board and for anything that picks a player for an
 * absent manager, so nobody is offered a player the board does not show.
 */
import { prisma } from '@/lib/prisma'
import { readCollegeConferenceScope } from '@/lib/college/conferenceScope'
import { devySchoolsInScope, loadDevySchoolConferences } from '@/lib/college/devySchoolConferences'
import { currentNcaabRosterEvidence } from '@/lib/devy/ncaabRosterPool'
import { notHeldInLeague } from '@/lib/devy/heldCollegePlayers'
import { draftRoundSide, yearlyCollegeDraftSeason } from '@/lib/draft-defaults/startupCollegeDraft'
import { devyPoolSportForDraftSport } from '@/lib/draft-room/nonNflRookieFields'

const DEVY_POOL_LIMIT = 200
/** College players left on the board when a draft's last college round ends. */
const DEVY_POOL_SPARE = 100

type DraftShape = { rounds?: number | null; teamCount?: number | null; draftModeLabel?: string | null; devyConfig?: unknown; c2cConfig?: unknown }

/**
 * How many college players the board reads: enough for every college round of the draft, with some to spare. A 12-team C2C
 * league drafts 228 (football) or 288 (basketball), past the fixed 200, so its last college rounds had nobody to pick.
 */
export function collegePoolSize(session: DraftShape | null | undefined): number {
  const rounds = Math.max(0, Number(session?.rounds) || 0)
  const collegeRounds = Array.from({ length: rounds }, (_, i) => i + 1).filter((round) => draftRoundSide(session, round) === 'college').length
  return Math.max(DEVY_POOL_LIMIT, collegeRounds * (Number(session?.teamCount) || 0) + DEVY_POOL_SPARE)
}

/**
 * The query, best player first. Null for a sport with no college layer.
 *
 * Football has a real devy ADP (Fantrax). Basketball has none: every NCAAB row's `devyAdp` is null, so ordering by it
 * returned an arbitrary 200 of about 5,500 players. There the order is national recruiting rank
 * (`lib/devy/ncaabProspectProfile.ts`), nulls last, then id so the page is the same on every load.
 *
 * A league can limit its college players to chosen conferences, like a college league (lib/college/conferenceScope.ts).
 * Read as a `school: { in }` list so the page is filled from in-scope players; no filter when there is no scope, or when
 * schools could not be placed. A basketball player is eligible only while a fresh, unambiguous school roster confirms
 * him; a failed read withholds the pool rather than showing old players.
 *
 * A yearly draft (lib/draft-defaults/yearlyCollegeDraft.ts) leaves out everyone a team already holds. Here and not after
 * the read: the best prospects are the held ones, so a page read first and filtered after could come back empty.
 */
export async function collegeDraftPlayerQuery(league: { id?: string; sport: string; settings: unknown }, session: DraftShape | null | undefined) {
  const sport = devyPoolSportForDraftSport(league.sport)
  if (!sport) return null
  const scope = readCollegeConferenceScope(league.settings, sport)
  const schools = scope ? devySchoolsInScope(sport, scope, await loadDevySchoolConferences(sport).catch(() => new Map<string, string>())) : null
  const currentIds = sport === 'NCAAB'
    ? await currentNcaabRosterEvidence(prisma, new Date()).then((evidence) => evidence.athletes.map((athlete) => athlete.id)).catch(() => [])
    : null
  const available = league.id && yearlyCollegeDraftSeason(session) !== null ? await notHeldInLeague(prisma, league.id) : null
  return {
    where: {
      sport, devyEligible: true, graduatedToNFL: false,
      ...(schools ? { school: { in: schools } } : {}),
      ...(currentIds ? { id: { in: currentIds }, source: 'espn_ncaab_roster' } : {}),
      ...(available ?? {}),
    },
    take: collegePoolSize(session),
    orderBy: sport === 'NCAAB' ? [{ recruitingRanking: 'asc' as const }, { id: 'asc' as const }] : { devyAdp: 'asc' as const },
  }
}
