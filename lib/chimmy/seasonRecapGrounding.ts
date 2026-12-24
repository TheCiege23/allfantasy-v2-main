/**
 * A finished season's recap, for Chimmy (2026-12-15).
 *
 * The league's season recap page (lib/season-recap) names the champion, the season's awards and the
 * final standings. Chimmy could not read any of it: "who won our league last year?" had no tool behind
 * it. This hands Chimmy the SAME stored recap the page draws, so the answer matches what a member can
 * open, and nothing is worked out a second time.
 *
 * ⚠ FINISHED SEASONS ONLY. `getSeasonRecap` returns nothing for a season still being played, and this
 * says so plainly. Chimmy must not crown anyone from the current standings.
 * ⚠ NAMES ARE THE LEAGUE'S OWN TEXT (team and manager names from a platform or a settings form), so each
 * one goes through `sanitizeUntrusted`.
 * ⚠ TRADE VALUE IS A SNAPSHOT from when each trade was made. The lines say so; it is not a grade today.
 */
import { sanitizeUntrusted } from '@/lib/chimmy/sanitizeUntrusted'
import type { SeasonRecap } from '@/lib/season-recap/computeSeasonRecap'

/** One decimal, as the recap page shows points. */
const pts = (n: number) => (Math.round(n * 10) / 10).toFixed(1)
const record = (r: { wins: number; losses: number; ties: number }) => `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}`
const FINISH: Record<SeasonRecap['teamLines'][number]['finish'], string> = {
  champion: 'champion',
  runner_up: 'runner-up',
  playoffs: 'made the playoffs',
  missed_playoffs: 'missed the playoffs',
}

/** The lines for one recap. `yourRosterIds` marks the asking manager's own team. */
export function seasonRecapGroundingLines(recap: SeasonRecap, yourRosterIds: ReadonlySet<string> = new Set()): string[] {
  const name = (t: { rosterId: string; name: string }) => sanitizeUntrusted(t.name) + (yourRosterIds.has(t.rosterId) ? ' (THIS USER)' : '')
  const lines: string[] = [
    `SEASON RECAP, ${recap.season} season (finished). These are the facts on the league's season recap page. Use only these; do not add a score, a record or an award that is not listed.`,
  ]
  lines.push(recap.champion ? `- Champion: ${name(recap.champion)}.` : '- Champion: not recorded for this season. Say so; do not name one from the standings.')
  if (recap.runnerUp) lines.push(`- Runner-up: ${name(recap.runnerUp)}.`)
  if (recap.topSeed) lines.push(`- Best regular-season record: ${name(recap.topSeed)} (${record(recap.topSeed)}).`)
  if (recap.mostPointsFor) lines.push(`- Most points scored: ${name(recap.mostPointsFor)} (${pts(recap.mostPointsFor.points)}).`)
  if (recap.highestWeek) lines.push(`- Highest single week: ${name(recap.highestWeek)}, ${pts(recap.highestWeek.points)} in week ${recap.highestWeek.week}.`)
  for (const [label, g] of [['Biggest blowout', recap.biggestBlowout], ['Closest game', recap.closestGame]] as const) {
    if (!g) continue
    lines.push(
      g.tie
        ? `- ${label}: ${name(g.winner)} and ${name(g.loser)} tied ${pts(g.winnerScore)} to ${pts(g.loserScore)} in week ${g.week}.`
        : `- ${label}: ${name(g.winner)} beat ${name(g.loser)} ${pts(g.winnerScore)} to ${pts(g.loserScore)} in week ${g.week} (by ${pts(g.margin)}).`,
    )
  }
  if (recap.managerOfTheYear) {
    lines.push(`- Manager of the year: ${sanitizeUntrusted(recap.managerOfTheYear.managerName)}, ${name(recap.managerOfTheYear)} (${recap.managerOfTheYear.basis === 'points' ? 'most regular-season points' : 'best regular-season record'}).`)
  }
  if (recap.highestScoringPlayer) lines.push(`- Highest-scoring player: ${sanitizeUntrusted(recap.highestScoringPlayer.playerName)} (${pts(recap.highestScoringPlayer.points)} starter points).`)
  if (recap.playerOfTheYear) lines.push(`- Player of the year: ${sanitizeUntrusted(recap.playerOfTheYear.playerName)} (led ${recap.playerOfTheYear.weeksLed} scoring periods).`)
  if (recap.worstToFirst) {
    lines.push(`- Worst to first: ${name(recap.worstToFirst)} (${recap.worstToFirst.basis === 'regular' ? 'last in the previous regular season, then champion' : 'last place the season before, then champion'}).`)
  }
  if (recap.mostImproved) {
    const m = recap.mostImproved
    lines.push(
      m.basis === 'prior_season'
        ? `- Most improved: ${name(m)} (win rate ${Math.round(m.before * 100)}% the season before, ${Math.round(m.after * 100)}% this season).`
        : `- Most improved: ${name(m)} (${pts(m.before)} points a week in the first half, ${pts(m.after)} in the second).`,
    )
  }
  if (recap.bestPickup) {
    const p = recap.bestPickup
    lines.push(`- Best waiver pickup: ${name(p)} added ${sanitizeUntrusted(p.playerName)}${p.position ? ` (${sanitizeUntrusted(p.position)})` : ''} in week ${p.pickupWeek}; ${pts(p.pointsAfter)} points over the next ${p.weeksCounted} week${p.weeksCounted === 1 ? '' : 's'} on that roster.`)
  }
  for (const [label, tr] of [['Best trade', recap.bestTrade], ['Worst trade', recap.worstTrade]] as const) {
    if (!tr) continue
    const net = Math.round(tr.net)
    lines.push(`- ${label}, by trade value when it was made: ${name(tr)}${tr.partner ? `, with ${name(tr.partner)}` : ''} (net ${net > 0 ? '+' : ''}${net}). That is the value at the time, not a grade of how it turned out.`)
  }
  if (recap.lowerBracket) {
    lines.push(`- ${recap.lowerBracket.mode === 'toilet_bowl' ? 'Toilet bowl' : 'Consolation bracket'} final: ${name(recap.lowerBracket.winner)} beat ${name(recap.lowerBracket.loser)}.`)
  }
  lines.push(`- Trades made: ${recap.tradeCount}.`)

  if (recap.teamLines.length > 0) {
    lines.push('FINAL STANDINGS (rank, team, record, points scored, finish):')
    for (const l of recap.teamLines) {
      lines.push(`${l.rank}. ${name(l.team)}, ${record(l)}, ${pts(l.pointsFor)}, ${FINISH[l.finish]}${l.longestWinStreak > 1 ? `, longest win streak ${l.longestWinStreak}` : ''}`)
    }
  }
  if (recap.missing.length > 0) {
    lines.push('NOT AVAILABLE FOR THIS SEASON (say so if asked; do not fill these in):')
    // Written by lib/season-recap/computeSeasonRecap.ts, not by a member: passed through as it is.
    for (const m of recap.missing) lines.push(`- ${m}`)
  }
  return lines
}

