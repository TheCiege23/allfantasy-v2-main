export type HomeRookieOrder = { year: number; slots: { slot: number; name: string }[] }

// Only expose the saved team names and pick numbers to league members.
export function homeRookieOrder(settings: unknown): HomeRookieOrder | null {
  const record = (v: unknown) => v && typeof v === 'object' ? v as Record<string, unknown> : {}
  const live = record(record(record(settings).rookie_draft_order).live)
  const final = record(live.finalOrder)
  if (typeof final.basedOnSeason !== 'number' || !Array.isArray(final.slots) || !final.slots.length) return null
  const slots = []
  for (const item of final.slots) {
    const { slot, name } = record(item)
    if (typeof slot !== 'number' || typeof name !== 'string') return null
    slots.push({ slot, name })
  }
  return { year: final.basedOnSeason + 1, slots }
}
