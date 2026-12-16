import type { SleeperMatchup, SleeperRoster, SleeperTransaction } from '@/lib/sleeper-client'

type Week = { week: number; matchups: SleeperMatchup[] }
type Move = Pick<SleeperTransaction, 'transaction_id' | 'leg' | 'status' | 'adds' | 'drops' | 'roster_ids' | 'status_updated'> & { type: string }
export type Vacancy = { rosterId: number; from: number; through: number; reason: 'chopped' | 'cleared'; transactions: string[] }

function ids(values: string[] | undefined) {
  return (values ?? []).filter(id => id && id !== '0')
}

function players(map: Move['adds'], slot: number) {
  return Object.keys(map ?? {}).filter(id => id !== '0' && map?.[id] === slot)
}

function empty(row: SleeperMatchup | undefined) {
  return row && row.points === 0 && (row.custom_points ?? 0) === 0 &&
    !ids(row.players).length && !ids(row.starters).length &&
    !Object.keys(row.players_points ?? {}).length && !(row.starters_points ?? []).some(Boolean)
}

// Only explain recorded zero placeholders. Absent weeks, absent teams and
// scored games without a lineup still require a retry.
export function proveVacancies(weeks: Week[], rosters: SleeperRoster[], feed: Move[]): Vacancy[] {
  const result: Vacancy[] = []
  const last = Math.max(0, ...weeks.filter(w => w.matchups.some(m => (m.custom_points ?? m.points) !== 0)).map(w => w.week))
  for (const roster of rosters) {
    const slot = roster.roster_id
    const team = new Map(weeks.map(w => [w.week, w.matchups.find(m => m.roster_id === slot)]))
    const moves = feed.filter(m => m.status === 'complete' &&
      (m.roster_ids?.includes(slot) || players(m.adds, slot).length || players(m.drops, slot).length))
    const cut = (roster.settings as { eliminated?: number } | undefined)?.eliminated
    const chopped = moves.find(m => m.type === 'chopped' && m.leg === cut && m.transaction_id &&
      players(m.drops, slot).length && !players(m.adds, slot).length)
    if (chopped && cut && cut < last && !moves.some(m => m.leg > cut && players(m.adds, slot).length)) {
      for (let w = cut + 1; w <= last && empty(team.get(w)); w++) {
        result.push({ rosterId: slot, from: w, through: w, reason: 'chopped', transactions: [chopped.transaction_id] })
      }
    }

    for (let from = 2; from < last; from++) {
      const prior = team.get(from - 1)
      if (!prior || !ids(prior.players).length || !empty(team.get(from))) continue
      let end = from
      while (end <= last && empty(team.get(end))) end++
      const next = team.get(end)
      if (end > last || !next || !ids(next.players).length) continue
      const window = moves.filter(m => m.leg >= from - 1 && m.leg <= end)
      const drops = window.filter(m => m.type === 'commissioner' && m.leg <= from &&
        players(m.drops, slot).length && !players(m.adds, slot).length)
      const adds = window.filter(m => m.leg === end && ['waiver', 'free_agent'].includes(m.type) &&
        players(m.adds, slot).length && !players(m.drops, slot).length)
      if (!drops.length || !adds.length || [...drops, ...adds].some(m => !m.transaction_id || !(m.status_updated > 0))) continue
      const firstDrop = Math.min(...drops.map(m => m.status_updated))
      const lastDrop = Math.max(...drops.map(m => m.status_updated))
      if (lastDrop >= Math.min(...adds.map(m => m.status_updated))) continue
      if (window.some(m => !drops.includes(m) && !adds.includes(m) &&
          (m.leg >= from || !(m.status_updated < firstDrop)))) continue
      const removed = new Set(drops.flatMap(m => players(m.drops, slot)))
      const returned = new Set(adds.flatMap(m => players(m.adds, slot)))
      if ([...ids(prior.players), ...ids(prior.starters)].some(id => !removed.has(id)) ||
          returned.size !== new Set(ids(next.players)).size ||
          [...ids(next.players), ...ids(next.starters)].some(id => !returned.has(id))) continue
      result.push({ rosterId: slot, from, through: end - 1, reason: 'cleared',
        transactions: [...drops, ...adds].map(m => m.transaction_id).sort() })
    }
  }
  return result
}

export type DraftOrder = {
  leagueId: string; season: number; draftId: string
  slots: { slot: number; rosterId: number; accountId: string | null }[]
}

// A draft-time account is evidence for that slot at the draft only.
export function recoverDraftOrder(value: unknown, leagueId: string, season: number, draftId: string): DraftOrder | null {
  const d = value as { league_id?: string; draft_id?: string; season?: string; status?: string
    settings?: { teams?: number }; slot_to_roster_id?: Record<string, number>; draft_order?: Record<string, number> } | null
  const size = d?.settings?.teams
  if (!d || d.league_id !== leagueId || d.draft_id !== draftId || Number(d.season) !== season ||
      d.status !== 'complete' || !size || !Number.isSafeInteger(size) || size < 1 || size > 256 ||
      !d.slot_to_roster_id || Object.keys(d.slot_to_roster_id).length !== size) return null
  const slots: DraftOrder['slots'] = []
  const accounts = Object.entries(d.draft_order ?? {})
  for (let slot = 1; slot <= size; slot++) {
    const rosterId = d.slot_to_roster_id[String(slot)]
    if (!Number.isSafeInteger(rosterId) || rosterId <= 0 || slots.some(x => x.rosterId === rosterId)) return null
    const owners = accounts.filter(([, n]) => n === slot)
    const accountId = owners.length === 1 && /^\d+$/.test(owners[0][0]) ? owners[0][0] : null
    slots.push({ slot, rosterId, accountId })
  }
  return { leagueId, season, draftId, slots }
}
