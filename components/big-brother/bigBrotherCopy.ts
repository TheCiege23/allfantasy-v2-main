/**
 * Plain-language copy for Big Brother codes that used to reach the screen raw (2026-11-09 audit): the HOH view
 * printed "Phase: VOTING_OPEN", and the History view printed each audit row as its event code
 * ("veto_winner") over a JSON dump of its metadata — roster ids and all.
 *
 * Presentation only. Vote totals are never described here; what a viewer may see of them is decided server-side
 * by `redactBigBrotherAuditForViewer` (lib/big-brother/auditVisibility.ts).
 */

const PHASE_LABELS: Record<string, string> = {
  HOH_OPEN: 'HOH competition',
  HOH_LOCKED: 'HOH decided',
  NOMINATION_OPEN: 'Nominations open',
  NOMINATION_LOCKED: 'Nominations locked',
  VETO_DRAW: 'Veto draw',
  VETO_CHALLENGE_OPEN: 'Veto competition',
  VETO_DECISION_OPEN: 'Veto meeting',
  REPLACEMENT_NOMINATION_OPEN: 'Replacement nomination',
  VOTING_OPEN: 'Eviction vote open',
  VOTING_LOCKED: 'Votes locked',
  EVICTION_RESOLVED: 'Eviction complete',
  JURY_UPDATE: 'Jury update',
}

/** "voting_open" / "VOTING_OPEN" / "replace_inactive_hoh" → "Voting open" / "Replace inactive hoh". */
function humanizeCode(code: string): string {
  const s = code.replace(/[_-]+/g, ' ').trim().toLowerCase()
  return s ? s[0]!.toUpperCase() + s.slice(1) : ''
}

export function bigBrotherPhaseLabel(phase: string | null | undefined, es = false): string {
  if (!phase) return '—'
  return (es ? PHASE_LABELS_ES[phase] : null) ?? PHASE_LABELS[phase] ?? humanizeCode(phase)
}

const PHASE_LABELS_ES: Record<string, string> = {
  HOH_OPEN: 'Competencia por jefe de la casa',
  HOH_LOCKED: 'Jefe de la casa decidido',
  NOMINATION_OPEN: 'Nominaciones abiertas',
  NOMINATION_LOCKED: 'Nominaciones cerradas',
  VETO_DRAW: 'Sorteo del Veto',
  VETO_CHALLENGE_OPEN: 'Prueba de Veto',
  VETO_DECISION_OPEN: 'Reunión de Veto',
  REPLACEMENT_NOMINATION_OPEN: 'Nominado de reemplazo',
  VOTING_OPEN: 'Voto de expulsión abierto',
  VOTING_LOCKED: 'Votos cerrados',
  EVICTION_RESOLVED: 'Expulsión completa',
  JURY_UPDATE: 'Jurado actualizado',
}

/** The schedule's own step names (lib/big-brother/schedule BB_DEADLINES), as the house reads them. */
const DEADLINE_LABELS: Record<string, [en: string, es: string]> = {
  'HOH challenge': ['HOH challenge', 'Competencia por jefe de la casa'],
  'Nominations due': ['Nominations due', 'Nominaciones'],
  'Veto draw': ['Veto draw', 'Sorteo del Veto'],
  'Veto decision due': ['Veto decision due', 'Decisión del Veto'],
  'Replacement due if veto is used': ['Replacement due', 'Reemplazo, si se usa el Veto'],
  'Voting opens': ['Voting opens', 'Abre la votación'],
  'Voting closes / eviction': ['Voting closes', 'Cierra la votación'],
}

export function bigBrotherDeadlineLabel(label: string, es = false): string {
  return DEADLINE_LABELS[label]?.[es ? 1 : 0] ?? label
}

