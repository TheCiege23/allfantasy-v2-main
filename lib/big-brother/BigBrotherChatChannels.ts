/**
 * Big Brother specialty chat channel registry.
 *
 * No new Prisma table — channels are virtual. Access is derived on demand
 * from live cycle state (HOH, jury, Have-Nots) + league config. UI consumes
 * this via /api/leagues/[leagueId]/big-brother/channels to decide which
 * rooms to render. Messages posted via the standard league chat API use
 * `metadata.bbChannel = <key>` for client-side filtering.
 */

import { prisma } from '@/lib/prisma'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
import { getExcludedRosterIds } from './bigBrotherGuard'
import { getBigBrotherWeeklyScores } from './BigBrotherScores'

export type BigBrotherChannelKey = 'main' | 'hoh_room' | 'have_nots' | 'jury' | 'nominees'

export interface BigBrotherChannelDefinition {
  key: BigBrotherChannelKey
  label: string
  description: string
  /** Who can read the channel. */
  readRule: 'everyone' | 'members_only'
  /** Who can post in the channel. */
  writeRule: 'everyone' | 'members_only' | 'commissioner_only'
}

export const BIG_BROTHER_CHANNELS: Record<BigBrotherChannelKey, BigBrotherChannelDefinition> = {
  main: {
    key: 'main',
    label: 'Main House',
    description: 'Full-league chat for all houseguests.',
    readRule: 'everyone',
    writeRule: 'everyone',
  },
  hoh_room: {
    key: 'hoh_room',
    label: 'HOH Room',
    description: 'Private strategy room for the current Head of Household.',
    readRule: 'members_only',
    writeRule: 'members_only',
  },
  nominees: {
    key: 'nominees',
    label: 'On the Block',
    description: 'Private room for the week’s nominees.',
    readRule: 'members_only',
    writeRule: 'members_only',
  },
  have_nots: {
    key: 'have_nots',
    label: 'Have-Not Room',
    description: 'Private room for this week’s Have-Nots.',
    readRule: 'members_only',
    writeRule: 'members_only',
  },
  jury: {
    key: 'jury',
    label: 'Jury House',
    description: 'Private deliberation room for jury members.',
    readRule: 'members_only',
    writeRule: 'members_only',
  },
}

export interface BbChannelAccess {
  key: BigBrotherChannelKey
  label: string
  description: string
  canRead: boolean
  canWrite: boolean
  memberRosterIds: string[]
  drawback?: string
}

/**
 * Resolve which BB channels the given user can see + write in, based on
 * live game state. Commissioner gets read access everywhere for moderation.
 */
export async function getAccessibleBbChannels(
  leagueId: string,
  userId: string,
): Promise<BbChannelAccess[]> {
  const [league, roster] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true, season: true } }),
    prisma.roster.findFirst({
      where: { leagueId, platformUserId: userId },
      select: { id: true },
    }),
  ])
  const isCommissioner = league?.userId === userId
  const myRosterId = roster?.id ?? await acceptedCoOwnerRosterId(leagueId, userId)

  const cycle = await prisma.bigBrotherCycle.findFirst({
    where: { leagueId },
    orderBy: { week: 'desc' },
    select: {
      id: true,
      week: true,
      hohRosterId: true,
      nominee1RosterId: true,
      nominee2RosterId: true,
      replacementNomineeRosterId: true,
      tieBreakSeasonPoints: true,
    },
  })
  const jury = await prisma.bigBrotherJuryMember.findMany({
    where: { leagueId },
    select: { rosterId: true },
  })

  const hoh = cycle?.hohRosterId ? [cycle.hohRosterId] : []
  const noms = [cycle?.nominee1RosterId, cycle?.nominee2RosterId, cycle?.replacementNomineeRosterId].filter(
    Boolean,
  ) as string[]

  // Load HOH room guests (invited by the HOH for this cycle).
  const hohRoomGuestRows = cycle
    ? await prisma.bigBrotherHohRoomGuest.findMany({
        where: { cycleId: cycle.id },
        select: { rosterId: true },
      })
    : []
  const hohRoomMembers = [...new Set([...hoh, ...hohRoomGuestRows.map((g) => g.rosterId)])]
  const haveNots = await resolveHaveNotRosterIds({
    leagueId,
    cycleWeek: cycle?.week ?? 1,
    override: (cycle?.tieBreakSeasonPoints as { haveNotOverride?: unknown } | null)?.haveNotOverride,
    hohRosterId: cycle?.hohRosterId ?? null,
    nomineeRosterIds: noms,
  })
  const juryIds = jury.map((j) => j.rosterId)

  const membership: Record<BigBrotherChannelKey, string[]> = {
    main: [],
    hoh_room: hohRoomMembers,
    nominees: noms,
    have_nots: haveNots,
    jury: juryIds,
  }

  const result: BbChannelAccess[] = []
  for (const def of Object.values(BIG_BROTHER_CHANNELS)) {
    const members = membership[def.key]
    const isMember = myRosterId != null && members.includes(myRosterId)
    const canRead =
      def.readRule === 'everyone' ? true : isMember || isCommissioner
    const canWrite =
      def.writeRule === 'everyone'
        ? true
        : def.writeRule === 'commissioner_only'
          ? isCommissioner
          : isMember
    result.push({
      key: def.key,
      label: def.label,
      description: def.description,
      canRead,
      canWrite,
      memberRosterIds: members,
      drawback:
        def.key === 'have_nots'
          ? 'Have-Not drawback: reduced waiver priority and challenge disadvantage for this cycle.'
          : undefined,
    })
  }
  return result
}

