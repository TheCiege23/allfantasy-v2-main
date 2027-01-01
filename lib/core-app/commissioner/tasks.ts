/**
 * Commissioner Hub — the task cards (brief items 1 and 10).
 *
 * The first thing on the screen, on every width: what needs the commissioner,
 * worst first, each with the one action that deals with it. Reports and tables
 * come after.
 *
 * Six inputs, merged rather than stacked:
 *
 *   issues      the shell's outstanding issues for this league (draft soon,
 *               stale sync) — the same list the nav badge counts
 *   flags       the measured health flags that are not green
 *   calendar    anything dated in the next seven days
 *   workspace   Commissioner Workspace findings the daily scan opened
 *   signals     review work the old all-leagues hub queued (./signals.ts)
 *   checklist   this week's jobs in a league AllFantasy runs (lib/commissioner/weeklyChecklist)
 *
 * Since 2026-12-31 this is the ONLY list. The weekly checklist and the task tracker each drew their own beside
 * it, so one trade could be on a commissioner's screen three times. Their findings are cards here now, one per
 * problem: the scan's per-team rows are folded and worded by `./workspaceCards.ts`.
 *
 * ⚠ BOTH HUB VIEWS BUILD THEIR QUEUE HERE. The one-league screen passes all five;
 * the all-leagues screen passes what it can afford per league (issues, the
 * abandoned-teams flag, signals, stale sync) and ranks the results across
 * leagues. One builder is what keeps a league reading the same in both.
 *
 * ⚠ THE WORKSPACE SCAN AND THE FLAGS DETECT SOME OF THE SAME CONDITIONS, and a
 * card per detector would show one idle manager twice. Where a flag covers a
 * workspace finding, the flag's card wins (it names the teams); the workspace's
 * stale-data finding yields to the shell's stale-sync issue for the same reason.
 *
 * Client-safe: no Prisma.
 */

import type { CoreIssue } from '@/lib/core-app/outstandingIssues'
import type { CalendarEvent } from './calendar'
import type { HealthFlag } from './health'
import { reviewSignalCards, TRADE_TASK_PREFIX, type LeagueReviewSignals } from './signals'
import { issueText } from '@/lib/core-app/decisionQueueCopy'
import { commissionerToolsMessages } from '@/lib/core-app/messages/commissionerTools'
import { coreLang } from '@/lib/core-app/messages/coreLocale'
import { messagesFor } from '@/lib/i18n/messages'
import type { ChecklistItem } from '@/lib/commissioner/weeklyChecklist'
import { WORKSPACE_ALERT_PREFIX, WORKSPACE_DUES_PREFIX, WORKSPACE_FLAG_PREFIX, WORKSPACE_LINEUP_KIND, workspaceCards, type WorkspaceCard, type WorkspaceRow } from './workspaceCards'

export type TaskCard = {
  id: string
  severity: 'bad' | 'warn' | 'info'
  source: 'issue' | 'health' | 'deadline' | 'workspace' | 'review' | 'checklist'
  title: string
  detail: string
  due: string | null
  comparison?: { amounts: Array<{ label: string; value: number }>; measuredAt: string }
  action: { label: string; href: string; external: boolean } | null
  /** A stored finding a commissioner may take off the list by hand: their own note is Done, a measured one is Hidden. */
  settle?: NonNullable<WorkspaceCard['settle']>
}

export type TaskCardsResult = {
  cards: TaskCard[]
  /** Cards past the limit. Rendered behind a disclosure — never silently dropped. */
  overflow: TaskCard[]
}

const RANK: Record<TaskCard['severity'], number> = { bad: 0, warn: 1, info: 2 }

/**
 * Workspace detectors whose condition the hub already answers.
 *
 * ⚠ KEYED ON THE FLAG BEING MEASURED, NOT ON IT BEING RED. The Workspace scan runs
 * daily on a rotation, so its stored finding can be days older than the hub's live
 * read of the same moves. When the hub has measured abandoned teams itself — found
 * some or found none — its answer is the fresher one, and showing the stored card
 * beside a green flag put "every team is active" and "2 managers inactive" on one
 * screen.
 */
type Coverage = { flags: Set<string>; measured: Set<string>; issueIds: Set<string>; staleCard: boolean }
const COVERED_BY: Record<string, (ctx: Coverage) => boolean> = {
  'inactive-managers:v1': ({ measured }) => measured.has('abandoned'),
  'orphan-teams:v1': ({ measured }) => measured.has('abandoned'),
  'data-stale:v1': ({ issueIds, staleCard }) => staleCard || [...issueIds].some((id) => id.endsWith(':stale')),
}

