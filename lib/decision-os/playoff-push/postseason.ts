export type Round = {
  round: number
  opponent: string
  result: 'W' | 'L' | null
  scored: number | null
  allowed: number | null
}

export type BracketGame = {
  round: number
  a: string | null
  b: string | null
  winner: string | null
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
    vsNormal: mean != null ? round.scored - mean : null,
  }
}

export type PushEvidence = {
  seed: number | null
  rounds: Round[]
  recent: string[]
}
