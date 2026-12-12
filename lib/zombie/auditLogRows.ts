/**
 * The commissioner's audit log reads two tables. `zombie_audit_entries` (auditService.logAuditEntry) is
 * written by overrides, ambushes, sit-outs and item awards; `zombie_audit_logs` (ZombieAuditLog.ts and direct
 * `tx.zombieAuditLog.create`) by revives, item trades, bash and maul decisions, Whisperer offers, stat
 * corrections, owner replacements, takeovers and status overrides. The panel used to read only the first, so
 * the second half of the season's record never reached the commissioner (Zombie audit, P1 item 9).
 *
 * This module turns a `zombie_audit_logs` row into the panel's row shape, with a plain sentence built from
 * the team names. Pure: no database, so the wording is tested directly.
 */

export type AuditPanelRow = {
  id: string
  source: 'entry' | 'log'
  category: string
  action: string
  description: string
  actorUserId: string | null
  actorRole: string | null
  targetUserId: string | null
  targetStatus: string | null
  previousState: unknown
  newState: unknown
  amount: number | null
  week: number | null
  isPublic: boolean
  isVisibleToAffectedUser: boolean
  createdAt: Date
}

export type AuditLogRow = { id: string; eventType: string; metadata: unknown; createdAt: Date }

/** Names for the league's teams, looked up by roster id, team row id and owner user id. */
export type AuditNames = {
  byRosterId: Map<string, string>
  byTeamId: Map<string, string>
  byUserId: Map<string, string>
}

/**
 * Events written without `zombieLeagueId` (the older engines pass `?? null`). They belong to the league whose
 * `leagueId` they carry. Universe-wide events (UNIVERSE_*, renewals) are also written against one league's id
 * — the first of the universe — so they are left out rather than shown in a league they do not describe.
 */
export const LEAGUE_SCOPED_LOG_EVENTS = [
  'infection', 'revive', 'serum_award', 'serum_use', 'weapon_award', 'weapon_use', 'weapon_transfer', 'ambush_use',
  'weekly_winnings', 'stat_correction_reversal', 'dangerous_drop_flag', 'collusion_flag', 'owner_replacement',
  'commissioner_override', 'whisperer_selected',
] as const

const CATEGORY: Record<string, string> = {
  commissioner_status_override: 'commissioner_override',
  imported_takeover: 'commissioner_override',
  item_trade: 'weapon_transfer',
  whisperer_offer_response: 'whisperer_selected',
  whisperer_offer_expired: 'whisperer_selected',
  whisperer_veteran_review: 'whisperer_selected',
  stat_correction_applied: 'stat_correction_reversal',
  external_correction_reconciled: 'stat_correction_reversal',
}

/** Events a commissioner made, so the panel can mark them COMMISH. */
const COMMISSIONER_EVENTS = new Set([
  'commissioner_status_override', 'imported_takeover', 'whisperer_veteran_review', 'external_correction_reconciled',
  'owner_replacement', 'commissioner_override',
])

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const words = (s: string) => s.replace(/_/g, ' ').toLowerCase()

function combatCategory(kind: string | null): string {
  return kind === 'whisperer_maul' ? 'mauling' : 'bashing'
}

