'use client'

import '@/components/core-app/af-core.css'
import '../draft-results/draft-outlook.css'

import { useState, useCallback, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { DraftPlayerFace } from './DraftPlayerFace'
import { BestBallRecapCard } from './BestBallRecapCard'
import {
  LayoutGrid,
  Users,
  ListOrdered,
  Sparkles,
  Share2,
  Copy,
  ChevronDown,
  ChevronRight,
  Check,
  FileText,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Download,
} from 'lucide-react'
import type { DraftSessionSnapshot, SlotOrderEntry } from '@/lib/live-draft-engine/types'
import type {
  PickLogEntry,
  PostDraftSummary,
  PostDraftRecapSections,
  TeamGradeExplanationEntry,
  TeamResultEntry,
  ValueReachEntry,
} from '@/lib/post-draft'
import { DraftReportCardPanel } from './DraftReportCardPanel'
import { ClubhousePromoCard } from '@/components/community/ClubhousePromoCard'
import { maybeAskForAppReview } from '@/lib/platform/appReviewPrompt'

export type PostDraftTab = 'summary' | 'teams' | 'roster' | 'replay' | 'recap' | 'share'

export type PostDraftViewProps = {
  leagueId: string
  leagueName: string
  sport: string
  session: DraftSessionSnapshot
  currentUserRosterId: string | null
  slotOrder: SlotOrderEntry[]
}

function buildSummaryText(
  params: {
    leagueName?: string | null
    rounds: number
    teamCount: number
    pickCount: number
    byPosition: Record<string, number>
    teamLines: string
  }
): string {
  const posLines = Object.entries(params.byPosition)
    .sort((a, b) => b[1] - a[1])
    .map(([pos, n]) => `${pos}: ${n}`)
    .join(', ')
  return [
    `${params.leagueName ?? 'Draft'} — Draft complete`,
    `Rounds: ${params.rounds} · Teams: ${params.teamCount} · Total picks: ${params.pickCount}`,
    `By position: ${posLines}`,
    '',
    'Team rosters:',
    params.teamLines,
  ].join('\n')
}

function fallbackPickLogFromSession(session: DraftSessionSnapshot): PickLogEntry[] {
  return (session.picks ?? []).map((p) => ({
    id: p.id,
    overall: p.overall,
    round: p.round,
    slot: p.slot,
    rosterId: p.rosterId,
    displayName: p.displayName ?? null,
    playerName: p.playerName,
    position: p.position,
    team: p.team ?? null,
    amount: (p as { amount?: number | null }).amount ?? undefined,
    pickLabel: p.pickLabel,
  }))
}

function fallbackTeamResultsFromSession(
  session: DraftSessionSnapshot,
  slotOrder: SlotOrderEntry[],
  pickLog: PickLogEntry[]
): TeamResultEntry[] {
  return slotOrder.map((slotEntry) => {
    const teamPicks = pickLog.filter((pick) => pick.rosterId === slotEntry.rosterId)
    const totalSpent = session.draftType === 'auction'
      ? teamPicks.reduce((sum, pick) => sum + (Number(pick.amount) || 0), 0)
      : undefined
    return {
      rosterId: slotEntry.rosterId,
      displayName: slotEntry.displayName ?? `Team ${slotEntry.slot}`,
      slot: slotEntry.slot,
      pickCount: teamPicks.length,
      picks: teamPicks,
      ...(totalSpent != null ? { totalSpent } : {}),
    }
  })
}

function fallbackValueReach(pickLog: PickLogEntry[]): ValueReachEntry[] {
  const firstByPosition: Record<string, { overall: number; displayName: string | null }> = {}
  for (const pick of pickLog) {
    const position = pick.position || 'OTHER'
    if (firstByPosition[position] == null || pick.overall < firstByPosition[position].overall) {
      firstByPosition[position] = {
        overall: pick.overall,
        displayName: pick.displayName ?? null,
      }
    }
  }
  return Object.entries(firstByPosition)
    .sort((a, b) => a[1].overall - b[1].overall)
    .map(([position, payload]) => ({
      position,
      earliestOverall: payload.overall,
      firstPickBy: payload.displayName,
    }))
}

function buildReplayCsv(pickLog: PickLogEntry[]): string {
  const header = 'overall,round,slot,pick_label,manager,player,position,team,amount'
  const rows = pickLog.map((pick) => {
    const cols = [
      pick.overall,
      pick.round,
      pick.slot,
      pick.pickLabel,
      pick.displayName ?? '',
      pick.playerName,
      pick.position,
      pick.team ?? '',
      pick.amount ?? '',
    ]
    return cols
      .map((col) => `"${String(col).replace(/"/g, '""')}"`)
      .join(',')
  })
  return [header, ...rows].join('\n')
}

function buildFallbackRecapSections(params: {
  leagueName: string
  sport: string
  rounds: number
  teamCount: number
  pickCount: number
  byPosition: Record<string, number>
  teamResults: TeamResultEntry[]
  valueReach: ValueReachEntry[]
}): PostDraftRecapSections {
  const topPositions = Object.entries(params.byPosition)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([position, count]) => `${position} (${count})`)
    .join(', ')
  /*
   * No grades here. This is what the Recap tab shows until the graded recap arrives, and for good when that
   * request fails. It used to hand the first six teams in the list an A-, A-, B, B, B-, B- and a score of
   * 90 down to 70 by their place in the list: letters nobody had worked out, shown as the draft's grades.
   */
  const topTeams: TeamGradeExplanationEntry[] = []
  const valueLead = params.valueReach[0]
  const valueTail = params.valueReach[params.valueReach.length - 1]
  return {
    leagueNarrativeRecap: `${params.leagueName} completed a ${params.rounds}-round ${params.sport} draft with ${params.pickCount} total picks. Top positions drafted: ${topPositions || 'balanced distribution'}.`,
    strategyRecap: `Early draft construction centered around ${topPositions || 'balanced positional allocation'}, with managers prioritizing depth and role coverage through all ${params.rounds} rounds.`,
    bestWorstValueExplanation:
      valueLead && valueTail
        ? `Earliest positional pressure started at ${valueLead.position} (overall #${valueLead.earliestOverall}). Late positional patience was strongest at ${valueTail.position} (first selected at #${valueTail.earliestOverall}).`
        : 'Steals and reaches show here once the draft is graded.',
    chimmyDraftDebrief: `Chimmy debrief: the board is finalized for all ${params.teamCount} teams. Next step is to review your roster and waiver contingencies before opening-week lock.`,
    teamGradeExplanations: topTeams,
  }
}

