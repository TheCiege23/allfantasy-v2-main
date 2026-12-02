/**
 * The client half of trade drops (./tradeDrops.ts): the shape a trade route returns when the acting team has to
 * choose players to drop, read safely. No server imports, so every trade screen can use it.
 */
export type TradeDropCandidate = { id: string; name: string; position: string | null; team: string | null }

export type TradeDropsNeeded = {
  message: string
  rosterId: string | null
  dropsNeeded: number
  rosterLimit: number | null
  candidates: TradeDropCandidate[]
}

/** The drops-needed response (`code: 'DROPS_NEEDED'`), or null for any other body. Pure. */
export function readTradeDropsNeeded(body: unknown): TradeDropsNeeded | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (b.code !== 'DROPS_NEEDED') return null
  const dropsNeeded = Math.max(1, Math.floor(Number(b.dropsNeeded) || 1))
  const candidates = Array.isArray(b.candidates)
    ? b.candidates.flatMap((c) => {
        if (!c || typeof c !== 'object') return []
        const o = c as Record<string, unknown>
        if (typeof o.id !== 'string' || !o.id) return []
        return [{
          id: o.id,
          name: typeof o.name === 'string' && o.name ? o.name : o.id,
          position: typeof o.position === 'string' ? o.position : null,
          team: typeof o.team === 'string' ? o.team : null,
        }]
      })
    : []
  return {
    message: typeof b.error === 'string' && b.error ? b.error : `Choose ${dropsNeeded} player${dropsNeeded === 1 ? '' : 's'} to drop.`,
    rosterId: typeof b.rosterId === 'string' ? b.rosterId : null,
    dropsNeeded,
    rosterLimit: Number.isFinite(Number(b.rosterLimit)) ? Number(b.rosterLimit) : null,
    candidates,
  }
}