/** One `zombie_audit_logs` row as a panel row. Rows are admin-only: these tables never told members. */
export function auditLogToPanelRow(row: AuditLogRow, names: AuditNames): AuditPanelRow {
  const m = obj(row.metadata)
  const roster = (id: unknown) => (str(id) && names.byRosterId.get(str(id)!)) || 'A team'
  const user = (id: unknown) => (str(id) && names.byUserId.get(str(id)!)) || 'A manager'
  const team = (id: unknown) => (str(id) && names.byTeamId.get(str(id)!)) || 'a team'
  const reason = str(m.reason)
  const why = reason ? `: ${reason}` : ''
  const week = num(m.week) ?? num(m.startWeek) ?? num(m.fromWeek)
  const kind = str(m.kind)
  let category = CATEGORY[row.eventType] ?? row.eventType
  let actorUserId = str(m.actorUserId) ?? str(m.actorId) ?? str(m.actor) ?? null
  let targetUserId = str(m.targetUserId) ?? null
  let description: string

  switch (row.eventType) {
    case 'revive': {
      const serums = Array.isArray(m.itemIds) ? m.itemIds.length : num(m.serumCount)
      const who = str(m.rosterId) ? roster(m.rosterId) : user(m.userId)
      description = `${who} used ${serums ?? 2} serums and is human again.`
      targetUserId ??= str(m.userId)
      break
    }
    case 'infection':
      description = str(m.survivorRosterId)
        ? `${roster(m.survivorRosterId)} was infected by ${roster(m.infectedByRosterId)}.`
        : m.from === 'bashing_decision' ? 'A bashing decision turned a Survivor into a Zombie.' : 'A Survivor was infected.'
      break
    case 'serum_award':
      description = `${roster(m.rosterId)} earned a serum${str(m.reason) ? ` (${words(str(m.reason)!)})` : ''}.`
      break
    case 'weapon_award':
      description = `${roster(m.rosterId)} earned a ${words(str(m.weaponType) ?? 'weapon')}.`
      break
    case 'weapon_use':
      description = `${user(m.userId)} used a ${words(str(m.weapon) ?? 'weapon')}.`
      actorUserId ??= str(m.userId)
      break
    case 'item_trade': {
      const items = Array.isArray(m.items) ? m.items.map(obj) : []
      const parts = items.map(i => `${words((str(i.itemType) ?? 'item').replace(/^weapon_/, ''))} from ${team(i.fromTeamId)} to ${team(i.toTeamId)}`)
      description = parts.length ? `Item trade: ${parts.join('; ')}.` : 'An item trade completed.'
      break
    }
    case 'combat_decision_created': {
      category = combatCategory(kind)
      const by = roster(m.winnerRosterId), of = roster(m.loserRosterId)
      description = kind === 'whisperer_maul'
        ? `${by} mauled the Whisperer, ${of}.${m.deadlineAt ? ' Their succession choice is open.' : ''}`
        : kind === 'whisperer_bash'
          ? `${by} bashed the Whisperer, ${of}, and may spare them or take the role.`
          : `${by} bashed ${of} and may spare or infect them.`
      actorUserId = str(m.winnerId)
      targetUserId = str(m.loserId)
      break
    }
    case 'combat_decision': {
      category = 'bashing'
      const decision = str(m.decision) ?? 'decide'
      const label: Record<string, string> = {
        spare: 'spared the losing team', infect: 'infected the losing team', replace: 'took the Whisperer role',
        become_whisperer: 'became the Whisperer', decline: 'declined the Whisperer role',
      }
      const who = m.actor ? user(m.actor) : 'Nobody answered, so the rule'
      description = `${who} ${label[decision] ?? words(decision)}${m.defaulted ? ' at the deadline' : ''}.`
      break
    }
    case 'whisperer_offer_response':
      description = `${user(m.userId)} ${m.decision === 'accept' ? 'accepted' : 'declined'} the Whisperer offer.`
      actorUserId = str(m.userId)
      break
    case 'whisperer_offer_expired':
      description = `The Whisperer offer to ${user(m.userId)} ran out of time and moved to the next manager.`
      targetUserId = str(m.userId)
      break
    case 'whisperer_veteran_review':
      description = `Commissioner confirmed which managers count as veterans for the Whisperer offer${why}.`
      break
    case 'stat_correction_applied': {
      const from = num(m.fromWeek), to = num(m.throughWeek)
      const span = from != null && to != null && to !== from ? `weeks ${from}–${to}` : `week ${from ?? to ?? '?'}`
      description = `Stat correction applied to ${span}${m.automatic ? ' automatically' : ''}${why}.`
      break
    }
    case 'external_correction_reconciled':
      description = `Commissioner recorded the outside payout fix after a stat correction${str(m.reference) ? ` (reference ${str(m.reference)})` : ''}.`
      break
    case 'owner_replacement':
      description = m.action === 'assigned'
        ? `${roster(m.rosterId)} has a new owner from week ${num(m.startWeek) ?? '?'}${why}.`
        : `The owner of ${roster(m.rosterId)} was asked to confirm they are still playing.`
      targetUserId ??= str(m.newUserId) ?? str(m.previousUserId)
      break
    case 'imported_takeover':
      description = `League moved onto AllFantasy Zombie scoring from week ${num(m.firstWeek) ?? '?'}${why}.`
      break
    case 'commissioner_status_override':
      description = `Commissioner set ${user(m.targetUserId)} to ${str(m.newStatus) ?? 'a new status'}${why}.`
      break
    case 'ambush_use':
      description = 'The Whisperer used an ambush.'
      break
    default:
      description = `${words(row.eventType).replace(/^./, c => c.toUpperCase())}.`
  }

  return {
    id: `log:${row.id}`,
    source: 'log',
    category,
    action: row.eventType.toUpperCase(),
    description,
    actorUserId,
    actorRole: COMMISSIONER_EVENTS.has(row.eventType) ? 'commissioner' : null,
    targetUserId,
    targetStatus: str(m.newStatus),
    previousState: null,
    newState: Object.keys(m).length ? m : null,
    amount: null,
    week,
    isPublic: false,
    isVisibleToAffectedUser: false,
    createdAt: row.createdAt,
  }
}

/**
 * Both tables as one list, newest first. A 2025 ambush writes to both tables in one transaction
 * (beta2025Ambush.ts), so a log row whose `actionId` already appears on an entry is dropped, not shown twice.
 */
export function mergeAuditRows(entries: AuditPanelRow[], logs: AuditLogRow[], names: AuditNames, limit = 2000): AuditPanelRow[] {
  const entryActions = new Set(
    entries.map(e => str(obj(e.newState).actionId)).filter((v): v is string => v != null),
  )
  const fromLogs = logs
    .filter(l => !(l.eventType === 'ambush_use' && entryActions.has(str(obj(l.metadata).actionId) ?? '')))
    .map(l => auditLogToPanelRow(l, names))
  return [...entries, ...fromLogs]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit)
}
