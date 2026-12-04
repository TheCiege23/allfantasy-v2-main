/**
 * The pure half of the weekly storyline: types, `buildWeeklyStoryline` and `storyTeamName`, with NO imports.

 * 🛑 KEEP THIS FILE IMPORT-FREE. It is imported by a `'use client'` component (app/e2e/redraft-league/screens),
 * and `weeklyStoryline.ts` also holds the chat-posting path, which dynamically imports the server-only
 * lib/league-chat/chimmyMoments.ts. Webpack follows dynamic imports, so importing the builder from there broke
 * `next build` on main (71781c122b, 2026-12-03). Server code keeps importing from weeklyStoryline.ts, which
 * re-exports everything here.
 */

export type StoryGame = {
  home: string
  away: string
  homeScore: number
  awayScore: number
  /** The pre-game win chance, 0–1, when the matchup carried one. */
  homeWinPct?: number | null
  awayWinPct?: number | null
  /** Each side's wins going into the week, when known — the upset test when no win chance was stored. */
  homeWinsBefore?: number | null
  awayWinsBefore?: number | null
  playoff?: boolean
}

export type StoryStanding = { team: string; wins: number; losses: number; ties: number; pointsFor: number; streak?: string | null }

export type WeeklyStoryline = { title: string; summary: string; body: string; metadata: Record<string, unknown> }

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1)
const record = (s: StoryStanding) => `${s.wins}-${s.losses}${s.ties ? `-${s.ties}` : ''}`

/**
 * An upset: the winner went in with less than a 40% chance, or — production stores no win chance on a final matchup
 * (213 of 213, 2026-11-29) — with at least two fewer wins than the team it beat.
 */
const UPSET_BELOW = 0.4
const UPSET_WIN_GAP = 2

/**
 * The week's story from its final games and the standings after them, or null when no game was decided. Pure.
 *
 * `rankBy: 'points'` is a season-total league (best ball "most points wins", points-only seeding): its
 * standings are by points scored, and the head-to-head pairings the schedule still carries decide nothing.
 * So its story names the points leader and leaves out upsets, routs, close games and streaks, which are
 * head-to-head ideas. It used to name the team with the most wins as the leader of a league that does not count wins.
 */
