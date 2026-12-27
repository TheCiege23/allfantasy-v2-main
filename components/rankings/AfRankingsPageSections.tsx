'use client'

import {
  BarChart3,
  Brackets,
  CalendarDays,
  Crown,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
  Zap,
} from 'lucide-react'
import { RANK_LEVELS, getLevelFromXp, getLevelIcon } from '@/lib/rank/levels'
import { getTierTheme } from '@/lib/rank/tier-theme'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { careerRankTabMessages } from '@/lib/core-app/messages/careerRankTab'
import { translateKnown } from '@/lib/i18n/messages'
import type { RankLevelApiPayload } from '@/lib/rank/rank-level-payload'
import {
  AIGradeRing,
  RankInsightBanner,
  RankPrestigeEmblem,
  XpProgressPremium,
} from '@/components/rankings/af-rankings-ui/AfRankingsUiKit'

type PlayerRankLite = {
  careerTier: number
  careerTierName: string
  careerLevel: number
  careerXp: string
  aiReportGrade: string | null
  aiScore: number | null
  aiInsight: string
  winRate: number | null
  playoffRate: number | null
  championshipCount: number
  seasonsPlayed: number
  totalWins?: number
  totalLosses?: number
  totalTies?: number
  playoffAppearances?: number
}

const TIER_STEPS = [
  { group: 1, label: 'Rookie', first: 1, last: 4 },
  { group: 2, label: 'Starter', first: 5, last: 8 },
  { group: 3, label: 'Veteran', first: 9, last: 12 },
  { group: 4, label: 'All-Pro', first: 13, last: 17 },
  { group: 5, label: 'Playoff', first: 18, last: 21 },
  { group: 6, label: 'Champion', first: 22, last: 24 },
  { group: 7, label: 'Dynasty', first: 25, last: 25 },
]

