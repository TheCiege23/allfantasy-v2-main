'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { EvidenceLine } from '@/components/core-app/primitives'
import type { LineupCheck, LineupCheckItem } from '@/lib/core-app/lineupCheck'
import type { LineupPlan, LineupStep, PlanTag } from '@/lib/core-app/lineupPlan'
import type { MyTeamData } from '@/lib/core-app/myTeam'
import { myTeamGuideMessages } from '@/lib/core-app/messages/myTeamGuide'
import { myTeamScreenMessages } from '@/lib/core-app/messages/myTeamScreen'
import { myTeamReasonText } from '@/lib/core-app/myTeamReasonText'
import { leagueWorkspaceHref } from '@/lib/league/league-workspace-navigation'
import type { LineupReview } from '@/lib/decision-os/lineup/lineupReview'
import './af-lineup-plan.css'

/** What the waiver board route answers; only the fields this card draws. */
type WaiverBoardPayload = {
  state?: string
  candidates: Array<{
    sleeperId: string | null
    name: string
    position: string | null
    team: string | null
    gain: number
    displaces: { name: string } | null
  }>
}

const pts = (n: number) => n.toFixed(1)

/**
 * The free agents who would fill a seat nobody on the bench covers.
 *
 * Only asked for when there is a hole: the read prices the whole pool, and a set lineup never needs it. The
 * OUT and bye starters are sent as `unavailable` so the board prices each add against the hole, not against a
 * ruled-out player's leftover projection. Ranked by the board's own rule, and linked to the league's Waivers
 * screen, which carries bids, priority and the run clock.
 */
