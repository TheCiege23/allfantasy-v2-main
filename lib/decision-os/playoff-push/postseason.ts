import type { PlayoffBoard } from '../../core-app/playoffBoardModel'
export type Round = {
  round: number
  opponent: string
  result: 'W' | 'L' | null
  scored: number | null
  allowed: number | null
  weeks?: number[]
  series?: { wins:number; losses:number }
  bench?: {week:number; position:string; starter:string; reserve:string; delta:number}
  positions?: Array<{position:string; delta:number}>
}

export type BracketGame = {
  round: number
  a: string | null
  b: string | null
  winner: string | null
  weeks?: number[]
  series?: { homeWins:number; awayWins:number }
  scoreA?: number | null
  scoreB?: number | null
}

export function titlePath(games: BracketGame[], id: string): Round[] {
  const rounds: Round[] = []
  for (const g of games.slice().sort((a,b) => a.round-b.round)) {
    if (!g.a || !g.b || g.a === g.b || (g.a !== id && g.b !== id) || g.round < 1) continue
    if (rounds.some(r => r.round === g.round)) return []
    const home = g.a === id
    const opponent = home ? g.b : g.a
    const result = g.winner === id ? 'W' : g.winner === opponent ? 'L' : null
    const scored = home ? g.scoreA : g.scoreB
    const allowed = home ? g.scoreB : g.scoreA
    rounds.push({ round:g.round, opponent, result,
      ...(g.weeks?.length ? { weeks:g.weeks } : {}),
      ...(g.series ? { series: {
        wins:home?g.series.homeWins:g.series.awayWins, losses:home?g.series.awayWins:g.series.homeWins,
      } } : {}),
      scored: result && Number.isFinite(scored) ? scored! : null,
      allowed: result && Number.isFinite(allowed) ? allowed! : null })
    if (result !== 'W') break
  }
  return rounds
}

// Describe the score relative to this roster's own regular-season baseline.
// A tied score settled by seed is never a points deficit.
export function recap(round: Round, mean: number | null) {
  if (round.scored == null || round.allowed == null || !round.result) return null
  return {
    margin: round.scored - round.allowed,
    vsNormal: mean != null ? round.scored / (round.weeks?.length || 1) - mean : null,
  }
}

export type PushEvidence = {
  seed: number | null
  rounds: Round[]
  recent: string[]
  bracket?: {
    source: 'published' | 'pairings'
    estimatedSeed: number | null
    winsToTitle: number | null
    nextOpponents: string[]
  }
}

// Verify season and viewer identity before attaching any provider results.
// Never treat a projected field, a placement game or the lower bracket as a playoff win.
export function importedPath(board: PlayoffBoard | null, season: number, id: string) {
  if (!board || board.season !== season || board.state === 'projected' || board.you?.in !== 'championship') return null
  const rounds = board.championship.rounds
  const mine = rounds.flatMap(r => [...r.byes, ...r.games.flatMap(g=>[g.a.team,g.b.team])]).filter(t=>t?.isYou)
  if (!mine.length || mine.some(t=>t?.id !== id)) return null
  const games = rounds.flatMap(r => r.games.filter(g=>g.isYours && (g.place == null || g.place===1)).map(g=>({
    round: r.round, weeks:g.weeks, a:g.a.team?.id ?? null, b:g.b.team?.id ?? null,
    winner:g.state==='final' ? g.winnerId : null, scoreA:g.a.score, scoreB:g.b.score,
  })))
  const bracket: NonNullable<PushEvidence['bracket']> = {
    source: board.published ? 'published' : 'pairings',
    estimatedSeed: board.you.seed,
    winsToTitle: board.you.winsToTitle,
    nextOpponents: board.you.afterNext?.opponents.map(t=>t.name) ?? [],
  }
  return { bracket, rounds:titlePath(games,id) }
}

export function scoringDetails(value:unknown) {
  if (!value || typeof value!=='object') return {}
  const { scoredWeeks,series } = value as {scoredWeeks?:unknown;series?:{homeWins?:unknown;awayWins?:unknown}}
  const weeks = Array.isArray(scoredWeeks) && scoredWeeks.every(w=>Number.isInteger(w) && w>0)
    ? [...new Set<number>(scoredWeeks)] : []
  const wins = (n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) && n>=0
  return {
    weeks,
    ...(series && wins(series.homeWins) && wins(series.awayWins)
      ? { series:{homeWins:series.homeWins,awayWins:series.awayWins} } : {}),
  }
}
