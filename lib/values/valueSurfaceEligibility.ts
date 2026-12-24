/**
 * Should this reader be shown the published values page — and for which positions?
 *
 * 🛑 THE LINK IS CONDITIONAL BECAUSE THE PAGE IS ONLY RELEVANT TO SOME LEAGUES. `/player-values`
 * explains how defenders and kickers are priced. A manager in a 12-team PPR league that starts
 * neither has no use for it, and a permanent link would be noise on every screen forever.
 *
 * The rule, stated once here so three surfaces cannot drift into three different versions:
 *   IDP + kickers → offer both
 *   IDP only      → offer defenders
 *   kickers only  → offer kickers
 *   neither       → offer NOTHING, and render no element at all
 *
 * ⚠ TWO SCOPES, DELIBERATELY, BECAUSE THE QUESTION IS DIFFERENT IN EACH PLACE. A league page
 * asks about THAT league. `/core` is not a league — it is the manager's home across all of
 * them — so it asks whether ANY league he is in qualifies. Answering the second with the first
 * would hide the link from someone whose only IDP league is not the one currently selected.
 */

import type { PrismaClient } from '@prisma/client'

import { sharedRead } from '@/lib/af-projections/sharedReadCache'
import { hasIdpScoring } from '@/lib/core-app/scoringNotes'
import { resolveLeagueIdpScoring } from '@/lib/idp-projections/leagueIdpVorp'
import { resolveLeagueKickerValue } from '@/lib/kicker-values/leagueKickerValue'
import { extractLeagueRosterPositions } from '@/lib/kicker-values/loadLeagueKickerValue'
import { extractScoringSettings } from '@/lib/projections/leagueScoring'

export interface ValueSurfaceEligibility {
  /** The league scores IDP, so defenders are priced from its own rules. */
  hasIdp: boolean
  /** The league starts at least one kicker, so a kicker is an asset in it. */
  hasKicker: boolean
  /** Nothing to offer. Callers render no element rather than an empty one. */
  eligible: boolean
}

const NONE: ValueSurfaceEligibility = { hasIdp: false, hasKicker: false, eligible: false }

const finish = (hasIdp: boolean, hasKicker: boolean): ValueSurfaceEligibility => ({
  hasIdp,
  hasKicker,
  eligible: hasIdp || hasKicker,
})

/**
 * One league.
 *
 * Never throws — a link is not worth failing a page over, and an error degrades to "do not
 * show it", which is the same safe direction as a league that genuinely qualifies for nothing.
 */
export async function resolveLeagueValueSurfaces(
  prisma: PrismaClient,
  leagueId: string,
  /**
   * The league row, when the caller has already read it.
   *
   * ⚠ AN OPTIMISATION ONLY — IT MUST NOT CHANGE THE ANSWER. `/core` reads this
   * league's `settings` twice per render (here, and for the import-coverage
   * summary) and both reads are entries in the SAME `Promise.all`, so they are
   * already concurrent and reordering cannot collapse them. Handing the row in
   * is the only way to make it one query — and it also makes the two
   * derivations read the same bytes, where before a concurrent settings write
   * could have had them disagree about one league inside one render.
   *
   * ⚠ ONLY PASS A ROW LOOKED UP BY `League.id`. The second branch below resolves
   * a PLATFORM league id, and a caller passing a row it found some other way
   * would silently skip that path.
   *
   * 🛑 A PROMISE IS ACCEPTED, AND THAT IS THE POINT — awaiting it is the CALLEE's
   * job, not the caller's. `/core`'s shell reads all run in one `Promise.all` and
   * a test asserts every one of them has STARTED before any has resolved, so a
   * caller that wrote `sharedRead.then((row) => resolveLeagueValueSurfaces(…))`
   * would not call this until the shared read landed — serialising a read the
   * shell deliberately parallelises. That is exactly what happened, and
   * `core-page-shell-first` caught it. Taking the promise lets the call start
   * immediately and the await happen here, inside the work.
   */
  preloaded?:
    | { id: string; settings: unknown }
    | PromiseLike<{ id: string; settings: unknown } | null>
    | null,
): Promise<ValueSurfaceEligibility> {
  try {
    const league =
      (await preloaded) ??
      (await prisma.league
        .findUnique({ where: { id: leagueId }, select: { id: true, settings: true } })
        .catch(() => null)) ??
      (await prisma.league
        .findFirst({
          where: { platformLeagueId: leagueId },
          orderBy: { updatedAt: 'desc' },
          select: { id: true, settings: true },
        })
        .catch(() => null))
    if (!league) return NONE

    /*
     * The kicker half is answered from the slot list alone — no team count needed, because
     * "does this league start a kicker" does not depend on how many teams are in it. Reusing
     * `resolveLeagueKickerValue` rather than counting slots here keeps ONE definition of what
     * counts as a kicker slot, including the AF-native slot-map spelling.
     */
    const hasKicker = startsKicker(league.settings)

    const idp = await resolveLeagueIdpScoring(prisma, league.id)
    return finish(idp.ok, hasKicker)
  } catch {
    return NONE
  }
}

