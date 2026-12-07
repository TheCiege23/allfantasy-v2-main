'use client'

/**
 * 11c — one integrity flag, rendered from its real `evidenceJson`.
 *
 * ⚠ TYPES ARE LOCAL MIRRORS ON PURPOSE. `CollusionEvidence` and `TankingEvidence`
 * live in `lib/integrity/*Engine.ts`, both of which open with `import "server-only"`.
 * Same convention `components/commissioner-intelligence/CommissionerIntelligenceHub.tsx`
 * already uses: mirror the contract locally so no server module can be dragged
 * into a client bundle by a future non-type import.
 *
 * ⚠ EVIDENCE IS RENDERED, NEVER SUMMARISED AWAY. Before this component the page
 * showed `summary` + a confidence percentage and dropped `evidenceJson` on the
 * floor — the engine computes both sides of the trade, every asset with its
 * value, the differential, the prior-trade count and the playoff standing of
 * both managers, and a commissioner being asked to accuse someone of collusion
 * saw none of it. Everything below is read from that payload; nothing here is
 * derived, estimated, or filled in.
 *
 * ⚠ A CARD WITHOUT DECIDABLE EVIDENCE GETS NO ACTION ROW. Handoff build rule 3:
 * a frequency/repeat-partner signal is not proof and must not present as an
 * actionable accusation — it renders neutral and buttonless, and says in its own
 * copy that it raises the priority of the related trade instead. `actionable`
 * below is what enforces that, and it is computed from the evidence shape rather
 * than passed in, so a caller cannot accidentally promote one.
 */

import { useEffect, useMemo, useState } from 'react'

// ── Contract mirrors ────────────────────────────────────────────────────────
type TradeAsset = { name: string; position: string; estimatedValue: number | null }

type CollusionEvidenceLike = {
  tradeTransactionId?: string
  team1?: { rosterId?: string; teamName?: string; managerName?: string; wins?: number; losses?: number }
  team2?: { rosterId?: string; teamName?: string; managerName?: string; wins?: number; losses?: number }
  assetsTeam1Gave?: TradeAsset[]
  assetsTeam2Gave?: TradeAsset[]
  valuation?: { status: 'priced' } | { status: 'unavailable'; reason: string }
  team1TotalValue?: number | null
  team2TotalValue?: number | null
  valueDifferentialPct?: number | null
  priorTradesBetweenPair?: number
  isPlayoffContender?: { team1?: boolean; team2?: boolean }
  redFlags?: string[]
  /**
   * Set when the flag was raised by the trade review (2026-09-27 on). Its `redFlags` are then the
   * review's own sentences — they already say repeat partners and elimination — and it has no model
   * confidence, because a code-computed check is not a guess.
   */
  reviewModel?: string
  formatContext?: string[]
  events?: Array<{ id: string; playerId: string; player: string | null; at: string }>
}

type TankingEvidenceLike = {
  teamName?: string
  currentRecord?: { wins?: number; losses?: number }
  weekNumber?: number
  illegalOrSuspiciousStarters?: {
    slotPosition?: string
    startedPlayerName?: string
    startedPlayerStatus?: string
    benchedBetterOption?: string
    benchedBetterOptionProjection?: number
    startedPlayerProjection?: number
  }[]
  consecutiveWeeksWithSuspiciousLineup?: number
  pointsLeftOnBench?: number
  eliminatedFromPlayoffs?: boolean
  redFlags?: string[]
  /** `rules`: raised by the lineup rules (lib/integrity/tankingRules.ts) — no model confidence to show. */
  detector?: string
  /** The flagged manager's explanation (lib/integrity/managerReply.ts). */
  managerReply?: { text?: string; submittedAt?: string }
  rosterId?: string
  /** The Lineup Integrity score behind the case (lib/integrity/lineupIntegrityScore.ts). */
  lineupIntegrity?: LineupIntegrityLike
}

type LineupIntegrityLike = {
  weeks?: { week?: number; ratio?: number | null; startedTopCount?: number | null; starterCount?: number | null }[]
  pattern?: boolean
  below?: number
  needed?: number
  run?: number[]
  pickNote?: string | null
}

