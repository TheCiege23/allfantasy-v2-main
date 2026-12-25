/**
 * College basketball prospects who turned pro: drafted by an NBA team, or signed by one after going undrafted.
 *
 * Football's classifier (`classifyDraftStatus`) marks a college player the day the NFL drafts him, and the rights
 * lifecycle (`syncDraftedStatus`) then moves a manager's rights to "drafted, rights held". Basketball had the
 * second half and no first: nothing ever marked an NCAAB row as drafted, so no held prospect could graduate.
 *
 * This is that first half. It reads the stored NBA draft (`cbbd:draft-picks:v1:<year>`, written by
 * lib/devy/cbbdDraftPicksStore.ts, where each college pick carries his ESPN athlete id) and marks the matching
 * `DevyPlayer` row (`espn:ncaab:<espnId>`). The match is by id. Nothing is matched by name.
 *
 * ⚠ THE NBA STATE IS `devyEligible: false` + `draftStatus: 'drafted'`, WITH `graduatedToNFL` LEFT FALSE. That is
 * the predicate `syncDraftedStatus` already reads for NBA (DevyLifecycleAutomation.ts) and the pool filter
 * `DevyPoolManager` uses. `graduatedToNFL` is football's flag and stays football's.
 *
 * ⚠ A PLAYER ON A COLLEGE ROSTER IN A SEASON AFTER HIS DRAFT IS NOT MARKED. It happens: a drafted player can
 * play college basketball afterwards. One of the 54 college picks of 2026 is on a 2026-27 roster. He is still a
 * college prospect, so he stays one.
 *
 * AN UNDRAFTED PLAYER IS MARKED WHEN HE IS ON AN NBA ROSTER (`markNcaabUndraftedSignings`, 2026-12-25). No draft row
 * will ever name him, so until then he stayed a college prospect for good. The evidence is ESPN's own NBA team rosters
 * as we last stored them (lib/espn/proRosterSnapshot.ts), by the id he had in college. His status is `nba_active`, with
 * no draft year: it says he is in the NBA, not that anyone drafted him. Measured on production 2026-12-25: 20 or so of
 * the class of 2026 went undrafted and were on NBA rosters that week.
 *
 * It calls no provider and writes only rows the ESPN roster source owns. It never unmarks a row.
 *
 * What it does NOT do: put the NBA player on a manager's pro roster. `lib/devy/nbaGraduationSweep.ts` runs this first
 * and then does that: ESPN keeps an athlete's id when he turns pro, so the college id finds his NBA player
 * (`lib/devy/nbaProLink.ts`). Until 2026-12-24 this comment said ESPN numbers the two separately. It does not.
 */
import type { PrismaClient } from '@prisma/client'
import { proRosterAthletes } from '@/lib/espn/proRosterSnapshot'
import { parseStoredDraftPicks } from '@/lib/league/collegePro/pipeline'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import { NCAAB_PROSPECT_ID_PREFIX } from './nbaProLink'
import { NBA_SIGNED_STATUS } from './types'

/** Same key `lib/devy/cbbdDraftPicksStore.ts` writes. Repeated here so this module does not import the ingestion writer. */
const DRAFT_PICKS_KEY_PREFIX = 'cbbd:draft-picks:v1:'
const SOURCE = 'espn_ncaab_roster'
export const NCAAB_DRAFT_STATUS_SOURCE = 'cbbd_draft_picks'
const NBA_SIGNED_SOURCE = 'espn_nba_roster'

type Db = Pick<PrismaClient, 'sportsDataCache' | 'devyPlayer'>

export type NcaabDraftedPick = { year: number; round: number; pick: number; team: string | null }

/** Every stored college pick, keyed by prospect row id. A player in two stored drafts keeps the later one. */
export function draftedProspectsFromStoredDrafts(rows: ReadonlyArray<{ data: unknown }>): Map<string, NcaabDraftedPick> {
  const drafts = rows.map((r) => parseStoredDraftPicks(r.data)).filter((d): d is NonNullable<typeof d> => d !== null)
  drafts.sort((a, b) => a.year - b.year)
  const out = new Map<string, NcaabDraftedPick>()
  for (const draft of drafts) {
    for (const p of draft.picks) {
      if (!/^\d+$/.test(p.collegeAthleteId)) continue
      out.set(`espn:ncaab:${p.collegeAthleteId}`, { year: draft.year, round: p.round, pick: p.pick, team: p.nflTeam.trim() || null })
    }
  }
  return out
}

export type NcaabDraftGraduationResult = {
  /** College picks on file across every stored draft. */
  picks: number
  /** Of those, players who have a prospect row. */
  inPool: number
  /** Of those, players on a college roster in a season after their draft: left as college prospects. */
  stillInCollege: number
  /** Rows already marked from the same pick. */
  alreadyMarked: number
  /** Rows this run marked (or would mark, on a dry run). */
  marked: number
  complete: boolean
}

