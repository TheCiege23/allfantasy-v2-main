import { piratePracticeRosters } from './demo'
import type { MirrorPlayer, MirrorSide, PirateMirror } from './sleeperMirror'

// A deterministic miniature season. No league lookup, session or wall clock.
const extraTeams = [
  ['Port Royal', 'Noah Lane', 'Colin Miles', 'Kai Rivers', 'Jon Beck', 'Miles Stone', 'Ted Mills', 'Jon Ames'],
  ['Harbor Hawks', 'Chris Hart', 'Evan Ford', 'Jesse Clay', 'Zack Lee', 'Jay Cross', 'Logan Hayes', 'Cam Wells'],
  ['North Star', 'Casey Young', 'Cam Archer', 'Sam Hill', 'Ryan Burke', 'Max Park', 'Ben Wills', 'Miles Fox'],
  ['Storm Watch', 'Blake Fox', 'Leon North', 'Cal Reid', 'Ty Brown', 'Devon Green', 'Andy Evans', 'Nick Boyd'],
  ['Tide Runners', 'Sam Ellis', 'Cole Wood', 'Micah Wall', 'Bo King', 'Kyle West', 'Nico Reed', 'Eric Trent'],
] as const
const teams = [
  ...piratePracticeRosters.map(r => ({
    name: r.teamName,
    starters: r.players.filter(p => p.slotType === 'starter').map(p => ({ name: p.playerName, position: p.position })),
  })),
  ...extraTeams.map(([name, ...players]) => ({
    name, starters: players.map((player, i) => ({ name: player, position: ['QB','RB','RB','WR','WR','TE','K'][i]! })),
  })),
]

// Pairs in slot order. The two rosters used by the protection and claim dialogs meet in week 6.
const rounds = [
  [0,7, 1,6, 2,5, 3,4], [0,6, 7,5, 1,4, 2,3], [0,5, 6,4, 7,3, 1,2],
  [0,4, 5,3, 6,2, 7,1], [0,3, 4,2, 5,1, 6,7], [0,1, 2,7, 3,6, 4,5],
]
const scores = [
  [11024,10742,13652,9410,10428,11344,13432,12016],
  [12670,13816,12768,11236,10628,9850,11784,11332],
  [12242,11116,10608,10268,12572,11086,10118,14462],
  [9706,11742,11978,11368,12862,10536,13728,12224],
  [14228,11840,13496,10932,10888,11132,12024,12426],
  [13164,11838,10290,11244,11402,13546,12822,10874],
]
export const DEMO_WEEK = rounds.length

function startersFor(slot: number, week: number, total: number): MirrorPlayer[] {
  const players = teams[slot]!.starters
  const weights = players.map((_, i) => 8 + ((slot * 7 + i * 11 + week * 3) % 18))
  const sum = weights.reduce((a,b) => a + b, 0)
  let remaining = total
  return players.map((player, i) => {
    const value = i === players.length - 1 ? remaining : Math.round(total * weights[i]! / sum)
    remaining -= value
    return { ...player, points: value / 100 }
  })
}

export function publicPirateWeek(week: number): PirateMirror {
  if (!Number.isInteger(week) || week < 1 || week > DEMO_WEEK) throw new RangeError('Unknown example week')
  const played = scores.slice(0, week)
  const games: PirateMirror['games'] = []
  const draw = rounds[week - 1]!
  for (let i = 0; i < draw.length; i += 2) games.push([String(draw[i]), String(draw[i + 1])])
  const standings = teams.map(({ name }, slot) => {
    const wins = played.filter((score, i) => {
      const round = rounds[i]!
      const opponent = round[round.indexOf(slot) ^ 1]!
      return score[slot]! > score[opponent]!
    }).length
    const total = played.reduce((n, score) => n + score[slot]!, 0)
    return { name, slot, wins, total }
  }).sort((a,b) => b.wins - a.wins || b.total - a.total)
  return {
    season: 2026, week, current: DEMO_WEEK, weeks: rounds.map((_, i) => i + 1), syncedAt: null, games,
    teams: standings.map(({ name, slot, wins, total }, i): MirrorSide => ({
      id: String(slot), name, mine: slot === 0, rank: i + 1, avatar: null,
      record: wins + '–' + (week - wins), seasonPoints: total / 100,
      points: scores[week - 1]![slot]! / 100,
      starters: startersFor(slot, week, scores[week - 1]![slot]!),
    })),
  }
}
