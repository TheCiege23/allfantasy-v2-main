'use client'

import Link from 'next/link'
import type { MatchupCenterPayload } from '@/lib/matchup-center/types'

export function MatchupInsightsPanel({
  insights,
  partialData,
  leagueId,
  onStartSit,
}: {
  insights: MatchupCenterPayload['insights']
  partialData: boolean
  leagueId: string
  onStartSit?: () => void
}) {
  return (
    <div className="af-draft-dark af-action-card space-y-2 rounded-2xl border border-cyan-300/25 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="af-display-title">Chimmy & insights</h3>
        {partialData ? (
          <span className="text-[11px] text-amber-200/80">Partial data — refreshing sources…</span>
        ) : null}
      </div>
      <div className="space-y-2 text-[12px] leading-snug text-white/75">
        <p>
          <span className="font-semibold text-cyan-200">Edge: </span>
          {insights.matchupEdge}
        </p>
        <p>
          <Link href={`/core/my-team?league=${encodeURIComponent(leagueId)}`}
            className="inline-flex min-h-[44px] items-center rounded-lg bg-cyan-300 px-4 text-sm font-bold text-slate-950">
            Review my starting lineup
          </Link>
        </p>
        <p>
          <span className="font-semibold text-cyan-200">Floor vs ceiling: </span>
          {insights.floorVsCeiling}
        </p>
        <p>
          <span className="font-semibold text-cyan-200">Risk: </span>
          <span className="uppercase tracking-wide text-white/60">{insights.riskLevel}</span>
          <span className="text-white/50"> — volatility heuristic from projections vs actuals.</span>
        </p>
        <p>
          <span className="font-semibold text-cyan-200">Swing players: </span>
        </p>
        <ul className="list-disc space-y-1 pl-4 text-[11px] text-white/70">
          {insights.swingPlayers.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        <p>
          <span className="font-semibold text-cyan-200">Weather: </span>
          {insights.weather}
        </p>
        <p>
          <span className="font-semibold text-cyan-200">Injuries & news: </span>
          {insights.injuryNews}
        </p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
        <Link
          href={`/league/${leagueId}?tab=waivers`}
          className="rounded-lg border border-cyan-300/25 bg-cyan-300/10 px-3 py-1.5 text-xs font-medium text-cyan-100 hover:bg-cyan-300/20"
        >
          Check Waiver Wire
        </Link>
        <Link
          href={`/chimmy/chat?leagueId=${encodeURIComponent(leagueId)}`}
          className="rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-[11px] font-medium text-violet-200 hover:bg-violet-500/20"
        >
          Ask Chimmy
        </Link>
        {onStartSit ? (
          <button
            type="button"
            onClick={onStartSit}
            className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
          >
            Compare opposing starters
          </button>
        ) : null}
      </div>
    </div>
  )
}