function startsKicker(settings: unknown): boolean {
  return resolveLeagueKickerValue({
    rosterPositions: extractLeagueRosterPositions(settings),
    numTeams: 12,
    isDynasty: true,
  }).value != null
}

/** Leagues per query: a league's settings average 56 KB and reach 1 MB, so not all of them in one answer. */
const LEAGUES_PER_READ = 25
/** Which positions a manager's leagues start changes when they join or import a league, not between two opens. */
const USER_ANSWER_TTL_MS = 10 * 60_000

/**
 * Every league this manager is in.
 *
 * ⚠ CLAIMED TEAMS **AND** OWNED LEAGUES, WHICH IS THE PAIR THE REST OF THE CODEBASE USES
 * (the retired `CrossLeagueRollup.leagueIdsForUser` read the same two). Reading only `League.userId` misses every league
 * a manager joined rather than created, which is most of them.
 *
 * ⚠ SHORT-CIRCUITS ONCE BOTH ARE TRUE. A manager in thirty leagues should not pay thirty
 * scoring lookups to render one link.
 *
 * ⚠ EACH LEAGUE IS READ ONCE, IN GROUPS, AND THE ANSWER IS KEPT (2026-12-24). It asked league by league, reading each
 * one's settings twice, on every home open: 11 s for a 98-league account while the home was rendering beside it. The
 * two questions are the ones `resolveLeagueValueSurfaces` asks, answered from the settings already in hand.
 */
export async function resolveUserValueSurfaces(
  prisma: PrismaClient,
  userId: string,
): Promise<ValueSurfaceEligibility> {
  // A failed read throws out of the shared read, so it is asked again next time rather than kept as "no".
  return sharedRead('user-value-surfaces', userId, USER_ANSWER_TTL_MS, () => readUserValueSurfaces(prisma, userId)).catch(
    () => NONE,
  )
}

async function readUserValueSurfaces(prisma: PrismaClient, userId: string): Promise<ValueSurfaceEligibility> {
  const [claimed, owned] = await Promise.all([
    prisma.leagueTeam.findMany({ where: { claimedByUserId: userId }, select: { leagueId: true } }),
    prisma.league.findMany({ where: { userId }, select: { id: true } }),
  ])
  const ids = [...new Set([...claimed.map((t) => t.leagueId), ...owned.map((l) => l.id)])]

  let hasIdp = false
  let hasKicker = false
  for (let i = 0; i < ids.length && !(hasIdp && hasKicker); i += LEAGUES_PER_READ) {
    const leagues = await prisma.league.findMany({
      where: { id: { in: ids.slice(i, i + LEAGUES_PER_READ) } },
      select: { settings: true },
    })
    for (const { settings } of leagues) {
      hasIdp ||= hasIdpScoring(extractScoringSettings(settings))
      hasKicker ||= startsKicker(settings)
      if (hasIdp && hasKicker) break
    }
  }
  return finish(hasIdp, hasKicker)
}
