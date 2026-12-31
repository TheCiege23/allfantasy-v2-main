import 'server-only'

import { paritySummary } from './intelligence'
import { prisma } from '@/lib/prisma'
import { sanitizeUntrusted } from '@/lib/chimmy/sanitizeUntrusted'

/**
 * LEAGUE STANDINGS AND MANAGER PROFILES -> CHIMMY.
 *
 * ⚠ THE PACKET DESCRIBES STANDINGS WITHOUT CONTAINING THEM. The league sports
 * grounding packet carries a `standingsSummary` of `{ available, rowCount,
 * lastSyncedAt, source }` — metadata about a table Chimmy is never shown. So
 * "who is first?", "what is my record?" and "who has FAAB left?" had no grounded
 * answer even though `redraft_rosters` holds all of it (986 rows across 71
 * leagues, measured 2026-08-25).
 *
 * ⚠ ZERO IS NOT THE SAME AS UNKNOWN, AND PRE-SEASON IS NEITHER. Of those 986
 * rosters exactly TWO carry a win, a loss or a point — because the 2026 season
 * has not kicked off. Rendering a table of 0-0 rows would be technically true and
 * practically a lie: it reads as a standings table, and a model handed one will
 * talk about "the current standings" as though games had been played. When no
 * game has been played this block says so in words and lists no records at all.
 */

/** A full league fits comfortably; beyond this the prompt is being abused. */
/**
 * ⚠ THIS CAP WAS BEING REPORTED AS THE LEAGUE SIZE. The header line said
 * `${rows.length} teams`, and rows.length is whatever `take` returned — so
 * KBFL, a 32-team dynasty league, was described to its own commissioner as
 * "20 teams". A confident, precise number produced entirely by a LIMIT clause.
 *
 * 40 covers the large dynasty and guillotine formats this platform actually
 * hosts (32-team is not rare here). The real defence is not the number though:
 * the true total is now counted separately and any truncation is stated, so a
 * cap can never again be mistaken for a fact.
 */
const MAX_MANAGERS = 40

type RosterRow = {
  ownerId: string
  ownerName: string
  teamName: string | null
  wins: number
  losses: number
  ties: number
  pointsFor: number
  pointsAgainst: number
  streak: string | null
  playoffSeed: number | null
  faabBalance: number | null
  isEliminated: boolean
}

function hasPlayedGames(rows: RosterRow[]): boolean {
  return rows.some((r) => r.wins > 0 || r.losses > 0 || r.ties > 0 || r.pointsFor > 0)
}

