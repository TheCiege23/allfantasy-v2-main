/**
 * The playoff and championship story for a native league (owner, 2026-12-02: "we need to build out the story
 * creator for playoffs and championships like 'he made it to the championship last season and lost, this is his
 * redemption story' or 'went from last to the playoffs this season'").
 *
 * The weekly storyline (./weeklyStoryline.ts) stops when the regular season does: a playoff round is not a set of
 * `RedraftMatchup` rows, so no round and no title game ever got a story. This is the builder for those. PURE: it
 * reads nothing and calls no model. Every sentence is a reading of a stored score, seed, record or prior-season
 * finish that the caller passed in, and an angle whose facts are missing is simply not told. A league in its first
 * season, with no history at all, still gets a full story from this season's bracket.
 *
 * The reader that fills these inputs from the database, the writer and the chat post are in ./playoffStoryline.ts.
 */

export const PLAYOFF_STORY_TYPE = 'playoff_storyline'
export const CHAMPIONSHIP_STORY_TYPE = 'championship_storyline'
/** Every story the League page's story card shows, newest season and week first. */
export const LEAGUE_PAGE_STORY_TYPES: string[] = ['weekly_storyline', PLAYOFF_STORY_TYPE, CHAMPIONSHIP_STORY_TYPE]

/** One completed earlier season for the manager who runs a team now. */
export type PriorSeasonFinish = {
  year: number
  champion: boolean
  runnerUp: boolean
  /** null when that season's playoff field is not on record: no claim is made either way. */
  madePlayoffs: boolean | null
  /** Bottom of that season's regular-season table. */
  lastPlace: boolean
  wins?: number | null
  losses?: number | null
  ties?: number | null
}

export type PlayoffStoryTeam = {
  id: string
  name: string
  seed?: number | null
  wins?: number | null
  losses?: number | null
  ties?: number | null
  pointsFor?: number | null
  /** The team's worst standing this regular season, when the stored results give one. */
  lowPoint?: { rank: number; teams: number; week: number; wins: number; losses: number; ties?: number | null } | null
  /** Earlier seasons in THIS league for the same manager. Empty or absent when there are none on record. */
  history?: PriorSeasonFinish[] | null
}

export type PlayoffStoryGame = {
  homeId: string
  awayId: string
  homeScore: number
  awayScore: number
  /** null when the game is not decided (a tie two equal seeds left for the commissioner). */
  winnerId: string | null
  /** The score was level and the higher seed went through. */
  decidedBySeed?: boolean
  /** A best-of-N series: the games each side won. */
  series?: { homeWins: number; awayWins: number } | null
  /** The third-place game, played alongside the final. */
  thirdPlace?: boolean
}

export type PlayoffStoryRound = {
  roundNumber: number
  roundName: string
  games: PlayoffStoryGame[]
  /** Teams that sat this round out with a bye. */
  byes?: string[]
}

export type PlayoffStoryInput = {
  leagueName: string
  /** The season being played, as the league stores it (a year). */
  season: number
  /** The round just sealed. */
  round: PlayoffStoryRound
  /** True when that round is the bracket's last: its title game decides the champion. */
  isFinal: boolean
  /** The title-bracket rounds before it, for the champion's path. */
  earlierRounds?: PlayoffStoryRound[]
  /** The round after this one, when the bracket has one. `pairings` only where both sides are already known. */
  next?: { roundName: string; isFinal: boolean; pairings: Array<[string, string]> } | null
  teams: PlayoffStoryTeam[]
  /** How many teams made the playoffs. */
  fieldSize?: number | null
  /** The league's most recent completed season before this one, when it has one on record. */
  lastCompletedSeason?: number | null
  /** True only when the league has no earlier season on record anywhere. */
  inauguralSeason?: boolean
}

export type PlayoffStoryAngle =
  // The championship, strongest first.
  | 'redemption_title'
  | 'repeat_champion'
  | 'worst_to_first'
  | 'drought_ended'
  | 'first_title'
  | 'cinderella_champion'
  | 'last_place_to_champion'
  | 'final_rematch'
  | 'top_seed_champion'
  | 'champion'
  // A round, strongest first.
  | 'redemption_alive'
  | 'repeat_alive'
  | 'final_rematch_set'
  | 'last_to_playoffs'
  | 'top_seed_out'
  | 'champion_dethroned'
  | 'cinderella_run'
  | 'drought_shot'
  | 'first_playoff_win'
  | 'climb_alive'
  | 'redemption_denied'
  | 'round'

/**
 * The one order angles are chosen in. Earlier wins. Two candidates for the same angle are separated by the
 * angle's own weight (a bigger seed gap, a longer wait), then by the better seed, then by name, so the same
 * inputs always give the same story.
 */