export function PostDraftView({
  leagueId,
  leagueName,
  sport,
  session,
  currentUserRosterId,
  slotOrder,
}: PostDraftViewProps) {
  // The recap's rows are pick-log entries with no photo; the session's own picks carry it, by overall.
  const photoByOverall = useMemo(
    () => new Map((session.picks ?? []).map((p) => [p.overall, p.playerImageUrl ?? null] as const)),
    [session.picks],
  )
  // A drafted college prospect's school crest rides on the session's pick too (see DraftPickSnapshot).
  const crestByOverall = useMemo(
    () => new Map((session.picks ?? []).map((p) => [p.overall, p.teamLogoUrl ?? null] as const)),
    [session.picks],
  )
  const [tab, setTab] = useState<PostDraftTab>('summary')
  const [recap, setRecap] = useState<string | null>(null)
  const [recapLoading, setRecapLoading] = useState(false)
  const [recapError, setRecapError] = useState<string | null>(null)
  const [recapExecutionMode, setRecapExecutionMode] = useState<string | null>(null)
  const [recapSections, setRecapSections] = useState<PostDraftRecapSections | null>(null)
  const [recapSectionsLoading, setRecapSectionsLoading] = useState(false)
  const [recapSectionsError, setRecapSectionsError] = useState<string | null>(null)
  const [copyLabel, setCopyLabel] = useState<'link' | 'summary' | 'csv' | 'shared' | null>(null)
  const [shareError, setShareError] = useState<string | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [summaryPayload, setSummaryPayload] = useState<PostDraftSummary | null>(null)
  const [replayLoading, setReplayLoading] = useState(false)
  const [replayError, setReplayError] = useState<string | null>(null)
  const [replayPickLog, setReplayPickLog] = useState<PickLogEntry[] | null>(null)
  const [replayIndex, setReplayIndex] = useState(0)
  const [replayPlaying, setReplayPlaying] = useState(false)

  const fallbackPickLog = useMemo(() => fallbackPickLogFromSession(session), [session])
  const effectivePickLog = replayPickLog ?? summaryPayload?.pickLog ?? fallbackPickLog
  const effectiveTeamResults = summaryPayload?.teamResults ?? fallbackTeamResultsFromSession(session, slotOrder, effectivePickLog)
  const effectiveValueReach = summaryPayload?.valueReach ?? fallbackValueReach(effectivePickLog)
  const effectiveByPosition = useMemo(() => {
    if (summaryPayload?.byPosition) return summaryPayload.byPosition
    return effectivePickLog.reduce<Record<string, number>>((acc, pick) => {
      const position = pick.position || 'OTHER'
      acc[position] = (acc[position] ?? 0) + 1
      return acc
    }, {})
  }, [summaryPayload?.byPosition, effectivePickLog])
  const effectivePickCount = summaryPayload?.pickCount ?? effectivePickLog.length
  const effectiveTotalPicks = summaryPayload?.totalPicks ?? (session.rounds * session.teamCount)
  const fallbackRecapSections = useMemo(
    () =>
      buildFallbackRecapSections({
        leagueName: summaryPayload?.leagueName ?? leagueName,
        sport: summaryPayload?.sport ?? sport,
        rounds: summaryPayload?.rounds ?? session.rounds,
        teamCount: summaryPayload?.teamCount ?? session.teamCount,
        pickCount: effectivePickCount,
        byPosition: effectiveByPosition,
        teamResults: effectiveTeamResults,
        valueReach: effectiveValueReach,
      }),
    [
      summaryPayload?.leagueName,
      summaryPayload?.sport,
      summaryPayload?.rounds,
      summaryPayload?.teamCount,
      leagueName,
      sport,
      session.rounds,
      session.teamCount,
      effectivePickCount,
      effectiveByPosition,
      effectiveTeamResults,
      effectiveValueReach,
    ]
  )
  const activeReplayIndex = effectivePickLog.length > 0 ? Math.max(0, Math.min(replayIndex, effectivePickLog.length - 1)) : 0
  const activeReplayPick = effectivePickLog.length > 0 ? effectivePickLog[activeReplayIndex] : null
  const teamSummaryLines = useMemo(
    () =>
      effectiveTeamResults
        .map((teamEntry) => `${teamEntry.displayName}: ${(teamEntry.picks ?? []).map((pick) => pick.playerName).join(', ')}`)
        .join('\n'),
    [effectiveTeamResults]
  )

  useEffect(() => {
    if (session.status !== 'completed') return
    let cancelled = false
    const loadSummary = async () => {
      setSummaryLoading(true)
      setSummaryError(null)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/post-draft-summary`, { cache: 'no-store' })
        const data = await res.json().catch(() => ({}))
        if (!cancelled) {
          if (res.ok && data && Array.isArray(data.pickLog)) {
            setSummaryPayload(data as PostDraftSummary)
            // The draft is done and its summary loaded: a good moment for the App Store rating ask
            // (iOS app only, at most every 60 days, never after an error: lib/platform/appReviewPrompt).
            void maybeAskForAppReview('draft_completed')
          } else {
            setSummaryPayload(null)
            if (typeof data?.error === 'string') setSummaryError(data.error)
          }
        }
      } catch {
        if (!cancelled) {
          setSummaryPayload(null)
          setSummaryError('Post-draft summary unavailable. Showing local fallback.')
        }
      } finally {
        if (!cancelled) setSummaryLoading(false)
      }
    }
    const loadReplay = async () => {
      setReplayLoading(true)
      setReplayError(null)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/replay`, { cache: 'no-store' })
        const data = await res.json().catch(() => ({}))
        if (!cancelled) {
          if (res.ok && Array.isArray(data.pickLog)) {
            setReplayPickLog(data.pickLog as PickLogEntry[])
          } else {
            setReplayPickLog(null)
            if (typeof data?.error === 'string') setReplayError(data.error)
          }
        }
      } catch {
        if (!cancelled) {
          setReplayPickLog(null)
          setReplayError('Replay payload unavailable. Showing local fallback.')
        }
      } finally {
        if (!cancelled) setReplayLoading(false)
      }
    }
    void Promise.all([loadSummary(), loadReplay()])
    return () => {
      cancelled = true
    }
  }, [leagueId, session.status])

  useEffect(() => {
    if (!replayPlaying || effectivePickLog.length === 0) return
    const timer = window.setTimeout(() => {
      setReplayIndex((prev) => {
        const next = prev + 1
        if (next >= effectivePickLog.length) {
          setReplayPlaying(false)
          return effectivePickLog.length - 1
        }
        return next
      })
    }, 850)
    return () => window.clearTimeout(timer)
  }, [replayPlaying, effectivePickLog.length])

  useEffect(() => {
    if (activeReplayIndex < effectivePickLog.length) return
    setReplayIndex(Math.max(0, effectivePickLog.length - 1))
  }, [activeReplayIndex, effectivePickLog.length])

  const setCopyStatus = (label: 'link' | 'summary' | 'csv' | 'shared') => {
    setCopyLabel(label)
    window.setTimeout(() => setCopyLabel(null), 2000)
  }

  const fetchRecap = useCallback(async (options?: { includeAiExplanation?: boolean }) => {
    const includeAiExplanation = options?.includeAiExplanation === true
    if (includeAiExplanation) {
      setRecapLoading(true)
      setRecapError(null)
    } else {
      setRecapSectionsLoading(true)
      setRecapSectionsError(null)
    }
    setRecapExecutionMode(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/recap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeAiExplanation }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        if (data?.sections && typeof data.sections === 'object') {
          setRecapSections(data.sections as PostDraftRecapSections)
        } else if (!recapSections) {
          setRecapSections(fallbackRecapSections)
        }
        if (includeAiExplanation && typeof data.recap === 'string') {
          setRecap(data.recap)
        }
        // Capped: the deterministic recap above is the answer, and the note says the AI limit was reached.
        if (includeAiExplanation && typeof data?.aiLimit?.message === 'string') {
          setRecapError(data.aiLimit.message)
        }
        setRecapExecutionMode(typeof data?.execution?.mode === 'string' ? data.execution.mode : null)
      } else if (includeAiExplanation) {
        // The daily cap (429) says when it resets and which plan raises it; prefer that sentence.
        setRecapError(
          (data?.code === 'daily_limit_reached' && typeof data.message === 'string' ? data.message : null) ??
            data.error ??
            'Failed to load recap',
        )
      } else {
        setRecapSectionsError(data.error ?? 'The recap could not be loaded.')
      }
    } catch {
      if (includeAiExplanation) {
        setRecapError('Request failed')
      } else {
        setRecapSectionsError('Request failed')
      }
    } finally {
      if (includeAiExplanation) setRecapLoading(false)
      else setRecapSectionsLoading(false)
    }
  }, [fallbackRecapSections, leagueId, recapSections])

  useEffect(() => {
    if (tab !== 'recap') return
    // A failed request stops here. Without the error in this check, every failure started the next request the
    // moment it landed, for as long as the tab stayed open. "Try again" on the grades card is the retry.
    if (recapSections || recapSectionsLoading || recapSectionsError) return
    void fetchRecap({ includeAiExplanation: false })
  }, [fetchRecap, recapSections, recapSectionsLoading, recapSectionsError, tab])

  const copyLink = useCallback(() => {
    setShareError(null)
    const url = typeof window !== 'undefined' ? window.location.href : ''
    if (!url) return
    if (!navigator.clipboard?.writeText) {
      setShareError('Clipboard not available on this device/browser.')
      return
    }
    void navigator.clipboard.writeText(url).then(
      () => setCopyStatus('link'),
      () => setShareError('Unable to copy link. You can still share manually.')
    )
  }, [])

  const copySummary = useCallback(() => {
    setShareError(null)
    if (!navigator.clipboard?.writeText) {
      setShareError('Clipboard not available on this device/browser.')
      return
    }
    const text = buildSummaryText({
      leagueName: summaryPayload?.leagueName ?? leagueName,
      rounds: summaryPayload?.rounds ?? session.rounds,
      teamCount: summaryPayload?.teamCount ?? session.teamCount,
      pickCount: effectivePickCount,
      byPosition: effectiveByPosition,
      teamLines: teamSummaryLines,
    })
    void navigator.clipboard.writeText(text).then(
      () => setCopyStatus('summary'),
      () => setShareError('Unable to copy summary. Try export CSV instead.')
    )
  }, [summaryPayload, leagueName, session.rounds, session.teamCount, effectivePickCount, effectiveByPosition, teamSummaryLines])

  const exportReplayCsv = useCallback(() => {
    setShareError(null)
    if (typeof window === 'undefined') return
    try {
      const csv = buildReplayCsv(effectivePickLog)
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${leagueName || 'allfantasy'}-draft-replay.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      setCopyStatus('csv')
    } catch {
      setShareError('CSV export unavailable. You can still copy summary text.')
    }
  }, [effectivePickLog, leagueName])

  const nativeShare = useCallback(async () => {
    setShareError(null)
    const url = typeof window !== 'undefined' ? window.location.href : ''
    if (!url) return
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      setShareError('Native share is not supported here. Use copy link instead.')
      return
    }
    try {
      await navigator.share({
        title: `${leagueName} Draft Summary`,
        text: `${leagueName} draft recap`,
        url,
      })
      setCopyStatus('shared')
    } catch {
      // User canceled or share failed; degrade silently with no hard error.
    }
  }, [leagueName])

  const myPicks = currentUserRosterId ? effectivePickLog.filter((p) => p.rosterId === currentUserRosterId) : []
  const c2cCollegeRounds = summaryPayload?.c2cCollegeRounds ?? session.c2c?.collegeRounds ?? []
  const activeRecapSections = recapSections ?? fallbackRecapSections

  const tabs: { id: PostDraftTab; label: string; icon: typeof LayoutGrid }[] = [
    { id: 'summary', label: 'Summary', icon: FileText },
    { id: 'teams', label: 'Teams', icon: Users },
    { id: 'roster', label: 'My Roster', icon: ListOrdered },
    { id: 'replay', label: 'Replay', icon: LayoutGrid },
    { id: 'recap', label: 'Chimmy Recap', icon: Sparkles },
    { id: 'share', label: 'Share', icon: Share2 },
  ]

  return (
    <div className="af-core d31-post flex h-full flex-col" data-testid="post-draft-view">
      <header className="shrink-0 border-b d31-border d31-box px-4 py-3">
        <h1 className="text-base font-semibold md:text-lg">{leagueName}</h1>
        <p className="text-xs d31-muted">{sport} · Draft complete</p>
        <p className="mt-2 rounded-lg border d31-border d31-tint px-3 py-2 text-[11px] leading-snug d31-good">
          Your recap and grades use the saved draft board.
        </p>
      </header>

      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b d31-border d31-box px-2 py-2 scrollbar-thin">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            data-testid={`post-draft-tab-${id}`}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm whitespace-nowrap touch-manipulation min-h-[44px] ${
              tab === id ? 'd31-tint d31-accent' : 'd31-muted d31-hover'
            }`}
            aria-pressed={tab === id}
            aria-label={label}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {label}
          </button>
        ))}
      </nav>

      <main className="flex-1 overflow-auto p-4 text-sm min-h-0">
        {tab === 'summary' && (
          <section className="space-y-4" data-testid="post-draft-summary-panel">
            <DraftReportCardPanel leagueId={leagueId} rosterId={session.status === 'completed' ? currentUserRosterId : null} />
            <ClubhousePromoCard variant="draft-done" className="rounded-xl border d31-border d31-surface p-4 d31-text" />
            <div className="rounded-xl border d31-border d31-surface p-4" data-testid="post-draft-summary-card-overview">
              <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-2">Draft summary</h2>
              <p className="d31-text">Total picks: <strong>{effectivePickCount}</strong> of {effectiveTotalPicks}</p>
              <p className="d31-text mt-1">Rounds: <strong>{summaryPayload?.rounds ?? session.rounds}</strong> · Teams: <strong>{summaryPayload?.teamCount ?? session.teamCount}</strong></p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="post-draft-summary-open-teams"
                  onClick={() => setTab('teams')}
                  className="rounded border d31-border d31-box px-2.5 py-1.5 text-xs d31-text d31-hover"
                >
                  Team results
                </button>
                <button
                  type="button"
                  data-testid="post-draft-summary-open-replay"
                  onClick={() => setTab('replay')}
                  className="rounded border d31-border d31-tint px-2.5 py-1.5 text-xs d31-accent d31-hover"
                >
                  Open replay
                </button>
                <button
                  type="button"
                  data-testid="post-draft-summary-open-ai-recap"
                  onClick={() => setTab('recap')}
                  className="rounded border border-violet-300/30 bg-violet-500/10 px-2.5 py-1.5 text-xs d31-chimmy hover:bg-violet-500/20"
                >
                  Chimmy recap
                </button>
              </div>
            </div>
            <div className="rounded-xl border d31-border d31-surface p-4" data-testid="post-draft-summary-card-position">
              <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-2">By position</h2>
              <ul className="space-y-1">
                {Object.entries(effectiveByPosition)
                  .sort((a, b) => b[1] - a[1])
                  .map(([pos, count]) => (
                    <li key={pos} className="flex justify-between d31-text">
                      <span>{pos}</span>
                      <span className="tabular-nums">{count}</span>
                    </li>
                  ))}
              </ul>
            </div>
            <div className="rounded-xl border d31-border d31-surface p-4" data-testid="post-draft-summary-card-value-reach">
              <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-2">Position trends</h2>
              <p className="d31-muted text-xs">
                First pick at each position
              </p>
              <ul className="mt-2 space-y-1 text-sm d31-text">
                {effectiveValueReach.map((entry) => (
                    <li key={entry.position}>
                      {entry.position}: overall #{entry.earliestOverall}
                      {entry.firstPickBy ? ` (${entry.firstPickBy})` : ''}
                    </li>
                  ))}
              </ul>
              <p className="mt-2 text-[11px] d31-muted">See steals and reaches in Draft Grades.</p>
              <Link
                href={`/league/${leagueId}/draft-results`}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg d31-tint px-3 py-2 text-xs font-medium d31-accent d31-hover"
              >
                View draft grades & rankings
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
            {session.draftType === 'auction' && (summaryPayload?.budgetSummary || session.auction) && (
              <div className="rounded-xl border d31-border d31-surface p-4" data-testid="post-draft-summary-card-budget">
                <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-2">Budget summary</h2>
                <p className="d31-muted text-xs mb-2">Per-team budget and spent (auction).</p>
                <ul className="space-y-2">
                  {(summaryPayload?.budgetSummary ?? []).map((entry) => {
                    return (
                      <li key={entry.rosterId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="font-medium d31-text">{entry.displayName ?? `Team ${entry.slot}`}</span>
                        <span className="d31-muted tabular-nums">
                          ${entry.spent} / ${entry.budget} · ${entry.remaining} left
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {(summaryPayload?.keeperOutcome?.length || session.keeper?.selections?.length) && (
              <div className="rounded-xl border d31-border d31-surface p-4" data-testid="post-draft-summary-card-keeper">
                <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-2">Keeper outcome</h2>
                <p className="d31-muted text-xs mb-2">Keepers locked and their round cost.</p>
                <ul className="space-y-1.5">
                  {(summaryPayload?.keeperOutcome ?? session.keeper?.selections ?? []).map((k, i) => {
                    return (
                      <li key={i} className="flex flex-wrap items-center gap-2 text-sm d31-text">
                        <span className="font-medium">{k.playerName}</span>
                        <span className="d31-muted">{k.position}{k.team ? ` · ${k.team}` : ''}</span>
                        <span className="d31-muted">Round {k.roundCost}</span>
                        {'displayName' in k ? (
                          <span className="d31-muted text-xs">({(k as { displayName?: string }).displayName ?? '—'})</span>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {summaryLoading && (
              <p className="text-xs d31-muted">
                Syncing roster assignments and draft grades from the finalized board…
              </p>
            )}
            {summaryError && (
              <p className="text-xs d31-bad">{summaryError}</p>
            )}
            {(session.devy?.enabled || session.c2c?.enabled || summaryPayload?.devyRounds?.length || summaryPayload?.c2cCollegeRounds?.length) && (
              <div className="rounded-xl border d31-border d31-surface p-4" data-testid="post-draft-summary-card-devy">
                <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-2">Devy / C2C</h2>
                <ul className="space-y-1 text-sm d31-text">
                  {(summaryPayload?.devyRounds ?? session.devy?.devyRounds ?? []).length ? (
                    <li>Devy rounds: {(summaryPayload?.devyRounds ?? session.devy?.devyRounds ?? []).join(', ')}</li>
                  ) : null}
                  {(summaryPayload?.c2cCollegeRounds ?? session.c2c?.collegeRounds ?? []).length ? (
                    <li>C2C college rounds: {(summaryPayload?.c2cCollegeRounds ?? session.c2c?.collegeRounds ?? []).join(', ')}</li>
                  ) : null}
                </ul>
              </div>
            )}
          </section>
        )}

        {tab === 'teams' && (
          <section className="space-y-3" data-testid="post-draft-teams-panel">
            <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted">Team-by-team results</h2>
            {effectiveTeamResults.map((entry) => {
              return (
                <TeamResultsCard
                  key={entry.rosterId}
                  displayName={entry.displayName}
                  picks={entry.picks}
                  slot={entry.slot}
                  sport={sport}
                  photoByOverall={photoByOverall}
                  crestByOverall={crestByOverall}
                />
              )
            })}
          </section>
        )}

        {tab === 'roster' && (
          <section data-testid="post-draft-roster-panel">
            <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-3">My drafted roster</h2>
            {myPicks.length === 0 ? (
              <p className="d31-muted">No picks for your team in this draft.</p>
            ) : (
              <ul className="space-y-2">
                {myPicks.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border d31-border d31-surface px-3 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2 font-medium d31-text">
                      <DraftPlayerFace name={p.playerName} headshotUrl={photoByOverall.get(p.overall)} teamLogoUrl={crestByOverall.get(p.overall)} team={p.team} position={p.position} sport={sport} size={28} testIdBase="post-draft-my-face" />
                      {p.playerName}
                      {c2cCollegeRounds.length > 0 && c2cCollegeRounds.includes(p.round) ? (
                        <span className="ml-1 rounded bg-violet-500/20 px-1 py-0.5 text-[11px] font-medium text-violet-100">College</span>
                      ) : c2cCollegeRounds.length > 0 ? (
                        <span className="ml-1 rounded d31-tint px-1 py-0.5 text-[11px] font-medium d31-accent">Pro</span>
                      ) : null}
                    </span>
                    <span className="text-xs d31-muted">{p.position}{p.team ? ` · ${p.team}` : ''}</span>
                    <span className="text-[11px] d31-muted">#{p.overall}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {tab === 'replay' && (
          <section data-testid="post-draft-replay-panel">
            <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted mb-3">Pick log (replay)</h2>
            <div className="mb-3 rounded-xl border d31-border d31-surface p-3">
              <p className="text-[11px] d31-muted mb-2">Replay controls</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="post-draft-replay-restart"
                  onClick={() => {
                    setReplayPlaying(false)
                    setReplayIndex(0)
                  }}
                  className="rounded border d31-border d31-box px-2.5 py-1.5 text-xs d31-text d31-hover"
                >
                  <SkipBack className="h-3.5 w-3.5 inline mr-1" />
                  Restart
                </button>
                <button
                  type="button"
                  data-testid="post-draft-replay-prev"
                  onClick={() => {
                    setReplayPlaying(false)
                    setReplayIndex((prev) => Math.max(0, prev - 1))
                  }}
                  className="rounded border d31-border d31-box px-2.5 py-1.5 text-xs d31-text d31-hover"
                >
                  Prev
                </button>
                <button
                  type="button"
                  data-testid="post-draft-replay-play-toggle"
                  onClick={() => setReplayPlaying((prev) => !prev)}
                  className="rounded border d31-border d31-tint px-2.5 py-1.5 text-xs d31-accent d31-hover"
                >
                  {replayPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5 inline mr-1" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 inline mr-1" />
                      Play
                    </>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="post-draft-replay-next"
                  onClick={() => {
                    setReplayPlaying(false)
                    setReplayIndex((prev) => Math.min(effectivePickLog.length - 1, prev + 1))
                  }}
                  className="rounded border d31-border d31-box px-2.5 py-1.5 text-xs d31-text d31-hover"
                  disabled={effectivePickLog.length === 0}
                >
                  Next
                  <SkipForward className="h-3.5 w-3.5 inline ml-1" />
                </button>
                <span className="text-[11px] d31-muted" data-testid="post-draft-replay-progress">
                  {effectivePickLog.length === 0 ? 'No picks' : `${activeReplayIndex + 1} / ${effectivePickLog.length}`}
                </span>
              </div>
              {activeReplayPick && (
                <div className="mt-3 rounded-lg border d31-border d31-tint px-3 py-2" data-testid="post-draft-replay-active-pick">
                  <p className="d31-accent font-medium">
                    {activeReplayPick.pickLabel} · {activeReplayPick.playerName}
                  </p>
                  <p className="text-xs d31-muted">
                    {activeReplayPick.position}
                    {activeReplayPick.team ? ` · ${activeReplayPick.team}` : ''}
                    {activeReplayPick.displayName ? ` · ${activeReplayPick.displayName}` : ''}
                  </p>
                </div>
              )}
            </div>
            {replayLoading && <p className="text-xs d31-muted mb-2">Loading replay payload…</p>}
            {replayError && <p className="text-xs d31-bad mb-2">{replayError}</p>}
            <ol className="space-y-1.5">
              {effectivePickLog.map((p, idx) => (
                <li
                  key={p.id}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left ${
                    idx === activeReplayIndex
                      ? 'd31-border d31-tint'
                      : idx < activeReplayIndex
                        ? 'd31-border d31-surface'
                        : 'd31-border d31-box'
                  }`}
                  data-testid={`post-draft-replay-item-${idx}`}
                >
                  <span className="tabular-nums d31-muted w-8">#{p.overall}</span>
                  <DraftPlayerFace name={p.playerName} headshotUrl={photoByOverall.get(p.overall)} teamLogoUrl={crestByOverall.get(p.overall)} team={p.team} position={p.position} sport={sport} size={24} testIdBase="post-draft-replay-face" />
                  <span className="flex-1 font-medium d31-text truncate">{p.playerName}</span>
                  <span className="text-xs d31-muted shrink-0">{p.position}</span>
                  <span className="text-xs d31-muted max-w-[80px] truncate">{p.displayName ?? ''}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {tab === 'recap' && (
          <section className="space-y-3" data-testid="post-draft-ai-recap-panel">
            <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted">Chimmy recap</h2>
            {recapSectionsLoading && (
              <p className="d31-muted text-xs">Building your recap…</p>
            )}
            {recapSectionsError && (
              <p className="d31-bad text-xs">{recapSectionsError}</p>
            )}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-xl border d31-border d31-surface p-3" data-testid="post-draft-recap-card-narrative">
                <p className="d31-label">League recap</p>
                <p className="mt-1.5 text-sm d31-text">{activeRecapSections.leagueNarrativeRecap}</p>
              </div>
              <div className="rounded-xl border d31-border d31-surface p-3" data-testid="post-draft-recap-card-strategy">
                <p className="d31-label">Strategy recap</p>
                <p className="mt-1.5 text-sm d31-text">{activeRecapSections.strategyRecap}</p>
              </div>
              <div className="rounded-xl border d31-border d31-surface p-3" data-testid="post-draft-recap-card-value">
                <p className="d31-label">Steals and reaches</p>
                <p className="mt-1.5 text-sm d31-text">{activeRecapSections.bestWorstValueExplanation}</p>
              </div>
              <div className="rounded-xl border d31-border d31-surface p-3" data-testid="post-draft-recap-card-chimmy">
                <p className="d31-label">Chimmy debrief</p>
                <p className="mt-1.5 text-sm d31-accent">{activeRecapSections.chimmyDraftDebrief}</p>
              </div>
            </div>
            <BestBallRecapCard recap={activeRecapSections.bestBallRecap} currentUserRosterId={currentUserRosterId} />
            <div data-testid="post-draft-recap-card-team-grades" className="rounded-2xl border d31-border d31-surface p-4">
              <div className="mb-3 flex items-baseline justify-between">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] d31-muted">Team Grades</p>
                {activeRecapSections.teamGradeExplanations.length > 0 ? (
                  <p className="text-[11px] uppercase tracking-wider d31-muted">
                    {activeRecapSections.teamGradeExplanations.length} {activeRecapSections.teamGradeExplanations.length === 1 ? 'team' : 'teams'}
                  </p>
                ) : null}
              </div>
              {activeRecapSections.teamGradeExplanations.length > 0 ? (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {activeRecapSections.teamGradeExplanations.map((entry) => {
                    return (
                      <div
                        key={entry.rosterId}
                        data-testid={`post-draft-team-grade-card-${entry.rosterId}`}
                        className="flex items-start gap-3 rounded-xl border p-3 d31-box d31-border"
                      >
                        <div
                          data-testid="post-draft-team-grade-letter"
                          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl d31-grade"
                          data-grade={entry.grade.charAt(0)}
                        >
                          {entry.grade}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] d31-muted">
                              #{entry.rank}
                            </span>
                            <span className="min-w-0 text-sm font-bold d31-text">{entry.displayName}</span>
                            <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums d31-muted">
                              {Math.round(entry.score)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-snug d31-muted">{entry.explanation}</p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div
                  data-testid="post-draft-team-grades-empty"
                  className="rounded-xl border d31-border d31-surface px-3 py-4 text-center text-xs d31-muted"
                >
                  {recapSectionsLoading ? (
                    <p>Working out each team&apos;s grade…</p>
                  ) : recapSectionsError ? (
                    <>
                      <p>Team grades could not be loaded.</p>
                      <button
                        type="button"
                        data-testid="post-draft-team-grades-retry"
                        onClick={() => void fetchRecap({ includeAiExplanation: false })}
                        className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-xl border d31-border px-4 text-sm font-semibold d31-text"
                      >
                        Try again
                      </button>
                    </>
                  ) : (
                    <p>No team grades for this draft yet.</p>
                  )}
                </div>
              )}
            </div>
            {!recap && !recapLoading && !recapError && (
              <button
                type="button"
                onClick={() => void fetchRecap({ includeAiExplanation: true })}
                data-testid="post-draft-ai-recap-generate"
                className="inline-flex items-center gap-2 rounded-lg d31-go px-4 py-2 text-sm min-h-[44px]"
              >
                <Sparkles className="h-4 w-4" />
                Generate Chimmy narrative recap
              </button>
            )}
            {recapLoading && <p className="d31-muted">Generating recap…</p>}
            {recapError && (
              <p className="d31-bad text-sm">{recapError}</p>
            )}
            {recap && (
              <div className="rounded-xl border d31-border d31-surface p-4 whitespace-pre-wrap d31-text" data-testid="post-draft-ai-recap-text">
                {recap}
              </div>
            )}
            {recapExecutionMode && (
              <p className="text-[11px] d31-muted" data-testid="post-draft-ai-recap-execution">
                {recapExecutionMode === 'ai_explained'
                  ? 'Execution: deterministic recap + Chimmy narrative layer'
                  : 'Execution: deterministic recap only'}
              </p>
            )}
            {recap && (
              <button
                type="button"
                onClick={() => void fetchRecap({ includeAiExplanation: true })}
                data-testid="post-draft-ai-recap-refresh"
                className="rounded border d31-border d31-box px-3 py-1.5 text-xs d31-text d31-hover"
              >
                Refresh recap
              </button>
            )}
          </section>
        )}

        {tab === 'share' && (
          <section className="space-y-4" data-testid="post-draft-share-panel">
            <h2 className="text-xs font-semibold uppercase tracking-wider d31-muted">Export & share</h2>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                data-testid="post-draft-share-native"
                onClick={() => void nativeShare()}
                className="flex items-center justify-center gap-2 rounded-lg border border-violet-300/25 bg-violet-500/10 px-4 py-3 text-sm text-violet-100 hover:bg-violet-500/20 min-h-[44px]"
              >
                {copyLabel === 'shared' ? <Check className="h-4 w-4 d31-good" /> : <Share2 className="h-4 w-4" />}
                {copyLabel === 'shared' ? 'Shared' : 'Native share'}
              </button>
              <button
                type="button"
                onClick={copyLink}
                data-testid="post-draft-share-copy-link"
                className="flex items-center justify-center gap-2 rounded-lg border d31-border d31-surface px-4 py-3 text-sm d31-text d31-hover min-h-[44px]"
              >
                {copyLabel === 'link' ? <Check className="h-4 w-4 d31-good" /> : <Copy className="h-4 w-4" />}
                {copyLabel === 'link' ? 'Link copied' : 'Copy draft room link'}
              </button>
              <button
                type="button"
                onClick={copySummary}
                data-testid="post-draft-share-copy-summary"
                className="flex items-center justify-center gap-2 rounded-lg border d31-border d31-surface px-4 py-3 text-sm d31-text d31-hover min-h-[44px]"
              >
                {copyLabel === 'summary' ? <Check className="h-4 w-4 d31-good" /> : <Copy className="h-4 w-4" />}
                {copyLabel === 'summary' ? 'Summary copied' : 'Copy summary (text)'}
              </button>
              <button
                type="button"
                onClick={exportReplayCsv}
                data-testid="post-draft-export-csv"
                className="flex items-center justify-center gap-2 rounded-lg border d31-border d31-tint px-4 py-3 text-sm d31-accent d31-hover min-h-[44px]"
              >
                {copyLabel === 'csv' ? <Check className="h-4 w-4 d31-good" /> : <Download className="h-4 w-4" />}
                {copyLabel === 'csv' ? 'CSV exported' : 'Export replay CSV'}
              </button>
            </div>
            {shareError && (
              <p className="text-[11px] d31-bad" data-testid="post-draft-share-error">
                {shareError}
              </p>
            )}
            <p className="text-[11px] d31-muted">
              Share the link so others can view the draft. Summary copies a text version of rosters.
            </p>
          </section>
        )}
      </main>

      <div className="shrink-0 border-t d31-border px-4 py-3 flex flex-wrap items-center gap-4">
        <Link
          href={`/league/${leagueId}/draft-results`}
          className="inline-flex items-center gap-2 d31-accent hover:underline text-sm"
        >
          Draft grades & rankings
        </Link>
        <Link
          href={`/league/${leagueId}?view=draft`}
          className="inline-flex items-center gap-2 d31-muted hover:underline text-sm"
        >
          Back to league
        </Link>
      </div>
    </div>
  )
}

function TeamResultsCard({
  displayName,
  slot,
  picks,
  sport,
  photoByOverall,
  crestByOverall,
}: {
  displayName: string
  slot: number
  picks: PickLogEntry[]
  sport?: string
  photoByOverall?: ReadonlyMap<number, string | null>
  crestByOverall?: ReadonlyMap<number, string | null>
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-xl border d31-border d31-surface overflow-hidden" data-testid={`post-draft-team-card-${slot}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid={`post-draft-team-toggle-${slot}`}
        className="flex w-full items-center justify-between px-4 py-3 text-left min-h-[44px] touch-manipulation"
        aria-expanded={open}
      >
        <span className="font-medium d31-text">{displayName}</span>
        <span className="text-xs d31-muted">{picks.length} picks</span>
        {open ? <ChevronDown className="h-4 w-4 d31-muted" /> : <ChevronRight className="h-4 w-4 d31-muted" />}
      </button>
      {open && (
        <ul className="border-t d31-border px-4 py-2 space-y-1">
          {picks.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm">
              <span className="tabular-nums d31-muted w-6">#{p.overall}</span>
              <DraftPlayerFace name={p.playerName} headshotUrl={photoByOverall?.get(p.overall)} teamLogoUrl={crestByOverall?.get(p.overall)} team={p.team} position={p.position} sport={sport} size={24} testIdBase="post-draft-team-face" />
              <span className="d31-text">{p.playerName}</span>
              <span className="text-xs d31-muted">{p.position}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default PostDraftView
