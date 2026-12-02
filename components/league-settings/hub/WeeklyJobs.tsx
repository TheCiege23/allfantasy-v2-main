'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { buildCommishChecklist, type WeeklyChecklistResponse } from '@/lib/league-media/redraftDeck'
import { readHealthSummary } from './hubHealthFetch'

/**
 * This week's jobs, inside the Commissioner Hub's "Needs you" card (2026-12-02): ONE to-do list. The weekly checklist
 * (redraft's lineups and trades, Zombie's held weeks, Guillotine's chop week — lib/commissioner/weeklyChecklistService)
 * used to sit inside the League health card, so a commissioner had two lists to read. Health now only measures the
 * league; everything to DO is here.
 *
 * AllFantasy leagues only (an imported league's week is run on its host). Draws nothing between seasons, where the
 * week would be last season's, and nothing when there is nothing to list: "Needs you" already says when nothing does.
 * The trade-deadline countdown is left out because "Needs you" lists the deadline itself.
 */

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

const MARK: Record<string, string> = { done: '✓', todo: '!', heads_up: '•' }

export function WeeklyJobs({ leagueId, currentWeek }: { leagueId: string; currentWeek?: number | null }) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [checklist, setChecklist] = useState<WeeklyChecklistResponse | null | undefined>(undefined)
  const [offseason, setOffseason] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    let live = true
    void getJson<WeeklyChecklistResponse>(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/weekly-checklist`).then((v) => {
      if (live) setChecklist(v)
    })
    void readHealthSummary(leagueId).then((s) => {
      if (live) setOffseason(s?.phase === 'not_in_season')
    })
    return () => {
      live = false
    }
  }, [leagueId])

  const checks = useMemo(
    () =>
      checklist === undefined
        ? []
        : buildCommishChecklist({ checklist, currentWeek, tradeDeadlineWeek: null, language }).filter((c) => !c.id.startsWith('trade_deadline')),
    [checklist, currentWeek, language],
  )

  if (offseason !== false || !checklist || !checklist.applies || checks.length === 0) return null
  const week = checklist.week ?? currentWeek ?? null
  return (
    <div className="af-lsh-health-section" data-testid="hub-weekly-jobs">
      <h3>{week ? `${t('Week')} ${week} · ${t('this week')}` : t('This week')}</h3>
      <div className="af-lsh-list">
        {checks.map((c) => (
          <div className="af-lsh-row af-lsh-health-check" key={c.id} data-status={c.status}>
            <span className="af-lsh-health-mark" aria-hidden>{MARK[c.status] ?? '•'}</span>
            <span className="af-lsh-row-copy">
              <span>{c.title}</span>
              {c.detail ? <span>{c.detail}</span> : null}
            </span>
            {c.href && c.status === 'todo' ? (
              <a className="af-lsh-btn" data-size="sm" href={c.href} aria-label={`${t('Open')}: ${c.title}`}>
                <ArrowRight size={15} aria-hidden />
              </a>
            ) : c.meta ? (
              <span className="af-lsh-health-meta">{c.meta}</span>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}
