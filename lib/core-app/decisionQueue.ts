import { comparePriorities, rowPriorities, type Priority } from './managerPriorities'
import { activityHref } from './homeActivity'
import type { HomeGlance } from './homeGlance'
import type { CoreIssue } from '@/lib/core-app/outstandingIssues'

/**
 * The /core home's decision queue: every open item across every league, ranked by urgency, with
 * the first five shown before anything else on the page.
 *
 * WHY A SECOND ORDER, AND NOT THE ONE THE ISSUES ARRIVE IN. The issues reach the home in two
 * orders glued together: `mergeDash34Issues` prepends what the summary knows is happening NOW
 * (an empty starting slot, a starter ruled out, a draft on the clock), and `deriveOutstandingIssues`
 * sorts its own rows soonest-deadline-first. That second sort puts EVERY timed row above every
 * untimed one, whatever its severity — so a draft thirty days out (`info`, but timed) outranked
 * stale league data (`warn`, untimed). Fine for a list read top to bottom; wrong for a queue that
 * shows five rows and hides the rest.
 *
 * The rule, in order:
 *   1. In the Home view, manager actions share the headline ranking. Other
 *      rows keep their existing relative order below these actions.
 *   2. Severity — `bad`, then `warn`, then `info`.
 *   3. Inside `bad`, an item with NO deadline comes first. Every untimed `bad` row states something
 *      that has already happened (a slot scoring zero, a starter ruled out, a draft live), which
 *      outranks a deadline that has not arrived yet. Inside `warn` and `info`, an untimed row is
 *      the opposite — nothing is counting down — so it sinks below the timed ones.
 *   4. Soonest deadline.
 *   5. The order the rows arrived in. The sort is stable, so ties keep the loaders' own judgement.
 *
 * Nothing is invented, dropped, or restated: the queue is a permutation of its input.
 */

export const TOP_DECISION_LIMIT = 5

const SEVERITY_RANK: Record<CoreIssue['severity'], number> = { bad: 0, warn: 1, info: 2 }

export function rankDecisions(issues: readonly CoreIssue[]): CoreIssue[] {
  return issues
    .map((issue, index) => ({ issue, index }))
    .sort((a, b) => {
      const left = a.issue.priority
      const right = b.issue.priority
      if (left && right) return comparePriorities(left, right) || a.index - b.index
      if (left || right) return left ? -1 : 1
      const bySeverity = SEVERITY_RANK[a.issue.severity] - SEVERITY_RANK[b.issue.severity]
      if (bySeverity !== 0) return bySeverity
      const aTime = deadlineMs(a.issue)
      const bTime = deadlineMs(b.issue)
      if (aTime !== bTime) {
        // An untimed row is "now" for `bad` and "whenever" for everything else.
        const untimed = a.issue.severity === 'bad' ? -Infinity : Infinity
        return (aTime ?? untimed) - (bTime ?? untimed)
      }
      return a.index - b.index
    })
    .map(({ issue }) => issue)
}

/** The ranked queue, split where the home stops showing rows until the reader asks for more. */
export function splitDecisionQueue(
  issues: readonly CoreIssue[],
  limit: number = TOP_DECISION_LIMIT,
): { top: CoreIssue[]; rest: CoreIssue[]; total: number } {
  const ranked = rankDecisions(issues)
  return { top: ranked.slice(0, limit), rest: ranked.slice(limit), total: ranked.length }
}

/**
 * A deadline as epoch ms, or null. A `Date` that crossed the server→client boundary can arrive as
 * an ISO string, and an unparseable one is treated as no deadline rather than as NaN, which would
 * make the comparator inconsistent and the order undefined.
 */
function deadlineMs(issue: CoreIssue): number | null {
  const raw = issue.deadline as Date | string | null
  if (raw == null) return null
  const ms = raw instanceof Date ? raw.getTime() : new Date(raw).getTime()
  return Number.isNaN(ms) ? null : ms
}

/** Decorate original rows without mutating the server snapshot. When the
 * injury report folds starters, its summary represents the leading starter. */
export function homeDecisions(issues: readonly CoreIssue[], glance: HomeGlance, now: number): CoreIssue[] {
  const byLeague = new Map<string, Priority[]>()
  const excluded = new Set<string>()
  const extra: CoreIssue[] = []
  const injuries: Priority[] = []
  for (const group of glance.needs.concat(glance.set)) {
    for (const row of [group.league, ...group.islands]) {
      if (row.standing === 'out' || row.standing === 'chopped') {
        excluded.add(row.id)
        continue
      }
      const priorities = rowPriorities(row, now)
      byLeague.set(row.id, priorities)
      for (const priority of priorities) {
        const { kind, impact, at } = priority
        if (kind === 'lineup' && row.reasons.some(r => r.kind === 'out')) injuries.push(priority)
        const trade = kind === 'trade'
        const check = kind === 'check'
        const claim = kind === 'waiver' && row.reasons.find(r => r.kind === 'claims')
        if (!trade && !claim && !check) continue
        const count = claim ? claim.count : impact
        const title = trade ? (count === 1 ? 'incoming trade offer' : 'incoming trade offers')
          : check ? (count === 1 ? 'questionable starter' : 'questionable starters')
          : count === 1 ? 'pending claim' : 'pending claims'
        const meta = trade ? (at ? 'Next known expiry. Check the terms before responding.' : 'Check the expiry before responding.')
          : check ? 'Check injury updates before changing your starters.'
          : at ? 'Estimated processing time. Check league locks.' : 'Check the processing time in your league.'
        extra.push({
          id: row.id + ':' + kind, leagueId: row.id, leagueName: row.name, platform: row.platform,
          severity: 'warn', glyph: trade ? '⇄' : check ? '?' : '⚑', priority,
          title: count + ' ' + title + ' — ' + row.name, meta, deadline: at ? new Date(at) : null,
          parts: { kind: trade ? 'incoming' : check ? 'check-starters' : 'claims', leagueName: row.name, count, timed: !!at },
          action: {
            label: trade ? 'Review offers' : check ? 'Check lineup' : 'Review claims',
            href: check ? '/core/my-team?league=' + encodeURIComponent(row.id) : activityHref(trade ? 'trade' : 'waiver', row.id),
            external: false,
          },
        })
      }
    }
  }
  const rows = issues.filter(i => !i.leagueId || !excluded.has(i.leagueId)).map((issue): CoreIssue => {
    const parts = issue.parts
    if (parts?.kind === 'injury-summary') {
      const priority = injuries.sort(comparePriorities)[0]
      return priority ? { ...issue, priority, deadline: priority.kickoff ? new Date(priority.kickoff) : null } : issue
    }
    const kind = parts?.kind === 'starter-out' || parts?.kind === 'empty-slot' ? 'lineup'
      : parts?.kind === 'drafting' ? 'draft' : parts?.kind === 'best-ball' ? 'waiver' : null
    const priority = issue.leagueId && byLeague.get(issue.leagueId)?.find(p => p.kind === kind)
    if (!priority) return issue
    if (parts?.kind === 'best-ball' && priority.at) return {
      ...issue, priority, deadline: new Date(priority.at), parts: { ...parts, runKnown: true },
      meta: issue.meta + ' Estimated processing time. Check league locks.',
    }
    return { ...issue, priority }
  })
  return [...rows, ...extra]
}