export const CHAMPIONSHIP_ANGLE_PRIORITY: PlayoffStoryAngle[] = [
  'redemption_title',
  'repeat_champion',
  'worst_to_first',
  'drought_ended',
  'first_title',
  'cinderella_champion',
  'last_place_to_champion',
  'final_rematch',
  'top_seed_champion',
  'champion',
]
export const ROUND_ANGLE_PRIORITY: PlayoffStoryAngle[] = [
  'redemption_alive',
  'repeat_alive',
  'final_rematch_set',
  'last_to_playoffs',
  'top_seed_out',
  'champion_dethroned',
  'cinderella_run',
  'drought_shot',
  'first_playoff_win',
  'climb_alive',
  'redemption_denied',
  'round',
]

export type PlayoffStory = {
  storyType: typeof PLAYOFF_STORY_TYPE | typeof CHAMPIONSHIP_STORY_TYPE
  title: string
  summary: string
  body: string
  metadata: Record<string, unknown>
}

/** A wait this long (in seasons) is a drought, not just "no title yet". */
const DROUGHT_SEASONS = 3
/** A margin under this share of the winning score is a game that went to the wire. */
const CLOSE_SHARE = 0.05
/** A margin at or over this share of the winning score is a rout (the weekly story's own rule). */
const ROUT_SHARE = 0.25
const MAX_TITLE = 160

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1)
const ordinal = (n: number) => {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}
const clampTitle = (t: string) => (t.length > MAX_TITLE ? `${t.slice(0, MAX_TITLE - 3)}...` : t)
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

type TeamView = PlayoffStoryTeam & {
  record: string | null
  last: PriorSeasonFinish | null
  titles: number
  lastTitleYear: number | null
  /** Titles in a row ending with the league's last completed season. */
  titleStreak: number
  seasonsPlayed: number
  /** null when any earlier season's playoff field is unknown. */
  playoffAppearances: number | null
}

function viewOf(team: PlayoffStoryTeam, lastCompletedSeason: number | null): TeamView {
  const history = [...(team.history ?? [])].filter((h) => Number.isFinite(h.year)).sort((a, b) => b.year - a.year)
  const titleYears = history.filter((h) => h.champion).map((h) => h.year)
  let titleStreak = 0
  if (lastCompletedSeason != null) {
    for (let year = lastCompletedSeason; history.some((h) => h.year === year && h.champion); year -= 1) titleStreak += 1
  }
  const known = history.every((h) => h.champion || h.runnerUp || h.madePlayoffs != null)
  return {
    ...team,
    record: team.wins == null || team.losses == null ? null : `${team.wins}-${team.losses}${team.ties ? `-${team.ties}` : ''}`,
    last: lastCompletedSeason == null ? null : history.find((h) => h.year === lastCompletedSeason) ?? null,
    titles: titleYears.length,
    lastTitleYear: titleYears[0] ?? null,
    titleStreak,
    seasonsPlayed: history.length,
    playoffAppearances: known ? history.filter((h) => h.champion || h.runnerUp || h.madePlayoffs === true).length : null,
  }
}

type GameView = PlayoffStoryGame & {
  winner: TeamView
  loser: TeamView
  winnerScore: number
  loserScore: number
  margin: number
}

/** "beat X 120.4-101.2", or the series, or the seed tiebreak. Only what the game row says. */
function resultPhrase(g: GameView): string {
  if (g.series) {
    const w = g.winnerId === g.homeId ? g.series.homeWins : g.series.awayWins
    const l = g.winnerId === g.homeId ? g.series.awayWins : g.series.homeWins
    return `beat ${g.loser.name} ${w}-${l} in the series`
  }
  if (g.decidedBySeed) return `tied ${g.loser.name} ${fmt(g.winnerScore)}-${fmt(g.loserScore)} and went through as the higher seed`
  return `beat ${g.loser.name} ${fmt(g.winnerScore)}-${fmt(g.loserScore)}`
}

const seedTag = (t: TeamView) => (t.seed != null ? `${t.seed}-seed ${t.name}` : t.name)
const lastSeasonWords = (season: number, year: number) => (year === season - 1 ? 'last season' : `in ${year}`)

type Candidate = { angle: PlayoffStoryAngle; team: TeamView; weight: number; headline: string; line: string }

function pick(candidates: Candidate[], priority: PlayoffStoryAngle[]): Candidate[] {
  const rank = new Map(priority.map((a, i) => [a, i]))
  return [...candidates].sort(
    (a, b) =>
      (rank.get(a.angle) ?? 999) - (rank.get(b.angle) ?? 999) ||
      b.weight - a.weight ||
      (a.team.seed ?? 999) - (b.team.seed ?? 999) ||
      a.team.name.localeCompare(b.team.name) ||
      a.team.id.localeCompare(b.team.id),
  )
}