export function buildWeeklyStoryline(input: {
  leagueName: string
  week: number
  games: StoryGame[]
  standings: StoryStanding[]
  rankBy?: 'record' | 'points'
}): WeeklyStoryline | null {
  const byPoints = input.rankBy === 'points'
  const decided = input.games
    .filter((g) => Number.isFinite(g.homeScore) && Number.isFinite(g.awayScore))
    .map((g) => {
      const homeWon = g.homeScore > g.awayScore
      const tie = g.homeScore === g.awayScore
      return {
        ...g,
        tie,
        winner: homeWon ? g.home : g.away,
        loser: homeWon ? g.away : g.home,
        winnerScore: Math.max(g.homeScore, g.awayScore),
        loserScore: Math.min(g.homeScore, g.awayScore),
        margin: Math.abs(g.homeScore - g.awayScore),
        winnerChance: tie ? null : homeWon ? g.homeWinPct ?? null : g.awayWinPct ?? null,
        winGap: tie || g.homeWinsBefore == null || g.awayWinsBefore == null
          ? null
          : homeWon ? g.awayWinsBefore - g.homeWinsBefore : g.homeWinsBefore - g.awayWinsBefore,
      }
    })
  if (decided.length === 0) return null

  const scores = decided.flatMap((g) => [{ team: g.home, score: g.homeScore }, { team: g.away, score: g.awayScore }])
  const top = [...scores].sort((a, b) => b.score - a.score)[0]
  const wins = decided.filter((g) => !g.tie)
  const blowout = [...wins].sort((a, b) => b.margin - a.margin)[0] ?? null
  const closest = [...wins].sort((a, b) => a.margin - b.margin)[0] ?? null
  const upsetScore = (g: (typeof wins)[number]) =>
    g.winnerChance != null ? (g.winnerChance < UPSET_BELOW ? 1 - g.winnerChance : 0) : g.winGap != null && g.winGap >= UPSET_WIN_GAP ? g.winGap / 10 : 0
  const upset = byPoints ? null : wins.filter((g) => upsetScore(g) > 0).sort((a, b) => upsetScore(b) - upsetScore(a))[0] ?? null
  const upsetWhy = (g: NonNullable<typeof upset>) =>
    g.winnerChance != null ? `went in with a ${Math.round(g.winnerChance * 100)}% chance` : `went in ${g.winGap} wins behind`

  const playoffs = decided.some((g) => g.playoff)
  const leader = [...input.standings].sort((a, b) => byPoints
    ? b.pointsFor - a.pointsFor
    : b.wins - a.wins || a.losses - b.losses || b.pointsFor - a.pointsFor)[0] ?? null
  const standing = (s: StoryStanding) => (byPoints ? `${fmt(s.pointsFor)} points` : record(s))
  const streakOf = (s: StoryStanding) => {
    const m = /^([WL])(\d+)$/i.exec(String(s.streak ?? '').trim())
    return m ? { kind: m[1].toUpperCase() as 'W' | 'L', n: Number(m[2]) } : null
  }
  const hot = byPoints ? null : input.standings.map((s) => ({ s, k: streakOf(s) })).filter((x) => x.k?.kind === 'W' && x.k.n >= 3).sort((a, b) => b.k!.n - a.k!.n)[0] ?? null
  const cold = byPoints ? null : input.standings.map((s) => ({ s, k: streakOf(s) })).filter((x) => x.k?.kind === 'L' && x.k.n >= 3).sort((a, b) => b.k!.n - a.k!.n)[0] ?? null

  // The headline: an upset is the story; otherwise a rout; otherwise the week's top score.
  const headline = upset
    ? `${upset.winner} stuns ${upset.loser}`
    // A rout is relative: 30 points is nothing in an NBA week (~400) and everything in a soccer one (~50).
    : !byPoints && blowout && blowout.winnerScore > 0 && blowout.margin / blowout.winnerScore >= 0.25
      ? `${blowout.winner} routs ${blowout.loser}`
      : `${top.team} owns the week`
  const title = `Week ${input.week}${playoffs ? ' (playoffs)' : ''}: ${headline}`

  const summaryBits: string[] = []
  if (upset) summaryBits.push(`${upset.winner} ${upsetWhy(upset)} and beat ${upset.loser} ${fmt(upset.winnerScore)}–${fmt(upset.loserScore)}.`)
  summaryBits.push(`${top.team} put up the week's top score, ${fmt(top.score)}.`)
  if (leader && !playoffs) summaryBits.push(`${leader.team} leads ${input.leagueName} at ${standing(leader)}.`)

  const lines: string[] = [`Top score: ${top.team}, ${fmt(top.score)}`]
  if (blowout && !byPoints) lines.push(`Biggest win: ${blowout.winner} over ${blowout.loser} by ${fmt(blowout.margin)}`)
  if (closest && closest !== blowout && !byPoints) lines.push(`Closest game: ${closest.winner} edged ${closest.loser} by ${fmt(closest.margin)}`)
  if (upset) lines.push(`Upset: ${upset.winner} ${upsetWhy(upset)} and beat ${upset.loser}`)
  const tied = decided.filter((g) => g.tie)
  if (!byPoints) for (const g of tied) lines.push(`Tie: ${g.home} and ${g.away}, ${fmt(g.homeScore)} each`)
  if (leader) lines.push(`${byPoints ? 'Points leader' : 'Standings leader'}: ${leader.team}, ${standing(leader)}`)
  if (hot) lines.push(`Hottest: ${hot.s.team}, ${hot.k!.n} straight wins`)
  if (cold) lines.push(`Coldest: ${cold.s.team}, ${cold.k!.n} straight losses`)

  return {
    title,
    summary: summaryBits.join(' '),
    body: lines.join('\n'),
    metadata: {
      source: 'deterministic',
      topTeam: top.team,
      topScore: top.score,
      upset: upset ? { winner: upset.winner, loser: upset.loser, winnerChance: upset.winnerChance, winGap: upset.winGap } : null,
      games: decided.length,
      rankBy: byPoints ? 'points' : 'record',
    },
  }
}

/** The name a story calls a team by: its team name, else its manager's. Shared with the playoff story. */
export const storyTeamName = (r: { teamName: string | null; ownerName: string | null } | null | undefined) =>
  r?.teamName?.trim() || r?.ownerName?.trim() || 'A team'
