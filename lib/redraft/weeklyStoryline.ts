/**
 * The weekly storyline for a native league (owner, 2026-11-29: built here, free for every member).
 *
 * 🛑 NOTHING WROTE ONE. `generateWeeklyLeagueArtifacts` (lib/league/format-artifact-service.ts) had no caller and read
 * the generic LeagueTeam / TeamPerformance tables, which a native season does not keep its results in. Every active
 * native league in production carried exactly one storyline, the creation-time constitution, while its weeks were
 * final. This builds the week's story from the season's own final matchups and standings, after the week finalizer
 * has closed every game (lib/redraft/weekFinalizer.ts), and stores it as `weekly_storyline`.
 *
 * Facts only: every line is a reading of a stored score or record, and nothing here calls a model. Scores carry no
 * unit, so the same sentence is true in a points league and a categories one, in every sport.
 */
import type { PrismaClient } from '@prisma/client'
import { isNativePlatform } from '@/lib/dashboard/platform-label'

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

/** The week's story from its final games and the standings after them, or null when no game was decided. Pure. */
export function buildWeeklyStoryline(input: {
  leagueName: string
  week: number
  games: StoryGame[]
  standings: StoryStanding[]
}): WeeklyStoryline | null {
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
  const upset = wins.filter((g) => upsetScore(g) > 0).sort((a, b) => upsetScore(b) - upsetScore(a))[0] ?? null
  const upsetWhy = (g: NonNullable<typeof upset>) =>
    g.winnerChance != null ? `went in with a ${Math.round(g.winnerChance * 100)}% chance` : `went in ${g.winGap} wins behind`

  const playoffs = decided.some((g) => g.playoff)
  const leader = [...input.standings].sort((a, b) => b.wins - a.wins || a.losses - b.losses || b.pointsFor - a.pointsFor)[0] ?? null
  const streakOf = (s: StoryStanding) => {
    const m = /^([WL])(\d+)$/i.exec(String(s.streak ?? '').trim())
    return m ? { kind: m[1].toUpperCase() as 'W' | 'L', n: Number(m[2]) } : null
  }
  const hot = input.standings.map((s) => ({ s, k: streakOf(s) })).filter((x) => x.k?.kind === 'W' && x.k.n >= 3).sort((a, b) => b.k!.n - a.k!.n)[0] ?? null
  const cold = input.standings.map((s) => ({ s, k: streakOf(s) })).filter((x) => x.k?.kind === 'L' && x.k.n >= 3).sort((a, b) => b.k!.n - a.k!.n)[0] ?? null

  // The headline: an upset is the story; otherwise a rout; otherwise the week's top score.
  const headline = upset
    ? `${upset.winner} stuns ${upset.loser}`
    // A rout is relative: 30 points is nothing in an NBA week (~400) and everything in a soccer one (~50).
    : blowout && blowout.winnerScore > 0 && blowout.margin / blowout.winnerScore >= 0.25
      ? `${blowout.winner} routs ${blowout.loser}`
      : `${top.team} owns the week`
  const title = `Week ${input.week}${playoffs ? ' (playoffs)' : ''}: ${headline}`

  const summaryBits: string[] = []
  if (upset) summaryBits.push(`${upset.winner} ${upsetWhy(upset)} and beat ${upset.loser} ${fmt(upset.winnerScore)}–${fmt(upset.loserScore)}.`)
  summaryBits.push(`${top.team} put up the week's top score, ${fmt(top.score)}.`)
  if (leader && !playoffs) summaryBits.push(`${leader.team} leads ${input.leagueName} at ${record(leader)}.`)

  const lines: string[] = [`Top score: ${top.team}, ${fmt(top.score)}`]
  if (blowout) lines.push(`Biggest win: ${blowout.winner} over ${blowout.loser} by ${fmt(blowout.margin)}`)
  if (closest && closest !== blowout) lines.push(`Closest game: ${closest.winner} edged ${closest.loser} by ${fmt(closest.margin)}`)
  if (upset) lines.push(`Upset: ${upset.winner} ${upsetWhy(upset)} and beat ${upset.loser}`)
  const tied = decided.filter((g) => g.tie)
  for (const g of tied) lines.push(`Tie: ${g.home} and ${g.away}, ${fmt(g.homeScore)} each`)
  if (leader) lines.push(`Standings leader: ${leader.team}, ${record(leader)}`)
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
    },
  }
}

/** The name a story calls a team by: its team name, else its manager's. Shared with the playoff story. */
export const storyTeamName = (r: { teamName: string | null; ownerName: string | null } | null | undefined) =>
  r?.teamName?.trim() || r?.ownerName?.trim() || 'A team'
const teamName = storyTeamName

/**
 * Write the storyline for one finalized week of a native season. Idempotent per (league, season, week): a re-run of
 * the finalizer rewrites the same row. Returns whether one was written.
 */
