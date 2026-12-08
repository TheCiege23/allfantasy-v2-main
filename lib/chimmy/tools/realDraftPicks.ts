import 'server-only'

import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { canonicalName } from '@/lib/draft-room/player-canonical-identity'
import { CBBD_DRAFT_HISTORY_KEY_PREFIX } from '@/lib/devy/cbbdDraftHistoryIngest'
import { CFBD_DRAFT_PICKS_KEY_PREFIX } from '@/lib/devy/cfbdDraftPicksStore'

const SOURCES = {
  NFL: { prefix: CFBD_DRAFT_PICKS_KEY_PREFIX, label: 'CollegeFootballData', teamField: 'nflTeam', schoolField: 'collegeTeam' },
  NBA: { prefix: CBBD_DRAFT_HISTORY_KEY_PREFIX, label: 'CollegeBasketballData', teamField: 'draftTeam', schoolField: 'sourceTeamLocation' },
} as const

const draftArchive = z.object({
  year: z.number().int(),
  fetchedAt: z.string().datetime(),
  picks: z.array(z.unknown()).max(1_000),
})
const draftPick = z.object({
  name: z.string().trim().min(1).max(160),
  overall: z.number().int().positive(),
  round: z.number().int().nonnegative(),
  position: z.string().trim().max(32).nullish(),
  nflTeam: z.string().trim().max(96).nullish(),
  draftTeam: z.string().trim().max(96).nullish(),
  collegeTeam: z.string().trim().max(96).nullish(),
  sourceTeamLocation: z.string().trim().max(96).nullish(),
})

/** Read recorded real-world selections from existing ingest. The fantasy draft is a separate source. */
export async function buildRealDraftPickContext(args: { sport?: unknown; player?: unknown; year?: unknown; overall?: unknown }) {
  const sport = typeof args.sport === 'string' ? args.sport.trim().toUpperCase() : ''
  if (sport !== 'NFL' && sport !== 'NBA') {
    return 'Stored pro draft lookup covers the NFL and NBA. Ask which of those drafts the user means or say the requested league is unavailable here.'
  }

  const player = typeof args.player === 'string' ? canonicalName(args.player.slice(0, 160)) : ''
  const year = args.year
  const overall = args.overall
  if (year !== undefined && (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > new Date().getUTCFullYear() + 1)) {
    return 'Ask for a valid pro draft year.'
  }
  if (overall !== undefined && (typeof overall !== 'number' || !Number.isInteger(overall) || overall < 1 || overall > 1_000)) {
    return 'Ask for the overall pick number.'
  }
  if (!player && (year === undefined || overall === undefined)) {
    return 'Ask for the full player name or both the draft year and overall pick number.'
  }

  const source = SOURCES[sport]
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: year === undefined ? { startsWith: source.prefix } : source.prefix + year },
    orderBy: { cacheKey: 'desc' },
    take: year === undefined ? 30 : 1,
    select: { cacheKey: true, data: true },
  })
  const archives = rows.flatMap(({ cacheKey, data }) => {
    const parsed = draftArchive.safeParse(data)
    return parsed.success && parsed.data.picks.length > 0 && cacheKey === source.prefix + parsed.data.year ? [parsed.data] : []
  })
  const archiveYears = archives.map((archive) => archive.year).join(', ')
  if (archives.length === 0) {
    return 'No ' + sport + ' draft records are stored' + (year === undefined ? '' : ' for ' + year) + '. State the coverage gap. Do not infer that a player went undrafted.'
  }

  const matches = archives.flatMap((archive) => archive.picks.flatMap((raw) => {
    const parsed = draftPick.safeParse(raw)
    if (!parsed.success) return []
    const pick = parsed.data
    if (player && canonicalName(pick.name) !== player) return []
    if (overall !== undefined && pick.overall !== overall) return []
    return [{ archive, pick }]
  }))
  if (matches.length === 0) {
    return 'No matching ' + sport + ' selection was found in the stored ' + source.label + ' data for ' + archiveYears +
      '. This archive may be incomplete. Do not infer that the player went undrafted or name a drafting team from memory.'
  }

  const lines = matches.slice(0, 6).map(({ archive, pick }) => [
    archive.year + ' ' + sport + ' draft, overall pick ' + pick.overall,
    pick.round > 0 ? 'round ' + pick.round : null,
    pick.name + (pick.position ? ' (' + pick.position + ')' : ''),
    pick[source.teamField] ? 'selected by ' + pick[source.teamField] : 'drafting team unavailable',
    pick[source.schoolField] ? 'from ' + pick[source.schoolField] : null,
    'source ' + source.label + ', stored ' + archive.fetchedAt.slice(0, 10),
  ].filter(Boolean).join(' · '))

  return [
    ...(matches.length > 1 ? ['Multiple stored picks match. Ask for the year, position, or overall pick to distinguish them.'] : []),
    ...lines,
    'This reports the team credited with making the selection. The archive does not establish prior pick ownership or the player’s current team.',
  ].join('\n')
}
