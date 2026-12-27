'use client'

import { useMemo } from 'react'
import { Emphasis } from '@/components/rankings/Emphasis'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { careerRankTabMessages } from '@/lib/core-app/messages/careerRankTab'
import { getIntlLocale } from '@/lib/i18n/constants'
import { RANK_LEVELS } from '@/lib/rank/levels'
import {
  RANK_XP_LEAGUE_SIZE_MULTIPLIER,
  RANK_XP_PER_CHAMPIONSHIP,
  RANK_XP_PER_DISTINCT_SEASON,
  RANK_XP_PER_IMPORT_WIN,
  RANK_XP_PER_PLAYOFF_APPEARANCE,
} from '@/lib/rank/rank-xp-constants'

type RankingFaqPanelProps = {
  /** Current 1–25 rank level (from XP ladder) to highlight in the table. */
  currentLevel?: number
}

const detailClass =
  'group rounded-xl border border-white/10 bg-[#0a1220]/80 px-3 py-2 text-left [&_summary]:cursor-pointer [&_summary]:list-none [&_summary::-webkit-details-marker]:hidden'

export function RankingFaqPanel({ currentLevel }: RankingFaqPanelProps) {
  const m = useMessages(careerRankTabMessages)
  const { language } = useOptionalLanguage()
  const top = RANK_LEVELS[24]
  const highlight = useMemo(
    () => Math.min(25, Math.max(1, Math.round(Number(currentLevel)) || 1)),
    [currentLevel]
  )

  return (
    <div
      className="rounded-2xl border border-white/10 bg-[#081124] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
      data-testid="ranking-faq-panel"
    >
      <div className="mb-4 flex items-center gap-2">
        <span className="text-lg" aria-hidden>
          📖
        </span>
        <p className="text-xs font-bold uppercase tracking-widest text-white/55">{m.faq}</p>
      </div>

      <div className="space-y-2 text-sm text-white/70">
        <details className={detailClass}>
          <summary className="flex items-center justify-between gap-2 text-[13px] font-semibold text-cyan-100/95">
            {m.faqXpQ}
            <span className="text-[11px] font-normal text-white/35 group-open:rotate-180">▼</span>
          </summary>
          <p className="mt-2 text-xs leading-relaxed text-white/55">
            <Emphasis text={m.faqXpA} className="text-white/80" />
          </p>
        </details>

        <details className={detailClass}>
          <summary className="flex items-center justify-between gap-2 text-[13px] font-semibold text-cyan-100/95">
            {m.faqWorthQ}
            <span className="text-[11px] font-normal text-white/35 group-open:rotate-180">▼</span>
          </summary>
          <ul className="mt-2 list-inside list-disc space-y-1.5 text-xs leading-relaxed text-white/55">
            {[
              m.faqWin(RANK_XP_PER_IMPORT_WIN),
              m.faqPlayoffs(RANK_XP_PER_PLAYOFF_APPEARANCE),
              m.faqTitle(RANK_XP_PER_CHAMPIONSHIP),
              m.faqSeason(RANK_XP_PER_DISTINCT_SEASON),
              m.faqSize(RANK_XP_LEAGUE_SIZE_MULTIPLIER),
            ].map((line) => (
              <li key={line}>
                <Emphasis text={line} className="text-emerald-300/90" />
              </li>
            ))}
            <li className="list-none pl-0 text-white/40">
              <Emphasis text={m.faqLosses} className={['text-white/55', 'text-white/70']} />
            </li>
          </ul>
        </details>

        <details className={detailClass}>
          <summary className="flex items-center justify-between gap-2 text-[13px] font-semibold text-cyan-100/95">
            {m.faqUpQ}
            <span className="text-[11px] font-normal text-white/35 group-open:rotate-180">▼</span>
          </summary>
          <p className="mt-2 text-xs leading-relaxed text-white/55">
            <Emphasis text={m.faqUpA} className="text-white/75" />
          </p>
        </details>

        <details className={detailClass} open>
          <summary className="flex items-center justify-between gap-2 text-[13px] font-semibold text-cyan-100/95">
            {m.faqLevelsQ}
            <span className="text-[11px] font-normal text-white/35 group-open:rotate-180">▼</span>
          </summary>
          <div className="mt-3 max-h-[min(50vh,320px)] overflow-auto rounded-lg border border-white/8">
            <table className="w-full min-w-[260px] border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-[#0d1528] text-[11px] font-semibold uppercase tracking-wide text-white/40">
                <tr>
                  <th className="px-2 py-2">{m.faqLvl}</th>
                  <th className="px-2 py-2">{m.faqName}</th>
                  <th className="px-2 py-2 text-right">{m.faqMinXp}</th>
                </tr>
              </thead>
              <tbody>
                {RANK_LEVELS.map((row) => {
                  const isYou = row.level === highlight
                  return (
                    <tr
                      key={row.level}
                      className={
                        isYou
                          ? 'bg-cyan-500/15 text-white ring-1 ring-cyan-400/30'
                          : row.level % 2 === 0
                            ? 'bg-white/[0.02]'
                            : ''
                      }
                    >
                      <td className="px-2 py-1.5 font-mono tabular-nums text-white/80">{row.level}</td>
                      <td className="px-2 py-1.5 text-white/70">
                        {row.name}
                        {isYou ? (
                          <span className="ml-1.5 rounded bg-cyan-500/25 px-1.5 py-0.5 text-[11px] font-bold uppercase text-cyan-200">
                            {m.you}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-white/50">{row.minXp.toLocaleString(getIntlLocale(language))}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/35">
            {m.faqTop(top.level, top.name, top.minXp)}
          </p>
        </details>
      </div>
    </div>
  )
}
