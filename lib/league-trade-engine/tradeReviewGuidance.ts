type RecordRow = { platformUserId: string | null; claimedByUserId: string | null; wins: number; losses: number; ties: number }

// Standings describe a possible time horizon, never a manager's intent. Ambiguous joins get no label.
export function teamFocus(rows: RecordRow[], owner: string, dynasty: boolean) {
  const matches = rows.filter(r => owner && (r.platformUserId === owner || r.claimedByUserId === owner))
  if (matches.length !== 1) return null
  const { wins, losses, ties } = matches[0]
  const games = wins + losses + ties
  if (![wins, losses, ties].every(v => Number.isInteger(v) && v >= 0) || games < 4) return null
  const rate = (wins + 0.5 * ties) / games
  const focus: 'contend' | 'rebuild' | 'balanced' | 'current' = rate >= 2 / 3 ? 'contend' : dynasty && rate <= 1 / 3 ? 'rebuild' : dynasty ? 'balanced' : 'current'
  return { wins, losses, ties, focus } as const
}
