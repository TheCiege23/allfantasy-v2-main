'use client'
import { useState } from 'react'
import { ChevronRight, Info } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { legacyOverviewMessages } from '@/lib/core-app/messages/legacyOverview'
import { translateKnown } from '@/lib/i18n/messages'
import type { LaneStats, CompositeProfile } from '@/lib/legacy/overview-scoring'
import { generateLaneInsight } from '@/lib/legacy/overview-scoring'

type Copy = typeof legacyOverviewMessages.en

function LaneInsightBlock({
  lane,
  onTabChange,
}: {
  lane: LaneStats
  onTabChange?: (tab: string) => void
}) {
  const m = useMessages(legacyOverviewMessages)
  const { language } = useOptionalLanguage()
  const insight = generateLaneInsight(lane, m)

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold text-white/80">{m[`lane_${lane.leagueClass}`]}</h4>

      <div className="space-y-1.5">
        {insight.strengths.map((s, i) => (
          <div key={i} className="flex items-start gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/60 flex-shrink-0 mt-1.5" />
            <p className="text-sm text-white/70 leading-relaxed">{s}</p>
          </div>
        ))}
      </div>

      <div className="flex items-start gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400/60 flex-shrink-0 mt-1.5" />
        <p className="text-sm text-white/60 leading-relaxed">
          <span className="text-cyan-300/80 font-medium">{m.nextEdge}</span> {translateKnown(legacyOverviewMessages, insight.nextEdge, language)}
        </p>
      </div>

      {onTabChange && (
        <button
          onClick={() => onTabChange(insight.nextAction.tab)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/20 text-xs text-cyan-300 transition font-medium"
        >
          {insight.nextAction.label}
          <ChevronRight className="w-3 h-3" />
        </button>
      )}
    </div>
  )
}

function buildHeadline(profile: CompositeProfile, lanes: LaneStats[], m: Copy): string {
  const totalChips = lanes.reduce((s, l) => s + l.championships, 0)
  const avgDifficulty = lanes.length > 0
    ? lanes.reduce((s, l) => s + l.difficultyScore, 0) / lanes.length
    : 1.0

  if (profile.legacyScore >= 70 && totalChips >= 3) {
    return m.head_elite
  }
  if (profile.legacyScore >= 70) {
    return m.head_strong
  }
  if (avgDifficulty >= 1.15 && profile.legacyScore >= 45) {
    return m.head_tested
  }
  if (profile.legacyScore >= 50) {
    return m.head_momentum
  }
  if (totalChips > 0) {
    return m.head_titles
  }
  return m.head_default
}

function buildSummary(profile: CompositeProfile, lanes: LaneStats[], m: Copy): string {
  const totalLeagues = lanes.reduce((s, l) => s + l.leagues, 0)
  const totalChips = lanes.reduce((s, l) => s + l.championships, 0)
  const avgDifficulty = lanes.length > 0
    ? lanes.reduce((s, l) => s + l.difficultyScore, 0) / lanes.length
    : 1.0

  const difficultyNote = avgDifficulty >= 1.1 ? m.summaryDifficulty(avgDifficulty.toFixed(2)) : ''

  if (totalChips > 0 && totalLeagues >= 20) return m.summaryRare(profile.rawWinRate, totalLeagues, totalChips, difficultyNote)
  if (totalChips > 0) return m.summaryTitles(totalLeagues, totalChips, difficultyNote)
  return m.summaryNone(totalLeagues, difficultyNote)
}

export default function OverviewInsights({
  profile,
  lanes,
  onTabChange,
}: {
  profile: CompositeProfile
  lanes: LaneStats[]
  onTabChange?: (tab: string) => void
}) {
  const m = useMessages(legacyOverviewMessages)
  const [expanded, setExpanded] = useState(false)

  const headline = buildHeadline(profile, lanes, m)
  const summaryLine = buildSummary(profile, lanes, m)

  return (
    <div className="rounded-2xl bg-gradient-to-br from-purple-500/8 via-transparent to-cyan-500/5 border border-purple-400/15 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-500/20 to-cyan-500/20 flex items-center justify-center text-lg">
            <span role="img" aria-label="robot">&#x1F916;</span>
          </div>
          <div className="text-sm font-semibold text-white/80">{m.insight}</div>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-400/20 text-[11px] text-emerald-300/70 font-medium flex items-center gap-1">
          <span className="w-1 h-1 rounded-full bg-emerald-400/80" />
          {m.computed}
        </span>
      </div>

      <div className="text-xl font-bold text-white mb-3 leading-tight">{headline}</div>
      <p className="text-sm text-white/60 leading-relaxed mb-5">{summaryLine}</p>

      {lanes.length > 0 && (
        <>
          {expanded && (
            <div className="space-y-5 mb-4 pl-1 border-l-2 border-purple-500/20 ml-1">
              {lanes.map(lane => (
                <div key={lane.leagueClass} className="pl-4">
                  <LaneInsightBlock lane={lane} onTabChange={onTabChange} />
                </div>
              ))}
            </div>
          )}
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-xs text-cyan-400/80 hover:text-cyan-300 transition flex items-center gap-1 mb-4"
          >
            {expanded ? m.showLess : m.showMore(lanes.length)}
            <ChevronRight className={`w-3 h-3 transition-transform ${expanded ? 'rotate-90' : ''}`} />
          </button>
        </>
      )}

      <div className="pt-3 border-t border-white/5 flex items-start gap-2">
        <Info className="w-3 h-3 text-white/20 flex-shrink-0 mt-0.5" />
        <p className="text-[11px] text-white/25 leading-relaxed">{m.footnote}</p>
      </div>
    </div>
  )
}