/**
 * The story of one sealed playoff round, or of the championship when that round is the final. Null when the round
 * has no decided game, or when the final itself has no winner yet. Pure.
 */
export function buildPlayoffStory(input: PlayoffStoryInput): PlayoffStory | null {
  const lastCompleted = input.lastCompletedSeason ?? null
  const teams = new Map(input.teams.map((t) => [t.id, viewOf(t, lastCompleted)]))
  const view = (g: PlayoffStoryGame): GameView | null => {
    if (!g.winnerId || !Number.isFinite(g.homeScore) || !Number.isFinite(g.awayScore)) return null
    const winner = teams.get(g.winnerId)
    const loser = teams.get(g.winnerId === g.homeId ? g.awayId : g.homeId)
    if (!winner || !loser || (g.winnerId !== g.homeId && g.winnerId !== g.awayId)) return null
    const winnerScore = g.winnerId === g.homeId ? g.homeScore : g.awayScore
    const loserScore = g.winnerId === g.homeId ? g.awayScore : g.homeScore
    return { ...g, winner, loser, winnerScore, loserScore, margin: Math.abs(winnerScore - loserScore) }
  }
  const decided = input.round.games.map(view).filter((g): g is GameView => g != null)
  const bracketGames = decided.filter((g) => !g.thirdPlace)
  if (bracketGames.length === 0) return null

  const fieldSize = input.fieldSize ?? Math.max(0, ...input.teams.map((t) => t.seed ?? 0))
  /** A seed from the bottom half of the field, and never the top two. */
  const lowSeed = (t: TeamView) => t.seed != null && fieldSize >= 4 && t.seed >= 3 && t.seed > fieldSize / 2
  const lastPlaceLowPoint = (t: TeamView) =>
    t.lowPoint && t.lowPoint.teams >= 4 && t.lowPoint.rank >= t.lowPoint.teams ? t.lowPoint : null
  const lowPointRecord = (p: NonNullable<TeamView['lowPoint']>) => `${p.wins}-${p.losses}${p.ties ? `-${p.ties}` : ''}`
  /** Seasons a manager has waited: every earlier season in the league without a title, since the last one. */
  const wait = (t: TeamView) =>
    t.lastTitleYear != null ? input.season - t.lastTitleYear : t.seasonsPlayed >= DROUGHT_SEASONS ? t.seasonsPlayed + 1 : 0
  /** Last season's final, when both of its teams are still in the league. */
  const lastChampion = [...teams.values()].find((t) => t.last?.champion) ?? null
  const lastRunnerUp = [...teams.values()].find((t) => t.last?.runnerUp) ?? null
  const isLastFinalPair = (a: string, b: string) =>
    Boolean(lastChampion && lastRunnerUp && [a, b].includes(lastChampion.id) && [a, b].includes(lastRunnerUp.id))
  const when = lastCompleted != null ? lastSeasonWords(input.season, lastCompleted) : 'last season'
  const priorRecord = (h: PriorSeasonFinish) =>
    h.wins != null && h.losses != null ? ` at ${h.wins}-${h.losses}${h.ties ? `-${h.ties}` : ''}` : ''

  const resultLine = (g: GameView) =>
    `${g.thirdPlace ? 'Third place' : input.round.roundName}: ${seedTag(g.winner)} ${resultPhrase(g)}`
  const metaGames = decided.map((g) => ({
    winner: g.winner.name,
    loser: g.loser.name,
    winnerScore: g.winnerScore,
    loserScore: g.loserScore,
    thirdPlace: Boolean(g.thirdPlace),
  }))

  // ── The championship ────────────────────────────────────────────────────────────────────────────────────────
  if (input.isFinal) {
    const final = bracketGames[0]
    const champ = final.winner
    const runnerUp = final.loser
    const candidates: Candidate[] = []
    const add = (angle: PlayoffStoryAngle, weight: number, headline: string, line: string) =>
      candidates.push({ angle, team: champ, weight, headline, line })

    if (champ.last?.runnerUp) {
      add('redemption_title', 1, `Redemption: ${champ.name} wins the title`,
        `${champ.name} reached the final ${when} and lost it. This time ${champ.name} finished the job: a redemption story with a title at the end.`)
    }
    if (champ.titleStreak >= 1) {
      const run = champ.titleStreak + 1
      add('repeat_champion', run, run >= 3 ? `Dynasty: ${champ.name} wins a ${ordinal(run)} straight title` : `Back to back: ${champ.name} repeats as champion`,
        run >= 3
          ? `${champ.name} has now won ${run} titles in a row. That is a dynasty.`
          : `${champ.name} won it ${when} and won it again. Back-to-back champion.`)
    }
    if (champ.last?.lastPlace) {
      add('worst_to_first', 1, `Worst to first: ${champ.name} wins the title`,
        `${champ.name} finished last ${when}${priorRecord(champ.last)}. One season later ${champ.name} is the champion: worst to first.`)
    }
    if (!champ.titleStreak && wait(champ) >= DROUGHT_SEASONS) {
      add('drought_ended', wait(champ), `The wait is over: ${champ.name} wins the title`,
        champ.lastTitleYear != null
          ? `${champ.name} had not won it since ${champ.lastTitleYear}. The drought is over.`
          : `${champ.name} played ${champ.seasonsPlayed} seasons in ${input.leagueName} without a title. The wait is over.`)
    }
    if (champ.titles === 0 && champ.seasonsPlayed >= 1) {
      add('first_title', champ.seasonsPlayed, `First title: ${champ.name} is the champion`,
        `This is the first title ${champ.name} has won in ${input.leagueName}.`)
    }
    if (lowSeed(champ)) {
      add('cinderella_champion', champ.seed ?? 0, `Cinderella champion: ${seedTag(champ)} wins it all`,
        `${champ.name} came in as the ${champ.seed} seed out of ${fieldSize} and won every round. A Cinderella run all the way to the title.`)
    }
    const champLow = lastPlaceLowPoint(champ)
    if (champLow) {
      add('last_place_to_champion', 1, `From last place to champion: ${champ.name}`,
        `${champ.name} sat in last place after Week ${champLow.week} at ${lowPointRecord(champLow)}. ${champ.name} ends the season as champion.`)
    }
    if (isLastFinalPair(champ.id, runnerUp.id)) {
      add('final_rematch', 1, `Rematch: ${champ.name} beats ${runnerUp.name} for the title`,
        champ.last?.champion
          ? `The final was a rematch of the one played ${when}, and ${champ.name} beat ${runnerUp.name} again.`
          : `The final was a rematch of the one played ${when}, and this time ${champ.name} beat ${runnerUp.name}.`)
    }
    if (champ.seed === 1) {
      add('top_seed_champion', 1, `${champ.name} finishes the job as the top seed`,
        `${champ.name} was the top seed${champ.record ? ` at ${champ.record}` : ''} and backed it up with the title.`)
    }
    add('champion', 0, `${champ.name} wins the ${input.season} title`,
      input.inauguralSeason
        ? `${champ.name} is the first champion of ${input.leagueName}.`
        : `${champ.name} is the ${input.season} champion of ${input.leagueName}.`)

    const ordered = pick(candidates, CHAMPIONSHIP_ANGLE_PRIORITY)
    const lead = ordered[0]
    const told = ordered.filter((c) => c.angle !== 'champion')

    // The champion's way through the bracket, round by round, from the stored games.
    const path: string[] = []
    for (const round of [...(input.earlierRounds ?? [])].sort((a, b) => a.roundNumber - b.roundNumber)) {
      const game = round.games.map(view).find((g) => g && !g.thirdPlace && g.winner.id === champ.id)
      if (game) path.push(`${round.roundName}: ${resultPhrase(game)}`)
      else if (round.byes?.includes(champ.id)) path.push(`${round.roundName}: bye`)
    }
    path.push(`${input.round.roundName}: ${resultPhrase(final)}`)

    const summaryBits = [`${champ.name} ${resultPhrase(final)} to win the ${input.season} ${input.leagueName} title.`, lead.line]
    if (lead.angle !== 'champion' && told[1]) summaryBits.push(told[1].line)

    const lines: string[] = [`Champion: ${seedTag(champ)}${champ.record ? ` (${champ.record})` : ''}`]
    lines.push(`Final: ${champ.name} ${resultPhrase(final)}`)
    lines.push(`Runner-up: ${seedTag(runnerUp)}${runnerUp.record ? ` (${runnerUp.record})` : ''}`)
    if (path.length > 1) lines.push(`Path to the title: ${path.join('; ')}`)
    // The summary already told its angles; the body carries the rest.
    for (const c of told) if (!summaryBits.includes(c.line)) lines.push(`Storyline: ${c.line}`)
    if (runnerUp.last?.runnerUp) lines.push(`Storyline: ${runnerUp.name} has now lost the final two seasons running.`)
    else if (runnerUp.last?.champion) lines.push(`Storyline: ${runnerUp.name} won it ${when} and fell one game short of a repeat.`)
    if (champ.pointsFor != null && champ.record) lines.push(`Regular season: ${champ.name} went ${champ.record} with ${fmt(champ.pointsFor)} points`)
    const third = decided.find((g) => g.thirdPlace)
    if (third) lines.push(`Third place: ${seedTag(third.winner)} ${resultPhrase(third)}`)

    return {
      storyType: CHAMPIONSHIP_STORY_TYPE,
      title: clampTitle(lead.headline),
      summary: summaryBits.join(' '),
      body: lines.join('\n'),
      metadata: {
        source: 'deterministic',
        kind: 'championship',
        round: input.round.roundNumber,
        angle: lead.angle,
        angles: ordered.map((c) => c.angle),
        champion: champ.name,
        runnerUp: runnerUp.name,
        games: metaGames,
      },
    }
  }

  // ── A round before the final ────────────────────────────────────────────────────────────────────────────────
  const nextIsFinal = Boolean(input.next?.isFinal)
  const candidates: Candidate[] = []
  // "the Championship" reads better as "the final".
  const nextName = input.next ? (nextIsFinal ? 'final' : lower(input.next.roundName)) : null
  // Not "back in": these lines are about where a team started, and most of them never played a final.
  const onward = nextIsFinal ? 'is in the final' : 'is still alive'
  // The first round a team plays is where "made the playoffs" is the story, win or lose.
  const firstGame = (t: TeamView) =>
    !(input.earlierRounds ?? []).some((r) => r.games.some((g) => g.homeId === t.id || g.awayId === t.id))

  for (const g of bracketGames) {
    const w = g.winner
    const l = g.loser
    const add = (angle: PlayoffStoryAngle, team: TeamView, weight: number, headline: string, line: string) =>
      candidates.push({ angle, team, weight, headline, line })

    if (w.last?.runnerUp) {
      add('redemption_alive', w, nextIsFinal ? 2 : 1, nextIsFinal ? `${w.name} is back in the final` : `${w.name} keeps the redemption run alive`,
        nextIsFinal
          ? `${w.name} made it to the championship ${when} and lost. Now ${w.name} is back in the final: this is the redemption story.`
          : `${w.name} lost the final ${when}. The redemption run is still alive after this round.`)
    }
    if (w.last?.champion) {
      add('repeat_alive', w, nextIsFinal ? 2 : 1, nextIsFinal ? `${w.name} is one win from a repeat` : `${w.name} keeps the title defense alive`,
        nextIsFinal
          ? `${w.name} won the title ${when} and is one win from doing it again.`
          : `${w.name} won the title ${when} and the defense goes on.`)
    }
    for (const t of [w, l]) {
      if (!t.last?.lastPlace) continue
      const won = t.id === w.id
      if (!won && !firstGame(t)) continue
      add('last_to_playoffs', t, won ? (nextIsFinal ? 3 : 2) : 1,
        won ? (nextIsFinal ? `From last place to the final: ${t.name}` : `From last place to a playoff win: ${t.name}`) : `${t.name} went from last place to the playoffs`,
        won
          ? `${t.name} finished last ${when}${priorRecord(t.last)}. This season ${t.name} went from last to the playoffs and ${nextIsFinal ? 'is now in the final' : 'is still winning'}.`
          : `${t.name} finished last ${when}${priorRecord(t.last)} and went from last to the playoffs this season. The run ends here.`)
    }
    if (l.seed === 1) {
      add('top_seed_out', w, (w.seed ?? 2) - 1, `${seedTag(w)} knocks out top seed ${l.name}`,
        `The top seed is out. ${l.name}${l.record ? ` went ${l.record} in the regular season and` : ''} lost to ${seedTag(w)}.`)
    }
    if (l.last?.champion) {
      add('champion_dethroned', w, 1, `${w.name} ends the title defense of ${l.name}`,
        `${l.name} won the title ${when}. There will be a new champion: ${w.name} ended the defense.`)
    }
    if (lowSeed(w) && l.seed != null && w.seed != null && l.seed < w.seed) {
      add('cinderella_run', w, w.seed - l.seed, `Cinderella: ${seedTag(w)} takes down ${seedTag(l)}`,
        `${w.name} came in as the ${w.seed} seed out of ${fieldSize} and ${onward} after beating the ${l.seed} seed.`)
    }
    if (nextIsFinal && !w.last?.champion && wait(w) >= DROUGHT_SEASONS) {
      add('drought_shot', w, wait(w), `${w.name} gets a shot at ending the drought`,
        w.lastTitleYear != null
          ? `${w.name} has not won the title since ${w.lastTitleYear} and is one win away.`
          : `${w.name} has played ${w.seasonsPlayed} seasons in ${input.leagueName} without a title and is one win away from the first.`)
    }
    if (w.seasonsPlayed >= 1 && w.playoffAppearances === 0 && firstGame(w)) {
      add('first_playoff_win', w, w.seasonsPlayed, `${w.name} wins in a first playoff appearance`,
        `${w.name} had never made the playoffs in ${input.leagueName}. First appearance, first win.`)
    }
    const low = lastPlaceLowPoint(w)
    if (low) {
      add('climb_alive', w, 1, nextIsFinal ? `From last place to the final: ${w.name}` : `From last place to a playoff win: ${w.name}`,
        `${w.name} sat in last place after Week ${low.week} at ${lowPointRecord(low)} and ${onward}.`)
    }
    if (l.last?.runnerUp) {
      add('redemption_denied', l, 1, `${w.name} ends the redemption run of ${l.name}`,
        `${l.name} lost the final ${when} and will not get another shot at it this season.`)
    }
  }
  if (input.next?.isFinal) {
    for (const [a, b] of input.next.pairings) {
      if (!isLastFinalPair(a, b) || !lastChampion || !lastRunnerUp) continue
      candidates.push({
        angle: 'final_rematch_set', team: lastRunnerUp, weight: 1,
        headline: `Rematch: ${lastChampion.name} and ${lastRunnerUp.name} meet in the final again`,
        line: `The final is a rematch of the one played ${when}, when ${lastChampion.name} beat ${lastRunnerUp.name}.`,
      })
    }
  }

  // The fallback: this round's own games. A seed upset, then a game at the wire, then a rout, then who advanced.
  const bySeedGap = [...bracketGames]
    .filter((g) => g.winner.seed != null && g.loser.seed != null && g.winner.seed > g.loser.seed)
    .sort((a, b) => (b.winner.seed! - b.loser.seed!) - (a.winner.seed! - a.loser.seed!) || a.winner.name.localeCompare(b.winner.name))[0]
  const closest = [...bracketGames].filter((g) => !g.series).sort((a, b) => a.margin - b.margin || a.winner.name.localeCompare(b.winner.name))[0] ?? null
  const widest = [...bracketGames].filter((g) => !g.series).sort((a, b) => b.margin - a.margin || a.winner.name.localeCompare(b.winner.name))[0] ?? null
  const share = (g: GameView) => (g.winnerScore > 0 ? g.margin / g.winnerScore : 0)
  const advancing = bracketGames.map((g) => g.winner.name)
  const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
  const plain: Candidate = bySeedGap
    ? { angle: 'round', team: bySeedGap.winner, weight: 0, headline: `${seedTag(bySeedGap.winner)} upsets ${seedTag(bySeedGap.loser)}`, line: `${bySeedGap.winner.name} ${resultPhrase(bySeedGap)} as the lower seed.` }
    : closest && !closest.decidedBySeed && share(closest) > 0 && share(closest) < CLOSE_SHARE
      ? { angle: 'round', team: closest.winner, weight: 0, headline: `${closest.winner.name} survives ${closest.loser.name}`, line: `${closest.winner.name} ${resultPhrase(closest)}, a margin of ${fmt(closest.margin)}.` }
      : widest && share(widest) >= ROUT_SHARE
        ? { angle: 'round', team: widest.winner, weight: 0, headline: `${widest.winner.name} rolls past ${widest.loser.name}`, line: `${widest.winner.name} ${resultPhrase(widest)}.` }
        : { angle: 'round', team: bracketGames[0].winner, weight: 0, headline: `${list(advancing)} ${advancing.length === 1 ? 'advances' : 'advance'}`, line: `${list(advancing)} ${advancing.length === 1 ? 'moves' : 'move'} on${nextName ? ` to the ${nextName}` : ''}.` }
  candidates.push(plain)

  const ordered = pick(candidates, ROUND_ANGLE_PRIORITY)
  const lead = ordered[0]
  // One line per angle and team, in priority order.
  const told = ordered.filter((c, i) => c.angle !== 'round' && ordered.findIndex((o) => o.angle === c.angle && o.team.id === c.team.id) === i)

  const summaryBits = [lead.line]
  if (told[1]) summaryBits.push(told[1].line)
  const leadGame = bracketGames.find((g) => g.winner.id === lead.team.id) ?? bracketGames.find((g) => g.loser.id === lead.team.id)
  if (leadGame && lead.angle !== 'round') summaryBits.push(`${leadGame.winner.name} ${resultPhrase(leadGame)}.`)

  const lines: string[] = bracketGames.map(resultLine)
  for (const g of decided.filter((d) => d.thirdPlace)) lines.push(resultLine(g))
  for (const c of told) if (!summaryBits.includes(c.line)) lines.push(`Storyline: ${c.line}`)
  const name = (id: string) => teams.get(id)?.name ?? null
  const pairs = (input.next?.pairings ?? []).map(([a, b]) => [name(a), name(b)]).filter((p): p is [string, string] => Boolean(p[0] && p[1]))
  if (input.next && pairs.length > 0) lines.push(`Next, the ${nextName}: ${pairs.map(([a, b]) => `${a} vs ${b}`).join('; ')}`)
  else if (input.next) lines.push(`Still alive: ${list([...advancing, ...(input.round.byes ?? []).map(name).filter((n): n is string => Boolean(n))])}`)
  lines.push(`Eliminated: ${list(bracketGames.map((g) => g.loser.name))}`)

  return {
    storyType: PLAYOFF_STORY_TYPE,
    title: clampTitle(`${input.round.roundName}: ${lead.headline}`),
    summary: summaryBits.join(' '),
    body: lines.join('\n'),
    metadata: {
      source: 'deterministic',
      kind: 'playoff_round',
      round: input.round.roundNumber,
      angle: lead.angle,
      angles: ordered.map((c) => c.angle),
      advanced: advancing,
      eliminated: bracketGames.map((g) => g.loser.name),
      games: metaGames,
    },
  }
}

