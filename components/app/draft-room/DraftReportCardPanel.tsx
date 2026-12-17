'use client'

import '@/components/core-app/af-core.css'
import '../draft-results/draft-outlook.css'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Award, Download, Share2, TrendingDown, TrendingUp } from 'lucide-react'
import type { DraftResultsPayload } from '@/lib/post-draft-manager-ranking/types'
import {
  adpBasisLabel,
  cardValueLine,
  ON_ADP_BAND,
  buildDraftReportCard,
  type DraftReportCard,
  type ReportCardPick,
} from '@/lib/post-draft-manager-ranking/reportCard'

type Props = {
  leagueId: string
  rosterId: string | null
  /** Pre-fetched results (tests / storybook); skips the fetch when given. */
  initialResults?: DraftResultsPayload | null
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

function PickTile({ label, pick, kind }: { label: string; pick: ReportCardPick | null; kind: 'steal' | 'reach' }) {
  const Icon = kind === 'steal' ? TrendingUp : TrendingDown
  const tone = kind === 'steal' ? 'd31-good' : 'd31-bad'
  return (
    <div className="min-w-0 flex-1 rounded-xl border d31-border d31-box p-3" data-testid={`draft-report-card-${kind}`}>
      <div className="flex items-center gap-1.5 d31-label">
        <Icon className={`h-3.5 w-3.5 ${tone}`} />
        {label}
      </div>
      {pick ? (
        <>
          <p className="mt-1 text-sm font-semibold d31-text">{pick.playerName}</p>
          <p className="text-xs d31-muted">
            {pick.position}
            {pick.team ? ` · ${pick.team}` : ''} · Rd {pick.round}, #{pick.overall} · ADP {pick.adp}
          </p>
          <p className={`mt-1 text-lg font-bold tabular-nums ${tone}`}>{signed(pick.delta)} spots</p>
        </>
      ) : (
        <p className="mt-1 text-xs d31-muted">No {kind} of {ON_ADP_BAND} spots or more.</p>
      )}
    </div>
  )
}

/** "Your report card" hero for the post-draft summary: grade, rank, steal, reach, roster build, share image. */
export function DraftReportCardPanel({ leagueId, rosterId, initialResults }: Props) {
  const [results, setResults] = useState<DraftResultsPayload | null>(initialResults ?? null)
  const [loading, setLoading] = useState(initialResults === undefined)
  const [shareState, setShareState] = useState<'idle' | 'working' | 'error'>('idle')

  useEffect(() => {
    if (initialResults !== undefined || !rosterId) return
    let cancelled = false
    setLoading(true)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft-results`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setResults(data && Array.isArray(data.managerRankings) ? (data as DraftResultsPayload) : null)
      })
      .catch(() => {
        if (!cancelled) setResults(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [leagueId, rosterId, initialResults])

  const card: DraftReportCard | null = results && rosterId ? buildDraftReportCard(results, rosterId) : null
  const imageUrl = rosterId
    ? `/api/share/draft?card=report&leagueId=${encodeURIComponent(leagueId)}&rosterId=${encodeURIComponent(rosterId)}`
    : ''

  const shareImage = useCallback(async () => {
    if (!imageUrl) return
    setShareState('working')
    try {
      const res = await fetch(imageUrl, { cache: 'no-store' })
      if (!res.ok) throw new Error('image')
      const blob = await res.blob()
      const file = new File([blob], 'draft-report-card.png', { type: 'image/png' })
      if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'My draft report card' }).catch(() => {})
      } else {
        const href = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = href
        a.download = 'draft-report-card.png'
        a.click()
        URL.revokeObjectURL(href)
      }
      setShareState('idle')
    } catch {
      setShareState('error')
    }
  }, [imageUrl])

  if (!rosterId) return null
  if (loading) {
    return (
      <div className="af-core d31-report h-40 animate-pulse rounded-2xl border" data-testid="draft-report-card-loading" />
    )
  }
  if (!card) return null

  const positions = card.positions.slice(0, 6)

  return (
    <section
      className="af-core d31-report rounded-2xl border p-4"
      data-testid="draft-report-card"
    >
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="d31-ink flex items-center gap-1.5">
            <Award className="h-3.5 w-3.5" /> Your report card
          </p>
          <h2 className="mt-1 d31-name">{card.displayName}</h2>
          <p className="text-sm d31-text" data-testid="draft-report-card-rank">
            Ranked <strong>#{card.rank}</strong> of {card.teamCount} drafts
          </p>
          <p className="mt-1 text-xs d31-muted">
            {cardValueLine(card)}
          </p>
        </div>
        <div
          className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl sm:h-20 sm:w-20 d31-grade"
          data-grade={card.grade.charAt(0)}
          data-testid="draft-report-card-grade"
          aria-label={`Draft grade ${card.grade}`}
        >
          {card.grade}
        </div>
      </div>

      {card.adpBasis !== 'none' && card.adpBasis !== 'auction' && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <PickTile label="Best steal" pick={card.bestSteal} kind="steal" />
          <PickTile label="Biggest reach" pick={card.biggestReach} kind="reach" />
        </div>
      )}

      <div className="mt-3" data-testid="draft-report-card-positions">
        <p className="d31-label">Roster build</p>
        <div className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {positions.map((p) => (
            <div key={p.position} className="rounded-lg border d31-border d31-box px-2 py-1.5 text-center">
              <p className="text-xs font-semibold d31-muted">{p.position}</p>
              <p className="text-base font-bold tabular-nums d31-text">{p.count}</p>
              <p
                className={`text-xs tabular-nums ${p.value > 0 ? 'd31-good' : p.value < 0 ? 'd31-bad' : 'd31-muted'}`}
              >
                {card.adpBasis === 'none' || card.adpBasis === 'auction' ? '—' : signed(p.value)}
              </p>
            </div>
          ))}
        </div>
      </div>

      <p className="mt-3 text-xs d31-muted" data-testid="draft-report-card-basis">
        {adpBasisLabel(card.adpBasis)}.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void shareImage()}
          disabled={shareState === 'working'}
          data-testid="draft-report-card-share"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg d31-go px-3 py-2 text-sm font-semibold disabled:opacity-60"
        >
          <Share2 className="h-4 w-4" />
          {shareState === 'working' ? 'Preparing…' : 'Share my card'}
        </button>
        <a
          href={imageUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="draft-report-card-image"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border d31-border px-3 py-2 text-xs d31-text d31-hover"
        >
          <Download className="h-4 w-4" /> Image
        </a>
        <Link
          href={`/league/${leagueId}/draft-results`}
          className="inline-flex min-h-[44px] items-center rounded-lg border d31-border px-3 py-2 text-xs d31-text d31-hover"
        >
          All grades
        </Link>
      </div>
      {shareState === 'error' && (
        <p className="mt-2 text-xs d31-bad">Couldn’t build the image. Try the Image link instead.</p>
      )}
    </section>
  )
}