/** How many past seasons are tried, newest first, when the question names none. */
const SEASONS_TRIED = 4
/** How long the whole read may take before Chimmy is told the recap could not be checked. */
const RECAP_DEADLINE_MS = 4000

const NO_RECAP =
  'No finished season with a recap is stored for this league. Say so; do not name a champion or an award from the current standings.'

/**
 * ⚠ A FAILED OR SLOW READ IS NOT "NO RECAP". Saying none is stored would tell a manager their league has
 * no champion on record when nobody looked. It also ends the search: when the newest season cannot be
 * read, an older season's champion is the wrong answer to "who won last year".
 */
const RECAP_UNREAD =
  'The season recap could not be read just now. Say you could not check it and that they can try again; do not say there is no recap, and do not name a champion or an award from the current standings.'

/**
 * The recap block for one league. With `season`, that season only; without, the newest finished one.
 * Always returns a sentence Chimmy can act on. The caller has already proven `userId` is in `leagueId`.
 */
export async function buildSeasonRecapGrounding(leagueId: string, userId: string | null, season?: number | null): Promise<string> {
  if (!leagueId) return NO_RECAP
  const asked = typeof season === 'number' && Number.isInteger(season) && season >= 1900 && season <= 2200 ? season : null
  const [{ prisma }, { getSeasonRecap }, { seasonRecapHref }] = await Promise.all([
    import('@/lib/prisma'),
    import('@/lib/season-recap/seasonRecapService'),
    import('@/lib/season-recap/seasonRecapPresentation'),
  ])

  const read = async (): Promise<string> => {
    let candidates: number[] = asked === null ? [] : [asked]
    if (asked === null) {
      const [archived, native] = await Promise.all([
        prisma.leagueSeason.findMany({ where: { leagueId }, orderBy: { season: 'desc' }, select: { season: true }, take: SEASONS_TRIED }),
        prisma.redraftSeason.findMany({ where: { leagueId, status: { in: ['complete', 'completed'] } }, orderBy: { season: 'desc' }, select: { season: true }, take: SEASONS_TRIED }),
      ])
      candidates = [...new Set([...archived, ...native].map((r) => r.season))].sort((a, b) => b - a).slice(0, SEASONS_TRIED)
    }
    for (const year of candidates) {
      const out = await getSeasonRecap(leagueId, year)
      if (!out) continue
      const rosterIds = out.recap.teamLines.map((l) => l.team.rosterId)
      const yours = userId ? await yourRosterIds(prisma, leagueId, userId, rosterIds) : new Set<string>()
      return [...seasonRecapGroundingLines(out.recap, yours), `The recap page: ${seasonRecapHref(leagueId, year)}`].join('\n')
    }
    return asked === null
      ? NO_RECAP
      : `No recap is stored for the ${asked} season of this league: it is not finished, or it was never recorded. Say so; do not name a champion or an award for it.`
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve(RECAP_UNREAD), RECAP_DEADLINE_MS) })
  const text = await Promise.race([read().catch(() => RECAP_UNREAD), late])
  if (timer) clearTimeout(timer)
  return text
}

type RosterLookup = {
  redraftRoster: { findMany: (args: { where: { id: { in: string[] }; ownerId: string }; select: { id: true } }) => Promise<Array<{ id: string }>> }
  leagueTeam: { findMany: (args: { where: { leagueId: string; claimedByUserId: string }; select: { externalId: true } }) => Promise<Array<{ externalId: string | null }>> }
}

/** The asking manager's own rows among the recap's teams: a native roster they own, or an imported team they claimed. */
async function yourRosterIds(db: unknown, leagueId: string, userId: string, rosterIds: string[]): Promise<Set<string>> {
  if (rosterIds.length === 0) return new Set()
  const prisma = db as RosterLookup
  const [native, claimed] = await Promise.all([
    prisma.redraftRoster.findMany({ where: { id: { in: rosterIds }, ownerId: userId }, select: { id: true } }).catch(() => []),
    prisma.leagueTeam.findMany({ where: { leagueId, claimedByUserId: userId }, select: { externalId: true } }).catch(() => []),
  ])
  const known = new Set(rosterIds)
  return new Set([...native.map((r) => r.id), ...claimed.map((r) => r.externalId).filter((id): id is string => !!id && known.has(id))])
}