/*
 * ── THE LOWER BRACKET (owner, 2026-12-03) ────────────────────────────────────────────────────────────
 *
 * The consolation bracket, the toilet bowl and the third-place game had no story: the reader above asks only for
 * the title bracket. This is a SHORT story for them, one per championship round `n` (the lower bracket plays round
 * `100 + n` over the same weeks, and the third-place game sits in the final's own row). Pure, like the title story,
 * and told only from what is stored: the lower games' scores, the seeds, the bracket's mode and the league's own
 * `consolation_plays_for` setting. A punishment is not a stored setting anywhere, so none is ever named.
 *
 * It is its own `storyType` and is NOT on `LEAGUE_PAGE_STORY_TYPES`: the League page shows one story, and the
 * championship (or the round's own story) stays the headline. The chat post waits for that story's post.
 */
export const CONSOLATION_STORY_TYPE = 'consolation_storyline'

export type LowerBracketStoryAngle = 'consolation_champion' | 'last_place' | 'third_place' | 'top_seed_fell' | 'lower_round'

export type LowerBracketStoryInput = {
  leagueName: string
  season: number
  /** The championship round `n` this lower round is played beside. */
  roundNumber: number
  /** The lower round's own name; a fallback is used when none is stored. */
  roundName?: string | null
  /** How the lower bracket advances: winners (`consolation`) or losers (`toilet_bowl`). Null when there is none. */
  mode: 'consolation' | 'toilet_bowl' | null
  /** The lower bracket's games in round `100 + n`. */
  games: PlayoffStoryGame[]
  /** True when that is the lower bracket's last round: its one game decides the consolation winner or last place. */
  isLowerFinal: boolean
  /** The third-place game, when it was played in round `n`. */
  thirdPlace?: PlayoffStoryGame | null
  teams: PlayoffStoryTeam[]
  /**
   * Who next season's No. 1 pick goes to, ONLY when the league's stored setting moves the draft order
   * (`consolationPlaysForSetsDraftOrder`): the lower final's winner or loser. Null makes no claim.
   */
  firstPickTo?: 'winner' | 'loser' | null
}

