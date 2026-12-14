import { allPlayShare, type Season, type Week } from '../engine/season'

export type Game = {
  week: number; homeRosterId: string; awayRosterId: string | null
  homeScore: number; awayScore: number; status: string
}
export type History = {
  currentWeek: number; playoffStartWeek: number; totalWeeks: number
  medianGame: boolean; schedule: Game[]; rosters: { id: string }[]
}
type Rules = { playoffTeams: number; roundLength: number; reseed: boolean }

export function buildHistory(s: History, rules: Rules) {
  const ids = s.rosters.map(r => r.id)
  const rounds = Math.ceil(Math.log2(rules.playoffTeams))
  const playoffWeeks = rounds * rules.roundLength
  if (ids.length < 2 || ids.length > 20 || new Set(ids).size !== ids.length ||
    !Number.isInteger(rules.playoffTeams) || rules.playoffTeams < 2 || rules.playoffTeams > ids.length ||
    ![1, 2].includes(rules.roundLength) || s.playoffStartWeek + playoffWeeks - 1 > s.totalWeeks ||
    s.totalWeeks > 18 || s.currentWeek >= s.playoffStartWeek || !s.schedule.length) return null

  // Midseason leagues start at their first regular fixture. Pre-league
  // placeholders never count as zero-point performances.
  const first = Math.min(...s.schedule.map(g => g.week))
  const played = s.currentWeek - first
  if (first < 1 || played < 3 || s.schedule.some(g => g.week >= s.playoffStartWeek)) return null
  const records = new Map(ids.map(id => [id, {
    wins: 0, losses: 0, ties: 0, pointsFor: 0, allPlayWins: 0, scores: [] as number[],
  }]))
  const weeks: Week[] = []
  let inProgress = false
  for (let week = first; week < s.playoffStartWeek; week++) {
    const games: Week['games'] = []
    const scores = new Map<string, number>()
    for (const g of s.schedule.filter(x => x.week === week)) {
      const a = g.homeRosterId, b = g.awayRosterId
      if (!b || a === b || scores.has(a) || scores.has(b) || !records.has(a) || !records.has(b) ||
        !Number.isFinite(g.homeScore) || !Number.isFinite(g.awayScore)) return null
      if (week < s.currentWeek) {
        if (g.status !== 'final') return null
      } else if (week === s.currentWeek && g.status === 'active') {
        // Only the pre-week baseline is estimable. Live scores do not enter
        // the model and the snapshot cannot be graded as a pregame forecast.
        inProgress = true
      } else if (g.status !== 'scheduled' || g.homeScore !== 0 || g.awayScore !== 0) return null
      games.push([a, b])
      scores.set(a, g.homeScore)
      scores.set(b, g.awayScore)
    }
    if (scores.size !== ids.length) return null
    if (week >= s.currentWeek) {
      weeks.push({ week, games, median: s.medianGame })
      continue
    }
    const sorted = [...scores.values()].sort((a, b) => a - b)
    if (sorted.every(v => v === 0)) return null
    const mid = (sorted[sorted.length / 2] + sorted[sorted.length / 2 - 1]) / 2
    for (const [a, b] of games) {
      for (const id of [a, b]) {
        const record = records.get(id)!
        const own = scores.get(id)!
        const other = scores.get(id === a ? b : a)!
        record.scores.push(own)
        record.pointsFor += own
        for (const opponent of s.medianGame ? [other, mid] : [other]) {
          if (own > opponent) record.wins++
          else if (own < opponent) record.losses++
          else record.ties++
        }
        record.allPlayWins += allPlayShare(own, sorted) * (s.medianGame ? 2 : 1)
      }
    }
  }
  const teams = ids.map(id => {
    const { scores, ...record } = records.get(id)!
    const mean = record.pointsFor / played
    const sd = Math.sqrt(scores.reduce((v, x) => v + (x - mean) ** 2, 0) / (played - 1))
    return { id, ...record, weekly: Array.from({ length: weeks.length + playoffWeeks }, () => ({ mean, sd })) }
  })
  if (teams.some(t => !(t.weekly[0].sd > 0))) return null
  const season: Season = { teams, weeks, playoffTeams: rules.playoffTeams,
    roundLengths: Array<number>(rounds).fill(rules.roundLength), reseed: rules.reseed }
  return { season, played, inProgress }
}
