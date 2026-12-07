export type IntegrityTransfer = { id: string; player: string; from: string; to: string; at: number; kind: 'trade' | 'waiver' }
export type PatternMatch = { kind: 'directional_trades' | 'waiver_handoffs'; from: string; to: string; events: IntegrityTransfer[] }

export function findTransactionPatterns(events: readonly IntegrityTransfer[], fromTime: number, now: number): PatternMatch[] {
  const pairs = new Map<string, IntegrityTransfer[]>()
  for (const event of events) {
    if (event.from === event.to || !event.from || !event.to || event.at < fromTime || event.at > now) continue
    const key = [event.kind, ...[event.from, event.to].sort()].join('|')
    const group = pairs.get(key) ?? []
    group.push(event)
    pairs.set(key, group)
  }
  const result: PatternMatch[] = []
  for (const rows of pairs.values()) {
    for (const from of new Set(rows.map((row) => row.from))) {
      const forward = rows.filter((row) => row.from === from)
      const count = new Set(forward.map((row) => row.id)).size
      const total = new Set(rows.map((row) => row.id)).size
      const to = forward[0].to
      const kind = forward[0].kind
      if (kind === 'trade' && count >= 3 && forward.length / rows.length >= .8 && count >= Math.ceil(total * .75)) {
        result.push({ kind: 'directional_trades', from, to, events: forward })
      }
      if (kind === 'waiver' && count >= 2 && new Set(forward.map((row) => row.player)).size >= 2) {
        result.push({ kind: 'waiver_handoffs', from, to, events: forward })
      }
    }
  }
  return result
}

export type WaiverActivity = { id: string; roster: string; player: string; at: number; kind: 'drop' | 'claim' }

export function matchWaiverHandoffs(rows: readonly WaiverActivity[], withinMs: number): IntegrityTransfer[] {
  const byPlayer = new Map<string, WaiverActivity[]>()
  for (const move of rows) {
    if (!move.roster || !move.player || !Number.isFinite(move.at)) continue
    const prior = byPlayer.get(move.player) ?? []
    prior.push(move)
    byPlayer.set(move.player, prior)
  }
  const handoffs: IntegrityTransfer[] = []
  for (const history of byPlayer.values()) {
    history.sort((a, b) => a.at - b.at || (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'drop' ? -1 : 1))
    let latestDrop: WaiverActivity | null = null
    for (const row of history) {
      if (row.kind === 'drop') { latestDrop = row; continue }
      if (!latestDrop || latestDrop.at >= row.at) continue
      if (latestDrop.roster !== row.roster && row.at - latestDrop.at <= withinMs) {
        handoffs.push({ id: row.id, player: row.player, from: latestDrop.roster, to: row.roster, kind: 'waiver', at: row.at })
      }
      latestDrop = null
    }
  }
  return handoffs
}
