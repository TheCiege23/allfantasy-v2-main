/** Pure, season-scoped movement plan. Higher rankOrder is the higher level. */
export type MovementStanding = {
  rosterId: string; leagueId: string; levelId: string
  wins: number; losses: number; ties: number; totalPoints: number
}
export type MovementLevel = { id: string; name: string; rankOrder: number; tierLabel?: string | null }
export type MovementPolicy = {
  promotionEnabled: boolean; relegationEnabled: boolean
  promotionCount: number; relegationCount: number
}
export function planUniverseMovement(
  standings: readonly MovementStanding[], levels: readonly MovementLevel[], policy: MovementPolicy,
) {
  const ordered = [...levels].sort((a, b) => a.rankOrder - b.rankOrder)
  if (new Set(ordered.map(l => l.id)).size !== ordered.length ||
      new Set(ordered.map(l => l.rankOrder)).size !== ordered.length) throw new Error('MOVEMENT_LEVELS_AMBIGUOUS')
  for (const count of [policy.promotionCount, policy.relegationCount]) {
    if (!Number.isInteger(count) || count < 0 || count > 5) throw new Error('MOVEMENT_COUNT_INVALID')
  }
  if (new Set(standings.map(r => r.rosterId)).size !== standings.length) throw new Error('MOVEMENT_ROSTERS_AMBIGUOUS')
  if (standings.some(r => !ordered.some(l => l.id === r.levelId) ||
      [r.wins, r.losses, r.ties, r.totalPoints].some(n => !Number.isFinite(n)) ||
      [r.wins, r.losses, r.ties].some(n => n < 0 || !Number.isInteger(n)))) throw new Error('MOVEMENT_STANDINGS_INVALID')
  const winPct = (r: MovementStanding) => (r.wins + r.ties / 2) / Math.max(1, r.wins + r.losses + r.ties)
  const ppw = (r: MovementStanding) => r.totalPoints / Math.max(1, r.wins + r.losses + r.ties)
  return ordered.flatMap((level, index) => {
    const rows = standings.filter(r => r.levelId === level.id).sort((a, b) =>
      winPct(b) - winPct(a) || ppw(b) - ppw(a) || a.rosterId.localeCompare(b.rosterId))
    return rows.map((row, i) => {
      const played = row.wins + row.losses + row.ties > 0
      const promote = played && policy.promotionEnabled && index < ordered.length - 1 && i < policy.promotionCount
      // Promotion wins an overlapping zone; one manager can never receive both decisions.
      const relegate = !promote && played && policy.relegationEnabled && index > 0 &&
        policy.relegationCount > 0 && i >= rows.length - policy.relegationCount
      const target = promote ? ordered[index + 1] : relegate ? ordered[index - 1] : level
      return { ...row, currentLevelId: level.id, projectedLevelId: target.id,
        fromTierLabel: level.tierLabel ?? level.name, toTierLabel: target.tierLabel ?? target.name,
        reason: promote ? 'promotion' : relegate ? 'relegation' : 'watch',
        finalTierRank: i + 1, winPct: winPct(row), pointsPerWeek: ppw(row) }
    })
  })
}

/**
 * The level an owner who took over a team after Week 9 starts in next season (2025 rules, pp. 17-19: "Gamma"):
 * the lowest level. A universe with no level named Gamma still has a bottom level, and that is what the rule means.
 */
export function entryLevelOf<L extends MovementLevel>(levels: readonly L[]): L | undefined {
  return [...levels].sort((a, b) => a.rankOrder - b.rankOrder)[0]
}

export type MovementRow = ReturnType<typeof planUniverseMovement>[number]
/** `lateEntry`: 'entry_level' for a late owner sent to the entry level, 'backfill' for the manager moved up into their seat. */
export type LateEntryMovementRow = MovementRow & { lateEntry?: 'entry_level' | 'backfill' }

/**
 * Owners who took over a team after Week 9 start next season in the entry level, whatever their record
 * (until 2026-12-12 an automatic renewal refused instead, and sent the commissioner to the placement editor).
 *
 * Every level keeps its seat count: the seat a late owner leaves goes to the best-ranked manager STAYING in the
 * level below (not one relegated into it, not another late owner), whose own seat goes to the next level down,
 * until the entry level, which received the late owner, absorbs it. A late owner already headed for the entry
 * level is left as is.
 */
export function applyLateEntryPlacement(
  movement: readonly MovementRow[], levels: readonly MovementLevel[], lateRosterIds: ReadonlySet<string>,
): LateEntryMovementRow[] {
  const rows: LateEntryMovementRow[] = movement.map(r => ({ ...r }))
  const entry = entryLevelOf(levels)
  if (!lateRosterIds.size || !entry) return rows
  const ordered = [...levels].sort((a, b) => a.rankOrder - b.rankOrder)
  const rank = (id: string) => ordered.findIndex(l => l.id === id)
  const place = (row: LateEntryMovementRow, level: MovementLevel, lateEntry: 'entry_level' | 'backfill') => {
    const to = rank(level.id), from = rank(row.currentLevelId)
    row.projectedLevelId = level.id
    row.toTierLabel = level.tierLabel ?? level.name
    row.reason = to > from ? 'promotion' : to < from ? 'relegation' : 'watch'
    row.lateEntry = lateEntry
  }
  const late = rows.filter(r => lateRosterIds.has(r.rosterId)).sort((a, b) => a.rosterId.localeCompare(b.rosterId))
  for (const owner of late) {
    let vacated = rank(owner.projectedLevelId)
    if (vacated <= 0) continue
    place(owner, entry, 'entry_level')
    while (vacated > 0) {
      const below = ordered[vacated - 1].id
      const next = rows
        .filter(r => r.currentLevelId === below && r.projectedLevelId === below && !lateRosterIds.has(r.rosterId))
        .sort((a, b) => a.finalTierRank - b.finalTierRank || a.rosterId.localeCompare(b.rosterId))[0]
      if (!next) throw new Error('RENEWAL_LATE_ENTRY_BACKFILL_UNAVAILABLE')
      place(next, ordered[vacated], 'backfill')
      vacated -= 1
    }
  }
  return rows
}

/** Movement-record reason for a planned row. */
export function movementRecordReason(row: { lateEntry?: 'entry_level' | 'backfill' }, otherwise: string): string {
  return row.lateEntry === 'entry_level' ? 'late_entry_gamma' : row.lateEntry === 'backfill' ? 'late_entry_backfill' : otherwise
}