export type IntegrityFlagRow = {
  id: string
  flagType: string
  severity: string
  status: string
  summary: string
  aiConfidence: number
  tradeTransactionId: string | null
  affectedTeamNames?: string[]
  /** Resolved by the GET handler (lib/integrity/flagManagers.ts), so older flags carry it too. */
  affectedManagers?: { rosterId: string; managerName: string; teamName: string | null }[]
  createdAt: string
  evidenceJson: unknown
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** `critical` is not a severity the engines emit today; accepted so a future one renders. */
function normalizeSeverity(raw: string): 'critical' | 'high' | 'medium' | 'low' {
  const s = raw.trim().toLowerCase()
  if (s === 'critical') return 'critical'
  if (s === 'high') return 'high'
  if (s === 'low') return 'low'
  return 'medium'
}

/**
 * Age, from the flag's own `createdAt`. Rendered as a relative phrase because
 * that is the question a commissioner is actually asking ("how long has this
 * been sitting open"), and an absolute timestamp buries it.
 */
function ageLabel(iso: string): string | null {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return null
  const days = Math.floor((Date.now() - then) / 86_400_000)
  if (days <= 0) return 'flagged today'
  if (days === 1) return 'flagged yesterday'
  if (days < 30) return `flagged ${days} days ago`
  const months = Math.round(days / 30)
  return `flagged ${months} month${months === 1 ? '' : 's'} ago`
}

function assetLine(assets: TradeAsset[] | undefined): string | null {
  if (!Array.isArray(assets) || assets.length === 0) return null
  const names = assets.map((a) => (typeof a?.name === 'string' ? a.name.trim() : '')).filter(Boolean)
  return names.length > 0 ? names.join(', ') : null
}

type Manager = { name: string; team: string | null }

/**
 * Who is behind one side of the flag. Prefers the handler's lookup, then the name the scan stored in
 * the evidence. A team name that merely repeats the manager's name is dropped so it is not said twice.
 */
function managerFor(
  flag: IntegrityFlagRow,
  side: { rosterId?: string; teamName?: string; managerName?: string } | undefined,
  index: number,
): Manager | null {
  const managers = Array.isArray(flag.affectedManagers) ? flag.affectedManagers : []
  const hit = side?.rosterId ? managers.find((m) => m.rosterId === side.rosterId) : managers[index]
  const name = (hit?.managerName ?? side?.managerName ?? '').trim()
  const team = (hit?.teamName ?? side?.teamName ?? '').trim()
  if (!name && !team) return null
  if (!name) return { name: team, team: null }
  return { name, team: team && team.toLowerCase() !== name.toLowerCase() ? team : null }
}

function managerLabel(m: Manager): string {
  return m.team ? `${m.name} (${m.team})` : m.name
}

const LEVELS = ['low', 'medium', 'high'] as const

function fmtValue(n: unknown): string | null {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(1) : null
}

// ── Sub-views ───────────────────────────────────────────────────────────────

/**
 * The side-by-side value comparison. Drawn only when BOTH sides resolved to real
 * assets — a one-sided render would read as "this manager gave nothing away",
 * which is a much stronger accusation than "we could not price one side".
 */
function TradeSides({ ev, a, b }: { ev: CollusionEvidenceLike; a: Manager | null; b: Manager | null }) {
  const aName = a ? managerLabel(a) : null
  const bName = b ? managerLabel(b) : null
  const aAssets = assetLine(ev.assetsTeam1Gave)
  const bAssets = assetLine(ev.assetsTeam2Gave)
  if (!aAssets || !bAssets) return null

  const aValue = fmtValue(ev.team1TotalValue)
  const bValue = fmtValue(ev.team2TotalValue)

  /*
   * Each team over what it RECEIVED (2026-10-01), the reading every other trade card uses: side A
   * got what side B gave, at side B's total — so a lopsided trade shows the winner over the bigger
   * number.
   */
  return (
    <div className="af-cm-sides">
      <div className="af-cm-side">
        <div className="af-cm-side-who af-num">{aName ? `${aName} received` : 'Side A received'}</div>
        <p className="af-cm-side-assets">{bAssets}</p>
        {bValue ? <div className="af-cm-side-value af-num">value {bValue}</div> : null}
      </div>
      <div className="af-cm-side">
        <div className="af-cm-side-who af-num">{bName ? `${bName} received` : 'Side B received'}</div>
        <p className="af-cm-side-assets">{aAssets}</p>
        {aValue ? <div className="af-cm-side-value af-num">value {aValue}</div> : null}
      </div>
    </div>
  )
}

function TankingStats({ ev }: { ev: TankingEvidenceLike }) {
  const weeks = ev.consecutiveWeeksWithSuspiciousLineup
  const bench = ev.pointsLeftOnBench
  const rec = ev.currentRecord
  const stats: { label: string; value: string; tone?: 'warn' }[] = []

  if (typeof weeks === 'number' && weeks > 0) {
    stats.push({ label: 'Suspicious weeks', value: weeks === 1 ? '1' : `${weeks} in a row`, tone: 'warn' })
  }
  if (typeof bench === 'number' && bench > 0) {
    stats.push({ label: 'Left on bench', value: `${bench.toFixed(1)} pts`, tone: 'warn' })
  }
  if (typeof rec?.wins === 'number' && typeof rec?.losses === 'number') {
    stats.push({ label: 'Record', value: `${rec.wins}–${rec.losses}` })
  }
  /*
   * "Eliminated" is a real, decision-relevant boolean and both of its states are
   * worth showing: a manager who is already out has a motive, and one who is not
   * is the more interesting flag. So `false` renders "Not yet" rather than being
   * dropped the way an absent number is.
   */
  if (typeof ev.eliminatedFromPlayoffs === 'boolean') {
    stats.push({ label: 'Eliminated', value: ev.eliminatedFromPlayoffs ? 'Yes' : 'Not yet' })
  }

  if (stats.length === 0) return null
  return (
    <div className="af-cm-statgrid">
      {stats.map((s) => (
        <div key={s.label}>
          <div className="af-cm-stat-label">{s.label}</div>
          <div className="af-cm-stat-value af-num" data-tone={s.tone ?? undefined}>
            {s.value}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * The team's Lineup Integrity score, week by week: started projection ÷ best possible, from the
 * projections it saw at kickoff. Weeks in the low run that made the case are marked. Exported for the
 * manager's own view of a flag (app/league/[leagueId]/tanking-flag/[flagId]).
 */
export function LineupScoreStrip({ li }: { li: LineupIntegrityLike }) {
  type Week = { week: number; ratio?: number | null; startedTopCount?: number | null; starterCount?: number | null }
  const weeks = (Array.isArray(li.weeks) ? li.weeks : []).filter((w): w is Week => typeof w?.week === 'number')
  if (weeks.length === 0) return null
  const run = new Set(Array.isArray(li.run) ? li.run : [])
  const line = typeof li.below === 'number' ? Math.round(li.below * 100) : null
  return (
    <div className="af-cm-lineup-scores" data-testid="lineup-integrity-strip">
      <div className="af-label">Lineup Integrity{line != null ? ` · flag line ${line}%` : ''}</div>
      <div className="af-cm-lineup-chips">
        {[...weeks]
          .sort((a, b) => a.week - b.week)
          .map((w) => {
            const scored = typeof w.ratio === 'number'
            return (
              <span key={w.week} className="af-cm-lineup-chip af-num" data-low={run.has(w.week) ? 'true' : undefined}>
                <span className="af-cm-lineup-chip-week">Wk {w.week}</span>
                <span className="af-cm-lineup-chip-val">{scored ? `${Math.round((w.ratio as number) * 100)}%` : '—'}</span>
                <span className="af-cm-lineup-chip-top">
                  {!scored
                    ? 'not scored'
                    : typeof w.startedTopCount === 'number' && typeof w.starterCount === 'number'
                      ? `${w.startedTopCount}/${w.starterCount} top`
                      : ''}
                </span>
              </span>
            )
          })}
      </div>
      <p className="af-cm-lineup-basis">
        Projected points started, out of the best lineup available, using the projections the manager saw at kickoff. Players who could not play are left out.
      </p>
    </div>
  )
}

function PostLineupReport({ leagueId, rosterId }: { leagueId: string; rosterId: string }) {
  const [state, setState] = useState<string>('idle')
  async function post() {
    setState('posting')
    try {
      const res = await fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/lineup-integrity/post`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterId }),
      })
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      setState(res.ok ? 'posted' : (body?.error ?? `HTTP ${res.status}`))
    } catch (e) {
      setState(String(e))
    }
  }
  return (
    <div className="af-cm-lineup-post">
      <button
        type="button"
        className="af-btn af-btn--ghost"
        data-testid="post-lineup-report"
        disabled={state === 'posting' || state === 'posted'}
        onClick={() => void post()}
      >
        {state === 'posting' ? 'Posting…' : state === 'posted' ? 'Posted to league chat' : 'Post lineup report to league chat'}
      </button>
      {state !== 'idle' && state !== 'posting' && state !== 'posted' ? (
        <span className="af-cm-actions-note" role="alert">
          {state}
        </span>
      ) : null}
    </div>
  )
}

// ── Card ────────────────────────────────────────────────────────────────────

function IntegrityFlagCard({
  flag,
  onDismiss,
  onEscalate,
  onMessage,
  onSetSeverity,
  busy = false,
  highlighted = false,
  leagueId,
}: {
  flag: IntegrityFlagRow
  /** Enables "Post lineup report to league chat" on a tanking case with a Lineup Integrity score. */
  leagueId?: string
  onDismiss?: (flag: IntegrityFlagRow) => void
  onEscalate?: (flag: IntegrityFlagRow) => void
  onMessage?: (flag: IntegrityFlagRow) => void
  onSetSeverity?: (flag: IntegrityFlagRow, severity: 'low' | 'medium' | 'high') => void
  busy?: boolean
  /** The flag an alert linked to — outlined so it is found at a glance. */
  highlighted?: boolean
}) {
  const severity = normalizeSeverity(flag.severity)
  const isCollusion = flag.flagType.trim().toLowerCase() === 'collusion'
  const ev = asRecord(flag.evidenceJson)

  const managerA = isCollusion
    ? managerFor(flag, (ev as CollusionEvidenceLike).team1, 0)
    : managerFor(flag, { teamName: (ev as TankingEvidenceLike).teamName }, 0)
  const managerB = isCollusion ? managerFor(flag, (ev as CollusionEvidenceLike).team2, 1) : null

  const { context, hasDecidableEvidence } = useMemo(() => {
    const bullets: string[] = []
    if (isCollusion) {
      const c = ev as CollusionEvidenceLike
      // A review-made flag's red flags already say these in full; the derived lines would repeat them.
      const derived = typeof c.reviewModel !== 'string'
      const t1Out = c.isPlayoffContender?.team1 === false
      const t2Out = c.isPlayoffContender?.team2 === false
      if (derived && t1Out && t2Out) bullets.push('Both managers are eliminated from playoff contention.')
      else if (derived && (t1Out || t2Out)) bullets.push('One of the two managers is eliminated from playoff contention.')

      const prior = c.priorTradesBetweenPair
      if (derived && typeof prior === 'number' && prior > 0) {
        bullets.push(
          `${prior + 1}${prior + 1 === 2 ? 'nd' : prior + 1 === 3 ? 'rd' : 'th'} trade between this pair this season — repeat-partner signal.`,
        )
      }
      for (const rf of Array.isArray(c.redFlags) ? c.redFlags : []) {
        if (typeof rf === 'string' && rf.trim()) bullets.push(rf.trim())
      }
      const sidesResolved = Boolean(assetLine(c.assetsTeam1Gave) && assetLine(c.assetsTeam2Gave))
      return { context: bullets, hasDecidableEvidence: sidesResolved }
    }

    const t = ev as TankingEvidenceLike
    const first = Array.isArray(t.illegalOrSuspiciousStarters) ? t.illegalOrSuspiciousStarters[0] : undefined
    if (first) {
      /*
       * The single most damning line on the card, assembled only from fields the
       * engine actually populated. Each clause is dropped independently rather
       * than the whole sentence being skipped, because "started X (OUT)" is
       * already worth reading without a projection attached.
       */
      const parts: string[] = []
      if (first.slotPosition) parts.push(`Slot ${first.slotPosition}`)
      const who = first.startedPlayerName?.trim()
      const status = first.startedPlayerStatus?.trim()
      if (who) {
        const startProj = first.startedPlayerProjection
        const benchProj = first.benchedBetterOptionProjection
        /*
         * ⚠ THE PROJECTION CLAUSE ATTACHES TO THE "started" CLAUSE, IT IS NOT A
         * THIRD ·-SEPARATED PART. Joining it separately produced "started
         * K. Walker (OUT) · at 0.0 projected over…", which reads as two facts
         * rather than one sentence. Caught by the test below this file's fixture.
         */
        /*
         * The bench player who could have taken the slot, by name (2026-11-06 on). Older flags stored
         * the placeholders "bench" / "higher projection on bench" here instead of a player, and those
         * are not names.
         */
        const benchName = first.benchedBetterOption?.trim()
        const namedBench =
          benchName && benchName !== 'bench' && benchName !== 'higher projection on bench' ? benchName : null
        const projection =
          typeof startProj === 'number' && typeof benchProj === 'number'
            ? ` at ${startProj.toFixed(1)} projected over ${namedBench ?? 'a bench option'} at ${benchProj.toFixed(1)}`
            : namedBench
              ? ` with ${namedBench} available on the bench`
              : ''
        parts.push(`started ${who}${status ? ` (${status})` : ''}${projection}`)
      }
      if (parts.length > 0) bullets.push(`${parts.join(' · ')}.`)
    }
    for (const rf of Array.isArray(t.redFlags) ? t.redFlags : []) {
      if (typeof rf === 'string' && rf.trim()) bullets.push(rf.trim())
    }
    const suspicious = Array.isArray(t.illegalOrSuspiciousStarters) ? t.illegalOrSuspiciousStarters.length : 0
    // A Lineup Integrity pattern is a case on its own (lib/integrity/TankingDetectionEngine.ts).
    return { context: bullets, hasDecidableEvidence: suspicious > 0 || t.lineupIntegrity?.pattern === true }
  }, [ev, isCollusion])

  const age = ageLabel(flag.createdAt)
  const reply = isCollusion ? undefined : (ev as TankingEvidenceLike).managerReply
  const managerReplyText = typeof reply?.text === 'string' && reply.text.trim() ? reply.text.trim() : null
  const managerReplyAt = typeof reply?.submittedAt === 'string' ? ageLabel(reply.submittedAt)?.replace('flagged', 'sent') ?? null : null
  const fromReview = isCollusion && typeof (ev as CollusionEvidenceLike).reviewModel === 'string'
  const transactionPattern = isCollusion && (ev as CollusionEvidenceLike).reviewModel === 'transaction-pattern'
  const patternEvents = transactionPattern ? (ev as CollusionEvidenceLike).events : null
  // A rules-raised tanking flag has no confidence; showing its stored 0 (or an imported flag's 1) would read as a score.
  const fromLineupRules = !isCollusion && (ev as TankingEvidenceLike).detector === 'rules'
  const confidencePct = !fromReview && !fromLineupRules && Number.isFinite(flag.aiConfidence) ? Math.round(flag.aiConfidence * 100) : null

  /*
   * ⚠ BUILD RULE 3, ENFORCED HERE RATHER THAN BY THE CALLER. A flag whose
   * evidence does not support a decision is informational: neutral card, no
   * action row. Repeat-partner frequency is the canonical example — it raises
   * the review priority of the individual trades, and on its own it is not
   * something to accuse anyone over.
   */
  const actionable = flag.status === 'open' && (hasDecidableEvidence || transactionPattern)

  const messageLabel = (() => {
    /*
     * Name people only when the handler actually resolved them. Falling back to a team name here
     * would put a team, not a person, on the button.
     */
    const known = Array.isArray(flag.affectedManagers) && flag.affectedManagers.length > 0
    if (isCollusion) return known && managerA && managerB ? `Message ${managerA.name} & ${managerB.name}` : 'Message both'
    if (known && managerA) return `Message ${managerA.name}`
    const names = Array.isArray(flag.affectedTeamNames) ? flag.affectedTeamNames.filter(Boolean) : []
    return names.length === 1 ? `Message ${names[0]}` : 'Message manager'
  })()

  const whoLine = isCollusion
    ? managerA && managerB
      ? `Trade between ${managerLabel(managerA)} and ${managerLabel(managerB)}`
      : null
    : managerA
      ? `Manager: ${managerLabel(managerA)}`
      : null

  /*
   * On a phone a card starts as one compact row — severity, who, gap, age — and expands on tap, so a
   * queue of flags fits on a screen. Wider screens ignore this (CSS shows the detail regardless).
   * The flag an alert linked to opens expanded.
   */
  const [expanded, setExpanded] = useState(highlighted)
  useEffect(() => {
    if (highlighted) setExpanded(true)
  }, [highlighted])
  const detailId = `integrity-flag-detail-${flag.id}`

  const valuation = isCollusion ? (ev as CollusionEvidenceLike).valuation : undefined
  const gapPct = isCollusion ? (ev as CollusionEvidenceLike).valueDifferentialPct : undefined
  const gapLabel =
    typeof gapPct === 'number' && Number.isFinite(gapPct) && Math.round(Math.abs(gapPct)) > 0
      ? `${Math.round(Math.abs(gapPct))}% value gap`
      : null

  return (
    <article
      className="af-cm-flagcard"
      data-expanded={expanded ? 'true' : 'false'}
      data-sev={actionable ? severity : 'medium'}
      id={`integrity-flag-${flag.id}`}
      data-testid={`integrity-flag-${flag.id}`}
      data-highlight={highlighted ? 'true' : undefined}
    >
      <div className="af-cm-flagcard-top">
        <div className="af-cm-flagcard-tags">
          <span className="af-cm-sev af-num" data-sev={actionable ? severity : 'medium'}>
            {isCollusion ? 'Collusion' : 'Tanking'} &middot; {severity}
          </span>
          <span className="af-cm-state af-num">{flag.status}</span>
          {gapLabel ? <span className="af-cm-state af-num af-cm-gap">{gapLabel}</span> : null}
        </div>
        <div className="af-cm-flagcard-meta af-num">
          {[
            fromReview
              ? transactionPattern ? 'Found by the transaction scan' : 'Found by the trade review'
              : fromLineupRules
                ? 'Found by the lineup check'
                : confidencePct != null
                  ? `Confidence ${confidencePct}%`
                  : null,
            age,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>

      {whoLine ? (
        <div className="af-cm-flagcard-who" data-testid="integrity-flag-managers">
          {whoLine}
        </div>
      ) : null}

      <button
        type="button"
        className="af-cm-flagcard-toggle"
        aria-expanded={expanded}
        aria-controls={detailId}
        onClick={() => setExpanded((x) => !x)}
      >
        {expanded ? 'Hide details' : 'Show details'}
      </button>

      <div className="af-cm-flagcard-detail" id={detailId}>
        <h3 className="af-cm-flagcard-lead">{flag.summary}</h3>
        {valuation?.status === 'unavailable' && <p>Trade valuation unavailable. {valuation.reason}</p>}

        {isCollusion ? (
          <TradeSides ev={ev as CollusionEvidenceLike} a={managerA} b={managerB} />
        ) : (
          <>
            <TankingStats ev={ev as TankingEvidenceLike} />
            {(ev as TankingEvidenceLike).lineupIntegrity ? <LineupScoreStrip li={(ev as TankingEvidenceLike).lineupIntegrity!} /> : null}
            {leagueId && (ev as TankingEvidenceLike).lineupIntegrity && typeof (ev as TankingEvidenceLike).rosterId === 'string' ? (
              <PostLineupReport leagueId={leagueId} rosterId={(ev as TankingEvidenceLike).rosterId!} />
            ) : null}
          </>
        )}

        {Array.isArray(patternEvents) && patternEvents.length > 0 ? (
          <details>
            <summary>Recorded transactions</summary>
            <ul className="af-cm-evidence">
              {patternEvents.map((event, index) => event && typeof event.at === 'string' && typeof event.id === 'string' ? (
                <li key={event.id + ':' + index}>
                  <time dateTime={event.at}>{event.at.slice(0, 10)}</time> · {event.player || 'Player ' + event.playerId} · {event.id}
                </li>
              ) : null)}
            </ul>
          </details>
        ) : null}
        {transactionPattern && Array.isArray((ev as CollusionEvidenceLike).formatContext) && !!(ev as CollusionEvidenceLike).formatContext?.length && (
          <details><summary>League-format evidence</summary><ul className="af-cm-evidence">
            {(ev as CollusionEvidenceLike).formatContext!.filter((line) => typeof line === 'string').map((line, index) => <li key={index}>{line}</li>)}
          </ul></details>
        )}
        {context.length > 0 ? (
          <ul className="af-cm-evidence">
            {context.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : null}

        {/*
          The manager's side, read before ruling. Shown as their words, quoted, never merged into the
          evidence: it is a claim to weigh, not a fact the scan established.
        */}
        {managerReplyText ? (
          <blockquote className="af-cm-manager-reply" data-testid="integrity-manager-reply">
            <div className="af-label">
              Manager&rsquo;s reply{managerReplyAt ? ` · ${managerReplyAt}` : ''}
            </div>
            <p>{managerReplyText}</p>
          </blockquote>
        ) : !isCollusion && flag.status === 'open' ? (
          <p className="af-cm-actions-note" style={{ marginLeft: 0, marginTop: 10 }}>
            The manager was told privately and can reply before you rule.
          </p>
        ) : null}

        {/*
          The commissioner's own rating of how serious this is. The scan's level is a first guess;
          changing it re-sorts the queue. Offered on every open flag the viewer can review.
        */}
        {flag.status === 'open' && onSetSeverity ? (
          <div className="af-cm-flaglevel">
            <div className="af-label">Your rating</div>
            <div className="af-cm-seg" role="group" aria-label="Flag level">
              {LEVELS.map((level) => (
                <button
                  key={level}
                  type="button"
                  className="af-cm-seg-btn"
                  aria-pressed={severity === level}
                  disabled={busy}
                  onClick={() => {
                    if (level !== severity) onSetSeverity(flag, level)
                  }}
                >
                  {level === 'low' ? 'Low' : level === 'high' ? 'High' : 'Medium'}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {actionable ? (
          <div className="af-cm-actions">
            {/*
              Build rule 2: an escalation path, a communication path, and Dismiss.
              Never a lone Dismiss — a commissioner given only "make this go away"
              will make it go away.
            */}
            {onEscalate ? (
              <button
                type="button"
                className={`af-btn ${severity === 'high' || severity === 'critical' ? 'af-cm-btn-warn' : ''}`}
                onClick={() => onEscalate(flag)}
                disabled={busy}
              >
                Escalate
              </button>
            ) : null}
            {onMessage ? (
              <button type="button" className="af-btn af-btn--ghost" onClick={() => onMessage(flag)} disabled={busy}>
                {messageLabel}
              </button>
            ) : null}
            {onDismiss ? (
              <button type="button" className="af-btn af-btn--ghost" onClick={() => onDismiss(flag)} disabled={busy}>
                Dismiss
              </button>
            ) : null}
            {/*
              Escalation records the review outcome. Trade reversals use league settings.
            */}
            {isCollusion ? (
              <span className="af-cm-actions-note">Reversing a trade happens in league settings, not here.</span>
            ) : null}
          </div>
        ) : flag.status === 'open' ? (
          <p className="af-cm-actions-note" style={{ marginLeft: 0, marginTop: 14 }}>
            Frequency alone is not proof &mdash; it raises the review priority of each individual trade.
          </p>
        ) : null}
      </div>
    </article>
  )
}

export default IntegrityFlagCard
