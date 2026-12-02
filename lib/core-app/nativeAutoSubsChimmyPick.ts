import { autoSubsSlotEligible, definiteInactive, freshAutoSubsEvidence } from './nativeAutoSubsPolicy'

/**
 * "Let Chimmy pick" (owner, 2026-11-30): when a starter is ruled OUT and the manager named no backup for his slot,
 * Chimmy picks one — the bench player with the best per-game projection under the league's scoring who is
 * healthy, eligible for that slot, and plays before his game locks. Pure and client-safe; the evidence is
 * gathered by `nativeAutoSubsChimmyPlan.ts` and the swap itself goes through the same guarded path as a manual
 * backup (`nativeAutoSubs.ts`).
 *
 * ⚠ IT REFUSES RATHER THAN GUESSING. A bench player with no projection, stale status evidence, an unknown game
 * time, or (in a daily-lineup league) no game on the OUT starter's day is not a candidate — an empty bench answer
 * leaves the slot as it is, which is what the manager would see without the feature.
 */
export type ChimmyCandidate = {
  rosterPlayerId: string
  position: string | null
  status: string | null
  source: string
  fetchedAt: Date
  expiresAt: Date
  /** Per-game points under the league's scoring; null = not projected. */
  perGame: number | null
  game: { scheduleKnown: boolean; lockedBecauseGameStarted: boolean; nextKickoffUtc: Date | null }
}

const ACTIVE = ['ACTIVE', 'HEALTHY', 'AVAILABLE']

/** The calendar day in US Eastern time, the day a daily-lineup slate belongs to. */
export function easternDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

export function chooseChimmyBackup(args: {
  slotLabel: string
  sport: string
  /** The OUT starter's game: in a daily-lineup league the pick must play that same day. */
  outGameAt: Date | null
  dailyLineup: boolean
  candidates: readonly ChimmyCandidate[]
  /** Bench players already used by another slot this sweep. */
  taken: ReadonlySet<string>
  now: number
}): string | null {
  const { slotLabel, sport, outGameAt, dailyLineup, candidates, taken, now } = args
  if (dailyLineup && !outGameAt) return null
  const outDay = outGameAt ? easternDay(outGameAt) : null
  let best: ChimmyCandidate | null = null
  for (const c of candidates) {
    if (taken.has(c.rosterPlayerId)) continue
    if (!autoSubsSlotEligible(sport, slotLabel, c.position)) continue
    if (!freshAutoSubsEvidence(c, now)) continue
    if (definiteInactive(c.status) || !ACTIVE.includes(String(c.status ?? '').toUpperCase())) continue
    if (c.perGame == null || !Number.isFinite(c.perGame)) continue
    const at = c.game.nextKickoffUtc
    if (!c.game.scheduleKnown || c.game.lockedBecauseGameStarted || !at || at.getTime() <= now || at.getTime() > now + 7 * 86_400_000) continue
    if (dailyLineup && easternDay(at) !== outDay) continue
    if (!best || c.perGame > best.perGame! || (c.perGame === best.perGame && c.rosterPlayerId < best.rosterPlayerId)) best = c
  }
  return best?.rosterPlayerId ?? null
}