export function AfRankingsTierLadder({ currentLevel }: { currentLevel: number }) {
  const m = useMessages(careerRankTabMessages)
  const lv = Math.min(25, Math.max(1, Math.round(currentLevel)))
  const row = RANK_LEVELS.find((r) => r.level === lv) ?? RANK_LEVELS[0]
  const activeG = row.tierGroup

  return (
    <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0c1224]/90 to-[#070a14] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-cyan-400/80">{m.track}</p>
          <h2 className="mt-1 text-lg font-black text-white sm:text-xl">{m.trackTitle}</h2>
        </div>
        <p className="text-[11px] text-white/45">
          {m.nextUp}{' '}
          <span className="font-semibold text-white/75">
            {RANK_LEVELS.find((r) => r.level === lv + 1)?.name ?? m.maxLevel}
          </span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {TIER_STEPS.map((step) => {
          const theme = getTierTheme(step.group)
          const active = step.group === activeG
          return (
            <div
              key={step.group}
              className={`relative min-w-[calc(50%-0.25rem)] flex-1 rounded-2xl border px-3 py-3 sm:min-w-[8.5rem] ${
                active
                  ? 'border-white/20 shadow-[0_0_24px_rgba(34,211,238,0.08)]'
                  : 'border-white/[0.06] bg-white/[0.02]'
              }`}
              style={
                active
                  ? {
                      borderColor: `${theme.borderGlow}`,
                      background: `linear-gradient(145deg, rgba(12,18,36,0.95), ${theme.chipBg})`,
                      boxShadow: `0 0 28px ${theme.glow}`,
                    }
                  : undefined
              }
            >
              {active ? (
                <span className="absolute -top-2 left-3 rounded-full border border-cyan-400/40 bg-cyan-500/20 px-2 py-0.5 text-[11px] font-black uppercase tracking-wide text-cyan-100">
                  {m.you}
                </span>
              ) : null}
              <div className="mb-1 text-lg" aria-hidden>
                {getLevelIcon(step.group)}
              </div>
              <p className="text-[11px] font-bold text-white/90">{step.label}</p>
              <p className="text-[11px] text-white/40">{m.range(step.first, step.last)}</p>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function AfRankingsXpBreakdown({ id }: { id?: string }) {
  const m = useMessages(careerRankTabMessages)
  const rows = [
    { icon: <Trophy className="h-4 w-4 text-amber-300/90" />, t: m.fuelWins, d: m.fuelWinsBody },
    { icon: <Crown className="h-4 w-4 text-violet-300/90" />, t: m.fuelTitles, d: m.fuelTitlesBody },
    { icon: <Brackets className="h-4 w-4 text-cyan-300/90" />, t: m.fuelPlayoffs, d: m.fuelPlayoffsBody },
    { icon: <CalendarDays className="h-4 w-4 text-emerald-300/90" />, t: m.fuelSeasons, d: m.fuelSeasonsBody },
    { icon: <Zap className="h-4 w-4 text-amber-200/90" />, t: m.fuelImports, d: m.fuelImportsBody },
  ]
  return (
    <section id={id} className="rounded-3xl border border-white/[0.08] bg-[#0a0f1c] p-5 sm:p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/40">{m.fuel}</p>
      <h2 className="mt-1 text-lg font-black text-white sm:text-xl">{m.fuelTitle}</h2>
      <p className="mt-2 max-w-2xl text-sm text-white/50">
        {m.fuelBody}
      </p>
      <ul className="mt-5 space-y-3">
        {rows.map((r) => (
          <li
            key={r.t}
            className="flex gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3"
          >
            <div className="mt-0.5 shrink-0 rounded-lg border border-white/10 bg-black/30 p-2">{r.icon}</div>
            <div>
              <p className="text-sm font-bold text-white/90">{r.t}</p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-white/45">{r.d}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function AfRankingsAiPanel({ rank }: { rank: PlayerRankLite }) {
  const m = useMessages(careerRankTabMessages)
  const { language } = useOptionalLanguage()
  const strengths: string[] = []
  const gaps: string[] = []
  // A null rate means no games on record, which is NOT a low rate. Reading it as
  // a number would both crash on .toFixed and, once defaulted, describe someone
  // who has never played as a poor performer.
  if (rank.winRate != null && rank.winRate >= 52)
    strengths.push(m.strongWin(rank.winRate.toFixed(0)))
  else if (
    rank.winRate != null &&
    rank.totalWins != null &&
    rank.totalLosses != null &&
    rank.totalWins + rank.totalLosses > 0
  )
    gaps.push(m.focusWin)

  if (rank.playoffRate != null && rank.playoffRate >= 45)
    strengths.push(m.strongPlayoffs(rank.playoffRate.toFixed(0)))
  else if (rank.playoffRate != null && rank.seasonsPlayed > 0)
    gaps.push(m.focusPlayoffs)

  if (rank.championshipCount > 0) strengths.push(m.strongTitles(rank.championshipCount))
  else if (rank.seasonsPlayed > 2) gaps.push(m.focusTitles)

  return (
    <section className="rounded-3xl border border-violet-500/20 bg-gradient-to-br from-violet-950/40 to-[#0a0f1c] p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <Sparkles className="h-5 w-5 text-violet-300" aria-hidden />
        <h2 className="text-lg font-black text-white sm:text-xl">{m.insights}</h2>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-white/70">{translateKnown(careerRankTabMessages, rank.aiInsight, language)}</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-300/90">{m.strengths}</p>
          <ul className="mt-2 space-y-1.5 text-[13px] text-white/75">
            {strengths.length ? (
              strengths.map((s) => (
                <li key={s} className="flex gap-2">
                  <Target className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400/80" aria-hidden />
                  {s}
                </li>
              ))
            ) : (
              <li className="text-white/45">{m.strengthsNone}</li>
            )}
          </ul>
        </div>
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-200/90">{m.focus}</p>
          <ul className="mt-2 space-y-1.5 text-[13px] text-white/75">
            {gaps.length ? (
              gaps.map((s) => (
                <li key={s} className="flex gap-2">
                  <TrendingUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300/80" aria-hidden />
                  {s}
                </li>
              ))
            ) : (
              <li className="text-white/45">{m.focusNone}</li>
            )}
          </ul>
        </div>
      </div>
    </section>
  )
}

export function AfRankingsPerformanceSummary({ rank }: { rank: PlayerRankLite }) {
  const m = useMessages(careerRankTabMessages)
  const wins = rank.totalWins ?? 0
  const losses = rank.totalLosses ?? 0
  const ties = rank.totalTies ?? 0
  const games = wins + losses + ties
  const winPct = games > 0 ? (wins / games) * 100 : null

  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#0a0f1c] p-5 sm:p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/40">{m.performance}</p>
      <h2 className="mt-1 text-lg font-black text-white sm:text-xl">{m.snapshot}</h2>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            icon: <BarChart3 className="h-4 w-4" />,
            label: m.record,
            value: games > 0 ? `${wins}-${losses}${ties ? `-${ties}` : ''}` : m.noGames,
          },
          {
            icon: <Trophy className="h-4 w-4" />,
            label: m.championships,
            value: rank.championshipCount > 0 ? String(rank.championshipCount) : m.noTitles,
          },
          {
            icon: <Brackets className="h-4 w-4" />,
            label: m.playoffApps,
            value:
              rank.playoffAppearances != null && rank.playoffAppearances > 0
                ? String(rank.playoffAppearances)
                : m.noPlayoffs,
          },
          {
            icon: <CalendarDays className="h-4 w-4" />,
            label: m.seasons,
            value: rank.seasonsPlayed > 0 ? String(rank.seasonsPlayed) : m.firstSeason,
          },
        ].map((c) => (
          <div
            key={c.label}
            className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-3 py-3 text-left sm:px-4 sm:py-4"
          >
            <div className="flex items-center gap-2 text-white/40">
              {c.icon}
              <span className="text-[11px] font-bold uppercase tracking-wide">{c.label}</span>
            </div>
            <p className="mt-2 text-lg font-black text-white/95">{c.value}</p>
          </div>
        ))}
      </div>
      {winPct != null ? (
        <p className="mt-4 text-[13px] text-white/50">
          {m.careerWin} <span className="font-bold text-cyan-200/90">{winPct.toFixed(1)}%</span>
        </p>
      ) : null}
    </section>
  )
}

export function AfRankingsHistoryPlaceholder() {
  const m = useMessages(careerRankTabMessages)
  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#0a0f1c] p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/35">{m.history}</p>
          <h2 className="mt-1 text-lg font-black text-white">{m.historyTitle}</h2>
        </div>
        <span className="shrink-0 rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-300">
          {m.historyChip}
        </span>
      </div>
      <div className="space-y-2">
        {[
          { label: m.historyStreak, color: 'text-amber-300/70' },
          { label: m.historyWin, color: 'text-emerald-300/70' },
          { label: m.historyXp, color: 'text-cyan-300/70' },
        ].map((row) => (
          <div key={row.label} className="flex items-center justify-between rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5">
            <span className="text-xs text-white/40">{row.label}</span>
            <span className={`text-sm font-bold ${row.color}`}>—</span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[11px] text-white/30">
        {m.historyBody}
      </p>
    </section>
  )
}

export function AfRankingsLeaderboardPlaceholder() {
  const m = useMessages(careerRankTabMessages)
  const previewRows = [
    { pos: 1, level: 25, glow: '#f59e0b' },
    { pos: 2, level: 20, glow: '#8b5cf6' },
    { pos: 3, level: 15, glow: '#06b6d4' },
  ]
  return (
    /* A blurred preview under a "Coming soon" chip is a placeholder — not in the iOS app (2.1). */
    <section className="rounded-3xl border border-white/[0.08] bg-[#0a0f1c] p-5 sm:p-6" data-hide-in-ios-app="">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/40">{m.leaderboard}</p>
          <h2 className="mt-1 text-lg font-black text-white sm:text-xl">{m.leaderboardTitle}</h2>
        </div>
        <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-white/35">
          {m.soon}
        </span>
      </div>
      <div className="space-y-2 opacity-40 blur-[1px] pointer-events-none select-none">
        {previewRows.map((row) => (
          <div key={row.pos} className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5">
            <span className="w-5 shrink-0 text-center text-xs font-bold text-white/40">#{row.pos}</span>
            <div className="h-6 w-6 rounded-full shrink-0" style={{ background: `${row.glow}44`, border: `1px solid ${row.glow}40` }} />
            <span className="flex-1 text-xs text-white/50">{m.sampleManager}</span>
            <span className="text-xs font-bold" style={{ color: row.glow }}>{m.lv(row.level)}</span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-white/50">
        {m.leaderboardBody}
      </p>
    </section>
  )
}

export function RankSnapshotCardPremium({ payload }: { payload: RankLevelApiPayload }) {
  const m = useMessages(careerRankTabMessages)
  const lv = getLevelFromXp(payload.xpTotal)
  const theme = getTierTheme(payload.tierGroup)
  const nextRow = RANK_LEVELS.find((r) => r.level === payload.level + 1)
  const xpToNext = nextRow ? Math.max(0, nextRow.minXp - payload.xpTotal) : 0
  const emoji = getLevelIcon(payload.tierGroup)

  return (
    <div
      className={`relative overflow-hidden rounded-3xl border p-5 sm:p-6 ${theme.shimmerClass ?? ''}`}
      style={{
        borderColor: `${theme.borderGlow}`,
        background: `linear-gradient(155deg, #0a1020 0%, #070a12 55%, ${theme.chipBg})`,
        boxShadow: `0 0 40px ${theme.glow}, inset 0 1px 0 rgba(255,255,255,0.06)`,
      }}
      data-testid="import-rank-snapshot-card"
    >
      <div className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full opacity-30 blur-3xl" style={{ background: theme.glow }} />

      <div className="relative flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <RankPrestigeEmblem theme={theme} level={payload.level} emoji={emoji} />
        <div className="text-center sm:text-left">
          <p className="text-[11px] font-bold uppercase tracking-[0.25em]" style={{ color: theme.accent }}>
            {payload.tier}
          </p>
          <p className="mt-1 text-4xl font-black tabular-nums text-white sm:text-5xl">{payload.level}</p>
          <p className="mt-1 text-xl font-bold text-white/90">{payload.levelName}</p>
          <p className="mt-2 text-sm text-white/50">{m.careerXp(payload.xpTotal)}</p>
        </div>
      </div>

      <div className="relative mt-6 border-t border-white/[0.08] pt-5">
        <XpProgressPremium
          xpIntoLevel={payload.xpIntoLevel}
          xpForLevel={payload.xpForLevel}
          progressPct={lv.progressPct}
          xpTotal={payload.xpTotal}
          nextLevelName={payload.nextLevelName ?? nextRow?.name ?? null}
          xpToNext={xpToNext}
          theme={theme}
          helperText={m.xpHelp}
        />
      </div>
    </div>
  )
}

export function AfRankingsHeroPremium({ rank, username }: { rank: PlayerRankLite; username: string }) {
  const m = useMessages(careerRankTabMessages)
  const { language } = useOptionalLanguage()
  const xp = Number(rank.careerXp) || 0
  const lv = getLevelFromXp(xp)
  const theme = getTierTheme(rank.careerTier || lv.tierGroup)
  const emoji = getLevelIcon(rank.careerTier || lv.tierGroup)

  return (
    <div
      className="relative overflow-hidden rounded-3xl border border-white/[0.1] shadow-[0_0_60px_rgba(0,0,0,0.45)]"
      style={{
        background: `radial-gradient(ellipse 80% 60% at 20% 0%, ${theme.glow}, #07071a 55%)`,
      }}
    >
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
      <div className="relative p-5 sm:p-8">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex flex-1 flex-col items-center gap-6 sm:flex-row sm:items-start">
            <RankPrestigeEmblem theme={theme} level={rank.careerLevel} emoji={emoji} />
            <div className="max-w-xl text-center sm:text-left">
              <p className="text-[11px] font-bold uppercase tracking-[0.28em] text-white/45">{m.yourRank}</p>
              <h1 className="mt-2 text-3xl font-black leading-tight text-white sm:text-4xl">
                {rank.careerTierName}
                <span className="ml-2 text-lg font-bold text-white/40 sm:text-xl">@{username}</span>
              </h1>
              <p className="mt-2 text-sm font-semibold" style={{ color: theme.accent }}>
                {m.tierLevel(lv.tier, rank.careerLevel)}
              </p>
              <p className="mt-1 text-xs text-white/40">{m.careerXp(xp)}</p>
              <div className="mt-4">
                <RankInsightBanner text={translateKnown(careerRankTabMessages, rank.aiInsight, language)} />
              </div>
            </div>
          </div>
          <div className="flex justify-center lg:shrink-0">
            <AIGradeRing grade={rank.aiReportGrade ?? '—'} score={rank.aiScore} theme={theme} />
          </div>
        </div>
      </div>
    </div>
  )
}
