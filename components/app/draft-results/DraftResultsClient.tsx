'use client'

import { useState, useEffect, useCallback } from 'react'
import { ON_ADP_BAND } from '@/lib/post-draft-manager-ranking/reportCard'
import { DraftTitlePanel } from './DraftTitlePanel'
import Link from 'next/link'
import { GuillotinePostDraftIntro } from '@/components/guillotine/GuillotinePostDraftIntro'
import {
  Trophy,
  Award,
  TrendingDown,
  LayoutGrid,
  ChevronRight,
  ChevronDown,
  Loader2,
  ArrowLeft,
  Wand2,
} from 'lucide-react'
import type { DraftResultsPayload, ManagerRankingEntry, PickScoreEntry } from '@/lib/post-draft-manager-ranking'

interface DraftResultsClientProps {
  leagueId: string
  leagueName: string
  sport: string
  isGuillotine?: boolean
}

export function DraftResultsClient({
  leagueId,
  leagueName,
  sport,
  isGuillotine,
}: DraftResultsClientProps) {
  const [data, setData] = useState<DraftResultsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [aiExplainEnabled, setAiExplainEnabled] = useState(false)

  const fetchResults = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const query = aiExplainEnabled ? '?aiExplain=1' : ''
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft-results${query}`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.error ?? `Error ${res.status}`)
        setData(null)
        return
      }
      const payload = (await res.json()) as DraftResultsPayload
      setData(payload)
    } catch {
      setError('Failed to load draft results')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [aiExplainEnabled, leagueId])

  useEffect(() => {
    fetchResults()
  }, [fetchResults])

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
        <Loader2 className="h-10 w-10 animate-spin d3-accent" aria-hidden />
        <p className="text-sm d3-muted">Computing draft grades & rankings…</p>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
        <p className="text-center d3-text">{error ?? 'No draft results'}</p>
        <Link
          href={`/league/${leagueId}/draft`}
          className="inline-flex items-center gap-2 rounded-lg border d3-border px-4 py-2 text-sm d3-text hover:opacity-90"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to draft
        </Link>
      </div>
    )
  }

  const { managerRankings, pickLog, worstReachOfDraft, stealOfDraft } = data
  // AI explanations are Draft Rankings (AF Commissioner); the rankings above them stay free.
  const aiLock = data.aiExplainLocked ?? null
  const aiLockHref =
    aiLock?.upgradePath && aiLock.upgradePath.startsWith('/') && !aiLock.upgradePath.startsWith('//')
      ? aiLock.upgradePath
      : '/commissioner-upgrade'

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 pb-24">
      <header className="d3-hero">
        <Link
          href={`/league/${leagueId}`}
          className="mb-3 inline-flex items-center gap-1 text-sm d3-muted hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          League
        </Link>
        <div><span className="d3-ink">{sport} · {data.season}</span></div>
        <h1 className="text-2xl font-bold d3-text sm:text-3xl">Draft results</h1>
        <p className="mt-1 text-sm d3-muted">
          {leagueName} · Manager rankings & grades
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAiExplainEnabled((value) => !value)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border d3-border px-3 py-2 text-xs font-semibold d3-text hover:opacity-90"
            data-testid="draft-results-ai-explanations-toggle"
          >
            <Wand2 className="h-3.5 w-3.5" />
            {aiExplainEnabled && !aiLock ? 'Chimmy explanations on' : 'Chimmy explanations off'}
          </button>
          {aiLock ? (
            <span
              className="inline-flex flex-wrap items-center gap-2 text-xs d3-text"
              data-testid="draft-results-ai-locked"
            >
              <span>🔒 {aiLock.message}</span>
              <Link
                href={aiLockHref}
                className="inline-flex min-h-[40px] items-center rounded-lg border border-amber-400/40 bg-amber-400/15 px-3 font-semibold text-amber-50 hover:bg-amber-400/25"
              >
                See AF Commissioner
              </Link>
            </span>
          ) : (
            <span className="text-xs d3-muted">
              Chimmy explains the grades. Turning it on leaves the rankings unchanged.
            </span>
          )}
        </div>
      </header>

      <DraftTitlePanel outlook={data.titleOutlook} managers={managerRankings} />
      {/* Steal / Worst reach */}
      <section className="mb-8 grid gap-4 sm:grid-cols-2">
        {stealOfDraft && (
          <HighlightCard
            title="Steal of the draft"
            subtitle="Fell past ADP"
            pick={stealOfDraft}
            icon={<Award className="h-5 w-5 d3-positive" />}
            valueLabel={`+${stealOfDraft.valueScore} spots`}
          />
        )}
        {worstReachOfDraft && (
          <HighlightCard
            title="Worst reach"
            subtitle="Taken before ADP"
            pick={worstReachOfDraft}
            icon={<TrendingDown className="h-5 w-5 d3-negative" />}
            valueLabel={`${worstReachOfDraft.valueScore} spots`}
          />
        )}
      </section>

      {/* Manager rankings */}
      <section className="mb-8">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold d3-text">
          <Trophy className="h-5 w-5 d3-accent" />
          Manager rankings
        </h2>
        <ul className="space-y-3">
          {managerRankings.map((m) => (
            <ManagerRankCard key={m.rosterId} entry={m} />
          ))}
        </ul>
      </section>

      {/* Guillotine post-draft intro (after rankings, before recap) */}
      {isGuillotine && (
        <GuillotinePostDraftIntro leagueId={leagueId} sport={sport} onContinue={() => {}} />
      )}

      {/* Draft board recap */}
      <section>
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold d3-text">
          <LayoutGrid className="h-5 w-5 d3-muted" />
          Draft board recap
        </h2>
        <p className="mb-3 text-sm d3-muted">
          {data.draftType === 'auction'
            ? 'Auction grades reflect roster build. Nomination order does not measure value.'
            : <>Value is the pick number minus average draft position (ADP). A player with ADP 10 taken at pick 20 earns +10. Steals and reaches start at {ON_ADP_BAND} spots. A dash means no ADP matched.</>}
        </p>
        <div className="rounded-xl border d3-border d3-card overflow-hidden">
          <div className="max-h-[400px] overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-black/60 text-xs uppercase tracking-wider d3-muted">
                <tr>
                  <th className="p-3 font-medium">Pick</th>
                  <th className="p-3 font-medium">Player</th>
                  <th className="p-3 font-medium">Pos</th>
                  <th className="p-3 font-medium">Team</th>
                  <th className="p-3 font-medium text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {pickLog.map((p) => (
                  <tr
                    key={p.id}
                    className="border-t d3-border hover:opacity-90"
                  >
                    <td className="p-3 tabular-nums d3-text">#{p.overall}</td>
                    <td className="p-3 font-medium d3-text">
                      {p.playerName}
                      {p.autoPickReason && <details className="mt-1 text-xs d3-muted">
                        <summary className="cursor-pointer d3-accent">Why auto-pick?</summary>
                        <p className="mt-1">{p.autoPickReason}</p>
                      </details>}
                    </td>
                    <td className="p-3 d3-muted">{p.position}</td>
                    <td className="p-3 d3-muted">{p.team ?? '—'}</td>
                    <td className="p-3 text-right tabular-nums">
                      <span
                        className={
                          (p.valueScore ?? 0) >= ON_ADP_BAND
                            ? 'd3-positive'
                            : (p.valueScore ?? 0) <= -ON_ADP_BAND
                              ? 'd3-negative'
                              : 'd3-muted'
                        }
                      >
                        {p.adpSource === 'none' || p.valueScore == null ? '—' : (p.valueScore > 0 ? '+' : '') + p.valueScore}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <footer className="mt-8 flex flex-wrap gap-4 border-t d3-border pt-6">
        <Link
          href={`/league/${leagueId}/draft`}
          className="inline-flex items-center gap-2 text-sm d3-accent hover:underline"
        >
          Draft room
        </Link>
        <Link
          href={`/league/${leagueId}`}
          className="inline-flex items-center gap-2 text-sm d3-muted hover:underline"
        >
          Back to league
        </Link>
      </footer>
    </div>
  )
}

function HighlightCard({
  title,
  subtitle,
  pick,
  icon,
  valueLabel,
}: {
  title: string
  subtitle: string
  pick: PickScoreEntry
  icon: React.ReactNode
  valueLabel: string
}) {
  return (
    <div className="rounded-xl border d3-border d3-card p-4">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider d3-muted">
        {icon}
        {title}
      </div>
      <p className="mt-0.5 text-[11px] d3-muted">{subtitle}</p>
      <p className="mt-2 font-semibold d3-text">{pick.playerName}</p>
      <p className="text-xs d3-muted">
        {pick.position}
        {pick.team ? ` · ${pick.team}` : ''} · Pick #{pick.overall} · ADP {pick.adp}
      </p>
      <p className="mt-1 text-xs font-medium d3-accent">{valueLabel}</p>
    </div>
  )
}

function ManagerRankCard({ entry }: { entry: ManagerRankingEntry }) {
  const [open, setOpen] = useState(false)
  const gradeColor =
    entry.grade.startsWith('A')
      ? 'd3-positive'
      : entry.grade.startsWith('B')
        ? 'd3-accent'
        : entry.grade.startsWith('C')
          ? 'd3-text'
          : 'd3-negative'

  return (
    <li className="rounded-xl border d3-border d3-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left min-h-[44px] touch-manipulation"
        aria-expanded={open}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full d3-badge text-sm font-bold d3-text">
            {entry.rank}
          </span>
          <div className="min-w-0">
            <p className="break-words font-medium d3-text">{entry.displayName}</p>
            <p className="text-xs d3-muted">
              Score {entry.score.toFixed(1)} · Value vs league {entry.totalValueScore > 0 ? '+' : ''}
              {entry.totalValueScore}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className={`d3-letter ${gradeColor}`}>{entry.grade}</span>
          {open ? (
            <ChevronDown className="h-5 w-5 d3-muted" />
          ) : (
            <ChevronRight className="h-5 w-5 d3-muted" />
          )}
        </div>
      </button>
      {open && (
        <div className="border-t d3-border px-4 py-3 space-y-2">
          {entry.titleEstimate && <p className="text-sm d3-muted">
            Title estimate {entry.titleEstimate.odds.toFixed(1)}% · Baseline {entry.titleEstimate.baseline.toFixed(1)}% · Draft-day ADP for {entry.titleEstimate.matched} of {entry.titleEstimate.picks} picks
          </p>}
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <span className="d3-muted">Position</span>
            <span className="d3-text">{entry.positionalScore.toFixed(1)}</span>
            <span className="d3-muted">Depth</span>
            <span className="d3-text">{entry.positionalDepthScore.toFixed(1)}</span>
            <span className="d3-muted">Bench</span>
            <span className="d3-text">{entry.benchScore.toFixed(1)}</span>
            <span className="d3-muted">Balance</span>
            <span className="d3-text">{entry.balanceScore.toFixed(1)}</span>
            <span className="d3-muted">Upside</span>
            <span className="d3-text">{entry.upsideScore.toFixed(1)}</span>
            <span className="d3-muted">Reach ctrl</span>
            <span className="d3-text">{entry.reachPenaltyScore.toFixed(1)}</span>
            <span className="d3-muted">Bye overlap</span>
            <span className="d3-text">{entry.byeWeekScore.toFixed(1)}</span>
          </div>
          {entry.explanation && (
            <p className="text-xs d3-muted">
              {entry.explanation}
              {entry.explanationSource === 'ai' ? (
                <span className="ml-1 text-[11px] uppercase tracking-wide d3-accent">Chimmy</span>
              ) : null}
            </p>
          )}
          {entry.bestPick && (
            <p className="text-xs d3-muted">
              Best pick: <span className="d3-positive">{entry.bestPick.playerName}</span> (#{entry.bestPick.overall}, +{entry.bestPick.valueScore} spots)
            </p>
          )}
          {entry.worstReach && entry.worstReach.id !== entry.bestPick?.id && (
            <p className="text-xs d3-muted">
              Worst reach: <span className="d3-negative">{entry.worstReach.playerName}</span> (#{entry.worstReach.overall}, {entry.worstReach.valueScore} spots)
            </p>
          )}
        </div>
      )}
    </li>
  )
}