export async function markNcaabDraftedProspects(
  db: Db,
  input: { now: Date; deadlineAt?: number; dryRun?: boolean },
): Promise<NcaabDraftGraduationResult> {
  const stored = await db.sportsDataCache.findMany({ where: { cacheKey: { startsWith: DRAFT_PICKS_KEY_PREFIX } }, select: { data: true } })
  const drafted = draftedProspectsFromStoredDrafts(stored)
  const result: NcaabDraftGraduationResult = { picks: drafted.size, inPool: 0, stillInCollege: 0, alreadyMarked: 0, marked: 0, complete: true }
  if (!drafted.size) return result

  const rows = await db.devyPlayer.findMany({
    where: { id: { in: [...drafted.keys()] }, sport: 'NCAAB', source: SOURCE },
    select: { id: true, lastRosterYear: true, draftStatus: true, draftYear: true, devyEligible: true },
  })
  result.inPool = rows.length

  for (const row of rows) {
    const pick = drafted.get(row.id)!
    if ((row.lastRosterYear ?? 0) > pick.year) { result.stillInCollege++; continue }
    if (row.draftStatus === 'drafted' && row.draftYear === pick.year && !row.devyEligible) { result.alreadyMarked++; continue }
    if (input.dryRun) { result.marked++; continue }
    if (input.deadlineAt != null && Date.now() >= input.deadlineAt) { result.complete = false; break }
    const written = await db.devyPlayer.updateMany({
      where: { id: row.id, sport: 'NCAAB', source: SOURCE },
      data: {
        draftStatus: 'drafted', draftYear: pick.year, devyEligible: false, league: 'NBA',
        nflDraftRound: pick.round, nflDraftPick: pick.pick, nflTeam: pick.team,
        statusSource: NCAAB_DRAFT_STATUS_SOURCE, statusConfidence: 95, statusUpdatedAt: input.now,
      },
    })
    result.marked += written.count
  }
  return result
}

export type NcaabUndraftedSigningResult = {
  /** Players on the NBA rosters we have stored. */
  onRosters: number
  /** Of those, players who are still college prospects here. */
  inPool: number
  /** Of those, players whose last college season has had no NBA draft since: left as college prospects. */
  stillInCollege: number
  /** The id is on a player with another name. Left alone. */
  nameDiffers: number
  marked: number
  complete: boolean
}

/**
 * Mark the prospects who went undrafted and are on an NBA roster. Run after `markNcaabDraftedProspects`: whoever is
 * still a prospect then was in no stored draft.
 *
 * The draft that followed his last college season must be on file. Before it, nobody has gone undrafted, and a player
 * back in college for another season is a prospect whatever roster he was once on.
 */
export async function markNcaabUndraftedSignings(
  db: Db,
  input: { now: Date; deadlineAt?: number; dryRun?: boolean },
): Promise<NcaabUndraftedSigningResult> {
  const result: NcaabUndraftedSigningResult = { onRosters: 0, inPool: 0, stillInCollege: 0, nameDiffers: 0, marked: 0, complete: true }
  const stored = await db.sportsDataCache.findMany({ where: { cacheKey: { startsWith: DRAFT_PICKS_KEY_PREFIX } }, select: { data: true } })
  const latestDraft = Math.max(0, ...stored.map((r) => parseStoredDraftPicks(r.data)).flatMap((d) => (d?.picks.length ? [d.year] : [])))
  if (!latestDraft) return result

  const onRosters = await proRosterAthletes(db, 'NBA', input.now)
  result.onRosters = onRosters.size
  if (!onRosters.size) return result

  const rows = await db.devyPlayer.findMany({
    where: { id: { in: [...onRosters.keys()].map((id) => `${NCAAB_PROSPECT_ID_PREFIX}${id}`) }, sport: 'NCAAB', source: SOURCE, devyEligible: true },
    select: { id: true, name: true, lastRosterYear: true },
  })
  result.inPool = rows.length

  for (const row of rows) {
    const seen = onRosters.get(row.id.slice(NCAAB_PROSPECT_ID_PREFIX.length))!
    if (row.lastRosterYear == null || row.lastRosterYear > latestDraft) { result.stillInCollege++; continue }
    if (!playerNamesAgree(row.name, seen.name)) { result.nameDiffers++; continue }
    if (input.dryRun) { result.marked++; continue }
    if (input.deadlineAt != null && Date.now() >= input.deadlineAt) { result.complete = false; break }
    const written = await db.devyPlayer.updateMany({
      where: { id: row.id, sport: 'NCAAB', source: SOURCE, devyEligible: true },
      data: {
        draftStatus: NBA_SIGNED_STATUS, draftYear: null, devyEligible: false, league: 'NBA', nflTeam: seen.team,
        statusSource: NBA_SIGNED_SOURCE, statusConfidence: 95, statusUpdatedAt: input.now,
      },
    })
    result.marked += written.count
  }
  return result
}
