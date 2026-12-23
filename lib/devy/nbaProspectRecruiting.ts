import { prisma } from '@/lib/prisma'
import type { NbaRecruitingProspect } from '@/lib/decision-os/trade/sportDynastyValue'
import { OUTCOME_WINDOW_YEARS } from '@/lib/devy/basketballDraftRates'
import { parseStoredAthleteEspnLinks, CBBD_ATHLETE_ESPN_KEY_PREFIX } from '@/lib/devy/cbbdAthleteEspnLinkStore'
import { CBBD_RECRUITS_KEY_PREFIX, parseStoredRecruitClass } from '@/lib/devy/cbbdRecruitsStore'
import { ESPN_NCAAB_DEVY_ID_PREFIX } from '@/lib/devy/ncaabRosterEvidence'
import { currentNcaabSeasonYear } from '@/lib/espn/ncaabRosterSnapshot'

/**
 * The recruiting evidence the measured NBA prospect path prices from (`nbaMeasuredProspectValue`), keyed by the
 * id a league holds a college prospect under: `espn:ncaab:<ESPN athlete id>`. READ SIDE: Postgres only.
 *
 * Two stored rows meet here (`contracts/cbbd/GAPS.md` B-04 step 3, B-07):
 *
 *   cbbd:recruits:v1:<classYear>   name, position, national rank, CBBD athlete id   (cbbdRecruitsIngest.ts)
 *   cbbd:athlete-espn:v1:<season>  CBBD athlete id -> ESPN athlete id               (cbbdAthleteEspnLinkIngest.ts)
 *
 * A recruit is included only when he is ranked, has a position, has an athlete id, and that id is linked to an
 * ESPN id. Never matched by name. Anyone else is simply absent, and is priced as he was before this existed.
 *
 * WHICH CLASSES. A recruit's draft window is the five drafts after his class year, so the classes with a draft
 * still ahead are `nextDraftYear - 5` through `nextDraftYear - 1`. Older classes can no longer be priced from
 * the measured table; newer ones are still in high school.
 *
 * WHICH SEASONS. The links are read for the current college season and the one before it, the current one
 * winning: a link does not change between seasons, and last season's row still covers a returning player if
 * this season's has not been stored yet.
 *
 * ⚠ AN ATHLETE ID IN TWO CLASSES (a reclassified recruit) IS LEFT OUT. His class year decides how much of his
 * window is left, and two rows disagree about it.
 */

type Db = { sportsDataCache: { findMany(args: { where: { cacheKey: { in: string[] } }; select: { cacheKey: true; data: true } }): Promise<Array<{ cacheKey: string; data: unknown }>> } }

export async function loadNbaProspectRecruiting(args: {
  nextDraftYear: number
  now: Date
  db?: Db
}): Promise<ReadonlyMap<string, NbaRecruitingProspect>> {
  const db = args.db ?? (prisma as unknown as Db)
  const window = OUTCOME_WINDOW_YEARS.length
  const classYears = Array.from({ length: window }, (_, i) => args.nextDraftYear - window + i)
  const season = currentNcaabSeasonYear(args.now)
  const seasons = [season - 1, season]
  const rows = await db.sportsDataCache.findMany({
    where: { cacheKey: { in: [...classYears.map((y) => `${CBBD_RECRUITS_KEY_PREFIX}${y}`), ...seasons.map((s) => `${CBBD_ATHLETE_ESPN_KEY_PREFIX}${s}`)] } },
    select: { cacheKey: true, data: true },
  })
  const byKey = new Map(rows.map((r) => [r.cacheKey, r.data]))

  const espnByAthlete = new Map<number, string>()
  for (const s of seasons) {
    const stored = parseStoredAthleteEspnLinks(byKey.get(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${s}`))
    if (stored?.season !== s) continue
    for (const [athleteId, espnId] of stored.links) espnByAthlete.set(athleteId, espnId)
  }
  const out = new Map<string, NbaRecruitingProspect>()
  if (espnByAthlete.size === 0) return out

  const seen = new Map<number, number>()
  const candidates: Array<{ athleteId: number; prospect: NbaRecruitingProspect }> = []
  for (const classYear of classYears) {
    const stored = parseStoredRecruitClass(byKey.get(`${CBBD_RECRUITS_KEY_PREFIX}${classYear}`))
    if (stored?.classYear !== classYear) continue
    for (const r of stored.recruits) {
      if (r.athleteId == null) continue
      seen.set(r.athleteId, (seen.get(r.athleteId) ?? 0) + 1)
      if (r.nationalRank == null || r.position == null) continue
      candidates.push({ athleteId: r.athleteId, prospect: { name: r.name, position: r.position, nationalRank: r.nationalRank, draftYear: null, classYear } })
    }
  }
  for (const { athleteId, prospect } of candidates) {
    if (seen.get(athleteId) !== 1) continue
    const espnId = espnByAthlete.get(athleteId)
    if (espnId) out.set(`${ESPN_NCAAB_DEVY_ID_PREFIX}${espnId}`, prospect)
  }
  return out
}