function describeManager(r: RosterRow, isViewer: boolean, paKnown: boolean, ranks?: { pf: number; pa: number } | null): string {
  const who = r.teamName ? `${sanitizeUntrusted(r.teamName)} (${sanitizeUntrusted(r.ownerName)})` : sanitizeUntrusted(r.ownerName)
  const parts = [
    `${who}${isViewer ? ' ← THIS USER' : ''}`,
    `${r.wins}-${r.losses}${r.ties > 0 ? `-${r.ties}` : ''}`,
    `PF ${r.pointsFor.toFixed(1)}${ranks ? ` (#${ranks.pf})` : ''}`,
    ...(paKnown ? [`PA ${r.pointsAgainst.toFixed(1)}${ranks ? ` (#${ranks.pa})` : ''}`] : []),
  ]
  if (r.streak) parts.push(`streak ${r.streak}`)
  if (r.playoffSeed != null) parts.push(`seed ${r.playoffSeed}`)
  if (r.faabBalance != null) parts.push(`FAAB ${r.faabBalance}`)
  if (r.isEliminated) parts.push('ELIMINATED')
  return `- ${parts.join(' | ')}`
}

/**
 * Standings and per-manager facts for the league in scope. Returns null when
 * there is no redraft season on file, so the prompt gains no empty section.
 */
export async function buildLeagueStandingsContext(
  leagueId: string,
  userId: string,
): Promise<string | null> {
  if (!leagueId || !userId) return null

  let season: { id: string; season: number } | null
  try {
    season = await prisma.redraftSeason.findFirst({
      where: { leagueId },
      orderBy: { season: 'desc' },
      select: { id: true, season: true },
    })
  } catch {
    return null
  }
  if (!season) return null

  let rows: RosterRow[]
  try {
    rows = (await prisma.redraftRoster.findMany({
      where: { seasonId: season.id },
      take: MAX_MANAGERS,
      select: {
        ownerId: true,
        ownerName: true,
        teamName: true,
        wins: true,
        losses: true,
        ties: true,
        pointsFor: true,
        pointsAgainst: true,
        streak: true,
        playoffSeed: true,
        faabBalance: true,
        isEliminated: true,
      },
    })) as unknown as RosterRow[]
  } catch {
    return null
  }
  if (rows.length === 0) return null

  /*
   * The TRUE team count, which is not rows.length. Counted separately precisely
   * because the two diverge exactly when it matters most — a big league — and
   * the divergence used to be invisible.
   */
  let verifiedSize = false
  let totalTeams = rows.length
  try {
    totalTeams = await prisma.redraftRoster.count({ where: { seasonId: season.id } })
    verifiedSize = totalTeams === rows.length
  } catch {
    /* Keep rows.length, but then we must not claim it is the league size. */
    totalTeams = rows.length
  }

  const viewer = rows.find((r) => r.ownerId === userId) ?? null
  const lines: string[] = [
    `LEAGUE STANDINGS AND MANAGERS — ${season.season} season, ${totalTeams} teams in the league.`,
  ]

  if (rows.length < totalTeams) {
    /*
     * Say it out loud. A silently truncated list reads as complete, and the
     * model will happily answer "who is last?" from a partial table.
     */
    lines.push(
      `⚠ ONLY ${rows.length} of those ${totalTeams} teams are listed below. This is a truncated view: do NOT say who is last, count how many teams there are from this list, or claim anyone is absent from the league.`,
    )
  }

  if (!hasPlayedGames(rows)) {
    /*
     * The pre-season case, which is the CURRENT case for almost every league on
     * the platform. Listing 0-0 rows here is what would make a model narrate
     * standings that do not exist yet.
     */
    lines.push(
      'NO GAMES HAVE BEEN PLAYED YET this season: every record is 0-0 and there are no standings, no points for or against, and no streaks. Do NOT describe standings, rank anyone, or say who is performing well. If asked, say the season has not started.',
    )
    const withFaab = rows.filter((r) => r.faabBalance != null)
    if (withFaab.length > 0) {
      lines.push(
        `Pre-season facts that ARE known — FAAB budgets: ${withFaab
          .map((r) => `${r.teamName ?? r.ownerName} ${r.faabBalance}`)
          .join(', ')}.`,
      )
    }
    if (viewer) {
      lines.push(
        `This user manages ${viewer.teamName ?? viewer.ownerName}${
          viewer.faabBalance != null ? ` (FAAB ${viewer.faabBalance})` : ''
        }.`,
      )
    }
    return lines.join('\n')
  }

  const sorted = [...rows].sort((a, b) => {
    if (a.playoffSeed != null && b.playoffSeed != null) return a.playoffSeed - b.playoffSeed
    if (b.wins !== a.wins) return b.wins - a.wins
    return b.pointsFor - a.pointsFor
  })

  /*
   * PF/PA RANKS AND THE ONE COMPARISON THAT MATTERS FOR "WHO IS BEST AND WHY" (2026-11-15). A
   * tester asked exactly that and got a bare team name; the real answer — the standings leader was
   * not the highest-scoring team — only came on a follow-up. Computed here because the model is
   * told above not to compute its own. Skipped on a truncated list, where a rank would be a guess.
   */
  const complete = rows.length >= totalTeams
  const rankOf = (value: (r: RosterRow) => number) =>
    new Map([...rows].sort((a, b) => value(b) - value(a)).map((r, i) => [r.ownerId, i + 1]))
  const pfRank = complete ? rankOf((r) => r.pointsFor) : null
  const paRank = complete ? rankOf((r) => r.pointsAgainst) : null

  /*
   * Some platforms (Fantrax) report no points against, so every row holds 0. Printing that ranks teams on
   * a number nobody has, and names one of them as having the toughest schedule.
   */
  const paKnown = rows.some((r) => r.pointsAgainst > 0)
  const rankNote = !complete ? '' : paKnown ? '; PF/PA rank in brackets, PA #1 = faced the most points' : '; PF rank in brackets'

  lines.push(`Standings (use ONLY these numbers; do not compute your own${rankNote}):`)
  if (!paKnown) lines.push('Points against is not known for this league: do not state it or compare schedules.')
  for (const r of sorted) {
    const ranks = pfRank && paRank ? { pf: pfRank.get(r.ownerId) ?? 0, pa: paRank.get(r.ownerId) ?? 0 } : null
    lines.push(describeManager(r, viewer?.ownerId === r.ownerId, paKnown, ranks))
  }

  if (complete && sorted.length > 1) {
    if (verifiedSize) lines.push(paritySummary(rows))
    const leader = sorted[0]!
    const topScorer = [...rows].sort((a, b) => b.pointsFor - a.pointsFor)[0]!
    const toughest = [...rows].sort((a, b) => b.pointsAgainst - a.pointsAgainst)[0]!
    const label = (r: RosterRow) => r.teamName ?? r.ownerName
    const facts = [`Most points scored: ${label(topScorer)} (${topScorer.pointsFor.toFixed(1)} PF).`]
    if (leader.ownerId !== topScorer.ownerId) {
      facts.push(`The standings leader, ${label(leader)}, is NOT the top scorer — #${pfRank?.get(leader.ownerId)} in points for. Say so when asked who is best.`)
    }
    if (paKnown) facts.push(`Toughest schedule so far: ${label(toughest)} (${toughest.pointsAgainst.toFixed(1)} PA, the most points faced).`)
    lines.push(`KEY FACTS: ${facts.join(' ')}`)
  }

  if (viewer) {
    lines.push(
      `THIS USER manages ${viewer.teamName ?? viewer.ownerName}: ${viewer.wins}-${viewer.losses}${
        viewer.ties > 0 ? `-${viewer.ties}` : ''
      }, ${viewer.pointsFor.toFixed(1)} points for.`,
    )
  } else {
    // Better to say it than to let the model pick a team and call it theirs.
    lines.push(
      'This user does not hold a team in this league, so do not attribute any of the above rosters to them.',
    )
  }

  return lines.join('\n')
}