function FreeAgentFill({ holes, check, leagueId }: { holes: LineupCheckItem[]; check: LineupCheck | null; leagueId: string }) {
  const m = useMessages(myTeamScreenMessages)
  const unavailable = (check?.items ?? [])
    .filter((i) => (i.kind === 'out' || i.kind === 'bye') && i.playerId)
    .map((i) => i.playerId as string)
  const key = holes.length > 0 ? `${leagueId}|${unavailable.join(',')}` : null
  const [board, setBoard] = useState<{ key: string; data: WaiverBoardPayload | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let live = true
    const qs = new URLSearchParams({ leagueId, view: 'waiver-board', limit: '3' })
    if (unavailable.length) qs.set('unavailable', unavailable.join(','))
    fetch(`/api/idp/players?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: WaiverBoardPayload | null) => {
        if (live) setBoard({ key, data })
      })
      .catch(() => {
        if (live) setBoard({ key, data: null })
      })
    return () => {
      live = false
    }
    // `unavailable` is folded into `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, leagueId])
  if (!key) return null
  const current = board?.key === key ? board : null
  const picks = current?.data?.state === 'ok' ? current.data.candidates : []
  return (
    <div className="af-plan-fa" aria-live="polite">
      {!current ? <p>{m.faChecking}</p> : picks.length > 0 ? (
        <>
          <p>{m.faTitle}</p>
          <ul>
            {picks.map((c) => (
              <li key={c.sleeperId ?? c.name}>
                <b>{c.name}</b>
                <span>{[c.position, c.team].filter(Boolean).join(' · ')}</span>
                <span className="af-plan-gain af-num">+{pts(c.gain)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : current.data?.state === 'ok' ? <p>{m.faNone}</p> : null}
    </div>
  )
}

function Step({ step, index, onSwap }: { step: LineupStep; index: number; onSwap?: () => void }) {
  const g = useMessages(myTeamGuideMessages)
  return (
    <li className="af-plan-step" data-testid="mt-plan-step">
      <span className="af-plan-num" aria-hidden>{index + 1}</span>
      <div className="af-plan-pair">
        <p data-kind="start">
          <span className="af-plan-verb">{g.planStart}</span>
          <strong>{step.start.name}</strong>
          <span className="af-plan-slot">
            {g.planAt(step.slotLabel)}
            {step.start.projected != null ? <> <span className="af-num af-plan-pts">{pts(step.start.projected)}</span></> : `, ${g.planNoProjection}`}
          </span>
        </p>
        {step.sit ? (
          <p data-kind="sit">
            <span className="af-plan-verb">{g.planSit}</span>
            <span>{step.sit.name}</span>
            {step.sit.why ? <span className="af-plan-why">{step.sit.why === 'out' ? g.planOut : g.planBye}</span>
              : step.sit.projected != null ? <span className="af-num af-plan-pts">{pts(step.sit.projected)}</span> : null}
          </p>
        ) : <p data-kind="sit"><span>{g.planFillsEmpty}</span></p>}
        {step.moves.length > 0 ? <p className="af-plan-moves">{step.moves.map((mv) => g.planMove(mv.name, mv.toSlot)).join(' · ')}</p> : null}
        {onSwap ? <button type="button" className="af-btn af-btn--ghost af-plan-swap" onClick={onSwap}>{g.planSwapHere}</button> : null}
      </div>
      {step.gain != null && step.gain > 0 ? <span className="af-plan-gain af-num">+{pts(step.gain)}</span> : null}
    </li>
  )
}

/**
 * "Best lineup this week" — the one place My team says what to change (2026-12-15, owner: "it seems like
 * it's 2 different rosters"). The "What to do" card, the optimizer card and the bench checks under single
 * rows were four answers to one question; this is the one answer, as numbered steps, over the roster that
 * carries the same steps as tags (lib/core-app/lineupPlan.ts).
 */
export function LineupPlanCard({ plan, check, review, data, platform, checkedAt, onSwap }: {
  plan: LineupPlan
  check: LineupCheck | null
  review: LineupReview
  data: MyTeamData
  platform: string
  /** When the roster was read, in the reader's own time. */
  checkedAt: string | null
  /** A native league's own swap tool, opened on one step. */
  onSwap?: (slotIndex: number, candidateId: string) => void
}) {
  const g = useMessages(myTeamGuideMessages)
  const m = useMessages(myTeamScreenMessages)
  const { language } = useOptionalLanguage()
  const { result } = review
  const sourceHref = data.league.sourceLink?.href ?? null
  const native = data.nativeLineup != null
  const todo = !plan.close && plan.steps.length > 0
  const changes = todo || plan.holes.length > 0
  // A filled seat we could not identify was never checked, so nothing here may say the lineup is clear.
  const unread = check?.unresolved ?? 0
  const held = !result && data.lineupReadAt != null && data.starters.available
    ? review.reason === 'locked' ? m.lineupAllLocked
      : review.reason === 'identity' ? m.lineupIdentity
        : review.missing ? m.lineupMissing(review.missing) : m.lineupUnavailable
    : null
  const slots = data.starters.available ? data.starters.data : []
  const records = plan.steps.flatMap((s) => {
    const c = slots[s.slotIndex]?.benchCheck
    return c?.verdict === 'swap' && c.record && (c.benchId ?? c.benchName) === (c.benchId ? s.start.id : s.start.name) ? [{ name: s.start.name, record: c.record }] : []
  })
  const moved = plan.steps.some((s) => s.moves.length > 0)
  // Nobody on the bench can play there, against somebody can but we cannot rank him: only the first needs a pickup.
  const needs = plan.holes.filter((h) => !h.bench)
  const covers = plan.holes.filter((h) => h.bench)
  const totals = todo && result?.state === 'improve' && result.gain > 0
  const added = new Set(plan.steps.filter((s) => s.start.projected == null).map((s) => s.start.name))
  const noProjection = result?.noProjection ?? []
  const leftOut = totals ? noProjection : noProjection.filter((name) => !added.has(name))
  const steps = (
    <ol className="af-plan-steps">
      {plan.steps.map((s, i) => (
        <Step key={s.key} step={s} index={i} onSwap={onSwap && s.start.id && s.moves.length === 0 ? () => onSwap(s.slotIndex, s.start.id!) : undefined} />
      ))}
    </ol>
  )
  return (
    <section
      className="af-frame af-mt-decision af-plan"
      aria-labelledby="af-mt-decision-title"
      data-testid={held ? 'mt-optimizer-held' : 'mt-optimizer'}
      data-state={changes ? 'change' : held || unread ? 'held' : 'set'}
    >
      <header className="af-plan-head">
        <h2 id="af-mt-decision-title">{m.optimizerTitle}</h2>
        {totals ? (
          <p className="af-plan-total af-num">
            <span>{g.planTotals(pts(result.currentTotal), pts(result.bestTotal))}</span>
            <b className="af-plan-gain">+{pts(result.gain)}</b>
          </p>
        ) : null}
      </header>

      {!data.starters.available ? (
        <p className="af-plan-note" role="status">{myTeamReasonText(data.starters.reason, language)}</p>
      ) : todo ? steps : held ? (
        <p className="af-plan-note">{held}</p>
      ) : plan.holes.length === 0 && !unread ? (
        <p className="af-plan-note" data-tone="good">
          {plan.close ? g.planClose : review.unpriced ? m.lineupPartial : result ? g.bestAlready : m.lineupCheckClear}
        </p>
      ) : null}
      {plan.close ? (
        <details className="af-plan-fold">
          <summary>{g.planCloseCalls(plan.steps.length)}</summary>
          {steps}
        </details>
      ) : null}

      {leftOut.length > 0 ? <p className="af-plan-note" data-testid="mt-plan-left-out">{(totals ? g.planLeftOut : g.planKept)(leftOut.join(', '))}</p> : null}

      {covers.length > 0 ? (
        <div className="af-plan-holes" data-testid="mt-plan-cover">
          <h3>{g.planCover}</h3>
          <ul>
            {covers.map((h) => (
              <li key={h.anchor}>
                <a href={`#${h.anchor}`}>{g.planHole(h.kind, h.slotLabel, h.name)}</a>
                <p>{g.planCoverBy(h.bench!.map((p) => `${p.name} (${p.projected != null ? pts(p.projected) : g.planNoProjection})`).join(', '))}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {needs.length > 0 ? (
        <div className="af-plan-holes" data-testid="mt-plan-holes">
          <h3>{g.planHoles}</h3>
          <ul>
            {needs.map((h) => (
              <li key={h.anchor}><a href={`#${h.anchor}`}>{g.planHole(h.kind, h.slotLabel, h.name)}</a></li>
            ))}
          </ul>
          {plan.compared && !data.unidentified?.bench ? <p>{g.planHolesWhy}</p> : null}
          <FreeAgentFill holes={needs} check={check} leagueId={data.league.id} />
          <Link className="af-btn af-btn--ghost" href={`/core/waivers?league=${encodeURIComponent(data.league.id)}`}>{g.planPickup}</Link>
        </div>
      ) : null}

      {plan.watch.length > 0 ? (
        <ul className="af-plan-watch" aria-label={g.planWatch}>
          {plan.watch.map((w) => <li key={w.anchor}><a href={`#${w.anchor}`}>{m.checkQuestionable(w.name)}</a></li>)}
        </ul>
      ) : null}
      {unread ? <p className="af-plan-note" role="status">{m.unresolvedSlots(unread)}</p> : null}

      <div className="af-plan-actions">
        {sourceHref ? (
          <a className={changes ? 'af-btn af-plan-go' : 'af-btn af-btn--ghost af-plan-go'} href={sourceHref} target="_blank" rel="noopener noreferrer">
            {changes ? g.planGo(platform) : g.planOpen(platform)} ↗
          </a>
        ) : native && moved ? (
          <Link className="af-btn af-plan-go" href={leagueWorkspaceHref(data.league.id) + '?view=roster'}>{g.planNative}</Link>
        ) : null}
        <button
          type="button"
          className="af-btn af-btn--ghost af-mtg-ask"
          onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, {
            detail: { tab: 'chimmy', leagueId: data.league.id, prefill: g.chimmyPrompt(data.league.name) },
          }))}
        >
          {g.askChimmy}
        </button>
      </div>

      {data.lineupReadAt != null || result ? (
        <details className="af-plan-fold" data-testid="mt-plan-how">
          <summary>{g.planHow}</summary>
          <ul className="af-plan-how">
            <li>{m.lineupMethod}</li>
            {data.projections.available ? <li>{m.lineupWeek(data.projections.data.week, String(data.projections.data.season))}</li> : null}
            {checkedAt ? <li>{m.lineupRead(checkedAt)}</li> : null}
            {review.unpriced > 0 ? <li>{m.lineupExcluded(review.unpriced)}</li> : null}
            {review.unknownKickoff ? <li>{m.lineupUnverified}</li> : null}
            {result && result.lockedSeats > 0 ? <li>{m.optimizerLocked(result.lockedSeats)}</li> : null}
            {records.map(({ name, record }) => (
              <li key={name}>
                {name}:{' '}
                <EvidenceLine
                  inline
                  label={m.benchCheckRecordLabel}
                  tone={record.level === 'low' ? 'low' : undefined}
                  lines={[{ text: m.benchCheckRecord(record.rightPct, record.decided, record.band, record.level === 'low', record.scale), data: { level: record.level } }]}
                />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}

/** What the plan says about this player, on his own row: the card above and the roster below are one lineup. */
export function PlanTagChip({ tag }: { tag: PlanTag | undefined }) {
  const g = useMessages(myTeamGuideMessages)
  if (!tag) return null
  return (
    <span className="af-plan-tag" data-kind={tag.kind} data-testid="mt-plan-tag">
      {tag.kind === 'sit' ? g.tagSit : tag.kind === 'start' ? g.tagStart(tag.slot) : g.tagMove(tag.slot)}
    </span>
  )
}