export async function writeNativeWeeklyStoryline(prisma: PrismaClient, seasonId: string, week: number): Promise<boolean> {
  const season = await prisma.redraftSeason.findUnique({
    where: { id: seasonId },
    select: { leagueId: true, season: true, league: { select: { name: true, platform: true } } },
  })
  // An import's results are its provider's story.
  if (!season?.league || !isNativePlatform(season.league.platform)) return false

  const rows = await prisma.redraftMatchup.findMany({
    // The season's own games: a pre-league week (played before the draft) is not part of its story.
    where: { seasonId, week, status: 'final', isMedianMatchup: false, awayRosterId: { not: null }, NOT: { type: 'pre_league' } },
    select: {
      homeRosterId: true, awayRosterId: true,
      type: true, homeScore: true, awayScore: true, homeWinPct: true, awayWinPct: true,
      homeRoster: { select: { teamName: true, ownerName: true } },
      awayRoster: { select: { teamName: true, ownerName: true } },
    },
  })
  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId },
    select: { id: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true, pointsFor: true, streak: true },
  })
  const winsNow = new Map(rosters.map((r) => [r.id, r.wins ?? 0]))
  // Wins going into the week: the standings now, less this week's own result.
  const winsBefore = (rosterId: string | null, won: boolean) => {
    const w = rosterId ? winsNow.get(rosterId) : undefined
    return w == null ? null : Math.max(0, w - (won ? 1 : 0))
  }
  const games: StoryGame[] = rows.map((r) => ({
    home: teamName(r.homeRoster),
    away: teamName(r.awayRoster),
    homeScore: Number(r.homeScore ?? 0),
    awayScore: Number(r.awayScore ?? 0),
    homeWinPct: typeof r.homeWinPct === 'number' ? (r.homeWinPct > 1 ? r.homeWinPct / 100 : r.homeWinPct) : null,
    awayWinPct: typeof r.awayWinPct === 'number' ? (r.awayWinPct > 1 ? r.awayWinPct / 100 : r.awayWinPct) : null,
    playoff: String(r.type ?? '').toLowerCase().includes('playoff'),
    homeWinsBefore: winsBefore(r.homeRosterId, Number(r.homeScore ?? 0) > Number(r.awayScore ?? 0)),
    awayWinsBefore: winsBefore(r.awayRosterId, Number(r.awayScore ?? 0) > Number(r.homeScore ?? 0)),
  }))
  const standings: StoryStanding[] = rosters.map((r) => ({
    team: teamName(r), wins: r.wins ?? 0, losses: r.losses ?? 0, ties: r.ties ?? 0, pointsFor: Number(r.pointsFor ?? 0), streak: r.streak,
  }))

  const story = buildWeeklyStoryline({ leagueName: season.league.name ?? 'the league', week, games, standings })
  if (!story) return false

  const where = { leagueId: season.leagueId, season: season.season, week, storyType: 'weekly_storyline' }
  const existing = await prisma.leagueStoryline.findFirst({ where, select: { id: true } })
  const data = { title: story.title, summary: story.summary, body: story.body, metadata: story.metadata as never, source: 'deterministic' }
  if (existing) await prisma.leagueStoryline.update({ where: { id: existing.id }, data })
  else await prisma.leagueStoryline.create({ data: { ...where, ...data } })
  return true
}

/**
 * The same story, sent to the league chat (owner, 2026-12-02: "storyline creation works and is automatically sent
 * to the league to hype the league"). It was written to the League page only; the one chat poster was a Tuesday
 * recap a native commissioner had to switch on, which is a week late for baseball. Posted here, the moment the
 * week is final, in every sport.
 *
 * Through `postChimmyMoment`, so it is sent once per week (a re-run is a duplicate and posts nothing) and obeys the
 * commissioner's "Chimmy speaks up" switch. Posted as `weekly_awards`, so the Tuesday recap sees this league as
 * already recapped and does not post a second one.
 */
export async function postNativeWeeklyStorylineToChat(prisma: PrismaClient, seasonId: string, week: number): Promise<boolean> {
  const season = await prisma.redraftSeason.findUnique({ where: { id: seasonId }, select: { leagueId: true, season: true } })
  if (!season) return false
  const story = await prisma.leagueStoryline.findFirst({
    where: { leagueId: season.leagueId, season: season.season, week, storyType: 'weekly_storyline' },
    select: { title: true, body: true },
  })
  if (!story?.title) return false
  const { postChimmyMoment } = await import('@/lib/league-chat/chimmyMoments')
  const result = await postChimmyMoment({
    leagueId: season.leagueId,
    kind: 'weekly_awards',
    dedupeKey: `storyline:${season.season}:${week}`,
    text: [story.title, story.body].filter(Boolean).join('\n'),
  })
  return result.posted
}