const EVENT_TITLES: Record<string, string> = {
  hoh_assigned: 'Head of Household',
  nomination: 'Nominations',
  veto_draw: 'Veto draw',
  veto_winner: 'Veto won',
  veto_used: 'Veto used',
  replacement_nominee: 'Replacement nominee',
  eviction_vote_submitted: 'Vote cast',
  eviction: 'Eviction',
  jury_enrolled: 'Joined the jury',
  finale_vote: 'Finale',
  phase_transition: 'House update',
  auto_nomination: 'Automatic nominations',
  auto_replacement_nominee: 'Automatic replacement nominee',
  roster_archived: 'Roster archived',
  eviction_undone: 'Eviction undone',
  finale_opened: 'The jury votes',
  week_scored: 'Scores are final',
  season_archived: 'Last season',
}

/** What a step of the game clock did, in words; anything else is a commissioner tool, named by its code. */
const CLOCK_EVENTS: Record<string, string> = {
  season_started: 'The game started.',
  round_opened: 'A new round opened.',
  rounds_replanned: 'The rounds left were spread over the weeks left.',
  early_rounds_removed: 'The round that opened before the draft was cleared.',
  previous_season_cleared: 'The house was reset for the new season.',
  eviction_undone: 'The commissioner undid the eviction.',
}

type Meta = Record<string, unknown>

/**
 * One house-log row as a title and a sentence. Names come from the league's roster names; a roster id with no
 * name reads "a houseguest", never the id. Commissioner actions are named by what they did.
 */
export function describeBigBrotherAuditEvent(
  row: { eventType: string; metadata: unknown },
  names: Record<string, string>,
): { title: string; detail: string | null } {
  const m: Meta = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Meta) : {}
  const who = (v: unknown) => (typeof v === 'string' && v ? names[v] ?? 'a houseguest' : null)
  const week = typeof m.week === 'number' ? m.week : typeof m.evictedWeek === 'number' ? m.evictedWeek : null
  // The number stored is the round. A scored week is the one row that is about a fantasy week.
  const label = row.eventType === 'week_scored' ? 'Week' : 'Round'
  const wk = week != null ? `${label} ${week}: ` : ''
  const title = EVENT_TITLES[row.eventType] ?? humanizeCode(row.eventType)

  const one = who(m.rosterId) ?? who(m.hohRosterId) ?? who(m.winnerRosterId)
  const n1 = who(m.nominee1RosterId)
  const n2 = who(m.nominee2RosterId)
  let detail: string | null = null
  switch (row.eventType) {
    case 'hoh_assigned':
      detail = one ? `${wk}${one} is Head of Household.` : null
      break
    case 'nomination':
    case 'auto_nomination':
      detail = n1 && n2 ? `${wk}${n1} and ${n2} are on the block.` : null
      break
    case 'veto_winner':
      detail = one ? `${wk}${one} won the Veto.` : null
      break
    case 'veto_used': {
      const saved = who(m.vetoSavedRosterId) ?? who(m.savedRosterId)
      detail = saved ? `${wk}The Veto saved ${saved}.` : null
      break
    }
    case 'replacement_nominee':
    case 'auto_replacement_nominee': {
      const r = who(m.replacementNomineeRosterId) ?? one
      detail = r ? `${wk}${r} went on the block.` : null
      break
    }
    case 'eviction': {
      const out = who(m.evictedRosterId)
      detail = out ? `${wk}${out} was evicted.` : null
      break
    }
    case 'jury_enrolled':
      detail = one ? `${wk}${one} joined the jury.` : null
      break
    case 'finale_vote':
      detail = one ? `${one} won the season.` : null
      break
    case 'eviction_vote_submitted':
      // A ballot is private: say that one was cast, never by whom or for whom.
      detail = week != null ? `Round ${week}` : null
      break
    case 'eviction_undone':
      detail = one ? `${wk}${one} is back in the house, with every player.` : null
      break
    case 'week_scored':
      detail = week != null ? `Week ${week} is final for every team still in the house.` : null
      break
    case 'finale_opened':
      detail = 'The finalists are set and the jury is voting.'
      break
    default: {
      const action = typeof m.adminAction === 'string' ? m.adminAction : typeof m.event === 'string' ? m.event : null
      if (action) detail = `${wk}${CLOCK_EVENTS[action] ?? humanizeCode(action)}`
      else if (week != null) detail = `${label} ${week}`
    }
  }
  if (!detail && week != null) detail = `${label} ${week}`
  return { title, detail }
}