export type LowerBracketStory = {
  storyType: typeof CONSOLATION_STORY_TYPE
  title: string
  summary: string
  body: string
  metadata: Record<string, unknown>
}

/** A seed at or above this one is a "top seed" for the fell-to-the-lower-bracket angle. */
const TOP_SEED = 2

/**
 * The lower bracket's story for one round, or null when nothing in it is decided. Shorter than the title story by
 * design: a headline, one or two sentences, and the results.
 */
export function buildLowerBracketStory(input: LowerBracketStoryInput): LowerBracketStory | null {
  const teams = new Map(input.teams.map((t) => [t.id, viewOf(t, null)]))
  const view = (g: PlayoffStoryGame | null | undefined): GameView | null => {
    if (!g || !g.winnerId || !Number.isFinite(g.homeScore) || !Number.isFinite(g.awayScore)) return null
    if (g.winnerId !== g.homeId && g.winnerId !== g.awayId) return null
    const winner = teams.get(g.winnerId)
    const loser = teams.get(g.winnerId === g.homeId ? g.awayId : g.homeId)
    if (!winner || !loser) return null
    const winnerScore = g.winnerId === g.homeId ? g.homeScore : g.awayScore
    const loserScore = g.winnerId === g.homeId ? g.awayScore : g.homeScore
    return { ...g, winner, loser, winnerScore, loserScore, margin: Math.abs(winnerScore - loserScore) }
  }
  const lowerGames = input.games.filter((g) => !g.thirdPlace).map(view).filter((g): g is GameView => g != null)
  const third = view(input.thirdPlace ? { ...input.thirdPlace, thirdPlace: true } : null)
  if (lowerGames.length === 0 && !third) return null

  const bracketName = input.mode === 'toilet_bowl' ? 'Toilet Bowl' : 'Consolation'
  const roundName = input.roundName?.trim() || (lowerGames.length ? `${bracketName} round ${input.roundNumber}` : 'Third-place game')
  const candidates: Array<{ angle: LowerBracketStoryAngle; team: TeamView; headline: string; line: string }> = []

  const final = input.isLowerFinal && lowerGames.length === 1 ? lowerGames[0]! : null
  if (final && input.mode === 'toilet_bowl') {
    const pickNote = input.firstPickTo === 'loser' ? ' and takes next season’s No. 1 pick' : ''
    candidates.push({
      angle: 'last_place', team: final.loser,
      headline: `${final.loser.name} finishes last`,
      line: `${final.loser.name} lost the Toilet Bowl final to ${final.winner.name}, ${fmt(final.loserScore)}-${fmt(final.winnerScore)}, and finishes last${pickNote}.`,
    })
    if (input.firstPickTo === 'winner') {
      candidates.push({ angle: 'last_place', team: final.winner, headline: '', line: `${final.winner.name} escapes last place and takes next season’s No. 1 pick.` })
    }
  } else if (final) {
    const pickNote = input.firstPickTo === 'winner' ? ' and next season’s No. 1 pick' : ''
    candidates.push({
      angle: 'consolation_champion', team: final.winner,
      headline: `${final.winner.name} wins the consolation bracket`,
      line: `${final.winner.name} ${resultPhrase(final)} to win the consolation bracket${pickNote}.`,
    })
  }
  if (third) {
    candidates.push({
      angle: 'third_place', team: third.winner,
      headline: `${third.winner.name} takes third place`,
      line: `${third.winner.name} ${resultPhrase(third)} to finish third.`,
    })
  }
  const fallen = lowerGames
    .flatMap((g) => [g.winner, g.loser])
    .filter((t) => t.seed != null && t.seed <= TOP_SEED)
    .sort((a, b) => a.seed! - b.seed! || a.name.localeCompare(b.name))[0]
  if (fallen) {
    candidates.push({
      angle: 'top_seed_fell', team: fallen,
      headline: `${seedTag(fallen)} drops to the ${bracketName.toLowerCase()} bracket`,
      line: `${seedTag(fallen)} went in as a top seed and is playing in the ${bracketName.toLowerCase()} bracket.`,
    })
  }
  if (lowerGames.length && !final) {
    const lead = [...lowerGames].sort((a, b) => b.margin - a.margin || a.winner.name.localeCompare(b.winner.name))[0]!
    candidates.push({
      angle: 'lower_round', team: lead.winner,
      headline: `${lead.winner.name} ${input.mode === 'toilet_bowl' ? 'stays out of the cellar' : 'moves on'}`,
      line: `${lead.winner.name} ${resultPhrase(lead)}.`,
    })
  }

  const order: LowerBracketStoryAngle[] = ['consolation_champion', 'last_place', 'third_place', 'top_seed_fell', 'lower_round']
  const ordered = [...candidates].sort((a, b) => order.indexOf(a.angle) - order.indexOf(b.angle))
  const lead = ordered.find((c) => c.headline) ?? ordered[0]!
  const summary = ordered.slice(0, 2).map((c) => c.line).join(' ')

  const resultLine = (g: GameView) => `${g.thirdPlace ? 'Third place' : roundName}: ${seedTag(g.winner)} ${resultPhrase(g)}`
  const lines = [...lowerGames.map(resultLine), ...(third ? [resultLine(third)] : [])]

  return {
    storyType: CONSOLATION_STORY_TYPE,
    title: clampTitle(`${roundName}: ${lead.headline}`),
    summary,
    body: lines.join('\n'),
    metadata: {
      source: 'deterministic',
      kind: 'lower_bracket_round',
      round: input.roundNumber,
      mode: input.mode,
      angle: lead.angle,
      angles: ordered.map((c) => c.angle),
      games: [...lowerGames, ...(third ? [third] : [])].map((g) => ({
        winner: g.winner.name, loser: g.loser.name, winnerScore: g.winnerScore, loserScore: g.loserScore, thirdPlace: Boolean(g.thirdPlace),
      })),
    },
  }
}