/**
 * Public helper: resolve Have-Not roster IDs for a given cycle without needing
 * to run the full channel access check. Used by BigBrotherHaveNotPenaltyService.
 */
export async function resolveHaveNotRosterIdsForCycle(
  leagueId: string,
  cycleId: string,
): Promise<string[]> {
  const cycle = await prisma.bigBrotherCycle.findUnique({
    where: { id: cycleId },
    select: { week: true, hohRosterId: true, nominee1RosterId: true, nominee2RosterId: true, replacementNomineeRosterId: true, tieBreakSeasonPoints: true },
  })
  if (!cycle) return []
  const noms = [cycle.nominee1RosterId, cycle.nominee2RosterId, cycle.replacementNomineeRosterId].filter(
    Boolean,
  ) as string[]
  return resolveHaveNotRosterIds({
    leagueId,
    cycleWeek: cycle.week,
    override: (cycle.tieBreakSeasonPoints as { haveNotOverride?: unknown } | null)?.haveNotOverride,
    hohRosterId: cycle.hohRosterId ?? null,
    nomineeRosterIds: noms,
  })
}

/**
 * The round's Have-Nots: the lowest scores among the teams still in the house that are neither Head of Household nor on
 * the block.
 *
 * 🛑 THEY WERE PICKED BY ID. The scores came from a table nothing fills for these leagues, so everybody scored 0 and the
 * two smallest roster ids were Have-Nots every round, evicted teams included. They come from the same finished week
 * that decided the Head of Household now; before that week is final there are none. The commissioner's own choice wins.
 */
async function resolveHaveNotRosterIds(input: {
  leagueId: string
  cycleWeek: number
  override?: unknown
  hohRosterId: string | null
  nomineeRosterIds: string[]
}): Promise<string[]> {
  const { leagueId, cycleWeek, hohRosterId, nomineeRosterIds } = input
  const [allRosters, evicted, weekScores] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, select: { id: true } }),
    getExcludedRosterIds(leagueId),
    getBigBrotherWeeklyScores(leagueId, cycleWeek),
  ])
  const out = new Set(evicted)
  if (Array.isArray(input.override)) return input.override.filter((id): id is string => typeof id === 'string' && !out.has(id))

  const excluded = new Set<string>([...out, ...(hohRosterId ? [hohRosterId] : []), ...nomineeRosterIds])
  const eligibleRosterIds = allRosters.map((r) => r.id).filter((rid) => !excluded.has(rid))
  const scores = eligibleRosterIds.filter((id) => Number.isFinite(weekScores[id])).map((rosterId) => ({ rosterId, score: weekScores[rosterId]! }))
  if (scores.length === 0) return []

  scores.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    return a.rosterId.localeCompare(b.rosterId)
  })

  const haveNotCount = eligibleRosterIds.length >= 6 ? 2 : 1
  return scores.slice(0, haveNotCount).map((entry) => entry.rosterId)
}