function workspaceSeverity(priority: string): TaskCard['severity'] {
  if (priority === 'critical') return 'bad'
  if (priority === 'elevated') return 'warn'
  return 'info'
}

/** Checklist jobs where the league is stopped until a person decides; the rest are due this week. */
const CHECKLIST_URGENT: ReadonlySet<ChecklistItem['id']> = new Set(['chop', 'zombie_hold', 'pirate_review'])
/** The one heads-up kept: the deadline, playoff and final-week ones are dates, and the calendar lists those. */
const CHECKLIST_HEADS_UP: ReadonlySet<ChecklistItem['id']> = new Set(['zombie_big_drops'])

export function buildTaskCards(input: {
  issues: CoreIssue[]
  flags: HealthFlag[]
  calendar: CalendarEvent[]
  workspace: WorkspaceRow[]
  /** The fair play flags still open right now. Null or absent: not read, so the stored rows are taken at their word. */
  openFlagIds?: ReadonlySet<string> | null
  /** This week's jobs (lib/commissioner/weeklyChecklistService). Null or absent: the league has no running week here. */
  checklist?: readonly ChecklistItem[] | null
  /** False when nobody sets a lineup right now (offseason, best ball): a stored lineup finding is then out of date. */
  lineupsExpected?: boolean
  /**
   * This league's data is older than the activity checks can trust. The shell's
   * own stale-sync issue folds every stale league into ONE row with no league id
   * once several are stale, so the per-league hub would otherwise show nothing —
   * while its health flags all point at a re-sync. Ignored when the shell already
   * supplied a stale issue for this league.
   */
  staleSync?: { days: number; href: string; platformLabel: string } | null
  /** Review work for this league — see ./signals.ts. Needs the league id for its links. */
  signals?: { leagueId: string; values: LeagueReviewSignals } | null
  suppressInactiveFindings?: boolean
  limit?: number
  /** The reader's language for the cards this builder writes; default English. */
  language?: string
}): TaskCardsResult {
  const m = messagesFor(commissionerToolsMessages, input.language)
  const limit = input.limit ?? 6
  const cards: Array<TaskCard & { sortAt: number }> = []
  // Finite on purpose: Infinity - Infinity is NaN, which makes the sort comparator lie.
  const far = Number.MAX_SAFE_INTEGER

  for (const i of input.issues) {
    // The shell's issues carry the parts they were written from; `issueText` rebuilds them in Spanish,
    // or keeps the whole English sentence when there are none — never half of one.
    const text = issueText(i, input.language ?? 'en')
    cards.push({
      id: `issue:${i.id}`,
      severity: i.severity,
      source: 'issue',
      title: text.title,
      detail: text.meta,
      due: null,
      action: i.action && text.actionLabel ? { ...i.action, label: text.actionLabel } : i.action,
      sortAt: i.deadline ? i.deadline.getTime() : far,
    })
  }

  let staleCard = false
  if (input.staleSync && !input.issues.some((i) => i.id.endsWith(':stale'))) {
    staleCard = true
    const { days, href, platformLabel } = input.staleSync
    cards.push({
      id: 'stale-sync',
      severity: days > 7 ? 'bad' : 'warn',
      source: 'issue',
      title: m.tasksStaleTitle(days),
      detail: m.tasksStaleDetail(platformLabel),
      due: null,
      action: { label: m.tasksResync, href, external: false },
      sortAt: 0,
    })
  }

  /*
   * A vote closing this week gets its own deadline card with the time on it. The
   * unresolved-votes flag says the same thing without the time, so it steps aside
   * whenever every open vote already has a deadline card.
   */
  const voteDeadlines = input.calendar.filter((e) => e.kind === 'vote' && e.status === 'soon').length

  const flagged = new Set<string>()
  const measured = new Set(input.flags.filter((f) => f.measured).map((f) => f.key))
  const jobs = (input.checklist ?? []).filter((j) => j.status === 'todo' || (j.status === 'heads_up' && CHECKLIST_HEADS_UP.has(j.id)))
  /** The checklist's lineup job names empty spots AND starters who cannot play, so it replaces the flag that counts only the first. */
  const lineupJob = jobs.some((j) => j.id === 'lineups')
  for (const f of input.flags) {
    if (!f.measured || f.severity === 'good') continue
    if (f.key === 'lineups' && lineupJob) continue
    if (f.key === 'votes' && f.count <= voteDeadlines) {
      flagged.add(f.key)
      continue
    }
    flagged.add(f.key)
    cards.push({
      id: `flag:${f.key}`,
      severity: f.severity,
      source: 'health',
      title: f.headline,
      detail: f.detail,
      due: null,
      action: f.action,
      sortAt: far,
    })
  }

  for (const e of input.calendar) {
    if (e.status !== 'soon') continue
    // Dues carry no date and have their own health flag. A weekly waiver run is a
    // rhythm, not a task — a card for it would sit on the screen every week.
    if (e.kind === 'dues' || e.kind === 'waivers') continue
    cards.push({
      id: `deadline:${e.id}`,
      severity: e.kind === 'renewal' ? 'warn' : 'info',
      source: 'deadline',
      title: e.title,
      detail: e.detail,
      due: e.whenLabel,
      action: { label: m.tasksSeeCalendar, href: '#ch-calendar', external: false },
      sortAt: e.at ? Date.parse(e.at) : far,
    })
  }

  if (input.signals) {
    for (const card of reviewSignalCards(input.signals.leagueId, input.signals.values, input.language)) {
      cards.push({ ...card, sortAt: far })
    }
  }

  const tradesCounted = (input.signals?.values.tradesAwaitingReview ?? 0) > 0
  const pick = coreLang(input.language)
  for (const j of jobs) {
    // Each of these is already a card above, from a read made for this page.
    if (j.id === 'trades' && tradesCounted) continue
    if (j.id === 'dues' && flagged.has('dues')) continue
    if (j.id === 'waivers' && (input.signals?.values.overdueWaiverClaims ?? 0) > 0) continue
    cards.push({
      id: `checklist:${j.id}`,
      severity: j.status === 'heads_up' ? 'info' : CHECKLIST_URGENT.has(j.id) ? 'bad' : 'warn',
      source: 'checklist',
      title: j.title[pick],
      detail: j.detail[pick],
      due: null,
      action: { label: m.tasksOpen, href: j.href, external: false },
      sortAt: far,
    })
  }
  const jobIds = new Set(jobs.map((j) => j.id))

  const namedFlags = new Set((input.signals?.values.tradeFlags ?? []).map((f) => f.id))
  const issueIds = new Set(input.issues.map((i) => i.id))
  const open = input.workspace.filter((w) => {
    if (input.suppressInactiveFindings && w.sourceKey === 'inactive-managers:v1') return false
    // The review card above counts these same trades; one trade is one row.
    if (w.sourceKey.startsWith(TRADE_TASK_PREFIX) && (tradesCounted || jobIds.has('trades'))) return false
    // A flagged trade has a card of its own above, naming both teams. One settled since the scan is nobody's job: without
    // the second test its stored copy would come back as a new card the moment the named one went.
    if (w.sourceKey.startsWith(WORKSPACE_FLAG_PREFIX)) {
      const flagId = w.sourceKey.slice(WORKSPACE_FLAG_PREFIX.length).split(':')[0]
      if (namedFlags.has(flagId) || (input.openFlagIds && !input.openFlagIds.has(flagId))) return false
    }
    if (w.sourceKey.startsWith(WORKSPACE_ALERT_PREFIX) && (input.signals?.values.integrityAlerts ?? 0) > 0) return false
    // The live lineup check is fresher than the scan's, whether it found holes or none (see COVERED_BY).
    if (w.sourceKey.startsWith(WORKSPACE_LINEUP_KIND) && (measured.has('lineups') || jobIds.has('lineups') || input.lineupsExpected === false)) return false
    if (w.sourceKey.startsWith(WORKSPACE_DUES_PREFIX) && (measured.has('dues') || jobIds.has('dues'))) return false
    const covered = COVERED_BY[w.sourceKey]
    return !(covered && covered({ flags: flagged, measured, issueIds, staleCard }))
  })
  for (const w of workspaceCards(open, input.language)) {
    cards.push({
      id: `workspace:${w.id}`,
      severity: workspaceSeverity(w.priority),
      source: 'workspace',
      title: w.title,
      detail: w.detail,
      due: null,
      action: w.href ? { label: m.tasksOpen, href: w.href, external: false } : null,
      ...(w.settle ? { settle: w.settle } : {}),
      sortAt: w.dueAt ? w.dueAt.getTime() : far,
    })
  }

  cards.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.sortAt - b.sortAt)
  const clean = cards.map(({ sortAt: _sortAt, ...card }) => card)
  return { cards: clean.slice(0, limit), overflow: clean.slice(limit) }
}
